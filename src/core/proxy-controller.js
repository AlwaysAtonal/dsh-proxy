/**
 * Owns the reversible proxy layers installed by the plugin.
 *
 * The DSH launcher keeps its own layer underneath. Every runtime change first
 * removes our previous layer, then installs at most one new layer. A separate
 * overlay keeps subprocesses and package-manager children aligned, including
 * when the launch environment already named a different proxy.
 */

import {
  CONFIG_DEFAULTS,
  applyEnvOverlay,
  buildEffectiveConfig,
  childOverlayForEffective,
  configSignature,
  describeBypass,
  describeEffective,
  envLookupOf,
  normalizeConfig,
  policyEnvironmentFor,
  readConfigFields,
  redactProxyUrl,
  sanitizeText,
  snapshotProxyEnv,
} from './config.js'

export class ProxyConfigError extends Error {
  constructor(errors) {
    super('Invalid proxy configuration')
    this.name = 'ProxyConfigError'
    this.code = 'INVALID_CONFIG'
    this.errors = errors
  }
}

/**
 * Snapshot launcher state before this plugin changes anything.
 * `transport.proxyRouteFor` reads the launcher's already-installed policy.
 */
export function captureBaseline({ processEnv, transport, packageManager }) {
  const env = snapshotProxyEnv(processEnv)
  // Ask the active policy about a hostname outside the user's bypass list.
  // proxyRouteFor is a pure lookup and does not issue a network request.
  const noProxy = processEnv.no_proxy || processEnv.NO_PROXY || ''
  const bypass = new Set(noProxy.toLowerCase().split(/[,\s]+/).map(token => token.replace(/^\*?\./, '').split(':')[0]))
  let suffix = 0
  while (bypass.has(`dsh-proxy-${suffix}`)) suffix++
  const route = scheme => {
    try {
      const result = transport.proxyRouteFor(new URL(`${scheme}://dsh-proxy-${suffix}/`))
      return result.proxied ? result.proxy : null
    } catch {
      return null
    }
  }
  return {
    env,
    policy: {
      httpProxy: route('http'),
      httpsProxy: route('https'),
      noProxy,
    },
    packageManager: packageManager ?? null,
  }
}

/** Track only the fields we wrote. A later external edit releases that field
 * for the rest of this activation, including during rollback and refresh. */
class EnvOverlay {
  constructor(env) {
    this.env = env
    this.owned = new Map()
    this.external = new Set()
  }

  intact() {
    for (const [key, { written }] of this.owned) {
      if (this.env[key] !== written) {
        this.external.add(key)
        this.owned.delete(key)
      }
    }
    return this.external.size === 0
  }

  apply(values) {
    this.intact()
    const overlay = Object.fromEntries(Object.entries(values).filter(([key]) => !this.external.has(key)))
    const before = snapshotProxyEnv(this.env)
    if (!applyEnvOverlay(this.env, overlay)) return false
    for (const key of Object.keys(overlay)) this.record(key, before[key])
    return true
  }

  record(key, previous) {
    const original = this.owned.has(key) ? this.owned.get(key).original : previous
    this.owned.set(key, { original, written: this.env[key] })
  }

  // DSH publishes and restores process.env synchronously, before its first
  // await. Protect external fields on both edges, without waiting for streams.
  aroundTransport(change) {
    this.intact()
    const before = snapshotProxyEnv(this.env)
    try {
      return change()
    } finally {
      const preserve = {}
      for (const [key, value] of Object.entries(before)) {
        if (this.external.has(key)) {
          if (this.env[key] !== value) preserve[key] = value
        } else {
          this.record(key, value)
        }
      }
      applyEnvOverlay(this.env, preserve)
    }
  }

  restore() {
    const intact = this.intact()
    const restore = {}
    for (const [key, { original }] of this.owned) {
      if (this.env[key] !== original) restore[key] = original
    }
    if (!applyEnvOverlay(this.env, restore)) return false
    this.owned.clear()
    return intact
  }
}

/** Desktop may provide a frozen env on a writable package-manager descriptor. */
export function createInstallerEnvHandle(packageManager, profileContext) {
  if (!packageManager || !packageManager.env || typeof packageManager.env !== 'object') return null
  const originalEnv = packageManager.env
  let tracked = new EnvOverlay(originalEnv)
  const current = () => (!profileContext || profileContext.packageManager === packageManager)
    && packageManager.env === tracked.env
  const replaceable = () => {
    const descriptor = Object.getOwnPropertyDescriptor(packageManager, 'env')
    return descriptor ? Boolean(descriptor.writable || descriptor.set) : Object.isExtensible(packageManager)
  }

  return {
    get available() { return true },
    get originalEnv() { return originalEnv },
    canWrite() {
      return current() && tracked.intact() && (!Object.isFrozen(tracked.env) || replaceable())
    },
    apply(overlay) {
      if (!current()) return false
      if (!Object.isFrozen(tracked.env) && tracked.apply(overlay)) return tracked.intact()
      if (tracked.env !== originalEnv || tracked.owned.size || !tracked.intact() || !replaceable()) return false
      const next = new EnvOverlay({ ...originalEnv })
      if (!next.apply(overlay)) return false
      try {
        packageManager.env = next.env
        tracked = next
        return current()
      } catch {
        return false
      }
    },
    restore() {
      if (!current() || !tracked.restore()) return false
      if (tracked.env === originalEnv) return true
      // Keep the replacement when another owner added unrelated values to it.
      if (Object.keys(tracked.env).length !== Object.keys(originalEnv).length
        || Object.keys(originalEnv).some(key => tracked.env[key] !== originalEnv[key])) return false
      try {
        packageManager.env = originalEnv
        tracked = new EnvOverlay(originalEnv)
        return current()
      } catch {
        return false
      }
    },
  }
}

/**
 * CLI launchers expose no profileContext.packageManager, while the Desktop
 * launcher does. Only the plugin manager consumes this optional field. When
 * it is absent, inject a compatible invocation carrying our proxy overlay and
 * restore the original descriptor on unload or follow mode. Feature-detection
 * keeps the plugin safe if a Host does not expose the manager's command.
 */
export function createCliPackageManagerHandle(profileContext, getPluginManager) {
  if (!profileContext || typeof profileContext !== 'object') return null
  const original = Object.getOwnPropertyDescriptor(profileContext, 'packageManager')
  if (original !== undefined) {
    if (!('value' in original) || original.value !== undefined) return null
  } else if (!Object.isExtensible(profileContext)) {
    return null
  }
  let injected = null
  let ownershipLost = false
  const current = () => injected && profileContext.packageManager === injected.value
    && injected.value.env === injected.tracked.env && injected.value.command === injected.command
    && injected.value.args === injected.args && injected.args.length === 0
    && Object.keys(injected.value).length === 3
  const managerOf = () => {
    try {
      return typeof getPluginManager === 'function' ? getPluginManager() : null
    } catch {
      return null
    }
  }
  return {
    get available() { return true },
    get source() { return 'cli-package-manager' },
    canWrite() {
      const manager = managerOf()
      if (typeof manager?.pnpmCommand !== 'string' || manager.pnpmCommand.trim() === '') return false
      return injected ? current() && injected.command === manager.pnpmCommand && injected.tracked.intact()
        : profileContext.packageManager === undefined && (original ? original.writable : Object.isExtensible(profileContext))
    },
    apply(overlay) {
      const manager = managerOf()
      const command = manager?.pnpmCommand
      if (typeof command !== 'string' || command.trim() === '') return false
      if (injected) {
        if (!current()) return false
        if (injected.command !== command) {
          try {
            injected.value.command = command
            injected.command = command
          } catch {
            return false
          }
        }
        return injected.tracked.apply(overlay) && injected.tracked.intact()
      }
      if (profileContext.packageManager !== undefined) return false
      const tracked = new EnvOverlay({})
      if (!tracked.apply(overlay)) return false
      try {
        const value = { command, args: [], env: tracked.env }
        profileContext.packageManager = value
        injected = { value, tracked, command, args: value.args }
        ownershipLost = false
        return current()
      } catch {
        return false
      }
    },
    restore() {
      if (!injected) return !ownershipLost
      const sameEnv = profileContext.packageManager === injected.value && injected.value.env === injected.tracked.env
      if (!sameEnv || !injected.tracked.restore() || !current() || Object.keys(injected.tracked.env).length) {
        // Keep another owner's descriptor, including in-place edits to ours.
        injected = null
        ownershipLost = true
        return false
      }
      try {
        if (original !== undefined) Object.defineProperty(profileContext, 'packageManager', original)
        else delete profileContext.packageManager
        injected = null
        return true
      } catch {
        return false
      }
    },
  }
}

function normalizeOrThrow(input) {
  const result = normalizeConfig(input)
  if (!result.ok) throw new ProxyConfigError(result.errors)
  return result.config
}

function diagnosticsWarning(code, message) {
  return {
    code,
    severity: code === 'proxyLibraryDiagnostic' ? 'info' : 'warn',
    ...(message ? { message: sanitizeText(message) } : {}),
  }
}

export class ProxyController {
  constructor({ transport, processEnv = process.env, packageManager, baseline, installer }) {
    this.transport = transport
    this.baseline = baseline ?? captureBaseline({ processEnv, transport, packageManager })
    this.processOverlay = new EnvOverlay(processEnv)
    this.installer = installer === undefined ? createInstallerEnvHandle(packageManager) : installer
    this.queue = Promise.resolve()
    this.disposeLayer = null
    this.retiringLayers = new Set()
    this.currentConfig = null
    this.currentEffective = null
    this.appliedSignature = null
    this.startupSignature = null
    this.initialized = false
    this.changedAtRuntime = false
    this.lastAppliedAt = null
    this.installerOverlayApplied = false
    this.installerTouched = false
    this.installerRestoreFailed = false
    this.libraryDiagnostics = []
    this.warnings = []
  }

  /** Serialize updates so rapid saves cannot interleave dispatcher swaps. */
  enqueue(task) {
    const next = this.queue.then(task, task)
    this.queue = next.then(() => undefined, () => undefined)
    return next
  }

  /** Normalize a raw config (or volatile fields) and install it. */
  apply(input, options = {}) {
    let normalized
    try {
      normalized = normalizeOrThrow(input)
    } catch (error) {
      return Promise.reject(error)
    }
    return this.enqueue(() => this._apply(normalized, options))
  }

  /** Apply the current values of volatile config references. */
  applyFields(fields, options = {}) {
    return this.apply(readConfigFields(fields), options)
  }

  _restoreEnvironment() {
    this.processOverlay.restore()
    this._restoreInstaller()
  }

  _restoreInstaller() {
    if (this.installerTouched) {
      this.installerRestoreFailed = this.installer.restore() === false
      this.installerTouched = this.installerRestoreFailed
    }
    this.installerOverlayApplied = false
  }

  _applyInstaller(effective) {
    if (!this.installer || effective.mode === 'follow') return
    this.installerTouched = true
    this.installerOverlayApplied = this.installer.apply(childOverlayForEffective(effective))
    if (this.installerOverlayApplied) this.installerRestoreFailed = false
  }

  async _safeRemoveLayer() {
    if (!this.disposeLayer) return
    const dispose = this.disposeLayer
    this.disposeLayer = null
    try {
      await dispose()
    } catch (error) {
      this.libraryDiagnostics = [diagnosticsWarning('proxyLibraryDiagnostic', `Restore failed: ${error?.message ?? error}`)]
    }
  }

  /**
   * Switch layers without waiting for graceful connection drain. DSH's
   * disposer restores the global dispatcher and environment synchronously;
   * its returned promise resolves after already-dispatched requests finish.
   * Keeping that promise in the background lets in-flight streams complete on
   * their original proxy while new requests immediately use the next layer.
   */
  _retireLayer() {
    if (!this.disposeLayer) return
    const dispose = this.disposeLayer
    this.disposeLayer = null
    let promise
    try {
      promise = Promise.resolve(dispose()).catch(error => {
        this.libraryDiagnostics.push(diagnosticsWarning('proxyLibraryDiagnostic', `Retire failed: ${error?.message ?? error}`))
      })
    } catch (error) {
      promise = Promise.resolve()
      this.libraryDiagnostics.push(diagnosticsWarning('proxyLibraryDiagnostic', `Retire failed: ${error?.message ?? error}`))
    }
    this.retiringLayers.add(promise)
    void promise.finally(() => { this.retiringLayers.delete(promise) })
  }

  async _drainRetiringLayers() {
    while (this.retiringLayers.size > 0) {
      await Promise.all([...this.retiringLayers])
    }
  }

  async _apply(config, options) {
    const signature = configSignature(config)
    if (this.initialized && signature === this.appliedSignature && !options.force) return this.state()
    return this._applyAttempt(config, options, true)
  }

  /**
   * One installation attempt. A failed runtime change is rolled back through
   * a separate, non-recursive attempt; the rollback never rolls back again.
   */
  async _applyAttempt(config, options, allowRollback) {
    const signature = configSignature(config)
    const previousConfig = this.currentConfig
    try {
      this._retireLayer()
      this.processOverlay.restore()
      this.libraryDiagnostics = []
      const effective = buildEffectiveConfig(config, this.baseline)

      if (config.mode !== 'follow') {
        const lookupRecord = config.mode === 'direct'
          ? {}
          : policyEnvironmentFor(config, effective)
        const disposeLayer = await this.processOverlay.aroundTransport(() => this.transport.installProxyFromEnvironment(
          envLookupOf(lookupRecord),
          message => {
            const text = sanitizeText(message)
            if (text !== '' && !this.libraryDiagnostics.some(item => item.message === text)) {
              this.libraryDiagnostics.push(diagnosticsWarning('proxyLibraryDiagnostic', text))
            }
          },
        ))
        this.disposeLayer = () => this.processOverlay.aroundTransport(disposeLayer)
        if (!this.processOverlay.apply(childOverlayForEffective(effective))) {
          throw new Error('Could not update the Host process proxy environment')
        }
      }

      // Observe edits made while transport setup was pending. No await between
      // releasing the old installer overlay and claiming the new one.
      this._restoreInstaller()
      this._applyInstaller(effective)

      this.currentConfig = config
      this.currentEffective = effective
      this.appliedSignature = signature
      this.initialized = true
      this.lastAppliedAt = new Date().toISOString()
      if (this.startupSignature === null && !options.runtimeChange) this.startupSignature = signature
      if (options.runtimeChange) {
        this.changedAtRuntime = this.startupSignature !== null && signature !== this.startupSignature
      }
      this._rebuildWarnings()
      return this.state()
    } catch (error) {
      await this._safeRemoveLayer()
      this._restoreEnvironment()
      let rolledBack = false
      if (previousConfig && allowRollback) {
        try {
          await this._applyAttempt(previousConfig, { runtimeChange: false, force: true }, false)
          rolledBack = true
        } catch {
          await this._safeRemoveLayer()
          this._restoreEnvironment()
        }
      }
      if (rolledBack) {
        this.warnings.push(diagnosticsWarning('applyFailedRolledBack', error?.message ?? String(error)))
      } else {
        this.currentConfig = null
        this.currentEffective = null
        this.appliedSignature = null
        this.initialized = false
        this.installerOverlayApplied = false
        this.warnings = [diagnosticsWarning('applyFailed', error?.message ?? String(error))]
      }
      throw error
    }
  }

  _rebuildWarnings() {
    const warnings = [...this.libraryDiagnostics]
    if (this.currentConfig?.mode !== 'follow' && this.installer && !this.installerOverlayApplied) {
      warnings.push(diagnosticsWarning('installerOverlayUnavailable'))
    }
    if (this.installerRestoreFailed) warnings.push(diagnosticsWarning('installerRestoreFailed'))
    if (this.currentConfig?.mode === 'manual' && this.currentEffective) {
      const launchHttp = this.baseline.env.http_proxy || this.baseline.env.HTTP_PROXY
      const launchHttps = this.baseline.env.https_proxy || this.baseline.env.HTTPS_PROXY
      const launchAll = this.baseline.env.all_proxy || this.baseline.env.ALL_PROXY
      if ((launchHttp || launchHttps || launchAll)
        && (launchHttp !== this.currentEffective.httpProxy || launchHttps !== this.currentEffective.httpsProxy)) {
        warnings.push(diagnosticsWarning('launchProxyMayOverrideChildren'))
      }
    }
    this.warnings = warnings
  }

  /** Human-readable redacted baseline for state/detail views. */
  describeBaseline() {
    return {
      httpProxy: redactProxyUrl(this.baseline.policy.httpProxy),
      httpsProxy: redactProxyUrl(this.baseline.policy.httpsProxy),
      noProxy: describeBypass(this.baseline.policy.noProxy),
      hasLaunchProxy: Boolean(
        this.baseline.policy.httpProxy || this.baseline.policy.httpsProxy
        || this.baseline.env.http_proxy || this.baseline.env.HTTP_PROXY
        || this.baseline.env.https_proxy || this.baseline.env.HTTPS_PROXY
        || this.baseline.env.all_proxy || this.baseline.env.ALL_PROXY,
      ),
    }
  }

  state() {
    const config = this.currentConfig ? { ...this.currentConfig } : { ...CONFIG_DEFAULTS }
    const effective = this.currentEffective
      ? describeEffective(this.currentEffective)
      : describeEffective(buildEffectiveConfig(config, this.baseline))
    const warnings = this.warnings.map(item => ({ ...item }))
    const installerOverlayApplied = this.installerOverlayApplied && this.installer.canWrite()
    if (this.installerOverlayApplied && !installerOverlayApplied) warnings.push(diagnosticsWarning('installerOverlayUnavailable'))
    if (!this.processOverlay.intact()) warnings.push(diagnosticsWarning('processEnvConflict'))
    return {
      config,
      effective,
      runtime: {
        initialized: this.initialized,
        mode: this.currentConfig?.mode ?? null,
        proxyLayerInstalled: this.disposeLayer !== null,
        installerDetected: this.installer !== null,
        installerOverlayApplied,
        changedAtRuntime: this.changedAtRuntime,
        restartRecommended: this.changedAtRuntime && this.currentConfig?.mode !== 'follow',
        lastAppliedAt: this.lastAppliedAt,
      },
      baseline: this.describeBaseline(),
      warnings,
    }
  }

  /** Diagnostic row for the installer overlay, without mutating the environment. */
  installerPreviewCheck(config) {
    if (config.mode === 'follow') {
      return { id: 'installer', status: 'skip', code: 'followMode' }
    }
    if (!this.installer) {
      return { id: 'installer', status: 'skip', code: 'noPackageManager' }
    }
    if (!this.installer.canWrite()) {
      return { id: 'installer', status: 'warn', code: 'installerOverlayUnavailable' }
    }
    if (this.initialized && this.appliedSignature === configSignature(config)) {
      return this.installerOverlayApplied
        ? { id: 'installer', status: 'pass', code: 'synchronized' }
        : { id: 'installer', status: 'warn', code: 'installerOverlayUnavailable' }
    }
    return {
      id: 'installer',
      status: 'pass',
      code: 'willSyncOnSave',
    }
  }

  /** Re-apply the overlay after a late-mounted plugin manager becomes available. */
  refreshInstallerEnvironment() {
    return this.enqueue(() => {
      if (!this.installer || !this.initialized || !this.currentConfig || !this.currentEffective) return this.state()
      if (this.currentConfig.mode === 'follow') return this.state()
      this._applyInstaller(this.currentEffective)
      this._rebuildWarnings()
      return this.state()
    })
  }

  async _dispose() {
    // DSH's disposer restores the global dispatcher and environment
    // synchronously, then drains streams in the background. Do not hold up
    // plugin unload or disable actions on a long model stream.
    this._retireLayer()
    this._restoreEnvironment()
    this.currentConfig = null
    this.currentEffective = null
    this.appliedSignature = null
    this.startupSignature = null
    this.initialized = false
    this.changedAtRuntime = false
    this.installerOverlayApplied = false
    this.lastAppliedAt = null
  }

  /** Restore the launcher policy and original environment. */
  dispose() {
    return this.enqueue(() => this._dispose())
  }
}
