import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeConfig } from '../src/core/config.js'
import {
  ProxyController,
  captureBaseline,
  createCliPackageManagerHandle,
  createInstallerEnvHandle,
} from '../src/core/proxy-controller.js'

function configOf(input) {
  const result = normalizeConfig(input)
  assert.equal(result.ok, true)
  return result.config
}

function fakeTransport() {
  let policy = null
  let current = null
  const failures = new Set()
  return {
    failures,
    get policy() { return policy },
    async installProxyFromEnvironment(lookup) {
      const http = lookup.get('http_proxy')?.value ?? null
      const https = lookup.get('https_proxy')?.value ?? null
      if ((http && failures.has(http)) || (https && failures.has(https))) throw new Error('injected install failure')
      const previous = policy
      policy = https ?? http ?? null
      const marker = Symbol('layer')
      current = marker
      return async () => {
        if (current === marker) {
          policy = previous
          current = null
        }
      }
    },
    proxyRouteFor() {
      return policy ? { proxied: true, proxy: policy } : { proxied: false }
    },
  }
}

const B = configOf({ mode: 'manual', port: 7891 })
const C = configOf({ mode: 'manual', port: 7892 })
const B_URL = 'http://127.0.0.1:7891'
const C_URL = 'http://127.0.0.1:7892'

test('a failed change rolls back once and preserves the previous effective state', async () => {
  const transport = fakeTransport()
  const env = {}
  const controller = new ProxyController({
    transport,
    processEnv: env,
    baseline: captureBaseline({ processEnv: env, transport }),
  })
  try {
    await controller.apply(configOf({ mode: 'follow' }))
    await controller.apply(B, { runtimeChange: true })
    assert.equal(transport.policy, B_URL)
    assert.equal(env.HTTPS_PROXY, B_URL)

    transport.failures.add(C_URL)
    await assert.rejects(controller.apply(C, { runtimeChange: true }), /injected install failure/)

    const state = controller.state()
    assert.equal(state.config.port, 7891)
    assert.equal(state.effective.httpProxy, B_URL)
    assert.equal(state.runtime.initialized, true)
    assert.equal(state.runtime.mode, 'manual')
    assert.equal(state.runtime.proxyLayerInstalled, true)
    assert.equal(transport.policy, B_URL)
    assert.equal(env.HTTPS_PROXY, B_URL)
    assert.equal(env.HTTP_PROXY, B_URL)
    assert.ok(state.warnings.some(item => item.code === 'applyFailedRolledBack'))

    transport.failures.clear()
    const next = await controller.apply(C, { runtimeChange: true })
    assert.equal(next.config.port, 7892)
    assert.equal(transport.policy, C_URL)
  } finally {
    await controller.dispose()
  }
})

test('a failed rollback terminates without recursion and leaves no stale layer or state', async () => {
  const transport = fakeTransport()
  const env = {}
  const controller = new ProxyController({
    transport,
    processEnv: env,
    baseline: captureBaseline({ processEnv: env, transport }),
  })
  try {
    await controller.apply(configOf({ mode: 'follow' }))
    await controller.apply(B, { runtimeChange: true })
    transport.failures.add(B_URL)
    transport.failures.add(C_URL)
    await assert.rejects(controller.apply(C, { runtimeChange: true }), /injected install failure/)

    const state = controller.state()
    assert.equal(state.runtime.initialized, false)
    assert.equal(state.runtime.proxyLayerInstalled, false)
    assert.equal(state.config.mode, 'follow')
    assert.equal(transport.policy, null)
    assert.equal(env.HTTPS_PROXY, undefined)
    assert.equal(env.HTTP_PROXY, undefined)
    assert.ok(state.warnings.some(item => item.code === 'applyFailed'))

    transport.failures.clear()
    const recovered = await controller.apply(C, { runtimeChange: true })
    assert.equal(recovered.runtime.initialized, true)
    assert.equal(transport.policy, C_URL)
  } finally {
    await controller.dispose()
  }
})

test('Desktop package-manager env overlay is reversible and reports frozen objects', () => {
  const packageManager = { env: { PATH: '/bin', HTTPS_PROXY: 'http://old', EXTRA: 'kept' } }
  const handle = createInstallerEnvHandle(packageManager)
  assert.equal(handle.canWrite(), true)
  assert.equal(handle.apply({ HTTPS_PROXY: 'http://new', ALL_PROXY: undefined, npm_config_proxy: 'http://new' }), true)
  assert.equal(packageManager.env.HTTPS_PROXY, 'http://new')
  assert.equal(packageManager.env.ALL_PROXY, undefined)
  assert.equal(packageManager.env.EXTRA, 'kept')
  handle.restore()
  assert.deepEqual(packageManager.env, { PATH: '/bin', HTTPS_PROXY: 'http://old', EXTRA: 'kept' })

  const frozen = Object.freeze({ env: Object.freeze({ PATH: '/bin' }) })
  const frozenHandle = createInstallerEnvHandle(frozen)
  assert.equal(frozenHandle.apply({ HTTPS_PROXY: 'http://new' }), false)
  assert.doesNotThrow(() => frozenHandle.restore())
  assert.equal(frozen.env.HTTPS_PROXY, undefined)
})

test('CLI fallback injects a reversible package-manager environment and is used by the controller', async () => {
  const profileContext = { name: 'cli-test' }
  const manager = { pnpmCommand: '/bundled/pnpm' }
  const handle = createCliPackageManagerHandle(profileContext, () => manager)
  assert.ok(handle)
  assert.equal(handle.canWrite(), true)
  assert.equal(handle.apply({ HTTPS_PROXY: B_URL, ALL_PROXY: undefined, npm_config_https_proxy: B_URL }), true)
  assert.deepEqual(profileContext.packageManager, {
    command: '/bundled/pnpm', args: [],
    env: { HTTPS_PROXY: B_URL, npm_config_https_proxy: B_URL },
  })
  handle.restore()
  assert.equal('packageManager' in profileContext, false)

  assert.equal(handle.apply({ HTTPS_PROXY: B_URL }), true)
  const external = { command: 'external-pm', args: [], env: { EXTERNAL: '1' } }
  profileContext.packageManager = external
  assert.equal(handle.canWrite(), false)
  assert.equal(handle.apply({ HTTPS_PROXY: C_URL }), false)
  assert.equal(profileContext.packageManager, external)
  assert.equal(handle.restore(), false)
  assert.equal(profileContext.packageManager, external)
  delete profileContext.packageManager
  assert.equal(handle.canWrite(), true)
  assert.equal(handle.apply({ HTTPS_PROXY: C_URL }), true)
  assert.equal(handle.restore(), true)
  assert.equal('packageManager' in profileContext, false)

  manager.pnpmCommand = ''
  assert.equal(handle.canWrite(), false)
  assert.equal(handle.apply({ HTTPS_PROXY: B_URL }), false)
  manager.pnpmCommand = '/bundled/pnpm'

  const transport = fakeTransport()
  const env = {}
  const controller = new ProxyController({
    transport,
    processEnv: env,
    baseline: captureBaseline({ processEnv: env, transport }),
    installer: handle,
  })
  try {
    const manual = await controller.apply(B, { runtimeChange: true })
    assert.equal(manual.runtime.installerDetected, true)
    assert.equal(manual.runtime.installerOverlayApplied, true)
    assert.equal(profileContext.packageManager.command, '/bundled/pnpm')
    assert.equal(profileContext.packageManager.env.npm_config_https_proxy, B_URL)
    assert.equal(manual.warnings.some(item => item.code === 'installerOverlayUnavailable'), false)

    const follow = await controller.apply(configOf({ mode: 'follow' }), { runtimeChange: true })
    assert.equal('packageManager' in profileContext, false)
    assert.equal(follow.runtime.installerOverlayApplied, false)
  } finally {
    await controller.dispose()
  }
  assert.equal('packageManager' in profileContext, false)
})

test('CLI fallback refuses to overwrite a pre-existing packageManager or frozen context', () => {
  const desktop = { packageManager: { command: 'custom', args: [], env: {} } }
  assert.equal(createCliPackageManagerHandle(desktop, () => ({ pnpmCommand: 'pnpm' })), null)
  assert.equal(createCliPackageManagerHandle(Object.freeze({}), () => ({ pnpmCommand: 'pnpm' })), null)
  const handle = createCliPackageManagerHandle({}, () => undefined)
  assert.equal(handle !== null, true)
  assert.equal(handle.canWrite(), false)
  assert.equal(handle.apply({ HTTPS_PROXY: B_URL }), false)
})

test('external packageManager takeover is preserved and reported instead of being deleted', async () => {
  const profileContext = {}
  const manager = { pnpmCommand: '/bundled/pnpm' }
  const handle = createCliPackageManagerHandle(profileContext, () => manager)
  const transport = fakeTransport()
  const env = {}
  const controller = new ProxyController({
    transport,
    processEnv: env,
    baseline: captureBaseline({ processEnv: env, transport }),
    installer: handle,
  })
  try {
    await controller.apply(B, { runtimeChange: true })
    const external = { command: 'other-plugin-pm', args: [], env: { OTHER: '1' } }
    profileContext.packageManager = external
    const state = await controller.apply(configOf({ mode: 'follow' }), { runtimeChange: true })
    assert.equal(profileContext.packageManager, external)
    assert.deepEqual(profileContext.packageManager, { command: 'other-plugin-pm', args: [], env: { OTHER: '1' } })
    assert.ok(state.warnings.some(item => item.code === 'installerRestoreFailed'))
    assert.equal(state.runtime.installerOverlayApplied, false)
  } finally {
    await controller.dispose()
  }
  assert.deepEqual(profileContext.packageManager, { command: 'other-plugin-pm', args: [], env: { OTHER: '1' } })
})
