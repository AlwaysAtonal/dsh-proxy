import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { normalizeConfig } from '../src/core/config.js'
import { runDiagnostics } from '../src/core/diagnostics.js'
import { probeProxyEndpoint, probeHttpTarget } from '../src/host/probes.js'
import { collectTargets } from '../src/host/targets.js'
import { loadInstalledPackage } from './runtime-helper.mjs'

const transport = await loadInstalledPackage('@deepseek-ai/dsh-http-proxy')
const adapters = { probeProxyEndpoint, probeHttpTarget, createDispatcher: transport.createRouteDispatcher }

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
