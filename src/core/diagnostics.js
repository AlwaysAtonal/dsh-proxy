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
} from './config.js'

/** Remove URL userinfo and control characters from an error detail. */
export function sanitizeDiagnosticMessage(value) {
  return String(value ?? '')
    .replace(/([a-z][a-z\d+.-]*:\/\/)[^\s/@]+@/gi, '$1***@')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 320)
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
    return url
  } catch {
    return null
  }
}

async function loadTargets(adapters, timeoutMs, signal) {
  if (typeof adapters.getTargets !== 'function') return []
  return await new Promise(resolve => {
    let settled = false
    let timer
    const finish = value => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve(Array.isArray(value) ? value : [])
    }
    const onAbort = () => finish([])
    if (signal?.aborted) {
      finish([])
      return
    }
    timer = setTimeout(() => finish([]), Math.max(1, Math.min(timeoutMs, 2500)))
    signal?.addEventListener('abort', onAbort, { once: true })
    Promise.resolve()
      .then(() => adapters.getTargets(signal))
      .then(value => finish(value), () => finish([]))
  })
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
        await adapters.probeProxyEndpoint({ url, timeoutMs, signal })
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
  const targets = await loadTargets(adapters, timeoutMs, signal)
  const probeTargets = targets
    .map(item => ({ ...item, parsedUrl: targetUrlToProbe(item.url) }))
    .filter(item => item.parsedUrl !== null)

  const targetChecksPromise = (async () => {
    let dispatcher
    try {
      const envRecord = config.mode === 'follow'
        ? baseline?.env ?? {}
        : policyEnvironmentFor(config, effective)
      dispatcher = await adapters.createDispatcher(envLookupOf(envRecord), { allowH2: false })
    } catch (error) {
      const classified = classifyProbeError(error)
      return probeTargets.map(item => ({
        id: item.id,
        kind: item.kind ?? item.id,
        labelKey: item.labelKey,
        target: safeTargetLabel(item.url),
        status: 'fail',
        code: 'dispatcherUnavailable',
        message: classified.message,
        latencyMs: null,
      }))
    }
    try {
      return await Promise.all(probeTargets.map(async item => {
        const begin = performance.now()
        try {
          const response = await adapters.probeHttpTarget({
            dispatcher,
            url: item.parsedUrl.href,
            timeoutMs,
            signal,
          })
          const statusCode = response?.statusCode
          const latencyMs = Math.round(performance.now() - begin)
          const failed = !Number.isInteger(statusCode) || statusCode >= 500
          return {
            id: item.id,
            kind: item.kind ?? item.id,
            labelKey: item.labelKey,
            target: safeTargetLabel(item.url),
            status: failed ? 'fail' : 'pass',
            code: failed ? 'httpError' : 'ok',
            statusCode: statusCode ?? null,
            latencyMs,
          }
        } catch (error) {
          const classified = classifyProbeError(error)
          return {
            id: item.id,
            kind: item.kind ?? item.id,
            labelKey: item.labelKey,
            target: safeTargetLabel(item.url),
            status: 'fail',
            code: classified.code,
            ...(classified.message ? { message: classified.message } : {}),
            latencyMs: Math.round(performance.now() - begin),
          }
        }
      }))
    } finally {
      try {
        await dispatcher.close()
      } catch {
        // A failed close must not turn a completed probe into an uncaught failure.
      }
    }
  })()

  const [localCheck, targetChecks] = await Promise.all([localCheckPromise, targetChecksPromise])
  const checks = [localCheck, ...targetChecks]
  return {
    ok: checks.every(check => check.status !== 'fail'),
    testedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    candidateMode: config.mode,
    effective: describeEffective(effective),
    checks,
  }
}
