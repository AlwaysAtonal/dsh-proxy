import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeConfig, buildEffectiveConfig } from '../src/core/config.js'
import {
  classifyProbeError,
  runDiagnostics,
  sanitizeDiagnosticMessage,
} from '../src/core/diagnostics.js'

function baseline(env = {}, policy = {}) {
  return {
    env,
    policy: {
      httpProxy: policy.httpProxy ?? null,
      httpsProxy: policy.httpsProxy ?? null,
      noProxy: policy.noProxy ?? '',
    },
  }
}

function normalized(input) {
  const result = normalizeConfig(input)
  assert.equal(result.ok, true)
  return result.config
}

test('classifies transport errors without leaking URL credentials', () => {
  assert.equal(classifyProbeError(new Error('Proxy response (407) !== 200 when HTTP Tunneling')).code, 'proxyAuthRequired')
  assert.equal(classifyProbeError(Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' })).code, 'timeout')
  assert.equal(classifyProbeError(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' })).code, 'dnsFailed')
  assert.equal(classifyProbeError(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })).code, 'connectionRefused')
  assert.equal(classifyProbeError(Object.assign(new Error('socket'), { code: 'UND_ERR_SOCKET' })).code, 'connectionReset')
  assert.equal(classifyProbeError(Object.assign(new Error('self-signed'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' })).code, 'certificate')
  assert.equal(classifyProbeError(Object.assign(new Error('cancelled'), { name: 'AbortError' })).code, 'aborted')
  const wrapped = new Error('fetch failed', { cause: Object.assign(new Error('dial ETIMEDOUT'), { code: 'ETIMEDOUT' }) })
  assert.equal(classifyProbeError(wrapped).code, 'timeout')
  assert.equal(sanitizeDiagnosticMessage('proxy http://alice:secret@localhost:7890 failed\nnext'), 'proxy http://***@localhost:7890 failed next')
})

test('manual candidate probes local proxy and all targets with the candidate policy', async () => {
  const config = normalized({
    mode: 'manual', port: 7890,
    httpProxy: 'http://127.0.0.1:7890', httpsProxy: 'https://127.0.0.1:7891',
    timeoutMs: 1500,
  })
  const calls = { local: [], dispatcherLookups: [], targets: [], closed: 0 }
  const result = await runDiagnostics({
    config,
    baseline: baseline(),
    adapters: {
      async probeProxyEndpoint(input) {
        calls.local.push(input)
        if (input.url === 'https://127.0.0.1:7891') throw Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })
      },
      async createDispatcher(lookup) {
        calls.dispatcherLookups.push(lookup)
        return {
          async request(input) {
            calls.targets.push(input)
            assert.equal(input.method, 'HEAD')
            return { statusCode: input.path.includes('/down') ? 503 : 200 }
          },
          async close() { calls.closed++ },
        }
      },
      async probeHttpTarget(input) {
        const response = await input.dispatcher.request({
          origin: new URL(input.url).origin,
          path: new URL(input.url).pathname,
          method: 'HEAD',
        })
        return { statusCode: response.statusCode }
      },
      async getTargets() {
        return [
          { id: 'ok-target', labelKey: 'diag.targets.deepseek', url: 'https://api.example.test/models' },
          { id: 'down-target', labelKey: 'diag.targets.github', url: 'https://github.example.test/down' },
        ]
      },
    },
  })

  assert.equal(calls.local.length, 2)
  assert.deepEqual(calls.local.map(item => item.url).sort(), ['http://127.0.0.1:7890', 'https://127.0.0.1:7891'])
  const lookup = calls.dispatcherLookups[0]
  assert.equal(lookup.get('HTTPS_PROXY').value, 'https://127.0.0.1:7891')
  assert.equal(lookup.get('HTTP_PROXY').value, 'http://127.0.0.1:7890')
  assert.match(lookup.get('NO_PROXY').value, /localhost/)
  assert.equal(result.ok, false)
  assert.equal(result.checks[0].id, 'local-proxy')
  assert.equal(result.checks[0].status, 'fail')
  assert.equal(result.checks[0].code, 'connectionRefused')
  assert.equal(result.checks[1].status, 'pass')
  assert.equal(result.checks[1].statusCode, 200)
  assert.equal(result.checks[2].status, 'fail')
  assert.equal(result.checks[2].code, 'httpError')
  assert.equal(result.checks[2].statusCode, 503)
  assert.equal(calls.closed, 1)
})

test('direct skips local proxy and creates a direct dispatcher; follow uses baseline env', async () => {
  const directEnv = []
  const direct = await runDiagnostics({
    config: normalized({ mode: 'direct' }),
    baseline: baseline({ HTTPS_PROXY: 'http://127.0.0.1:8101' }, { httpsProxy: 'http://127.0.0.1:8101' }),
    adapters: {
      async probeProxyEndpoint() { assert.fail('direct must not probe a proxy') },
      async createDispatcher(lookup) { directEnv.push(lookup); return { async close() {} } },
      async probeHttpTarget() { return { statusCode: 200 } },
      async getTargets() { return [{ id: 't', url: 'https://example.test/' }] },
    },
  })
  assert.equal(direct.ok, true)
  assert.equal(direct.checks[0].status, 'skip')
  assert.equal(direct.checks[0].code, 'directMode')
  assert.equal(directEnv[0].get('HTTPS_PROXY'), undefined)

  const followEnv = []
  const follow = await runDiagnostics({
    config: normalized({ mode: 'follow' }),
    baseline: baseline({ HTTPS_PROXY: 'http://127.0.0.1:8101' }, { httpsProxy: 'http://127.0.0.1:8101' }),
    adapters: {
      async probeProxyEndpoint({ url }) { assert.equal(url, 'http://127.0.0.1:8101') },
      async createDispatcher(lookup) { followEnv.push(lookup); return { async close() {} } },
      async probeHttpTarget() { return { statusCode: 204 } },
      async getTargets() { return [{ id: 't', url: 'https://example.test/' }] },
    },
  })
  assert.equal(follow.ok, true)
  assert.equal(follow.checks[0].status, 'pass')
  assert.equal(followEnv[0].get('HTTPS_PROXY').value, 'http://127.0.0.1:8101')

  const noProxy = await runDiagnostics({
    config: normalized({ mode: 'follow' }),
    baseline: baseline(),
    adapters: {
      async probeProxyEndpoint() { assert.fail('no proxy to probe') },
      async createDispatcher() { return { async close() {} } },
      async getTargets() { return [] },
    },
  })
  assert.equal(noProxy.checks[0].status, 'skip')
  assert.equal(noProxy.checks[0].code, 'noProxyConfigured')
})

test('dispatcher setup errors become failed target rows and dispatchers always close', async () => {
  const result = await runDiagnostics({
    config: normalized({ mode: 'manual' }),
    baseline: baseline(),
    adapters: {
      async probeProxyEndpoint() {},
      async createDispatcher() { throw new Error('cannot create') },
      async getTargets() { return [{ id: 't', labelKey: 'x', url: 'https://example.test/' }] },
    },
  })
  assert.equal(result.ok, false)
  assert.equal(result.checks[1].status, 'fail')
  assert.equal(result.checks[1].code, 'dispatcherUnavailable')
})

test('unsupported target URLs and unsafe targets are skipped cleanly', async () => {
  let closed = 0
  const result = await runDiagnostics({
    config: normalized({ mode: 'direct' }),
    baseline: baseline(),
    adapters: {
      async createDispatcher() { return { async close() { closed++ } } },
      async probeProxyEndpoint() { assert.fail() },
      async getTargets() {
        return [
          { id: 'bad-scheme', url: 'ftp://example.test/' },
          { id: 'credentials', url: 'https://user:pass@example.test/' },
          { id: 'bad-url', url: 'not a url' },
        ]
      },
    },
  })
  assert.equal(result.ok, false)
  assert.equal(result.incomplete, true)
  assert.equal(result.checks.at(-1).code, 'noTargets')
  assert.equal(closed, 0)
})

test('target discovery is bounded by the probe timeout and stops on cancellation', async () => {
  const never = new Promise(() => {})
  const makeAdapters = () => ({
    async probeProxyEndpoint() { assert.fail() },
    async createDispatcher() { return { async close() {} } },
    getTargets() { return never },
  })
  const begin = Date.now()
  const result = await runDiagnostics({
    config: normalized({ mode: 'direct', timeoutMs: 1000 }),
    baseline: baseline(),
    adapters: makeAdapters(),
  })
  const elapsed = Date.now() - begin
  assert.equal(result.ok, false)
  assert.equal(result.incomplete, true)
  assert.equal(result.checks.at(-1).code, 'discoveryTimeout')
  assert.ok(elapsed >= 900 && elapsed < 2400, `discovery waited ${elapsed}ms`)

  const controller = new AbortController()
  controller.abort()
  const cancelledStart = Date.now()
  const cancelled = await runDiagnostics({
    config: normalized({ mode: 'direct', timeoutMs: 5000 }),
    baseline: baseline(),
    signal: controller.signal,
    adapters: makeAdapters(),
  })
  assert.equal(cancelled.checks.length, 1)
  assert.equal(cancelled.cancelled, true)
  assert.equal(cancelled.ok, false)
  assert.ok(Date.now() - cancelledStart < 500)
})

test('fallback targets are still tested and discovery trouble stays visible', async () => {
  const result = await runDiagnostics({
    config: normalized({ mode: 'direct' }), baseline: baseline(),
    adapters: {
      getTargets() { throw new Error('service unavailable') },
      fallbackTargets: () => [{ id: 'fallback', url: 'https://target.invalid/' }],
      createDispatcher: () => ({ close() {} }),
      probeHttpTarget: () => ({ statusCode: 200 }),
    },
  })
  assert.equal(result.incomplete, false)
  assert.deepEqual(result.checks.map(c => c.code), ['directMode', 'discoveryFailed', 'ok'])
})

test('a stalled dispatcher cannot swallow cancellation or erase completed rows', async () => {
  const cancel = new AbortController()
  let destroyed = 0
  const result = await runDiagnostics({
    config: normalized({ mode: 'direct' }), baseline: baseline(), signal: cancel.signal,
    adapters: {
      getTargets: () => ['ready', 'waiting'].map(id => ({ id, url: `https://${id}.invalid/` })),
      createDispatcher: () => ({ destroy() { destroyed++; return new Promise(() => {}) } }),
      probeHttpTarget({ url }) {
        if (url.includes('ready')) return { statusCode: 200 }
        setImmediate(() => cancel.abort())
        return new Promise(() => {})
      },
    },
  })
  assert.equal(destroyed, 1)
  assert.equal(result.cancelled, true)
  assert.deepEqual(result.checks.map(c => c.code), ['directMode', 'ok', 'aborted'])
})
