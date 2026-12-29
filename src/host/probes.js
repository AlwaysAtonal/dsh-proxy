/**
 * Bounded network probes used by the diagnostics API. These functions never
 * follow redirects, send credentials, or read response bodies beyond draining
 * the HEAD response.
 */

import net from 'node:net'
import tls from 'node:tls'

function createDeadline(timeoutMs, parentSignal) {
  const controller = new AbortController()
  const onParentAbort = () => {
    controller.abort(parentSignal?.reason ?? new DOMException('Aborted', 'AbortError'))
  }
  if (parentSignal?.aborted) onParentAbort()
  else parentSignal?.addEventListener('abort', onParentAbort, { once: true })
  const timer = setTimeout(() => {
    const error = new Error('Probe timed out')
    error.code = 'ETIMEDOUT'
    controller.abort(error)
  }, timeoutMs)
  timer.unref?.()
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer)
      parentSignal?.removeEventListener('abort', onParentAbort)
    },
  }
}

function waitForSocket(socket, event, signal) {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = error => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      socket.off(event, onReady)
      socket.off('error', onError)
      if (error) reject(error)
      else resolve()
    }
    const onReady = () => finish()
    const onError = error => finish(error)
    const onAbort = () => {
      const reason = signal.reason instanceof Error ? signal.reason : new Error('Probe aborted')
      finish(reason)
    }
    socket.once(event, onReady)
    socket.once('error', onError)
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Verify that a local HTTP(S) proxy accepts a TCP connection, plus TLS when the
 * proxy itself is HTTPS. No HTTP request is sent to the proxy by this check.
 */
export async function probeProxyEndpoint({ url, timeoutMs, signal }) {
  let target
  try {
    target = new URL(url)
  } catch {
    throw new Error('Invalid proxy endpoint')
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new Error('Unsupported proxy endpoint protocol')
  }
  const host = target.hostname.replace(/^\[|\]$/g, '')
  const port = target.port === '' ? (target.protocol === 'https:' ? 443 : 80) : Number(target.port)
  const deadline = createDeadline(timeoutMs, signal)
  let socket
  try {
    if (target.protocol === 'https:') {
      socket = tls.connect({
        host,
        port,
        ...(net.isIP(host) === 0 ? { servername: host } : {}),
        rejectUnauthorized: true,
      })
      await waitForSocket(socket, 'secureConnect', deadline.signal)
    } else {
      socket = net.connect({ host, port })
      await waitForSocket(socket, 'connect', deadline.signal)
    }
  } finally {
    deadline.dispose()
    socket?.destroy()
  }
}

async function drainBodyWithSignal(body, signal) {
  if (!body) return
  const drain = typeof body.dump === 'function'
    ? Promise.resolve(body.dump())
    : typeof body.cancel === 'function'
      ? Promise.resolve(body.cancel())
      : Promise.resolve()
  if (!signal.aborted) {
    await new Promise((resolve, reject) => {
      const onAbort = () => reject(signal.reason instanceof Error ? signal.reason : new Error('Probe aborted'))
      signal.addEventListener('abort', onAbort, { once: true })
      drain.then(
        () => {
          signal.removeEventListener('abort', onAbort)
          resolve()
        },
        error => {
          signal.removeEventListener('abort', onAbort)
          reject(error)
        },
      )
    })
  } else {
    await drain.catch(() => {})
  }
}

/**
 * Send one HEAD request through an already-built undici Dispatcher. Any HTTP
 * status proves the target was reached; the Core grades 5xx as unhealthy.
 */
export async function probeHttpTarget({ dispatcher, url, timeoutMs, signal }) {
  const target = new URL(url)
  if (target.username || target.password) throw new Error('Probe target must not include credentials')
  const deadline = createDeadline(timeoutMs, signal)
  try {
    const response = await dispatcher.request({
      origin: target.origin,
      path: target.pathname || '/',
      method: 'HEAD',
      headers: {
        'user-agent': 'dsh-proxy-diagnostics/1.0',
        accept: '*/*',
      },
      signal: deadline.signal,
    })
    await drainBodyWithSignal(response.body, deadline.signal)
    return { statusCode: response.statusCode ?? null }
  } finally {
    deadline.dispose()
  }
}
