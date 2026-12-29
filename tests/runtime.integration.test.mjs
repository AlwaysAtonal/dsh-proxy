import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire, registerHooks } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CONFIG_DEFAULTS } from '../src/core/config.js'
import { installDir } from './runtime-helper.mjs'

// Resolve only the two Host peers from Desktop. Keep real routing and volatile
// field reads, with an in-memory editor to exercise otherwise rare failures.
const require = createRequire(join(installDir, 'package.json'))
const peers = new Map(['@deepseek-ai/schemastery', '@deepseek-ai/dsh-http-proxy']
  .map(name => [name, pathToFileURL(require.resolve(name)).href]))
const hooks = registerHooks({ resolve(name, context, next) {
  return peers.has(name) ? { url: peers.get(name), shortCircuit: true } : next(name, context)
} })
const { ProxyRuntime, apply } = await import('../index.js')
hooks.deregister()

const manual = { ...CONFIG_DEFAULTS, mode: 'manual', port: 8123 }

test('Host endpoints validate cleared numbers, redact errors, save and reset through the Loader event', async t => {
  const routes = new Map()
  const fields = { ...CONFIG_DEFAULTS }
  const profile = { packageManager: { env: {} } }
  let notify
  let fail = false
  const editor = { async edit(_, change) {
    if (fail) throw new Error('save https://user:DEMO@fixture.invalid/path?key=DEMO failed')
    Object.assign(fields, change(fields))
    notify()
  } }
  const ctx = {
    fiber: { entry: {} },
    get: key => ({ profileContext: profile, configEditor: editor })[key],
    effect(factory) { t.after(factory()) },
    on(name, callback) { assert.equal(name, 'loader/volatile-update'); notify = callback },
    inject([service], register) {
      if (service === 'connection') register({ connection: { fetch: { register: route => routes.set(route.path, route) } } })
    },
  }
  await apply(ctx, fields)
  async function request(path, config, status = 200) {
    const url = `/api/dsh-proxy/${path}`
    const route = routes.get(url)
    const response = await route.fetch(new Request(`http://localhost${url}`, {
      method: route.methods[0], body: path === 'state' ? undefined : JSON.stringify({ config }),
    }))
    assert.equal(response.status, status)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return response.json()
  }
  const initial = await request('state')
  assert.equal(initial.value.plugin.version, createRequire(import.meta.url)('../package.json').version)
  for (const path of ['save', 'test']) {
    const rejected = await request(path, { ...manual, port: null, timeoutMs: '' }, 400)
    assert.deepEqual(rejected.error.fields.map(e => e.field), ['port', 'timeoutMs'])
    assert.equal(fields.mode, 'follow')
  }
  fail = true
  const rejected = await request('save', manual, 500)
  assert.equal(rejected.error.code, 'SAVE_FAILED')
  assert.doesNotMatch(JSON.stringify(rejected), /DEMO|user:|key=/)
  fail = false
  const saved = await request('save', manual)
  assert.equal(saved.value.runtime.installerOverlayApplied, true)
  assert.equal(profile.packageManager.env.HTTPS_PROXY, 'http://127.0.0.1:8123')
  profile.packageManager.env.HTTPS_PROXY = 'http://127.0.0.1:9000'
  assert.equal((await request('state')).value.runtime.installerOverlayApplied, false)
  const reset = await request('reset')
  assert.equal(reset.value.config.mode, 'follow')
  assert.deepEqual(profile.packageManager.env, { HTTPS_PROXY: 'http://127.0.0.1:9000' })
})

function fixture(t, { failRestore = false, startup = false } = {}) {
  let stored = { ...(startup ? manual : CONFIG_DEFAULTS), other: 'retained' }
  const fields = Object.fromEntries(Object.keys(CONFIG_DEFAULTS).map(k => [k, { get: () => stored[k] }]))
  let edits = 0
  let installs = 0
  const editor = { async edit(entry, change) {
    if (++edits === 2 && failRestore) throw new Error('write failed')
    stored = change(stored)
    void runtime.refreshFromFields()
  } }
  const runtime = new ProxyRuntime({ fiber: { entry: {} }, get: key => key === 'configEditor' ? editor : null }, fields)
  const transport = runtime.controller.transport
  runtime.controller.transport = { ...transport, async installProxyFromEnvironment(...args) {
    if (++installs === 1) throw new Error('transient install failure')
    return transport.installProxyFromEnvironment(...args)
  } }
  t.after(() => runtime.dispose())
  return { runtime, stored: () => stored, installs: () => installs }
}

for (const failRestore of [true, false]) {
  test(`volatile notification does not replay failed save, rollback write failed=${failRestore}`, async t => {
    const { runtime, stored, installs } = fixture(t, { failRestore })
    await runtime.ready
    await assert.rejects(runtime.save(manual), { code: 'APPLY_FAILED' })
    await runtime.queue
    const state = await runtime.refreshFromFields()
    assert.equal(installs(), 1)
    assert.equal(stored().mode, failRestore ? 'manual' : 'follow')
    assert.equal(stored().other, 'retained')
    assert.equal(state.runtime.mode, 'follow')
    assert.equal(state.storedConfigDiverged, failRestore)
    assert.equal(state.warnings.some(w => w.code === 'storedConfigDiverged'), failRestore)
    const retried = await runtime.save(manual)
    await runtime.queue
    assert.equal(installs(), 2)
    assert.equal(retried.runtime.mode, 'manual')
    assert.equal(retried.storedConfigDiverged, false)
    assert.equal(runtime.transport.proxyRouteFor(new URL('https://fixture.invalid')).proxy, 'http://127.0.0.1:8123')
  })
}

for (const startup of [true, false]) {
  test(`startup or external failure reports divergence until a new edit, startup=${startup}`, async t => {
    const { runtime, stored } = fixture(t, { startup })
    await runtime.ready
    if (!startup) {
      Object.assign(stored(), manual)
      await runtime.refreshFromFields()
    }
    assert.equal(runtime.getState().storedConfigDiverged, true)
    assert.equal(runtime.getState().runtime.mode, 'follow')
    stored().port = 8176
    const updated = await runtime.refreshFromFields()
    assert.equal(updated.storedConfigDiverged, false)
    assert.equal(updated.config.port, 8176)
    assert.equal(updated.runtime.mode, 'manual')
  })
}
