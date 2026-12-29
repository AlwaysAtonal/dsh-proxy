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
const { ProxyRuntime } = await import('../index.js')
hooks.deregister()

const manual = { ...CONFIG_DEFAULTS, mode: 'manual', port: 8123 }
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
