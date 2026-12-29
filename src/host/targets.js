/** Select read-only public endpoints that reflect the Host's actual services. */

const FALLBACK_MODEL = 'https://api.deepseek.com/'
const COMMUNITY_MARKET = 'https://awesome-dsh-plugin.com/plugins.json'
const FALLBACK_NPM = 'https://registry.npmjs.org/'
const GITHUB = 'https://github.com/'

function safeHttpUrl(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return null
  try {
    const url = new URL(raw.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username !== '' || url.password !== '') return null
    url.search = ''
    url.hash = ''
    return url.href
  } catch {
    return null
  }
}

function ensureTrailingSlash(url) {
  return url.endsWith('/') ? url : `${url}/`
}

function boundedDiscovery(run, timeoutMs, signal, onTimeout) {
  return new Promise(resolve => {
    let settled = false
    let timer
    const finish = value => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve(value)
    }
    const onAbort = () => finish(null)
    if (signal?.aborted) {
      finish(null)
      return
    }
    timer = setTimeout(() => {
      onTimeout?.()
      finish(null)
    }, Math.max(1, timeoutMs))
    signal?.addEventListener('abort', onAbort, { once: true })
    Promise.resolve().then(run).then(finish, () => finish(null))
  })
}

async function registryCandidate(ctx, timeoutMs, signal, onTimeout) {
  const manager = ctx.get?.('pluginManager')
  if (manager && typeof manager.registries === 'function') {
    try {
      const registries = await boundedDiscovery(() => manager.registries(), timeoutMs, signal, onTimeout)
      const ordered = [
        registries?.registry ?? registries?.resolved,
        ...(Array.isArray(registries?.fallbackRegistries) ? registries.fallbackRegistries : []),
      ]
      for (const item of ordered) {
        const url = safeHttpUrl(item)
        if (url !== null) return url
      }
    } catch {
      // Fall back to the public npm endpoint when package-manager inspection is unavailable.
    }
  }
  return FALLBACK_NPM
}

async function officialMarketCandidate(ctx, timeoutMs, signal, onTimeout) {
  const market = ctx.get?.('pluginMarket')
  if (!market || typeof market.listIndexes !== 'function') return null
  try {
    const indexes = await boundedDiscovery(() => market.listIndexes(), timeoutMs, signal, onTimeout)
    if (!Array.isArray(indexes)) return null
    for (const index of indexes) {
      const url = safeHttpUrl(index?.url)
      if (url !== null) return url
    }
  } catch {
    return null
  }
  return null
}

/**
 * Build the deduplicated probe list. Targets are public reachability examples;
 * custom providers and private registries are shown only when DSH exposes them.
 */
export async function collectTargets(ctx, env = process.env, options = {}) {
  const timeoutMs = Math.max(1, Math.min(Number.isFinite(options.timeoutMs) ? options.timeoutMs : 2000, 2500))
  const signal = options.signal
  const [officialMarket, registry] = await Promise.all([
    officialMarketCandidate(ctx, timeoutMs, signal, options.onTimeout),
    registryCandidate(ctx, timeoutMs, signal, options.onTimeout),
  ])
  return defaultTargets(env, officialMarket, registry)
}

export function defaultTargets(env, officialMarket = null, registry = FALLBACK_NPM) {
  const candidates = [
    {
      id: 'deepseek',
      kind: 'model',
      labelKey: 'diag.targets.deepseek',
      url: safeHttpUrl(env.DEEPSEEK_BASE_URL) || FALLBACK_MODEL,
    },
    {
      id: 'official-market',
      kind: 'market',
      labelKey: 'diag.targets.officialMarket',
      url: officialMarket,
    },
    {
      id: 'community-market',
      kind: 'market',
      labelKey: 'diag.targets.communityMarket',
      url: COMMUNITY_MARKET,
    },
    {
      id: 'npm-registry',
      kind: 'registry',
      labelKey: 'diag.targets.npmRegistry',
      url: ensureTrailingSlash(registry),
    },
    {
      id: 'github',
      kind: 'git',
      labelKey: 'diag.targets.github',
      url: GITHUB,
    },
  ]
  const result = []
  const seen = new Set()
  for (const item of candidates) {
    if (item.url === null) continue
    const normalized = safeHttpUrl(item.url)
    if (normalized === null || seen.has(normalized)) continue
    seen.add(normalized)
    result.push({ ...item, url: normalized })
  }
  return result
}
