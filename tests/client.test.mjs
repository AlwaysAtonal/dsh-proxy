import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const clientPath = fileURLToPath(new URL('../client.js', import.meta.url))
const source = fs.readFileSync(clientPath, 'utf8')

function loadDefinition() {
  let definition = null
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(value) { definition = value },
      },
    },
    AbortController,
    fetch: (...args) => globalThis.fetch(...args),
    console,
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  return definition
}

function fakeReact() {
  return {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
    useEffect() {},
    useRef(initial) { return { current: initial } },
  }
}

test('Client module registers a localized bundle configuration page', () => {
  const definition = loadDefinition()
  assert.equal(definition.id, 'dsh-plugin-local-proxy')
  const mod = definition.factory(name => {
    assert.equal(name, 'react')
    return fakeReact()
  })
  assert.deepEqual([...mod.inject], ['slots', 'locale'])
  let dictionary = null
  let registration = null
  const disposer = () => {}
  const ctx = {
    locale: {
      register(namespace, dicts) {
        dictionary = { namespace, dicts }
        return disposer
      },
    },
    slots: {
      inject(slotName, callback) {
        assert.equal(slotName, 'plugins.bundle.config')
        return callback()
      },
      register(options, component) {
        registration = { options, component }
        return disposer
      },
    },
    effect(factory) { return factory() },
  }
  mod.apply(ctx)
  assert.equal(dictionary.namespace, definition.id)
  assert.equal(typeof dictionary.dicts.zh.title, 'string')
  assert.equal(typeof dictionary.dicts.en.title, 'string')
  for (const key of Object.keys(dictionary.dicts.zh)) {
    assert.equal(typeof dictionary.dicts.en[key], 'string', `missing English dictionary key ${key}`)
  }
  for (const key of Object.keys(dictionary.dicts.en)) {
    assert.equal(typeof dictionary.dicts.zh[key], 'string', `missing Chinese dictionary key ${key}`)
  }
  assert.equal(registration.options.name, 'plugins.bundle.config')
  assert.equal(registration.options.key, definition.id)
  assert.equal(registration.options.locale, definition.id)
  assert.equal(typeof registration.component, 'function')
})

test('summary view renders a compact loading label and page view renders its loading state', () => {
  const definition = loadDefinition()
  const mod = definition.factory(() => fakeReact())
  let component = null
  mod.apply({
    locale: { register() { return () => {} } },
    slots: { inject(_, callback) { return callback() }, register(_, value) { component = value; return () => {} } },
    effect(factory) { return factory() },
  })
  const locale = {
    bind() { return key => key },
    subscribe() { return () => {} },
  }
  const summaryElement = component({ view: 'summary' })
  const summaryTree = summaryElement.type({ ...summaryElement.props, locale })
  assert.equal(summaryTree.type, 'span')
  assert.match(JSON.stringify(summaryTree), /summary\.loading/)
  const pageElement = component({ view: 'page' })
  const tree = pageElement.type({ ...pageElement.props, locale })
  assert.ok(Array.isArray(tree.children), 'renders a fragment with style and page sections')
  assert.ok(tree.children.some(child => child && child.type === 'section'), 'renders a section')
  const serialized = JSON.stringify(tree, (key, value) => typeof value === 'function' ? '[fn]' : value)
  assert.match(serialized, /dsh-proxy-page/)
  assert.match(serialized, /dsh-proxy-progress/)
})

test('Client source does not import Harness UI packages or write to document.body', () => {
  assert.equal(source.includes('@deepseek-ai/dsh-client-ui-primitives'), false)
  assert.equal(source.includes('document.body'), false)
  assert.equal(source.includes("require('../"), false)
  assert.match(source, /window\.__ModuleLoader__\.load\(/)
})

test('settings page loads state, edits manual fields, shows diagnostics and handles save/reset', async () => {
  const Fragment = Symbol('Fragment')
  let slots = []
  let cursor = 0
  let pendingEffects = []
  let draining = false
  let tree = null
  let component = null
  let translate = key => key
  let fetchImpl = null

  const React = {
    Fragment,
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    useState(initial) {
      const index = cursor++
      if (!slots[index]) slots[index] = { kind: 'state', value: typeof initial === 'function' ? initial() : initial }
      const setValue = next => {
        const value = typeof next === 'function' ? next(slots[index].value) : next
        if (Object.is(value, slots[index].value)) return
        slots[index] = { kind: 'state', value }
        render()
      }
      return [slots[index].value, setValue]
    },
    useEffect(fn, deps) {
      const index = cursor++
      const previous = slots[index]
      const changed = !previous || !deps || !previous.deps || deps.length !== previous.deps.length
        || deps.some((dep, position) => !Object.is(dep, previous.deps[position]))
      if (!changed) return
      slots[index] = { kind: 'effect', deps }
      pendingEffects.push(() => {
        const cleanup = fn()
        if (typeof cleanup === 'function') slots[index].cleanup = cleanup
      })
    },
    useRef(initial) {
      const index = cursor++
      if (!slots[index] || slots[index].kind !== 'ref') slots[index] = { kind: 'ref', value: { current: initial } }
      return slots[index].value
    },
  }

  function render() {
    cursor = 0
    tree = component({ view: 'page', locale: { bind() { return translate }, subscribe() { return () => {} } } })
    if (pendingEffects.length) queueMicrotask(drain)
  }

  async function drain() {
    if (draining) return
    draining = true
    try {
      while (pendingEffects.length) await pendingEffects.shift()()
    } finally {
      draining = false
      if (pendingEffects.length) queueMicrotask(drain)
    }
  }

  function expand(node) {
    if (Array.isArray(node)) return node.flatMap(expand)
    if (node === null || node === undefined || typeof node !== 'object') return node
    if (typeof node.type === 'function') return expand(node.type(node.props))
    if (node.type === Fragment) return expand(node.children)
    return { ...node, children: expand(node.children) }
  }

  function textOf(node) {
    if (node === null || node === undefined) return ''
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(textOf).join('')
    return textOf(node.children)
  }

  function walk(node, visit) {
    if (node === null || node === undefined || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach(item => walk(item, visit)); return }
    visit(node)
    if (node.children) walk(node.children, visit)
  }

  async function waitFor(predicate) {
    for (let attempt = 0; attempt < 80; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 0))
      if (draining) continue
      const expanded = expand(tree)
      if (predicate(expanded)) return expanded
    }
    throw new Error(`UI condition not reached: ${textOf(expand(tree)).slice(0, 300)}`)
  }

  function jsonResponse(value) {
    return { ok: true, status: 200, async text() { return JSON.stringify({ ok: true, value }) } }
  }

  function apiError(code, message, fields) {
    return {
      ok: false, status: 400,
      async text() { return JSON.stringify({ ok: false, error: { code, message, ...(fields ? { fields } : {}) } }) },
    }
  }

  let saveCallCount = 0
  let lastSavedConfig = null
  let slowTest = false
  let warningTest = false
  let emptyTest = false
  const stateFlags = { storedConfigInvalid: false, storedConfigErrors: [], storedConfigDiverged: false }
  const initialConfig = {
    mode: 'follow', scheme: 'http', host: '127.0.0.1', port: 7890,
    httpProxy: '', httpsProxy: '', bypass: '', timeoutMs: 8000,
  }
  const makeState = config => ({
    config,
    effective: config.mode === 'manual'
      ? { mode: 'manual', source: 'manual', httpProxy: `http://${config.host}:${config.port}`, httpsProxy: `http://${config.host}:${config.port}`, noProxy: 'localhost,127.0.0.1,::1,[::1]' }
      : { mode: 'follow', source: 'launch', httpProxy: '', httpsProxy: '', noProxy: '' },
    runtime: {
      initialized: true, installerDetected: false, installerOverlayApplied: false,
      changedAtRuntime: config.mode === 'manual', restartRecommended: false,
    },
    baseline: { hasLaunchProxy: false },
    ...stateFlags,
    warnings: stateFlags.storedConfigDiverged ? [{ code: 'storedConfigDiverged', severity: 'error' }] : [],
  })

  fetchImpl = async (url, options = {}) => {
    if (url === 'api/dsh-proxy/state' && options.method === 'GET') return jsonResponse(makeState(initialConfig))
    const body = options.body ? JSON.parse(options.body) : {}
    if (url === 'api/dsh-proxy/test') {
      if (body.config.port === '' && body.config.timeoutMs === '') {
        return apiError('INVALID_CONFIG', 'Missing fields', [
          { field: 'port', code: 'invalidPort' }, { field: 'timeoutMs', code: 'invalidTimeout' },
        ])
      }
      if (slowTest) {
        return await new Promise((resolve, reject) => {
          const abort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          if (options.signal?.aborted) abort()
          else options.signal?.addEventListener('abort', abort, { once: true })
        })
      }
      if (emptyTest) {
        return jsonResponse({ ok: false, incomplete: true, checks: [
          { id: 'local-proxy', status: 'pass', code: 'ok' },
          { id: 'installer', status: 'pass', code: 'synchronized' },
          { id: 'discovery', labelKey: 'diag.targets.discovery', status: 'warn', code: 'discoveryTimeout' },
        ] })
      }
      if (warningTest) {
        return jsonResponse({
          ok: true, durationMs: 10, testedAt: new Date().toISOString(), saved: true,
          checks: [
            { id: 'deepseek', status: 'pass', code: 'ok', latencyMs: 5 },
            { id: 'installer', status: 'warn', code: 'installerOverlayUnavailable', labelKey: 'diag.targets.installer' },
          ],
        })
      }
      return jsonResponse({
        ok: false, durationMs: 23, testedAt: new Date().toISOString(), saved: false,
        checks: [
          { id: 'local-proxy', status: 'pass', code: 'ok', latencyMs: 3 },
          { id: 'deepseek', kind: 'model', labelKey: 'diag.targets.deepseek', status: 'fail', code: 'connectionRefused', latencyMs: 20, target: 'https://api.deepseek.com', message: 'connect ECONNREFUSED 127.0.0.1:7890' },
          { id: 'installer', status: 'skip', code: 'noPackageManager', labelKey: 'diag.targets.installer' },
        ],
      })
    }
    if (url === 'api/dsh-proxy/save') {
      saveCallCount++
      if (saveCallCount === 1) return apiError('INVALID_CONFIG', 'Invalid proxy configuration', [{ field: 'port', code: 'invalidPort' }])
      lastSavedConfig = body.config
      stateFlags.storedConfigInvalid = false
      stateFlags.storedConfigErrors = []
      stateFlags.storedConfigDiverged = false
      return jsonResponse(makeState(body.config))
    }
    if (url === 'api/dsh-proxy/reset') return jsonResponse(makeState(initialConfig))
    throw new Error(`unexpected API request ${url}`)
  }

  const definition = loadDefinition()
  const mod = definition.factory(() => React)
  const dictionaries = {}
  mod.apply({
    locale: {
      register(_, dicts) { dictionaries.zh = dicts.zh; dictionaries.en = dicts.en; return () => {} },
      bind() { return translate },
      subscribe() { return () => {} },
    },
    slots: { inject(_, callback) { return callback() }, register(_, value) { component = value; return () => {} } },
    effect(factory) { return factory() },
  })
  component = component({ view: 'page' }).type
  translate = key => dictionaries.en[key] || key
  const originalFetch = globalThis.fetch
  globalThis.fetch = fetchImpl
  try {
    render()
    let current = await waitFor(root => textOf(root).includes('Network proxy') && textOf(root).includes('Save and apply'))
    assert.match(textOf(current), /Follow existing settings/)
    assert.match(textOf(current), /Save and apply/)

    // Switch to manual mode and edit the port.
    let manualRadio
    walk(current, node => {
      if (node.type === 'input' && node.props.type === 'radio' && node.props.value === 'manual') manualRadio = node
    })
    assert.ok(manualRadio)
    manualRadio.props.onChange()
    current = await waitFor(root => textOf(root).includes('Local proxy address'))
    assert.match(textOf(current), /Advanced settings/)
    assert.match(textOf(current), /Unsaved changes/)
    let portInput
    walk(current, node => { if (node.type === 'input' && node.props.id === 'dsh-proxy-port') portInput = node })
    assert.ok(portInput)
    assert.equal(portInput.props.required, true)
    let timeoutInput
    walk(current, node => { if (node.props?.id === 'dsh-proxy-timeout') timeoutInput = node })
    assert.equal(timeoutInput.props.required, true)
    assert.equal(timeoutInput.props.step, 1)
    portInput.props.onChange({ target: { value: '' } })
    timeoutInput.props.onChange({ target: { value: '' } })
    current = await waitFor(root => {
      let count = 0
      walk(root, node => { if (node.props?.type === 'number' && node.props.value === '') count++ })
      return count === 2
    })
    let emptyButton
    walk(current, node => { if (node.type === 'button' && textOf(node) === 'Test connection') emptyButton = node })
    emptyButton.props.onClick()
    current = await waitFor(root => textOf(root).includes('Must be an integer from 1000 to 60000'))
    assert.match(textOf(current), /Must be an integer from 1 to 65535/)
    timeoutInput.props.onChange({ target: { value: '8000' } })
    portInput.props.onChange({ target: { value: '7891' } })
    current = await waitFor(root => {
      let value
      walk(root, node => { if (node.type === 'input' && node.props.id === 'dsh-proxy-port') value = node.props.value })
      return value === '7891'
    })

    // A long probe can be cancelled without treating cancellation as a failure.
    slowTest = true
    let runningTestButton
    walk(current, node => { if (node.type === 'button' && textOf(node) === 'Test connection') runningTestButton = node })
    runningTestButton.props.onClick()
    current = await waitFor(root => textOf(root).includes('Cancel test'))
    let cancelButton
    walk(current, node => { if (node.type === 'button' && textOf(node) === 'Cancel test') cancelButton = node })
    assert.ok(cancelButton)
    cancelButton.props.onClick()
    current = await waitFor(root => textOf(root).includes('Test cancelled; the proxy was not changed'))
    assert.equal(textOf(current).includes('Some checks failed'), false)
    slowTest = false

    // Diagnostics render pass/fail/skip rows and translator output.
    let testButton
    walk(current, node => { if (node.type === 'button' && textOf(node) === 'Test connection') testButton = node })
    assert.ok(testButton)
    testButton.props.onClick()
    current = await waitFor(root => textOf(root).includes('Some checks failed'))
    assert.match(textOf(current), /Local proxy port/)
    assert.match(textOf(current), /Connection refused/)
    assert.match(textOf(current), /No bundled package manager/)
    assert.match(textOf(current), /Testing an unsaved draft/)
    assert.match(textOf(current), /connect ECONNREFUSED/)

    // A rejected save shows field-specific feedback and keeps the draft.
    let saveButton
    walk(current, node => { if (node.type === 'button' && textOf(node) === 'Save and apply') saveButton = node })
    assert.ok(saveButton)
    saveButton.props.onClick()
    current = await waitFor(root => textOf(root).includes('Configuration validation failed'))
    assert.match(textOf(current), /Port/)
    assert.match(textOf(current), /Must be an integer from 1 to 65535/)
    assert.equal(lastSavedConfig, null)
    let invalidPort
    walk(current, node => { if (node.type === 'input' && node.props.id === 'dsh-proxy-port') invalidPort = node })
    assert.equal(invalidPort.props['aria-invalid'], 'true')
    assert.match(invalidPort.props['aria-describedby'], /dsh-proxy-feedback/)
    assert.match(invalidPort.props['aria-describedby'], /dsh-proxy-manual-hint/)
    assert.match(invalidPort.props['aria-describedby'], /dsh-proxy-port-error/)

    // Retry succeeds and updates the runtime summary.
    saveButton = null
    walk(current, node => { if (node.type === 'button' && textOf(node) === 'Save and apply') saveButton = node })
    saveButton.props.onClick()
    current = await waitFor(root => textOf(root).includes('Proxy settings saved and applied'))
    assert.equal(lastSavedConfig.mode, 'manual')
    assert.equal(lastSavedConfig.port, 7891)
    assert.match(textOf(current), /Manual configuration/)
    assert.match(textOf(current), /http:\/\/127\.0\.0\.1:7891/)
    assert.equal(textOf(current).includes('Unsaved changes'), false)

    // Restore defaults through the API.
    let resetButton
    walk(current, node => { if (node.type === 'button' && textOf(node) === 'Restore defaults (follow launch settings)') resetButton = node })
    assert.ok(resetButton)
    resetButton.props.onClick()
    current = await waitFor(root => textOf(root).includes('Confirm reset to default'))
    walk(current, node => { if (node.type === 'button' && textOf(node) === 'Confirm reset to default') resetButton = node })
    assert.ok(resetButton)
    resetButton.props.onClick()
    current = await waitFor(root => textOf(root).includes('Defaults restored'))
    assert.match(textOf(current), /Follow existing settings/)
    assert.equal(textOf(current).includes('Local proxy address'), false)

    // A warning-only result is not presented as an unqualified pass.
    warningTest = true
    let warningTestButton
    walk(current, node => { if (node.type === 'button' && textOf(node) === 'Test connection') warningTestButton = node })
    assert.ok(warningTestButton)
    warningTestButton.props.onClick()
    current = await waitFor(root => textOf(root).includes('Passed with warnings'))
    assert.match(textOf(current), /1 passed · 1 warnings · 0 failed/)
    assert.match(textOf(current), /Installer environment is not writable/)
    assert.equal(textOf(current).includes('All checks passed'), false)
    assert.match(textOf(current), /The form matches the saved configuration/)

    emptyTest = true
    warningTestButton.props.onClick()
    current = await waitFor(root => textOf(root).includes('Test incomplete'))
    assert.match(textOf(current), /No network targets were tested/)
    assert.match(textOf(current), /Service discovery timed out/)
    assert.doesNotMatch(textOf(current), /All checks passed|Passed with warnings/)

    // A failed persistence rollback can leave the saved state diverged while
    // the active config is already the default follow. Recovery must not
    // require editing a field first.
    slots = []
    cursor = 0
    pendingEffects = []
    draining = false
    tree = null
    stateFlags.storedConfigDiverged = true
    render()
    current = await waitFor(root => textOf(root).includes('Saved settings may differ from the active ones'))
    let recoverySave
    let recoveryReset
    walk(current, node => {
      if (node.type !== 'button') return
      if (textOf(node) === 'Save and apply') recoverySave = node
      if (textOf(node) === 'Restore defaults (follow launch settings)') recoveryReset = node
    })
    assert.ok(recoverySave && recoveryReset)
    assert.equal(recoverySave.props.disabled, false)
    assert.equal(recoveryReset.props.disabled, false)
    recoverySave.props.onClick()
    current = await waitFor(root => textOf(root).includes('Proxy settings saved and applied'))
    assert.equal(lastSavedConfig.mode, 'follow')
    assert.equal(textOf(current).includes('Saved settings may differ from the active ones'), false)
  } finally {
    globalThis.fetch = originalFetch
  }
})
