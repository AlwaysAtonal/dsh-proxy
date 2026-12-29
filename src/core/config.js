/**
 * Configuration validation and deterministic proxy policy derivation.
 *
 * This module deliberately has no DSH or Node dependency. The Host wrapper
 * supplies the launch-time baseline; tests can exercise every branch without
 * changing process-wide state.
 */

export const PACKAGE_NAME = 'dsh-plugin-local-proxy'

export const CONFIG_DEFAULTS = Object.freeze({
  mode: 'follow',
  scheme: 'http',
  host: '127.0.0.1',
  port: 7890,
  httpProxy: '',
  httpsProxy: '',
  bypass: '',
  timeoutMs: 8000,
})

export const MODES = Object.freeze(['follow', 'manual', 'direct'])
export const PROXY_SCHEMES = Object.freeze(['http', 'https'])

/** The complete set of proxy-related names this plugin writes or restores. */
export const PROXY_ENV_KEYS = Object.freeze([
  'http_proxy',
  'HTTP_PROXY',
  'https_proxy',
  'HTTPS_PROXY',
  'no_proxy',
  'NO_PROXY',
  'all_proxy',
  'ALL_PROXY',
  'NODE_USE_ENV_PROXY',
  'npm_config_proxy',
  'npm_config_http_proxy',
  'npm_config_https_proxy',
  'npm_config_noproxy',
])

export const LOOPBACK_NO_PROXY = Object.freeze(['localhost', '127.0.0.1', '::1', '[::1]'])

const IPV4_OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
const IPV4_LOOPBACK = new RegExp(`^127\\.${IPV4_OCTET}\\.${IPV4_OCTET}\\.${IPV4_OCTET}$`)
const BYPASS_TOKEN = /^[A-Za-z0-9._\-:\[\]*]+$/

/** Read a plain value or a Cordis volatile config reference. */
export function readConfigField(field, fallback) {
  if (field !== null && typeof field === 'object' && typeof field.get === 'function') {
    const value = field.get()
    return value === undefined || value === null ? fallback : value
  }
  return field === undefined || field === null ? fallback : field
}

/** Read all config fields from a plain object or a Cordis volatile config object. */
export function readConfigFields(config) {
  const source = config !== null && typeof config === 'object' ? config : {}
  const values = {}
  for (const key of Object.keys(CONFIG_DEFAULTS)) {
    values[key] = readConfigField(source[key], CONFIG_DEFAULTS[key])
  }
  return values
}

function normalizeInteger(value) {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim())
    if (Number.isSafeInteger(parsed)) return parsed
  }
  return null
}

/** Strip brackets from an IPv6 literal and lowercase a hostname. */
export function canonicalHost(value) {
  let host = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  return host
}

export function isLoopbackHost(value) {
  const host = canonicalHost(value)
  return host === 'localhost' || host === '::1' || IPV4_LOOPBACK.test(host)
}

function hostForUrl(host) {
  return canonicalHost(host).includes(':') ? `[${canonicalHost(host)}]` : canonicalHost(host)
}

/** Format the main manual proxy for one scheme. */
export function formatProxyUrl(scheme, host, port) {
  return `${scheme}://${hostForUrl(host)}:${port}`
}

/**
 * Validate an advanced HTTP(S) proxy URL. Credentials are deliberately
 * rejected in this release: environment variables are readable by subprocesses.
 */
export function validateProxyUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return { ok: false, code: 'invalidProxyUrl' }
  let url
  try {
    url = new URL(value.trim())
  } catch {
    return { ok: false, code: 'invalidProxyUrl' }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, code: 'unsupportedProxyScheme' }
  if (url.username !== '' || url.password !== '') return { ok: false, code: 'credentialsUnsupported' }
  if (url.search !== '' || url.hash !== '' || (url.pathname !== '/' && url.pathname !== '')) {
    return { ok: false, code: 'invalidProxyUrl' }
  }
  const host = canonicalHost(url.hostname)
  if (!isLoopbackHost(host)) return { ok: false, code: 'proxyMustBeLoopback' }
  const port = url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, code: 'invalidPort' }
  return { ok: true, url: formatProxyUrl(url.protocol.slice(0, -1), host, port) }
}

/** Split and normalize a NO_PROXY-style bypass string. */
export function parseBypassList(value) {
  if (typeof value !== 'string') return { ok: false, code: 'invalidBypass' }
  const raw = value.split(/[\s,]+/).filter(Boolean)
  const result = []
  const seen = new Set()
  for (const token of raw) {
    if (token.length > 255 || !BYPASS_TOKEN.test(token)) return { ok: false, code: 'invalidBypass' }
    const normalized = token === '*' ? '*' : token.toLowerCase()
    if (!seen.has(normalized)) {
      seen.add(normalized)
      result.push(normalized)
    }
  }
  return { ok: true, tokens: result }
}

/** Append the mandatory loopback bypass entries without discarding user entries. */
export function mergeNoProxy(custom) {
  const tokens = typeof custom === 'string' ? custom.split(',').map(item => item.trim()).filter(Boolean) : []
  if (tokens.includes('*')) return '*'
  const present = new Set(tokens.map(token => token.toLowerCase()))
  for (const entry of LOOPBACK_NO_PROXY) {
    if (!present.has(entry.toLowerCase())) tokens.push(entry)
  }
  return tokens.join(',')
}

/**
 * Validate and normalize a complete configuration.
 * @returns {{ok: true, config: object} | {ok: false, errors: {field: string, code: string}[]}}
 */
export function normalizeConfig(input = {}) {
  const raw = input !== null && typeof input === 'object' ? input : {}
  const value = key => raw[key] === undefined || raw[key] === null ? CONFIG_DEFAULTS[key] : raw[key]
  const errors = []
  const addError = (field, code) => { errors.push({ field, code }) }

  const mode = typeof value('mode') === 'string' ? value('mode').trim() : ''
  if (!MODES.includes(mode)) addError('mode', 'invalidMode')
  // Manual listener fields do not affect follow/direct mode. Validate them
  // strictly only when manual mode is active so a hidden invalid draft cannot
  // block switching back to follow or direct.
  const manualActive = mode === 'manual'

  const schemeCandidate = typeof value('scheme') === 'string' ? value('scheme').trim().toLowerCase() : ''
  const schemeValid = PROXY_SCHEMES.includes(schemeCandidate)
  const scheme = schemeValid ? schemeCandidate : CONFIG_DEFAULTS.scheme
  if (manualActive && !schemeValid) addError('scheme', 'invalidScheme')

  const hostCandidate = canonicalHost(value('host'))
  const hostError = hostCandidate === ''
    ? 'hostRequired'
    : (!isLoopbackHost(hostCandidate) ? 'proxyMustBeLoopback'
      : (!/^(?:localhost|::1|127(?:\.\d{1,3}){3})$/.test(hostCandidate) ? 'invalidHost' : null))
  const host = hostError === null ? hostCandidate : CONFIG_DEFAULTS.host
  if (manualActive && hostError !== null) addError('host', hostError)

  const portCandidate = normalizeInteger(raw.port === undefined ? CONFIG_DEFAULTS.port : raw.port)
  const portValid = portCandidate !== null && portCandidate >= 1 && portCandidate <= 65535
  const port = portValid ? portCandidate : CONFIG_DEFAULTS.port
  if (manualActive && !portValid) addError('port', 'invalidPort')

  const httpProxyRaw = typeof value('httpProxy') === 'string' ? value('httpProxy').trim() : ''
  const httpsProxyRaw = typeof value('httpsProxy') === 'string' ? value('httpsProxy').trim() : ''
  let httpProxy = ''
  let httpsProxy = ''
  if (value('httpProxy') !== '' && value('httpProxy') !== undefined && typeof value('httpProxy') !== 'string') {
    if (manualActive) addError('httpProxy', 'invalidProxyUrl')
  } else if (httpProxyRaw !== '') {
    const result = validateProxyUrl(httpProxyRaw)
    if (!result.ok) {
      if (manualActive) addError('httpProxy', result.code)
    }
    else httpProxy = result.url
  }
  if (value('httpsProxy') !== '' && value('httpsProxy') !== undefined && typeof value('httpsProxy') !== 'string') {
    if (manualActive) addError('httpsProxy', 'invalidProxyUrl')
  } else if (httpsProxyRaw !== '') {
    const result = validateProxyUrl(httpsProxyRaw)
    if (!result.ok) {
      if (manualActive) addError('httpsProxy', result.code)
    }
    else httpsProxy = result.url
  }

  const bypassResult = parseBypassList(value('bypass'))
  if (!bypassResult.ok && manualActive) addError('bypass', bypassResult.code)

  const timeoutCandidate = normalizeInteger(raw.timeoutMs === undefined ? CONFIG_DEFAULTS.timeoutMs : raw.timeoutMs)
  const timeoutValid = timeoutCandidate !== null && timeoutCandidate >= 1000 && timeoutCandidate <= 60000
  const timeoutMs = timeoutValid ? timeoutCandidate : CONFIG_DEFAULTS.timeoutMs
  if (manualActive && !timeoutValid) addError('timeoutMs', 'invalidTimeout')

  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    config: {
      mode,
      scheme,
      host,
      port,
      httpProxy,
      httpsProxy,
      bypass: bypassResult.ok ? bypassResult.tokens.join(',') : '',
      timeoutMs,
    },
  }
}

/** Snapshot only the proxy-related process environment names. */
export function snapshotProxyEnv(env) {
  const snapshot = {}
  for (const key of PROXY_ENV_KEYS) snapshot[key] = env[key]
  return snapshot
}

/**
 * Merge an overlay into an environment-like object. `undefined` removes a key;
 * an empty string is a real value (used to neutralize inherited proxy values).
 * The function rolls back and returns false when the object rejects writes.
 */
export function applyEnvOverlay(env, overlay) {
  if (env === null || typeof env !== 'object' || overlay === null || typeof overlay !== 'object') return false
  const previous = {}
  for (const key of Object.keys(overlay)) previous[key] = env[key]
  try {
    for (const [key, value] of Object.entries(overlay)) {
      if (value === undefined) delete env[key]
      else env[key] = value
    }
    return true
  } catch {
    for (const [key, value] of Object.entries(previous)) {
      try {
        if (value === undefined) delete env[key]
        else env[key] = value
      } catch {
        // Best effort rollback; the caller reports that the overlay was not applied.
      }
    }
    return false
  }
}

/** Mask credentials in a proxy URL before it is sent to a Client or diagnostics. */
export function redactProxyUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return ''
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '(configured proxy)'
    url.pathname = '/'
    url.search = ''
    url.hash = ''
    if (url.username !== '' || url.password !== '') {
      url.username = url.username === '' ? '' : '***'
      url.password = url.password === '' ? '' : '***'
    }
    return url.toString().replace(/\/$/, '')
  } catch {
    return '(configured proxy)'
  }
}

/** Error messages from transports and the editor can embed a full endpoint. */
export function sanitizeText(value, limit = 320) {
  return String(value ?? '')
    .replace(/\b[a-z][a-z\d+.-]*:\/\/[^\s<>"']+/gi, raw => {
      try {
        const url = new URL(raw)
        if (!url.host) return '[redacted URL]'
        return `${url.protocol}//${url.username || url.password ? '***@' : ''}${url.host}`
      } catch { return '[redacted URL]' }
    })
    .replace(/\?[^\s<>"']+/g, '?…')
    .replace(/\b((?:proxy-)?authorization\s*:\s*)(?:(?:basic|bearer)\s+)?[^\s,]+/gi, '$1***')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit)
}

export function describeBypass(value) {
  return String(value ?? '').split(/[,\s]+/).filter(Boolean)
    .map(token => BYPASS_TOKEN.test(token) ? token : '…').join(',')
}

/** Only expose protocol and host of a probe target; never userinfo or query strings. */
export function safeTargetLabel(value) {
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    return `${url.protocol}//${url.host}`
  } catch {
    return ''
  }
}

/**
 * Derive the effective policy for a configuration.
 * `baseline.policy` holds launch-time proxy URLs (possibly with credentials for
 * the follow mode, which are never returned to the Client unredacted).
 */
export function buildEffectiveConfig(config, baseline) {
  if (config.mode === 'manual') {
    const primary = config.httpProxy || formatProxyUrl(config.scheme, config.host, config.port)
    const secondary = config.httpsProxy || formatProxyUrl(config.scheme, config.host, config.port)
    const httpProxy = config.httpProxy || primary
    const httpsProxy = config.httpsProxy || secondary
    return {
      mode: 'manual',
      source: 'manual',
      httpProxy,
      httpsProxy,
      noProxy: mergeNoProxy(config.bypass),
      loopbackAlwaysDirect: true,
    }
  }
  if (config.mode === 'direct') {
    return {
      mode: 'direct',
      source: 'direct',
      httpProxy: null,
      httpsProxy: null,
      noProxy: '*',
      loopbackAlwaysDirect: true,
    }
  }
  return {
    mode: 'follow',
    source: 'launch',
    httpProxy: baseline?.policy?.httpProxy ?? null,
    httpsProxy: baseline?.policy?.httpsProxy ?? null,
    noProxy: baseline?.policy?.noProxy ?? '',
    loopbackAlwaysDirect: true,
  }
}

/** Public description of the effective policy with all credentials masked. */
export function describeEffective(effective) {
  return {
    mode: effective.mode,
    source: effective.source,
    httpProxy: redactProxyUrl(effective.httpProxy),
    httpsProxy: redactProxyUrl(effective.httpsProxy),
    noProxy: describeBypass(effective.noProxy),
    loopbackAlwaysDirect: true,
  }
}

/** Build the env object consumed by DSH's installProxyFromEnvironment. */
export function policyEnvironmentFor(config, effective) {
  if (config.mode === 'direct') return {}
  if (config.mode === 'follow') return {}
  return {
    http_proxy: effective.httpProxy,
    HTTP_PROXY: effective.httpProxy,
    https_proxy: effective.httpsProxy,
    HTTPS_PROXY: effective.httpsProxy,
    no_proxy: effective.noProxy,
    NO_PROXY: effective.noProxy,
  }
}

/** Turn a plain record into the EnvLookup shape DSH expects. Blank values are unset. */
export function envLookupOf(record) {
  return {
    get(name) {
      const value = record?.[name]
      if (value === undefined || value === null || String(value).trim() === '') return undefined
      return { value: String(value) }
    },
  }
}

/**
 * Environment overlay for our process and, explicitly, package-manager children.
 * Follow mode returns an empty overlay and lets the launcher's policy stand.
 */
export function childOverlayForEffective(effective) {
  if (effective.mode === 'follow') return {}
  if (effective.mode === 'direct') {
    const overlay = {}
    for (const key of PROXY_ENV_KEYS) overlay[key] = undefined
    overlay.HTTP_PROXY = ''
    overlay.http_proxy = ''
    overlay.HTTPS_PROXY = ''
    overlay.https_proxy = ''
    overlay.ALL_PROXY = ''
    overlay.all_proxy = ''
    overlay.NO_PROXY = '*'
    overlay.no_proxy = '*'
    overlay.NODE_USE_ENV_PROXY = '1'
    overlay.npm_config_proxy = ''
    overlay.npm_config_http_proxy = ''
    overlay.npm_config_https_proxy = ''
    overlay.npm_config_noproxy = '*'
    return overlay
  }
  return {
    http_proxy: effective.httpProxy,
    HTTP_PROXY: effective.httpProxy,
    https_proxy: effective.httpsProxy,
    HTTPS_PROXY: effective.httpsProxy,
    no_proxy: effective.noProxy,
    NO_PROXY: effective.noProxy,
    all_proxy: undefined,
    ALL_PROXY: undefined,
    NODE_USE_ENV_PROXY: '1',
    npm_config_proxy: effective.httpProxy,
    npm_config_http_proxy: effective.httpProxy,
    npm_config_https_proxy: effective.httpsProxy,
    npm_config_noproxy: effective.noProxy,
  }
}

/** Unique proxy endpoints used by the local listener check. */
export function proxyEndpointsOf(effective) {
  const urls = []
  for (const value of [effective.httpProxy, effective.httpsProxy]) {
    if (typeof value !== 'string' || value === '') continue
    try {
      const url = new URL(value)
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        const endpoint = `${url.protocol}//${url.host}`
        if (!urls.includes(endpoint)) urls.push(endpoint)
      }
    } catch {
      // An unusable launch value is ignored by DSH and by this plugin.
    }
  }
  return urls
}

/** Compare two normalized configs for no-op saves. */
export function configSignature(config) {
  return JSON.stringify([
    config.mode,
    config.scheme,
    config.host,
    config.port,
    config.httpProxy,
    config.httpsProxy,
    config.bypass,
    config.timeoutMs,
  ])
}
