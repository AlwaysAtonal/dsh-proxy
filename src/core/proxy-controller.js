/**
 * Owns the reversible proxy layers installed by the plugin.
 *
 * The DSH launcher keeps its own layer underneath. Every runtime change first
 * removes our previous layer, then installs at most one new layer. A separate
 * overlay keeps subprocesses and package-manager children aligned, including
 * when the launch environment already named a different proxy.
 */

import {
  CONFIG_DEFAULTS,
  applyEnvOverlay,
  buildEffectiveConfig,
  childOverlayForEffective,
  configSignature,
  describeEffective,
  envLookupOf,
  normalizeConfig,
  policyEnvironmentFor,
  readConfigFields,
  redactProxyUrl,
  snapshotProxyEnv,
} from './config.js'

export class ProxyConfigError extends Error {
  constructor(errors) {
    super('Invalid proxy configuration')
    this.name = 'ProxyConfigError'
    this.code = 'INVALID_CONFIG'
    this.errors = errors
  }
}

function sanitizeText(text) {
  return String(text ?? '')
    .replace(/([a-z][a-z\d+.-]*:\/\/)[^\s/@]+@/gi, '$1***@')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 320)
}

/**
 * Snapshot launcher state before this plugin changes anything.
 * `transport.proxyRouteFor` reads the launcher's already-installed policy.
 */
export function captureBaseline({ processEnv, transport, packageManager }) {
  const env = snapshotProxyEnv(processEnv)
  const route = raw => {
    try {
      const result = transport.proxyRouteFor(new URL(raw))
      return result.proxied ? result.proxy : null
    } catch {
      return null
    }
  }
  return {
    env,
    policy: {
      httpProxy: route('http://dsh-proxy.invalid/'),
      httpsProxy: route('https://dsh-proxy.invalid/'),
      noProxy: processEnv.no_proxy ?? processEnv.NO_PROXY ?? '',
    },
    packageManager: packageManager ?? null,
  }
}

/**
 * A narrow adapter over profileContext.packageManager.env. It restores the
 * original object/keys exactly; if that object is frozen it tries replacing
 * the env property if the package-manager descriptor is mutable.
 */
export function createInstallerEnvHandle(packageManager) {
  if (!packageManager || !packageManager.env || typeof packageManager.env !== 'object') return null
  const originalEnv = packageManager.env
  const originalSnapshot = snapshotProxyEnv(originalEnv)
  let replaced = false
  let replacement = null

  return {
    get available() { return true },
    get originalEnv() { return originalEnv },
    canWrite() {
      if (replaced) return packageManager.env === replacement && !Object.isFrozen(replacement)
      return packageManager.env === originalEnv && (!Object.isFrozen(originalEnv) || Object.isExtensible(packageManager))
    },
    apply(overlay) {
      if (replaced && packageManager.env !== replacement) return false
      const active = replaced ? replacement : originalEnv
      if (packageManager.env !== active) return false
      if (!Object.isFrozen(active) && applyEnvOverlay(active, overlay)) return true
      if (replaced) return false
      const next = { ...originalEnv }
      for (const [key, value] of Object.entries(overlay)) {
        if (value === undefined) delete next[key]
        else next[key] = value
      }
      try {
        packageManager.env = next
        replaced = true
        replacement = next
        return true
      } catch {
        return false
      }
    },
    restore() {
      if (replaced) {
        if (packageManager.env !== replacement) return false
        try {
          packageManager.env = originalEnv
          replaced = false
          replacement = null
          return true
        } catch {
          return false
        }
      }
      if (packageManager.env !== originalEnv) return false
      return applyEnvOverlay(originalEnv, originalSnapshot)
    },
  }
}

/**
 * CLI launchers expose no profileContext.packageManager, while the Desktop
 * launcher does. Only the plugin manager consumes this optional field. When
 * it is absent, inject a compatible invocation carrying our proxy overlay and
 * restore the original descriptor on unload or follow mode. Feature-detection
 * keeps the plugin safe if a Host does not expose the manager's command.
 */
export function createCliPackageManagerHandle(profileContext, getPluginManager) {
  if (!profileContext || typeof profileContext !== 'object') return null
  const original = Object.getOwnPropertyDescriptor(profileContext, 'packageManager')
  if (original !== undefined) {
    if (!('value' in original) || original.value !== undefined) return null
  } else if (!Object.isExtensible(profileContext)) {
    return null
  }
  let injected = false
  let injectedValue = null
  let ownershipLost = false
  const managerOf = () => {
    try {
      return typeof getPluginManager === 'function' ? getPluginManager() : null
    } catch {
      return null
    }
  }
  return {
    get available() { return true },
    get source() { return 'cli-package-manager' },
    canWrite() {
      const manager = managerOf()
      if (typeof manager?.pnpmCommand !== 'string' || manager.pnpmCommand.trim() === '') return false
      if (ownershipLost && profileContext.packageManager !== undefined) return false
      return profileContext.packageManager === undefined || profileContext.packageManager === injectedValue
    },
    apply(overlay) {
      const manager = managerOf()
      const command = manager?.pnpmCommand
      if (typeof command !== 'string' || command.trim() === '') return false
      if (profileContext.packageManager !== undefined && profileContext.packageManager !== injectedValue) return false
      ownershipLost = false
      const env = {}
      for (const [key, value] of Object.entries(overlay || {})) {
        if (value !== undefined) env[key] = value
      }
      try {
        const next = { command, args: [], env }
        profileContext.packageManager = next
        injected = true
        injectedValue = next
        return true
      } catch {
        return false
      }
    },
    restore() {
      if (injected) {
        // Another owner replaced the value. Never delete or restore over it.
        if (profileContext.packageManager !== injectedValue) {
          injected = false
          injectedValue = null
          ownershipLost = true
          return false
        }
        try {
          if (original !== undefined) Object.defineProperty(profileContext, 'packageManager', original)
          else delete profileContext.packageManager
          injected = false
          injectedValue = null
          ownershipLost = false
          return true
        } catch {
          // Leave the descriptor for a later retry on unload if this Host forbids restoring it.
          return false
        }
      }
      // A previous restore could not take ownership back from an external writer.
      if (ownershipLost) return false
      return true
    },
  }
}

function normalizeOrThrow(input) {
  const result = normalizeConfig(input)
  if (!result.ok) throw new ProxyConfigError(result.errors)
  return result.config
}

function diagnosticsWarning(code, message) {
  return {
    code,
    severity: code === 'proxyLibraryDiagnostic' ? 'info' : 'warn',
    ...(message ? { message: sanitizeText(message) } : {}),
  }
}

export class ProxyController {
  constructor({ transport, processEnv = process.env, packageManager, baseline, installer }) {
    this.transport = transport
    this.processEnv = processEnv
    this.baseline = baseline ?? captureBaseline({ processEnv, transport, packageManager })
    this.baselineProcessEnv = snapshotProxyEnv(processEnv)
    this.installer = installer === undefined ? createInstallerEnvHandle(packageManager) : installer
    this.queue = Promise.resolve()
    this.disposeLayer = null
    this.retiringLayers = new Set()
    this.currentConfig = null
    this.currentEffective = null
    this.appliedSignature = null
    this.startupSignature = null
    this.initialized = false
    this.changedAtRuntime = false
    this.lastAppliedAt = null
    this.installerOverlayApplied = false
    this.installerRestoreFailed = false
    this.libraryDiagnostics = []
    this.warnings = []
  }

  /** Serialize updates so rapid saves cannot interleave dispatcher swaps. */
  enqueue(task) {
    const next = this.queue.then(task, task)
    this.queue = next.then(() => undefined, () => undefined)
    return next
  }

  /** Normalize a raw config (or volatile fields) and install it. */
  apply(input, options = {}) {
    let normalized
    try {
      normalized = normalizeOrThrow(input)
    } catch (error) {
      return Promise.reject(error)
    }
    return this.enqueue(() => this._apply(normalized, options))
  }

  /** Apply the current values of volatile config references. */
  applyFields(fields, options = {}) {
    return this.apply(readConfigFields(fields), options)
  }

  _restoreEnvironment() {
    const processRestored = applyEnvOverlay(this.processEnv, this.baselineProcessEnv)
    const installerRestored = this.installer ? this.installer.restore() !== false : true
    this.installerRestoreFailed = !installerRestored
    return processRestored && installerRestored
  }

  async _safeRemoveLayer() {
    if (!this.disposeLayer) return
    const dispose = this.disposeLayer
    this.disposeLayer = null
    try {
      await dispose()
    } catch (error) {
      this.libraryDiagnostics = [diagnosticsWarning('proxyLibraryDiagnostic', `Restore failed: ${error?.message ?? error}`)]
    }
  }

  /**
   * Switch layers without waiting for graceful connection drain. DSH's
   * disposer restores the global dispatcher and environment synchronously;
   * its returned promise resolves after already-dispatched requests finish.
   * Keeping that promise in the background lets in-flight streams complete on
   * their original proxy while new requests immediately use the next layer.
   */
  _retireLayer() {
    if (!this.disposeLayer) return
    const dispose = this.disposeLayer
    this.disposeLayer = null
    let promise
    try {
      promise = Promise.resolve(dispose()).catch(error => {
        this.libraryDiagnostics.push(diagnosticsWarning('proxyLibraryDiagnostic', `Retire failed: ${error?.message ?? error}`))
      })
    } catch (error) {
      promise = Promise.resolve()
      this.libraryDiagnostics.push(diagnosticsWarning('proxyLibraryDiagnostic', `Retire failed: ${error?.message ?? error}`))
    }
    this.retiringLayers.add(promise)
    void promise.finally(() => { this.retiringLayers.delete(promise) })
  }

  async _drainRetiringLayers() {
    while (this.retiringLayers.size > 0) {
      await Promise.all([...this.retiringLayers])
    }
  }

  async _apply(config, options) {
    const signature = configSignature(config)
    if (this.initialized && signature === this.appliedSignature && !options.force) return this.state()
    return this._applyAttempt(config, options, true)
  }

  /**
   * One installation attempt. A failed runtime change is rolled back through
   * a separate, non-recursive attempt; the rollback never rolls back again.
   */
  async _applyAttempt(config, options, allowRollback) {
    const signature = configSignature(config)
    const previousConfig = this.currentConfig
    try {
      this._retireLayer()
      this._restoreEnvironment()
      this.libraryDiagnostics = []
      const effective = buildEffectiveConfig(config, this.baseline)

      if (config.mode !== 'follow') {
        const lookupRecord = config.mode === 'direct'
          ? {}
          : policyEnvironmentFor(config, effective)
        const disposeLayer = await this.transport.installProxyFromEnvironment(
          envLookupOf(lookupRecord),
          message => {
            const text = sanitizeText(message)
            if (text !== '' && !this.libraryDiagnostics.some(item => item.message === text)) {
              this.libraryDiagnostics.push(diagnosticsWarning('proxyLibraryDiagnostic', text))
            }
          },
        )
        this.disposeLayer = disposeLayer
        if (!applyEnvOverlay(this.processEnv, childOverlayForEffective(effective))) {
          throw new Error('Could not update the Host process proxy environment')
        }
      }

      if (this.installer) {
        if (config.mode === 'follow') {
          this.installerOverlayApplied = false
        } else {
          this.installerOverlayApplied = this.installer.apply(childOverlayForEffective(effective))
        }
      } else {
        this.installerOverlayApplied = false
      }

      this.currentConfig = config
      this.currentEffective = effective
      this.appliedSignature = signature
      this.initialized = true
      this.lastAppliedAt = new Date().toISOString()
      if (this.startupSignature === null && !options.runtimeChange) this.startupSignature = signature
      if (options.runtimeChange) {
        this.changedAtRuntime = this.startupSignature !== null && signature !== this.startupSignature
      }
      this._rebuildWarnings()
      return this.state()
    } catch (error) {
      await this._safeRemoveLayer()
      this._restoreEnvironment()
      let rolledBack = false
      if (previousConfig && allowRollback) {
        try {
          await this._applyAttempt(previousConfig, { runtimeChange: false, force: true }, false)
          rolledBack = true
        } catch {
          await this._safeRemoveLayer()
          this._restoreEnvironment()
        }
      }
      if (rolledBack) {
        this.warnings.push(diagnosticsWarning('applyFailedRolledBack', error?.message ?? String(error)))
      } else {
        this.currentConfig = null
        this.currentEffective = null
        this.appliedSignature = null
        this.initialized = false
        this.installerOverlayApplied = false
        this.warnings = [diagnosticsWarning('applyFailed', error?.message ?? String(error))]
      }
      throw error
    }
  }

  _rebuildWarnings() {
    const warnings = [...this.libraryDiagnostics]
    if (this.currentConfig?.mode !== 'follow' && this.installer && !this.installerOverlayApplied) {
      warnings.push(diagnosticsWarning('installerOverlayUnavailable'))
    }
    if (this.installerRestoreFailed) warnings.push(diagnosticsWarning('installerRestoreFailed'))
    if (this.currentConfig?.mode === 'manual' && this.currentEffective) {
      const launchHttp = this.baseline.env.http_proxy || this.baseline.env.HTTP_PROXY
      const launchHttps = this.baseline.env.https_proxy || this.baseline.env.HTTPS_PROXY
      const launchAll = this.baseline.env.all_proxy || this.baseline.env.ALL_PROXY
      if ((launchHttp || launchHttps || launchAll)
        && (launchHttp !== this.currentEffective.httpProxy || launchHttps !== this.currentEffective.httpsProxy)) {
        warnings.push(diagnosticsWarning('launchProxyMayOverrideChildren'))
      }
    }
    this.warnings = warnings
  }

  /** Human-readable redacted baseline for state/detail views. */
  describeBaseline() {
    return {
      httpProxy: redactProxyUrl(this.baseline.policy.httpProxy),
      httpsProxy: redactProxyUrl(this.baseline.policy.httpsProxy),
      noProxy: this.baseline.policy.noProxy || '',
      hasLaunchProxy: Boolean(
        this.baseline.policy.httpProxy || this.baseline.policy.httpsProxy
        || this.baseline.env.http_proxy || this.baseline.env.HTTP_PROXY
        || this.baseline.env.https_proxy || this.baseline.env.HTTPS_PROXY
        || this.baseline.env.all_proxy || this.baseline.env.ALL_PROXY,
      ),
    }
  }

  state() {
    const config = this.currentConfig ? { ...this.currentConfig } : { ...CONFIG_DEFAULTS }
    const effective = this.currentEffective
      ? describeEffective(this.currentEffective)
      : describeEffective(buildEffectiveConfig(config, this.baseline))
    return {
      config,
      effective,
      runtime: {
        initialized: this.initialized,
        mode: this.currentConfig?.mode ?? null,
        proxyLayerInstalled: this.disposeLayer !== null,
        installerDetected: this.installer !== null,
        installerOverlayApplied: this.installerOverlayApplied,
        changedAtRuntime: this.changedAtRuntime,
        restartRecommended: this.changedAtRuntime && this.currentConfig?.mode !== 'follow',
        lastAppliedAt: this.lastAppliedAt,
      },
      baseline: this.describeBaseline(),
      warnings: this.warnings.map(item => ({ ...item })),
    }
  }

  /** Diagnostic row for the installer overlay, without mutating the environment. */
  installerPreviewCheck(config) {
    if (config.mode === 'follow') {
      return { id: 'installer', status: 'skip', code: 'followMode' }
    }
    if (!this.installer) {
      return { id: 'installer', status: 'skip', code: 'noPackageManager' }
    }
    if (!this.installer.canWrite()) {
      return { id: 'installer', status: 'warn', code: 'installerOverlayUnavailable' }
    }
    if (this.initialized && this.appliedSignature === configSignature(config)) {
      return this.installerOverlayApplied
        ? { id: 'installer', status: 'pass', code: 'synchronized' }
        : { id: 'installer', status: 'warn', code: 'installerOverlayUnavailable' }
    }
    return {
      id: 'installer',
      status: 'pass',
      code: 'willSyncOnSave',
    }
  }

  /** Re-apply the overlay after a late-mounted plugin manager becomes available. */
  refreshInstallerEnvironment() {
    return this.enqueue(() => {
      if (!this.installer || !this.initialized || !this.currentConfig || !this.currentEffective) return this.state()
      if (this.currentConfig.mode === 'follow') {
        this.installerRestoreFailed = this.installer.restore() === false
        this.installerOverlayApplied = false
      } else {
        this.installerOverlayApplied = this.installer.apply(childOverlayForEffective(this.currentEffective))
      }
      this._rebuildWarnings()
      return this.state()
    })
  }

  async _dispose() {
    // DSH's disposer restores the global dispatcher and environment
    // synchronously, then drains streams in the background. Do not hold up
    // plugin unload or disable actions on a long model stream.
    this._retireLayer()
    this._restoreEnvironment()
    this.currentConfig = null
    this.currentEffective = null
    this.appliedSignature = null
    this.startupSignature = null
    this.initialized = false
    this.changedAtRuntime = false
    this.installerOverlayApplied = false
    this.lastAppliedAt = null
  }

  /** Restore the launcher policy and original environment. */
  dispose() {
    return this.enqueue(() => this._dispose())
  }
}
