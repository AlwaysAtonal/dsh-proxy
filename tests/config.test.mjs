import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CONFIG_DEFAULTS,
  PROXY_ENV_KEYS,
  applyEnvOverlay,
  buildEffectiveConfig,
  childOverlayForEffective,
  configSignature,
  describeEffective,
  envLookupOf,
  mergeNoProxy,
  normalizeConfig,
  policyEnvironmentFor,
  proxyEndpointsOf,
  readConfigFields,
  redactProxyUrl,
  sanitizeText,
  safeTargetLabel,
  snapshotProxyEnv,
} from '../src/core/config.js'

const baseline = {
  env: {
    HTTP_PROXY: 'http://alice:secret@127.0.0.1:8101',
    HTTPS_PROXY: 'http://alice:secret@127.0.0.1:8101',
    NO_PROXY: 'localhost,127.0.0.1,::1,[::1]',
  },
  policy: {
    httpProxy: 'http://alice:secret@127.0.0.1:8101',
    httpsProxy: 'http://alice:secret@127.0.0.1:8101',
    noProxy: 'localhost,127.0.0.1,::1,[::1]',
  },
}

test('defaults and volatile fields normalize to a complete config', () => {
  assert.deepEqual(normalizeConfig({}), { ok: true, config: CONFIG_DEFAULTS })
  const fields = {
    mode: { get: () => 'manual' },
    scheme: { get: () => 'http' },
    host: { get: () => 'LOCALHOST' },
    port: { get: () => 7890 },
    httpProxy: { get: () => '' },
    httpsProxy: { get: () => '' },
    bypass: { get: () => 'localhost, .Corp.Example' },
    timeoutMs: { get: () => 5000 },
  }
  assert.deepEqual(readConfigFields(fields), {
    mode: 'manual',
    scheme: 'http',
    host: 'LOCALHOST',
    port: 7890,
    httpProxy: '',
    httpsProxy: '',
    bypass: 'localhost, .Corp.Example',
    timeoutMs: 5000,
  })
  const result = normalizeConfig(readConfigFields(fields))
  assert.equal(result.ok, true)
  assert.equal(result.config.host, 'localhost')
  assert.equal(result.config.bypass, 'localhost,.corp.example')
})

test('invalid values are rejected field by field', () => {
  const cases = [
    [{ mode: 'tunnel' }, 'mode', 'invalidMode'],
    [{ mode: 'manual', scheme: 'socks5' }, 'scheme', 'invalidScheme'],
    [{ mode: 'manual', host: '' }, 'host', 'hostRequired'],
    [{ mode: 'manual', host: '192.168.1.20' }, 'host', 'proxyMustBeLoopback'],
    [{ mode: 'manual', port: 0 }, 'port', 'invalidPort'],
    [{ mode: 'manual', port: null }, 'port', 'invalidPort'],
    [{ mode: 'manual', port: '' }, 'port', 'invalidPort'],
    [{ mode: 'manual', timeoutMs: null }, 'timeoutMs', 'invalidTimeout'],
    [{ mode: 'manual', timeoutMs: '' }, 'timeoutMs', 'invalidTimeout'],
    [{ mode: 'manual', port: 70000 }, 'port', 'invalidPort'],
    [{ mode: 'manual', port: 7890.5 }, 'port', 'invalidPort'],
    [{ mode: 'manual', timeoutMs: 500 }, 'timeoutMs', 'invalidTimeout'],
    [{ mode: 'manual', httpProxy: 'socks5://127.0.0.1:7890' }, 'httpProxy', 'unsupportedProxyScheme'],
    [{ mode: 'manual', httpProxy: 'http://127.0.0.1:7890/path' }, 'httpProxy', 'invalidProxyUrl'],
    [{ mode: 'manual', httpProxy: 'http://user:pass@127.0.0.1:7890' }, 'httpProxy', 'credentialsUnsupported'],
    [{ mode: 'manual', httpsProxy: 'https://example.com:443' }, 'httpsProxy', 'proxyMustBeLoopback'],
    [{ mode: 'manual', bypass: 'https://example.com' }, 'bypass', 'invalidBypass'],
    [{ mode: 'manual', bypass: 'localhost\nbad/path' }, 'bypass', 'invalidBypass'],
    [{ mode: 'manual', timeoutMs: 999 }, 'timeoutMs', 'invalidTimeout'],
  ]
  for (const [input, field, code] of cases) {
    const result = normalizeConfig(input)
    assert.equal(result.ok, false, JSON.stringify(input))
    assert.ok(result.errors.some(error => error.field === field && error.code === code), JSON.stringify(result.errors))
  }
})

test('manual-only fields do not block follow or direct mode', () => {
  const follow = normalizeConfig({
    mode: 'follow', scheme: 'socks5', host: '192.168.1.9', port: 0,
    httpProxy: 'socks5://bad', httpsProxy: 'http://user:pass@localhost:7890',
    bypass: 'https://bad', timeoutMs: 500,
  })
  assert.equal(follow.ok, true)
  assert.deepEqual(follow.config, {
    mode: 'follow', scheme: 'http', host: '127.0.0.1', port: 7890,
    httpProxy: '', httpsProxy: '', bypass: '', timeoutMs: 8000,
  })
  const direct = normalizeConfig({ mode: 'direct', host: 'example.com', port: -1, scheme: 'ftp', timeoutMs: 3000 })
  assert.equal(direct.ok, true)
  assert.equal(direct.config.mode, 'direct')
  assert.equal(direct.config.timeoutMs, 3000)
  assert.equal(direct.config.port, 7890)
  // Valid manual settings are retained when the user temporarily switches away.
  const preserved = normalizeConfig({ mode: 'follow', host: 'localhost', port: 7891, httpProxy: 'http://127.0.0.1:8111/' })
  assert.equal(preserved.ok, true)
  assert.equal(preserved.config.host, 'localhost')
  assert.equal(preserved.config.port, 7891)
  assert.equal(preserved.config.httpProxy, 'http://127.0.0.1:8111')
})

test('manual main proxy and protocol overrides stay canonical', () => {
  const normalized = normalizeConfig({
    mode: 'manual',
    scheme: 'http',
    host: '::1',
    port: 7890,
    httpProxy: 'http://127.0.0.1:8100/',
    httpsProxy: 'https://localhost:8443',
    bypass: 'localhost .internal.example',
  })
  assert.equal(normalized.ok, true)
  const effective = buildEffectiveConfig(normalized.config, baseline)
  assert.equal(effective.httpProxy, 'http://127.0.0.1:8100')
  assert.equal(effective.httpsProxy, 'https://localhost:8443')
  assert.equal(effective.noProxy, 'localhost,.internal.example,127.0.0.1,::1,[::1]')
  assert.equal(effective.source, 'manual')

  const fallback = normalizeConfig({ mode: 'manual', host: '127.0.0.1', port: 7890 })
  const effectiveFallback = buildEffectiveConfig(fallback.config, baseline)
  assert.equal(effectiveFallback.httpProxy, 'http://127.0.0.1:7890')
  assert.equal(effectiveFallback.httpsProxy, 'http://127.0.0.1:7890')
  assert.equal(mergeNoProxy('*'), '*')
  assert.deepEqual(proxyEndpointsOf(effectiveFallback), ['http://127.0.0.1:7890'])
})

test('follow and direct describe their actual policy without leaking credentials', () => {
  const follow = buildEffectiveConfig(CONFIG_DEFAULTS, baseline)
  assert.equal(follow.httpProxy, baseline.policy.httpProxy)
  const described = describeEffective(follow)
  assert.equal(described.httpProxy, 'http://***:***@127.0.0.1:8101')
  assert.equal(described.source, 'launch')
  assert.equal(described.noProxy, baseline.policy.noProxy)
  assert.equal(redactProxyUrl('http://alice:secret@localhost:7890'), 'http://***:***@localhost:7890')
  assert.equal(redactProxyUrl('not a url'), '(configured proxy)')
  assert.equal(redactProxyUrl('https://demo:pw@localhost:8443/private?token=DEMO#secret'), 'https://***:***@localhost:8443')
  assert.equal(sanitizeText('error https://demo:pw@localhost/private?token=DEMO#secret failed'), 'error https://***@localhost failed')
  assert.doesNotMatch(sanitizeText('Proxy-Authorization: Basic DEMO Authorization: Bearer DEMO /v1?token=DEMO'), /DEMO/)
  assert.doesNotMatch(describeEffective({ ...follow, noProxy: 'ok,https://demo:pw@localhost?token=DEMO' }).noProxy, /DEMO|pw/)
  assert.equal(safeTargetLabel('https://user:pass@example.com/a?secret=1'), 'https://example.com')

  const direct = buildEffectiveConfig(normalizeConfig({ mode: 'direct' }).config, baseline)
  assert.equal(direct.httpProxy, null)
  assert.equal(direct.httpsProxy, null)
  assert.equal(direct.noProxy, '*')
  assert.deepEqual(proxyEndpointsOf(direct), [])
  assert.deepEqual(policyEnvironmentFor({ mode: 'direct' }, direct), {})
})

test('child environment overlay covers process, pnpm and direct mode', () => {
  const manual = normalizeConfig({ mode: 'manual', port: 7891, bypass: 'localhost,.corp.example' }).config
  const manualEffective = buildEffectiveConfig(manual, baseline)
  const overlay = childOverlayForEffective(manualEffective)
  assert.equal(overlay.HTTP_PROXY, 'http://127.0.0.1:7891')
  assert.equal(overlay.https_proxy, 'http://127.0.0.1:7891')
  assert.equal(overlay.NO_PROXY, 'localhost,.corp.example,127.0.0.1,::1,[::1]')
  assert.equal(overlay.ALL_PROXY, undefined)
  assert.equal(overlay.NODE_USE_ENV_PROXY, '1')
  assert.equal(overlay.npm_config_https_proxy, 'http://127.0.0.1:7891')
  assert.equal(overlay.npm_config_noproxy, 'localhost,.corp.example,127.0.0.1,::1,[::1]')
  assert.deepEqual(childOverlayForEffective(buildEffectiveConfig(CONFIG_DEFAULTS, baseline)), {})

  const direct = childOverlayForEffective(buildEffectiveConfig(normalizeConfig({ mode: 'direct' }).config, baseline))
  assert.equal(direct.HTTP_PROXY, '')
  assert.equal(direct.https_proxy, '')
  assert.equal(direct.ALL_PROXY, '')
  assert.equal(direct.NO_PROXY, '*')
  assert.equal(direct.npm_config_proxy, '')
  assert.equal(direct.npm_config_noproxy, '*')
  assert.equal(direct.NODE_USE_ENV_PROXY, '1')

  const env = { HTTP_PROXY: 'http://127.0.0.1:8101', other: 'kept' }
  assert.equal(applyEnvOverlay(env, overlay), true)
  assert.equal(env.HTTP_PROXY, 'http://127.0.0.1:7891')
  assert.equal(env.other, 'kept')
  const frozen = Object.freeze({ HTTP_PROXY: 'old' })
  assert.equal(applyEnvOverlay(frozen, overlay), false)
  assert.equal(frozen.HTTP_PROXY, 'old')
  const snapshot = snapshotProxyEnv({ HTTP_PROXY: 'x', HTTPS_PROXY: 'y', other: 'z' })
  assert.deepEqual(Object.keys(snapshot), [...PROXY_ENV_KEYS])
  assert.equal(snapshot.HTTP_PROXY, 'x')
  assert.equal(snapshot.other, undefined)
  assert.equal(applyEnvOverlay(env, snapshot), true)
  assert.equal(env.HTTP_PROXY, 'x')
  assert.equal(env.HTTPS_PROXY, 'y')
  assert.equal(env.other, 'kept')
})

test('env lookup treats blank strings as unset and signature is stable', () => {
  const lookup = envLookupOf({ HTTPS_PROXY: 'http://127.0.0.1:7890', HTTP_PROXY: '   ' })
  assert.deepEqual(lookup.get('HTTPS_PROXY'), { value: 'http://127.0.0.1:7890' })
  assert.equal(lookup.get('HTTP_PROXY'), undefined)
  assert.equal(lookup.get('NO_PROXY'), undefined)
  const a = normalizeConfig({}).config
  const b = normalizeConfig({}).config
  assert.equal(configSignature(a), configSignature(b))
})
