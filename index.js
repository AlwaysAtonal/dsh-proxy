/**
 * Host half of dsh-proxy.
 *
 * Applies a user-selected local HTTP/HTTPS proxy policy to the DSH Host,
 * keeps package-manager subprocesses aligned with it, persists settings through
 * configEditor, and serves authenticated same-origin state/diagnostics routes.
 */

import z from '@deepseek-ai/schemastery'
import {
  createRouteDispatcher,
  installProxyFromEnvironment,
  proxyRouteFor,
} from '@deepseek-ai/dsh-http-proxy'
import {
  CONFIG_DEFAULTS,
  PACKAGE_NAME,
  configSignature,
  normalizeConfig,
  readConfigFields,
} from './src/core/config.js'
import { runDiagnostics } from './src/core/diagnostics.js'
import {
  ProxyConfigError,
  ProxyController,
  captureBaseline,
  createCliPackageManagerHandle,
  createInstallerEnvHandle,
} from './src/core/proxy-controller.js'
import { probeHttpTarget, probeProxyEndpoint } from './src/host/probes.js'
import { collectTargets, defaultTargets } from './src/host/targets.js'

const PLUGIN_VERSION = '1.0.1'
const REQUEST_BODY_LIMIT = 64 * 1024

export const name = PACKAGE_NAME

/** All user-facing fields are volatile so UI saves do not restart the plugin. */
export const Config = z.object({
  mode: z.union(['follow', 'manual', 'direct']).default('follow').volatile(),
  scheme: z.union(['http', 'https']).default('http').volatile(),
  host: z.string().default('127.0.0.1').volatile(),
  port: z.number().min(1).max(65535).default(7890).volatile(),
  httpProxy: z.string().default('').volatile(),
  httpsProxy: z.string().default('').volatile(),
  bypass: z.string().default('').volatile(),
  timeoutMs: z.number().min(1000).max(60000).default(8000).volatile(),
})

class ApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.extra = extra
  }
}

function cleanMessage(value, limit = 500) {
  return String(value ?? '')
    .replace(/([a-z][a-z\d+.-]*:\/\/)[^\s/@]+@/gi, '$1***@')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit)
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function success(value) {
  return jsonResponse({ ok: true, value })
}

function failure(error) {
  if (error instanceof ApiError) {
    return jsonResponse({
      ok: false,
      error: { code: error.code, message: cleanMessage(error.message), ...error.extra },
    }, error.status)
  }
  if (error instanceof ProxyConfigError) {
    return jsonResponse({
      ok: false,
      error: { code: 'INVALID_CONFIG', message: 'Invalid proxy configuration', fields: error.errors },
    }, 400)
  }
  return jsonResponse({
    ok: false,
    error: { code: 'INTERNAL_ERROR', message: cleanMessage(error?.message ?? 'Unexpected error') },
  }, 500)
}

async function readJsonBody(request) {
  const declared = request.headers.get('content-length')
  if (declared !== null && Number(declared) > REQUEST_BODY_LIMIT) {
    throw new ApiError(413, 'BODY_TOO_LARGE', 'Request body is too large')
  }
  let text = ''
  if (request.body) {
    const reader = request.body.getReader()
    const chunks = []
    let bytes = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        bytes += value.byteLength
        if (bytes > REQUEST_BODY_LIMIT) {
          try { await reader.cancel() } catch { /* the 413 response still closes the carrier */ }
          throw new ApiError(413, 'BODY_TOO_LARGE', 'Request body is too large')
        }
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
      }
    } finally {
      try { reader.releaseLock() } catch { /* already released by cancel */ }
    }
    text = Buffer.concat(chunks, bytes).toString('utf8')
  }
  if (text.trim() === '') return {}
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new ApiError(400, 'INVALID_BODY', 'Request body must be valid JSON')
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ApiError(400, 'INVALID_BODY', 'Request body must be a JSON object')
  }
  return parsed
}

function validateOrThrow(input) {
  const result = normalizeConfig(input)
  if (!result.ok) throw new ProxyConfigError(result.errors)
  return result.config
}

/**
 * Runtime facade bound to one plugin activation. The baseline is captured in
 * the constructor, synchronously before the first await can install a layer.
 */
export class ProxyRuntime {
  constructor(ctx, fields) {
    this.ctx = ctx
    this.fields = fields
    this.transport = { installProxyFromEnvironment, createRouteDispatcher, proxyRouteFor }
    const profileContext = ctx.get('profileContext') ?? null
    this.packageManager = profileContext?.packageManager ?? null
    const installer = createInstallerEnvHandle(this.packageManager)
      ?? createCliPackageManagerHandle(profileContext, () => ctx.get('pluginManager'))
    const baseline = captureBaseline({
      processEnv: process.env,
      transport: this.transport,
      packageManager: this.packageManager,
    })
    this.controller = new ProxyController({
      transport: this.transport,
      processEnv: process.env,
      packageManager: this.packageManager,
      baseline,
      installer,
    })
    this.currentConfig = { ...CONFIG_DEFAULTS }
    this.currentSignature = configSignature(this.currentConfig)
    this.extraWarnings = []
    this.storedConfigInvalid = false
    this.storedConfigErrors = []
    this.storedConfigDiverged = false
    this.observedFields = null
    this.queue = Promise.resolve()
    this.ready = this.enqueue(() => this._initialize())
  }

  enqueue(task) {
    const next = this.queue.then(task, task)
    this.queue = next.then(() => undefined, () => undefined)
    return next
  }

  async _initialize() {
    const fields = readConfigFields(this.fields)
    this.observedFields = configSignature(fields)
    const normalized = normalizeConfig(fields)
    if (!normalized.ok) {
      this.storedConfigInvalid = true
      this.storedConfigErrors = normalized.errors
      this.extraWarnings = [{
        code: 'invalidStoredConfig',
        severity: 'warn',
        message: normalized.errors.map(item => `${item.field}:${item.code}`).join(', '),
      }]
      try {
        await this.controller.apply(CONFIG_DEFAULTS)
      } catch (error) {
        this.extraWarnings.push({
          code: 'applyFailed',
          severity: 'error',
          message: cleanMessage(error?.message ?? error),
        })
      }
      this.currentConfig = { ...CONFIG_DEFAULTS }
      this.currentSignature = configSignature(this.currentConfig)
      return
    }
    this.storedConfigInvalid = false
    this.storedConfigErrors = []
    this.currentConfig = normalized.config
    this.currentSignature = configSignature(normalized.config)
    try {
      await this.controller.apply(normalized.config)
    } catch (error) {
      this.storedConfigDiverged = true
      this.extraWarnings = [{
        code: 'applyFailedFallback',
        severity: 'error',
        message: cleanMessage(error?.message ?? error),
      }]
      try {
        await this.controller.apply(CONFIG_DEFAULTS)
        this.currentConfig = { ...CONFIG_DEFAULTS }
        this.currentSignature = configSignature(this.currentConfig)
      } catch {
        this._syncFromController()
      }
    }
  }

  async _refreshFromFields() {
    // The Loader emits during editor.edit(). Its queued notification must not
    // retry a rejected change just because writing the rollback also failed.
    const fields = readConfigFields(this.fields)
    const key = configSignature(fields)
    if (key === this.observedFields) return this.getState()
    this.observedFields = key
    const normalized = normalizeConfig(fields)
    if (!normalized.ok) {
      this.storedConfigDiverged = false
      this.storedConfigInvalid = true
      this.storedConfigErrors = normalized.errors
      this.extraWarnings = [{
        code: 'invalidStoredConfig',
        severity: 'warn',
        message: normalized.errors.map(item => `${item.field}:${item.code}`).join(', '),
      }]
      return this.getState()
    }
    this.storedConfigInvalid = false
    this.storedConfigErrors = []
    const signature = configSignature(normalized.config)
    if (signature === this.currentSignature
      && this.controller.initialized
      && this.controller.appliedSignature === signature) {
      this.extraWarnings = []
      this.storedConfigDiverged = false
      return this.getState()
    }
    try {
      await this.controller.apply(normalized.config, { runtimeChange: true })
      this.currentConfig = normalized.config
      this.currentSignature = signature
      this.extraWarnings = []
      this.storedConfigDiverged = false
    } catch (error) {
      // Keep the UI aligned with the controller's actual state (which may be
      // a clean uninitialized fallback after a failed rollback).
      this._syncFromController()
      this.storedConfigDiverged = true
      this.extraWarnings = []
    }
    return this.getState()
  }

  _syncFromController() {
    const state = this.controller.state()
    this.currentConfig = { ...state.config }
    this.currentSignature = configSignature(this.currentConfig)
    return state
  }

  /** Called by the volatile-update listener; failures become visible warnings. */
  refreshFromFields() {
    return this.enqueue(() => this._refreshFromFields())
  }

  /** Validate, persist through configEditor, then apply. */
  save(input) {
    return this.enqueue(async () => {
      const candidate = validateOrThrow(input)
      const editor = this.ctx.get('configEditor')
      const entry = this.ctx.fiber?.entry
      if (!editor || typeof editor.edit !== 'function' || !entry) {
        throw new ApiError(503, 'CONFIG_UNAVAILABLE', 'Profile configuration editing is not available in this Host')
      }
      let previous
      try {
        await editor.edit(entry, current => {
          previous = { ...current }
          return { ...current, ...candidate }
        })
        this.observedFields = configSignature(candidate)
      } catch (error) {
        throw new ApiError(500, 'SAVE_FAILED', error?.message ?? 'Could not save proxy configuration')
      }
      try {
        await this.controller.apply(candidate, { runtimeChange: true })
        this.currentConfig = candidate
        this.currentSignature = configSignature(candidate)
        this.extraWarnings = []
        this.storedConfigInvalid = false
        this.storedConfigErrors = []
        this.storedConfigDiverged = false
        return this.getState()
      } catch (error) {
        let rollbackWriteFailed = false
        try {
          await editor.edit(entry, current => {
            const next = { ...current }
            const currentFields = readConfigFields(current)
            for (const key of Object.keys(candidate)) {
              if (currentFields[key] !== candidate[key]) throw new Error('Proxy settings changed during save')
              if (Object.hasOwn(previous, key)) next[key] = previous[key]
              else delete next[key]
            }
            return next
          })
          this.observedFields = configSignature(readConfigFields(previous))
        } catch {
          // A later external edit still gets its own refresh. Leave the failed
          // candidate marked as observed until the user explicitly retries.
          rollbackWriteFailed = true
        }
        // The controller may have restored the previous runtime layer, or it
        // may have fallen back to an uninitialized clean state. Mirror that
        // actual state instead of leaving stale runtime config in the UI.
        this._syncFromController()
        this.extraWarnings = []
        const stored = normalizeConfig(readConfigFields(this.fields))
        this.storedConfigInvalid = !stored.ok
        this.storedConfigErrors = stored.errors ?? []
        if (!stored.ok) this.extraWarnings.push({ code: 'invalidStoredConfig', severity: 'warn' })
        this.storedConfigDiverged = rollbackWriteFailed || !this.controller.initialized || !stored.ok
          || configSignature(stored.config) !== this.currentSignature
        throw new ApiError(500, 'APPLY_FAILED', error?.message ?? 'Could not apply proxy configuration')
      }
    })
  }

  reset() {
    return this.save(CONFIG_DEFAULTS)
  }

  /** Called when the optional plugin-manager service mounts after this plugin. */
  refreshInstallerEnvironment() {
    return this.enqueue(async () => {
      await this.controller.refreshInstallerEnvironment()
      return this.getState()
    })
  }

  getState() {
    const state = this.controller.state()
    const warnings = [...state.warnings, ...this.extraWarnings]
    if (this.storedConfigDiverged && !warnings.some(item => item.code === 'storedConfigDiverged')) {
      warnings.push({ code: 'storedConfigDiverged', severity: 'error' })
    }
    return {
      ...state,
      config: { ...this.currentConfig },
      plugin: { name: PACKAGE_NAME, version: PLUGIN_VERSION },
      storedConfigInvalid: this.storedConfigInvalid,
      storedConfigErrors: this.storedConfigErrors.map(item => ({ ...item })),
      storedConfigDiverged: this.storedConfigDiverged,
      warnings,
    }
  }

  async test(input, signal) {
    await this.ready
    const candidate = validateOrThrow(input)
    const result = await runDiagnostics({
      config: candidate,
      baseline: this.controller.baseline,
      signal,
      adapters: {
        createDispatcher: (env, options) => this.transport.createRouteDispatcher(env, options),
        probeProxyEndpoint,
        probeHttpTarget,
        getTargets: (signal, onTimeout) => collectTargets(this.ctx, process.env, {
          signal, onTimeout, timeoutMs: Math.min(2000, candidate.timeoutMs * 0.8),
        }),
        fallbackTargets: () => defaultTargets(process.env),
      },
    })
    const installer = this.controller.installerPreviewCheck(candidate)
    result.checks.push({
      ...installer,
      labelKey: 'diag.targets.installer',
      kind: 'installer',
    })
    result.passed = result.checks.filter(item => item.status === 'pass').length
    result.warnings = result.checks.filter(item => item.status === 'warn').length
    result.failed = result.checks.filter(item => item.status === 'fail').length
    result.ok = result.ok && result.failed === 0
    result.saved = !this.storedConfigDiverged && !this.storedConfigInvalid
      && configSignature(candidate) === configSignature(this.currentConfig)
    return result
  }

  dispose() {
    return this.enqueue(() => this.controller.dispose())
  }
}

function registerRoutes(runtime, scoped) {
  const register = route => scoped.connection.fetch.register(route)
  register({
    path: '/api/dsh-proxy/state',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async () => {
      try {
        await runtime.ready
        return success(runtime.getState())
      } catch (error) {
        return failure(error)
      }
    },
  })
  register({
    path: '/api/dsh-proxy/save',
    methods: ['POST'],
    requestBody: 'streaming',
    fetch: async request => {
      try {
        await runtime.ready
        const body = await readJsonBody(request)
        if (body.config === null || typeof body.config !== 'object' || Array.isArray(body.config)) {
          throw new ApiError(400, 'INVALID_BODY', 'config must be an object')
        }
        return success(await runtime.save(body.config))
      } catch (error) {
        return failure(error)
      }
    },
  })
  register({
    path: '/api/dsh-proxy/reset',
    methods: ['POST'],
    requestBody: 'streaming',
    fetch: async request => {
      try {
        await runtime.ready
        await readJsonBody(request)
        return success(await runtime.reset())
      } catch (error) {
        return failure(error)
      }
    },
  })
  register({
    path: '/api/dsh-proxy/test',
    methods: ['POST'],
    requestBody: 'streaming',
    fetch: async request => {
      try {
        await runtime.ready
        const body = await readJsonBody(request)
        const candidate = body.config === undefined ? runtime.getState().config : body.config
        if (candidate === null || typeof candidate !== 'object' || Array.isArray(candidate)) {
          throw new ApiError(400, 'INVALID_BODY', 'config must be an object')
        }
        return success(await runtime.test(candidate, request.signal))
      } catch (error) {
        return failure(error)
      }
    },
  })
}

/**
 * Cordis entry point. Capture the launch policy synchronously, register route
 * and event effects, then wait for the initial policy to settle.
 */
export async function apply(ctx, config) {
  const runtime = new ProxyRuntime(ctx, config)
  ctx.effect(() => () => runtime.dispose(), 'dsh-proxy: restore network policy and environment')
  ctx.on('loader/volatile-update', () => {
    void runtime.refreshFromFields()
  })
  ctx.inject(['connection'], scoped => {
    registerRoutes(runtime, scoped)
  })
  ctx.inject(['pluginManager'], () => {
    void runtime.refreshInstallerEnvironment().catch(() => {})
  })
  await runtime.ready
}
