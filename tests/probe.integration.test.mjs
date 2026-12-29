import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { normalizeConfig, applyEnvOverlay, envLookupOf, PROXY_ENV_KEYS, snapshotProxyEnv } from '../src/core/config.js'
import { captureBaseline, ProxyController } from '../src/core/proxy-controller.js'
import { runDiagnostics } from '../src/core/diagnostics.js'
import { probeProxyEndpoint, probeHttpTarget } from '../src/host/probes.js'
import { collectTargets } from '../src/host/targets.js'
import { loadInstalledPackage } from './runtime-helper.mjs'

const transport = await loadInstalledPackage('@deepseek-ai/dsh-http-proxy')
const adapters = { probeProxyEndpoint, probeHttpTarget, createDispatcher: transport.createRouteDispatcher }

test('follow uses resolved routes without reintroducing a rejected HTTPS proxy via HTTP fallback', async t => {
  const previous = snapshotProxyEnv(process.env)
  for (const key of PROXY_ENV_KEYS) delete process.env[key]
  t.after(() => applyEnvOverlay(process.env, previous))
  const env = { HTTP_PROXY: 'http://127.0.0.1:8111', HTTPS_PROXY: 'socks5://127.0.0.1:8112', NO_PROXY: '.invalid,dsh-proxy-0' }
  Object.assign(process.env, env)
  const dispose = await transport.installProxyFromEnvironment(envLookupOf(env), () => {})
  try {
    const baseline = captureBaseline({ transport, processEnv: process.env })
    assert.equal(baseline.policy.httpProxy, env.HTTP_PROXY)
    assert.equal(baseline.policy.httpsProxy, null)
    const checked = []
    const result = await runDiagnostics({ config: normalizeConfig({ mode: 'follow' }).config, baseline, adapters: {
      getTargets: () => ['https', 'http'].map(id => ({ id, url: `${id}://example.test/` })),
      probeProxyEndpoint() {},
      createDispatcher: lookup => ({ lookup, close() {} }),
      probeHttpTarget({ dispatcher, url }) {
        checked.push([new URL(url), dispatcher.lookup])
        return { statusCode: 200 }
      },
    } })
    assert.deepEqual(result.checks.map(item => item.id), ['local-proxy', 'https', 'http'])
    assert.equal(checked.length, 2)
    for (const [url, lookup] of checked) {
      const expected = transport.proxyRouteFor(url).proxy
      const stop = await transport.installProxyFromEnvironment(lookup, assert.fail)
      try { assert.equal(transport.proxyRouteFor(url).proxy, expected, url.href) } finally { await stop() }
    }
  } finally { await dispose() }
})

test('a loopback proxy sees no launch credentials or target query during diagnostics', async t => {
  const seen = []
  const server = http.createServer((req, res) => {
    seen.push({ path: req.url, auth: req.headers['proxy-authorization'] })
    res.writeHead(200, { connection: 'close' }).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  })
  const proxy = `http://user:DEMO@127.0.0.1:${server.address().port}/private?key=DEMO#hidden`
  const baseline = { env: { HTTP_PROXY: proxy }, policy: { httpProxy: proxy, httpsProxy: proxy, noProxy: '' } }
  const state = new ProxyController({ transport, baseline, processEnv: {} }).state()
  const result = await runDiagnostics({ config: normalizeConfig({ mode: 'follow' }).config, baseline, adapters: {
    ...adapters, getTargets: () => [{ id: 'fixture', url: 'http://test.invalid/models?token=DEMO#hidden' }],
  } })
  assert.equal(result.ok, true)
  assert.equal(result.checks.find(c => c.id === 'proxy-privacy').code, 'proxyDetailsOmitted')
  assert.deepEqual(seen, [{ path: 'http://test.invalid/models', auth: undefined }])
  assert.doesNotMatch(JSON.stringify([state, result]), /DEMO|private|hidden/)
})

test('npm checks follow the installed DSH registry plan', async () => {
  const { registryPlan } = await loadInstalledPackage('@deepseek-ai/dsh-plugin-manager/registry')
  for (const registry of [null, 'https://preferred.invalid/']) {
    const info = { registry, resolved: 'https://pnpm.invalid/', fallbackRegistries: ['https://fallback.invalid/'] }
    const [first] = registryPlan(undefined, info)
    const targets = await collectTargets({ get: key => key === 'pluginManager' ? { registries: () => info } : null }, {})
    assert.equal(targets.find(target => target.id === 'npm-registry').url, first ?? info.resolved)
  }
})

for (const cancel of [false, true]) {
  test(`hanging HTTPS tunnel is closed on ${cancel ? 'cancel' : 'timeout'}`, { timeout: 5000 }, async t => {
    const ac = new AbortController()
    const server = http.createServer()
    const sockets = new Set()
    let connected = false
    let disconnected = false
    server.on('connect', (_, socket) => {
      connected = true
      sockets.add(socket)
      socket.on('error', () => {})
      socket.on('end', () => { disconnected = true; socket.destroy() })
      socket.resume()
      if (cancel) ac.abort()
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => {
      for (const socket of sockets) socket.destroy()
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
    })
    const config = normalizeConfig({ mode: 'manual', port: server.address().port, timeoutMs: cancel ? 8000 : 1000 }).config
    const result = await runDiagnostics({ config, signal: ac.signal, adapters: {
      ...adapters, getTargets: () => [{ id: 'fixture', url: 'https://fixture.invalid/' }],
    } })
    assert.equal(connected, true)
    assert.equal(result.ok, false)
    assert.equal(result.cancelled, cancel)
    assert.equal(result.checks.at(-1).code, cancel ? 'aborted' : 'timeout')
    assert.ok(result.durationMs < (cancel ? 1500 : 2200))
    for (let i = 0; !disconnected && i < 50; i++) await new Promise(resolve => setTimeout(resolve, 10))
    assert.ok(disconnected, 'diagnostic dispatcher should close the socket itself')
  })
}

test('slow optional services retain the public checks and give a discovery warning', async () => {
  const ctx = { get: key => key === 'pluginManager' ? { registries: () => new Promise(() => {}) } : null }
  const result = await runDiagnostics({ config: normalizeConfig({ mode: 'direct' }).config, adapters: {
    getTargets: (signal, onTimeout) => collectTargets(ctx, {}, { signal, onTimeout, timeoutMs: 40 }),
    createDispatcher: () => ({ close() {} }), probeHttpTarget: () => ({ statusCode: 200 }),
  } })
  assert.equal(result.incomplete, false)
  assert.equal(result.checks.find(c => c.id === 'discovery').code, 'discoveryTimeout')
  assert.deepEqual(result.checks.filter(c => c.status === 'pass').map(c => c.id), ['deepseek', 'community-market', 'npm-registry', 'github'])
})
