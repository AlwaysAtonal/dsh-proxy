import test from 'node:test'
import assert from 'node:assert/strict'
import { collectTargets } from '../src/host/targets.js'

function contextWith(services) {
  return { get(name) { return services[name] } }
}

test('collectTargets has safe defaults and derives endpoints from DSH services', async () => {
  const defaults = await collectTargets(contextWith({}), {})
  assert.deepEqual(defaults.map(item => item.id), [
    'deepseek', 'community-market', 'npm-registry', 'github',
  ])
  assert.equal(defaults.find(item => item.id === 'deepseek').url, 'https://api.deepseek.com/')
  assert.equal(defaults.find(item => item.id === 'npm-registry').url, 'https://registry.npmjs.org/')
  assert.ok(defaults.every(item => item.labelKey.startsWith('diag.targets.')))

  const ctx = contextWith({
    pluginMarket: {
      async listIndexes() {
        return [
          { url: 'https://index.example.test/community.json' },
          { url: 'https://index.example.test/second.json' },
        ]
      },
    },
    pluginManager: {
      async registries() {
        return {
          resolved: 'https://registry.npmmirror.com/',
          registry: 'https://registry.npmjs.org/',
          fallbackRegistries: ['https://registry.yarnpkg.com/'],
        }
      },
    },
  })
  const targets = await collectTargets(ctx, { DEEPSEEK_BASE_URL: 'https://gateway.example.test/v1/' })
  assert.equal(targets.find(item => item.id === 'deepseek').url, 'https://gateway.example.test/v1/')
  assert.equal(targets.find(item => item.id === 'official-market').url, 'https://index.example.test/community.json')
  assert.equal(targets.find(item => item.id === 'npm-registry').url, 'https://registry.npmjs.org/')
  assert.equal(new Set(targets.map(item => item.url)).size, targets.length)
})

test('use pnpm resolved only when DSH defers to it, and strip query and fragment from discovery', async () => {
  const ctx = contextWith({
    pluginMarket: { listIndexes: () => [{ url: 'https://example.test/catalog.json?signature=DEMO#private' }] },
    pluginManager: { registries: () => ({ registry: null, resolved: 'https://mirror.example.test/pkg?key=DEMO' }) },
  })
  const targets = await collectTargets(ctx, { DEEPSEEK_BASE_URL: 'https://api.example.test/v1?token=DEMO#private' })
  assert.equal(targets.find(t => t.id === 'npm-registry').url, 'https://mirror.example.test/pkg/')
  assert.equal(targets.find(t => t.id === 'official-market').url, 'https://example.test/catalog.json')
  assert.equal(targets.find(t => t.id === 'deepseek').url, 'https://api.example.test/v1')
  assert.doesNotMatch(JSON.stringify(targets), /DEMO|private/)
})

test('unsafe target credentials are ignored and service errors fall back', async () => {
  const ctx = contextWith({
    pluginMarket: {
      async listIndexes() {
        return [
          { url: 'https://user:secret@private.example.test/index.json' },
          { url: 'file:///etc/passwd' },
        ]
      },
    },
    pluginManager: {
      async registries() {
        return { resolved: 'https://user:secret@private.example.test/', registry: 'ftp://bad' }
      },
    },
  })
  const targets = await collectTargets(ctx, { DEEPSEEK_BASE_URL: 'https://user:secret@gateway.test/' })
  assert.equal(targets.some(item => item.id === 'official-market'), false)
  assert.equal(targets.find(item => item.id === 'npm-registry').url, 'https://registry.npmjs.org/')
  assert.equal(targets.find(item => item.id === 'deepseek').url, 'https://api.deepseek.com/')
  assert.equal(targets.some(item => item.url.includes('secret')), false)
})

test('slow discovery services are bounded and cancellation returns defaults', async () => {
  const ctx = contextWith({
    pluginMarket: { listIndexes() { return new Promise(() => {}) } },
    pluginManager: { registries() { return new Promise(() => {}) } },
  })
  const begin = Date.now()
  const targets = await collectTargets(ctx, {}, { timeoutMs: 40 })
  assert.ok(Date.now() - begin < 500)
  assert.equal(targets.some(item => item.id === 'official-market'), false)
  assert.equal(targets.find(item => item.id === 'npm-registry').url, 'https://registry.npmjs.org/')

  const controller = new AbortController()
  controller.abort()
  const cancelled = await collectTargets(ctx, {}, { timeoutMs: 5000, signal: controller.signal })
  assert.equal(cancelled.find(item => item.id === 'npm-registry').url, 'https://registry.npmjs.org/')
})
