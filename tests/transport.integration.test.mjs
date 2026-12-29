import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { normalizeConfig, envLookupOf, PROXY_ENV_KEYS, snapshotProxyEnv, applyEnvOverlay } from '../src/core/config.js'
import { ProxyController, captureBaseline } from '../src/core/proxy-controller.js'
import { runDiagnostics } from '../src/core/diagnostics.js'
import { probeHttpTarget, probeProxyEndpoint } from '../src/host/probes.js'
import { loadInstalledPackage } from './runtime-helper.mjs'

function makeProxy(tag) {
  const seen = []
  const sockets = new Set()
  let pendingStream = null
  let streamResolve
  const streamStarted = new Promise(resolve => { streamResolve = resolve })

  const server = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`)
    if (req.url.endsWith('/stream')) {
      res.writeHead(200, { 'content-type': 'text/plain', connection: 'close' })
      res.write(`${tag}-start`)
      pendingStream = res
      streamResolve(tag)
      return
    }
    if (req.url.endsWith('/down')) {
      res.writeHead(503, { 'content-type': 'text/plain', connection: 'close' })
      res.end('down')
      return
    }
    res.writeHead(200, { 'content-type': 'text/plain', connection: 'close' })
    res.end(tag)
  })
  server.on('connection', socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  server.on('connect', (req, socket) => {
    seen.push(`CONNECT ${req.url}`)
    socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n')
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      resolve({
        url: `http://127.0.0.1:${port}`,
        port,
        seen,
        streamStarted,
        releaseStream() {
          if (pendingStream) {
            pendingStream.end('-end')
            pendingStream = null
          }
        },
        async close() {
          for (const socket of sockets) socket.destroy()
          await new Promise(resolve => server.close(resolve))
        },
      })
    })
  })
}

function manualConfig(proxy, extra = {}) {
  const parsed = normalizeConfig({
    mode: 'manual',
    scheme: 'http',
    host: '127.0.0.1',
    port: proxy.port,
    ...extra,
  })
  assert.equal(parsed.ok, true)
  return parsed.config
}

function clearProxyEnv(env) {
  for (const key of PROXY_ENV_KEYS) delete env[key]
}

test('real DSH transport: runtime switching, installer env, stream continuity and restore', async () => {
  assert.equal(process.versions.electron !== undefined, true, 'run with ELECTRON_RUN_AS_NODE=1 DSH_NODE_EXECUTABLE')
  const transport = await loadInstalledPackage('@deepseek-ai/dsh-http-proxy')
  const subprocess = await loadInstalledPackage('@deepseek-ai/dsh-subprocess')
  const originalEnv = snapshotProxyEnv(process.env)
  const proxyA = await makeProxy('A')
  const proxyB = await makeProxy('B')
  let launcherDispose = null
  let launcherDisposeEmpty = null
  let controller = null

  try {
    // Synthetic launch with an explicit proxy A, matching the launcher's
    // normalized environment so proxyEnvironmentForChild sees explicit values.
    clearProxyEnv(process.env)
    process.env.HTTP_PROXY = proxyA.url
    process.env.HTTPS_PROXY = proxyA.url
    launcherDispose = await transport.installProxyFromEnvironment(
      envLookupOf({ HTTP_PROXY: proxyA.url, HTTPS_PROXY: proxyA.url }),
      message => { throw new Error(message) },
    )

    const packageManager = { env: { PATH: '/synthetic/bin', EXISTING: 'yes' } }
    const baseline = captureBaseline({ processEnv: process.env, transport, packageManager })
    controller = new ProxyController({ transport, processEnv: process.env, baseline, packageManager })

    // Follow leaves the launcher policy, env, and package manager untouched.
    let state = await controller.apply(normalizeConfig({ mode: 'follow' }).config)
    assert.equal(state.effective.source, 'launch')
    assert.equal(transport.proxyRouteFor(new URL('http://proxy-test.invalid/')).proxy, proxyA.url)
    assert.equal(packageManager.env.HTTPS_PROXY, undefined)
    assert.equal(await (await fetch('http://proxy-test.invalid/follow')).text(), 'A')

    // Manual B must override Host fetch, process env, and installer children.
    state = await controller.apply(manualConfig(proxyB), { runtimeChange: true })
    assert.equal(state.effective.source, 'manual')
    assert.equal(state.config.port, proxyB.port)
    assert.equal(transport.proxyRouteFor(new URL('http://proxy-test.invalid/')).proxy, proxyB.url)
    assert.equal(process.env.HTTP_PROXY, proxyB.url)
    assert.equal(process.env.HTTPS_PROXY, proxyB.url)
    assert.equal(packageManager.env.HTTPS_PROXY, proxyB.url)
    assert.equal(packageManager.env.npm_config_https_proxy, proxyB.url)
    assert.equal(packageManager.env.npm_config_noproxy.includes('localhost'), true)
    assert.equal(packageManager.env.EXISTING, 'yes')
    const scrubbed = subprocess.scrubbedParentEnv()
    // DSH's general child helper intentionally preserves explicit launch-time
    // values, which this plugin reports as a warning.
    assert.equal(scrubbed.HTTPS_PROXY, proxyA.url)
    assert.ok(state.warnings.some(warning => warning.code === 'launchProxyMayOverrideChildren'))
    // The plugin manager merges packageManager.env after the scrubbed parent
    // environment, so npm/pnpm and Git receive the selected policy.
    const installerEnv = { ...scrubbed, ...packageManager.env }
    assert.equal(installerEnv.HTTPS_PROXY, proxyB.url)
    assert.equal(installerEnv.HTTP_PROXY, proxyB.url)
    assert.equal(installerEnv.npm_config_https_proxy, proxyB.url)
    assert.equal(installerEnv.npm_config_proxy, proxyB.url)
    assert.equal(await (await fetch('http://proxy-test.invalid/manual-b')).text(), 'B')

    // Hold a streaming response on B; switching to A must not block on the
    // old dispatcher's graceful close, and the old stream must finish intact.
    const streamResponse = await fetch('http://proxy-test.invalid/stream')
    await proxyB.streamStarted
    const switchStarted = Date.now()
    state = await controller.apply(manualConfig(proxyA), { runtimeChange: true })
    const switchElapsed = Date.now() - switchStarted
    assert.ok(switchElapsed < 2000, `switch blocked for ${switchElapsed}ms`)
    assert.equal(transport.proxyRouteFor(new URL('http://proxy-test.invalid/')).proxy, proxyA.url)
    assert.equal(await (await fetch('http://proxy-test.invalid/after-switch')).text(), 'A')
    assert.equal(controller.retiringLayers.size >= 1, true)
    proxyB.releaseStream()
    assert.equal(await streamResponse.text(), 'B-start-end')
    await controller._drainRetiringLayers()
    assert.equal(controller.retiringLayers.size, 0)

    // Separate HTTP/HTTPS overrides are installed independently.
    state = await controller.apply(manualConfig(proxyB, {
      httpProxy: proxyB.url,
      httpsProxy: proxyA.url,
    }), { runtimeChange: true })
    assert.equal(transport.proxyRouteFor(new URL('http://proxy-test.invalid/')).proxy, proxyB.url)
    assert.equal(transport.proxyRouteFor(new URL('https://proxy-test.invalid/')).proxy, proxyA.url)
    assert.equal(process.env.HTTP_PROXY, proxyB.url)
    assert.equal(process.env.HTTPS_PROXY, proxyA.url)
    assert.equal(packageManager.env.npm_config_proxy, proxyB.url)
    assert.equal(packageManager.env.npm_config_https_proxy, proxyA.url)
    assert.equal(await (await fetch('http://proxy-test.invalid/separate')).text(), 'B')

    // Force direct neutralizes global fetch, env, and installer variables.
    state = await controller.apply(normalizeConfig({ mode: 'direct' }).config, { runtimeChange: true })
    assert.equal(state.effective.mode, 'direct')
    assert.equal(transport.proxyRouteFor(new URL('https://proxy-test.invalid/')).proxied, false)
    assert.equal(process.env.HTTPS_PROXY, '')
    assert.equal(process.env.NO_PROXY, '*')
    assert.equal(packageManager.env.npm_config_noproxy, '*')
    assert.equal(packageManager.env.HTTPS_PROXY, '')
    assert.equal(packageManager.env.ALL_PROXY, '')
    assert.equal({ ...subprocess.scrubbedParentEnv(), ...packageManager.env }.HTTPS_PROXY, '')
    assert.equal(state.warnings.some(warning => warning.code === 'launchProxyMayOverrideChildren'), false)

    // Follow restores the original launch policy and original package env.
    state = await controller.apply(normalizeConfig({ mode: 'follow' }).config, { runtimeChange: true })
    assert.equal(state.effective.source, 'launch')
    assert.equal(transport.proxyRouteFor(new URL('http://proxy-test.invalid/')).proxy, proxyA.url)
    assert.equal(process.env.HTTP_PROXY, proxyA.url)
    assert.deepEqual(packageManager.env, { PATH: '/synthetic/bin', EXISTING: 'yes' })
    assert.equal(await (await fetch('http://proxy-test.invalid/back-to-follow')).text(), 'A')

    // Unloading our layer restores the launcher rather than clearing everything.
    await controller.apply(manualConfig(proxyB), { runtimeChange: true })
    await controller.dispose()
    controller = null
    assert.equal(transport.proxyRouteFor(new URL('http://proxy-test.invalid/')).proxy, proxyA.url)
    assert.deepEqual(packageManager.env, { PATH: '/synthetic/bin', EXISTING: 'yes' })
    assert.equal(await (await fetch('http://proxy-test.invalid/after-dispose')).text(), 'A')

    await launcherDispose()
    launcherDispose = null

    // Now exercise a launcher with no proxy at all: general child processes
    // should inherit the manual policy too, without a conflict warning.
    clearProxyEnv(process.env)
    launcherDisposeEmpty = await transport.installProxyFromEnvironment(envLookupOf({}), () => {})
    const pm2 = { env: { PATH: '/synthetic/bin' } }
    controller = new ProxyController({
      transport,
      processEnv: process.env,
      packageManager: pm2,
      baseline: captureBaseline({ processEnv: process.env, transport, packageManager: pm2 }),
    })
    state = await controller.apply(manualConfig(proxyB), { runtimeChange: true })
    assert.equal(state.warnings.some(warning => warning.code === 'launchProxyMayOverrideChildren'), false)
    assert.equal(transport.proxyRouteFor(new URL('http://proxy-test.invalid/')).proxy, proxyB.url)
    const childEnv = subprocess.scrubbedParentEnv()
    assert.equal(childEnv.HTTP_PROXY, proxyB.url)
    assert.equal(childEnv.HTTPS_PROXY, proxyB.url)
    assert.equal({ ...childEnv, ...pm2.env }.npm_config_https_proxy, proxyB.url)
    assert.equal(await (await fetch('http://proxy-test.invalid/no-launch')).text(), 'B')
    await controller.dispose()
    controller = null

    // Exercise the real disposable dispatcher and HEAD probe implementation.
    const probeDispatcher = await transport.createRouteDispatcher(
      envLookupOf({ HTTP_PROXY: proxyB.url, HTTPS_PROXY: proxyB.url, NO_PROXY: 'localhost,127.0.0.1,::1' }),
      { allowH2: false },
    )
    try {
      await probeProxyEndpoint({ url: proxyB.url, timeoutMs: 1000 })
      const okResponse = await probeHttpTarget({
        dispatcher: probeDispatcher,
        url: 'http://probe-target.invalid/health',
        timeoutMs: 1500,
      })
      const downResponse = await probeHttpTarget({
        dispatcher: probeDispatcher,
        url: 'http://probe-target.invalid/down',
        timeoutMs: 1500,
      })
      assert.equal(okResponse.statusCode, 200)
      assert.equal(downResponse.statusCode, 503)
      const diagnostic = await runDiagnostics({
        config: manualConfig(proxyB, { timeoutMs: 1500 }),
        baseline: { env: {}, policy: { httpProxy: null, httpsProxy: null, noProxy: '' } },
        adapters: {
          createDispatcher: (lookup, options) => transport.createRouteDispatcher(lookup, options),
          probeProxyEndpoint,
          probeHttpTarget,
          getTargets: async () => [
            { id: 'probe-ok', labelKey: 'diag.targets.deepseek', url: 'http://probe-target.invalid/health' },
            { id: 'probe-down', labelKey: 'diag.targets.github', url: 'http://probe-target.invalid/down' },
          ],
        },
      })
      assert.equal(diagnostic.ok, false)
      assert.equal(diagnostic.checks[0].status, 'pass')
      assert.equal(diagnostic.checks[1].status, 'pass')
      assert.equal(diagnostic.checks[2].status, 'fail')
      assert.equal(diagnostic.checks[2].code, 'httpError')
      assert.equal(proxyB.seen.includes('HEAD http://probe-target.invalid/health'), true)
    } finally {
      await probeDispatcher.close()
    }
  } finally {
    if (controller) await controller.dispose().catch(() => {})
    if (launcherDispose) await launcherDispose().catch(() => {})
    if (launcherDisposeEmpty) await launcherDisposeEmpty().catch(() => {})
    clearProxyEnv(process.env)
    applyEnvOverlay(process.env, originalEnv)
    proxyA.releaseStream()
    proxyB.releaseStream()
    await proxyA.close()
    await proxyB.close()
  }
})

test('real DSH transport: preserve externally edited fields across synchronous dispatcher writes', async () => {
  const transport = await loadInstalledPackage('@deepseek-ai/dsh-http-proxy')
  const original = snapshotProxyEnv(process.env)
  const launch = 'http://127.0.0.1:7900'
  const external = 'http://127.0.0.1:7902'
  let stopLauncher
  let controller
  try {
    clearProxyEnv(process.env)
    process.env.HTTPS_PROXY = launch
    stopLauncher = await transport.installProxyFromEnvironment(envLookupOf({ HTTPS_PROXY: launch }), assert.fail)
    controller = new ProxyController({ transport })
    const target = new URL('https://fixture.invalid/')
    await controller.apply({ mode: 'manual', port: 7901 })
    process.env.HTTPS_PROXY = external
    delete process.env.NO_PROXY
    const direct = await controller.apply({ mode: 'direct' })
    assert.ok(direct.warnings.some(item => item.code === 'processEnvConflict'))
    assert.equal(transport.proxyRouteFor(target).proxied, false)
    assert.equal(process.env.HTTPS_PROXY, external)
    assert.equal(process.env.NO_PROXY, undefined)
    assert.equal(process.env.HTTP_PROXY, '')

    await controller.apply({ mode: 'manual', port: 7903 })
    assert.equal(transport.proxyRouteFor(target).proxy, 'http://127.0.0.1:7903')
    assert.equal(process.env.HTTPS_PROXY, external)
    assert.equal(process.env.HTTP_PROXY, 'http://127.0.0.1:7903')
    process.env.HTTPS_PROXY = 'http://127.0.0.1:7904'
    await controller.dispose()
    controller = null
    assert.equal(transport.proxyRouteFor(target).proxy, launch)
    assert.equal(process.env.HTTPS_PROXY, 'http://127.0.0.1:7904')
    assert.equal(process.env.NO_PROXY, undefined)
    assert.equal(process.env.HTTP_PROXY, undefined)
  } finally {
    await controller?.dispose()
    await stopLauncher?.()
    applyEnvOverlay(process.env, original)
  }
})
