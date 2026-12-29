/**
 * Candidate-config connection diagnostics.
 *
 * Targets are probed with a disposable dispatcher derived from the candidate
 * policy; the running process-wide proxy is never switched for a test.
 */

import {
  buildEffectiveConfig,
  describeEffective,
  envLookupOf,
  policyEnvironmentFor,
  proxyEndpointsOf,
  safeTargetLabel,
  sanitizeText,
} from './config.js'

/** Remove URL userinfo and control characters from an error detail. */
export function sanitizeDiagnosticMessage(value) {
  return sanitizeText(value)
}

/** Classify transport errors into stable, translatable codes. */
export function classifyProbeError(error) {
  const codes = []
  const names = []
  const messages = []
  let current = error
  const visited = new Set()
  for (let depth = 0; depth < 6 && current !== null && typeof current === 'object' && !visited.has(current); depth++) {
    visited.add(current)
    if (typeof current.code === 'string') codes.push(current.code)
    if (typeof current.name === 'string') names.push(current.name)
    if (typeof current.message === 'string') messages.push(current.message)
    current = current.cause
  }
  const codeText = codes.join(' ').toUpperCase()
  const nameText = names.join(' ').toLowerCase()
  const message = sanitizeDiagnosticMessage(messages.join(' '))
  const messageText = message.toLowerCase()
  if (messageText.includes('proxy authentication required') || /\(407\)|status.?407/.test(messageText)) {
    return { code: 'proxyAuthRequired', message }
  }
  if (nameText.includes('timeout') || codeText.includes('ETIMEDOUT') || codeText.includes('UND_ERR_CONNECT_TIMEOUT')
    || messageText.includes('timed out') || messageText.includes('timeout')) {
    return { code: 'timeout', message }
  }
  if (codeText.includes('ENOTFOUND') || messageText.includes('enotfound')) {
    return { code: 'dnsFailed', message }
  }
  if (codeText.includes('ECONNREFUSED')) return { code: 'connectionRefused', message }
  if (codeText.includes('ECONNRESET') || codeText.includes('UND_ERR_SOCKET') || codeText.includes('EPIPE')) {
    return { code: 'connectionReset', message }
  }
  if (codeText.includes('ERR_TLS') || codeText.includes('ERR_SSL') || codeText.includes('CERT')
    || codeText.includes('UNABLE_TO_VERIFY') || codeText.includes('SELF_SIGNED')) {
    return { code: 'certificate', message }
  }
  if (nameText.includes('abort')) return { code: 'aborted', message }
  return { code: 'network', message }
}

function targetUrlToProbe(raw) {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username !== '' || url.password !== '') return null
    url.search = ''
    url.hash = ''
    return url
  } catch {
    return null
  }
}

// Some transports only observe abort after the proxy finishes CONNECT. Race
// against the deadline too, including setup and cleanup of the private pool.
async function bounded(timeoutMs, parent, run) {
  const controller = new AbortController()
  const signal = controller.signal
  const cancel = () => controller.abort(new DOMException('Cancelled', 'AbortError'))
  if (parent?.aborted) cancel()
  else parent?.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), timeoutMs)
  try {
    signal.throwIfAborted()
    const stop = new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    return await Promise.race([stop, run(signal)])
  } finally {
    clearTimeout(timer)
    parent?.removeEventListener('abort', cancel)
  }
}

async function loadTargets(adapters, timeoutMs, signal) {
  let warning
  const onTimeout = () => { warning = 'discoveryTimeout' }
  let targets
  try {
    targets = await bounded(Math.min(timeoutMs, 2500), signal, scoped => adapters.getTargets?.(scoped, onTimeout))
  } catch (error) {
    if (!signal?.aborted) {
      warning = error.name === 'TimeoutError' ? 'discoveryTimeout' : 'discoveryFailed'
      targets = adapters.fallbackTargets?.()
    }
  }
  return { targets: Array.isArray(targets) ? targets : [], warning }
}

function destroyDispatcher(dispatcher) {
  if (!dispatcher) return
  try {
    const closing = typeof dispatcher.destroy === 'function' ? dispatcher.destroy() : dispatcher.close()
    void Promise.resolve(closing).catch(() => {})
  } catch { /* preserve the original timeout or cancellation */ }
}

async function checkTargets(adapters, env, targets, timeoutMs, signal) {
  if (!targets.length) return []
  const started = performance.now()
  const results = new Map()
  const row = item => ({
    id: item.id, kind: item.kind ?? item.id, labelKey: item.labelKey,
    target: safeTargetLabel(item.url), latencyMs: Math.round(performance.now() - started),
  })
  try {
    await bounded(timeoutMs, signal, async scoped => {
      const dispatcher = await adapters.createDispatcher(envLookupOf(env), { allowH2: false })
      const destroy = () => destroyDispatcher(dispatcher)
      if (scoped.aborted) return destroy()
      scoped.addEventListener('abort', destroy, { once: true })
      try {
        await Promise.all(targets.map(async item => {
          try {
            const response = await adapters.probeHttpTarget({ dispatcher, url: item.parsedUrl.href, timeoutMs, signal: scoped })
            const statusCode = response?.statusCode ?? null
            const failed = !Number.isInteger(statusCode) || statusCode >= 500 || statusCode === 407
            const code = statusCode === 407 ? 'proxyAuthRequired' : failed ? 'httpError' : 'ok'
            if (!scoped.aborted) results.set(item, { ...row(item), status: failed ? 'fail' : 'pass', code, statusCode })
          } catch (error) {
            if (!scoped.aborted) results.set(item, { ...row(item), status: 'fail', ...classifyProbeError(error) })
          }
        }))
      } finally {
        if (!scoped.aborted) {
          try { await dispatcher.close() } catch { destroy() }
        }
        scoped.removeEventListener('abort', destroy)
      }
    })
  } catch (error) {
    const classified = classifyProbeError(error)
    const code = ['timeout', 'aborted'].includes(classified.code) ? classified.code : 'dispatcherUnavailable'
    for (const item of targets) {
      if (!results.has(item)) results.set(item, { ...row(item), status: 'fail', code, message: classified.message })
    }
  }
  return targets.map(item => results.get(item))
}

/**
 * Run local-proxy and target probes for a candidate configuration.
 *
 * @param {object} options
 * @param {object} options.config Normalized candidate configuration.
 * @param {{env: Record<string, string | undefined>, policy: {httpProxy: string|null, httpsProxy: string|null, noProxy: string}}} options.baseline Launch snapshot.
 * @param {{createDispatcher: Function, probeProxyEndpoint: Function, probeHttpTarget: Function, getTargets?: Function}} options.adapters
 * @param {AbortSignal} [options.signal]
 */
export async function runDiagnostics({ config, baseline, adapters, signal }) {
  const startedAt = Date.now()
  const effective = buildEffectiveConfig(config, baseline)
  const timeoutMs = config.timeoutMs
  const proxyUrls = proxyEndpointsOf(effective)

  const localCheckPromise = (async () => {
    if (proxyUrls.length === 0) {
      return {
        id: 'local-proxy',
        status: 'skip',
        code: effective.mode === 'direct' ? 'directMode' : 'noProxyConfigured',
        latencyMs: null,
      }
    }
    const results = await Promise.all(proxyUrls.map(async url => {
      const begin = performance.now()
      try {
        await bounded(timeoutMs, signal, scoped => adapters.probeProxyEndpoint({ url, timeoutMs, signal: scoped }))
        return { ok: true, latencyMs: Math.round(performance.now() - begin), target: safeTargetLabel(url) }
      } catch (error) {
        return { ok: false, latencyMs: Math.round(performance.now() - begin), ...classifyProbeError(error), target: safeTargetLabel(url) }
      }
    }))
    const firstFailure = results.find(item => !item.ok)
    return {
      id: 'local-proxy',
      status: results.every(item => item.ok) ? 'pass' : 'fail',
      code: results.every(item => item.ok) ? 'ok' : firstFailure?.code ?? 'network',
      latencyMs: Math.max(...results.map(item => item.latencyMs ?? 0)),
      ...(firstFailure?.message ? { message: firstFailure.message } : {}),
      targets: results.map(item => ({ target: item.target, status: item.ok ? 'pass' : 'fail', latencyMs: item.latencyMs })),
    }
  })()

  // Target discovery consults optional DSH services and may be slow or refuse
  // to settle. Bound it by the same request signal/timeout as the probes so a
  // cancelled diagnostic request cannot hang the Host route indefinitely.
  const { targets, warning } = await loadTargets(adapters, timeoutMs, signal)
  const probeTargets = targets
    .map(item => ({ ...item, parsedUrl: targetUrlToProbe(item.url) }))
    .filter(item => item.parsedUrl !== null)

  // Re-parsing the launcher's published env would re-enable the HTTP fallback
  // for a rejected HTTPS proxy. Use its resolved routes and never pass proxy
  // credentials, query strings or paths into the disposable dispatcher.
  const follow = config.mode === 'follow'
  const env = follow ? {
    HTTP_PROXY: safeTargetLabel(effective.httpProxy),
    HTTPS_PROXY: safeTargetLabel(effective.httpsProxy),
    NO_PROXY: effective.noProxy,
  } : policyEnvironmentFor(config, effective)
  const split = follow && env.HTTP_PROXY && !env.HTTPS_PROXY
  const direct = split ? probeTargets.filter(item => item.parsedUrl.protocol === 'https:') : []
  const routed = split ? probeTargets.filter(item => item.parsedUrl.protocol === 'http:') : probeTargets
  const targetsPromise = Promise.all([
    checkTargets(adapters, env, routed, timeoutMs, signal),
    checkTargets(adapters, {}, direct, timeoutMs, signal),
  ]).then(([regularRows, directRows]) => {
    if (!direct.length) return regularRows
    let i = 0, j = 0
    return probeTargets.map(item => item.parsedUrl.protocol === 'https:' ? directRows[j++] : regularRows[i++])
  })
  const [localCheck, targetChecks] = await Promise.all([
    localCheckPromise, targetsPromise,
  ])
  const cancelled = Boolean(signal?.aborted)
  const incomplete = !cancelled && !targetChecks.length
  const checks = [localCheck]
  if (follow && [effective.httpProxy, effective.httpsProxy].some(raw => {
    const url = raw && URL.parse(raw)
    return url && (url.username || url.password || url.search || url.hash || url.pathname !== '/')
  })) checks.push({
    id: 'proxy-privacy', labelKey: 'diag.targets.proxyPrivacy', status: 'warn', code: 'proxyDetailsOmitted',
  })
  if (warning || incomplete) checks.push({
    id: 'discovery', labelKey: 'diag.targets.discovery', status: 'warn', code: warning ?? 'noTargets',
  })
  checks.push(...targetChecks)
  return {
    ok: !cancelled && !incomplete && checks.every(check => check.status !== 'fail'),
    cancelled, incomplete,
    testedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    candidateMode: config.mode,
    effective: describeEffective(effective),
    checks,
  }
}
