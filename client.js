window.__ModuleLoader__.load({
  id: 'dsh-plugin-local-proxy',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'dsh-plugin-local-proxy'
    const API = 'api/dsh-proxy'
    const DEFAULT_FORM = {
      mode: 'follow',
      scheme: 'http',
      host: '127.0.0.1',
      port: 7890,
      httpProxy: '',
      httpsProxy: '',
      bypass: '',
      timeoutMs: 8000,
    }
    const FIELD_INPUT_IDS = {
      scheme: 'dsh-proxy-scheme',
      host: 'dsh-proxy-host',
      port: 'dsh-proxy-port',
      httpProxy: 'dsh-proxy-http-url',
      httpsProxy: 'dsh-proxy-https-url',
      bypass: 'dsh-proxy-bypass',
      timeoutMs: 'dsh-proxy-timeout',
    }

    const zh = {
      title: '网络代理',
      subtitle: '为 DSH 的模型调用、联网工具、插件市场和安装器配置本地代理。',
      loading: '正在读取代理配置…',
      retry: '重试',
      loadError: '无法读取代理配置。请确认插件仍在运行，然后重试。',
      modeLegend: '代理模式',
      'mode.follow': '跟随现有配置',
      'mode.follow.desc': '保留 DSH 启动时已有的代理设置，不修改网络路径。',
      'mode.manual': '手动代理',
      'mode.manual.desc': '让 DSH 的模型请求、联网工具和插件安装器使用本地 HTTP/HTTPS 代理。',
      'mode.direct': '强制直连',
      'mode.direct.desc': '忽略启动时的代理设置；需要代理的网络可能无法访问。',
      manualLegend: '本地代理地址',
      scheme: '代理协议',
      host: '代理地址',
      port: '端口',
      manualHint: '首版仅支持本机回环地址（如 127.0.0.1）和免认证代理。多数代理软件的 HTTP 或 Mixed 端口可直接使用。',
      hostPlaceholder: '127.0.0.1',
      portPlaceholder: '7890',
      advanced: '高级设置',
      httpProxy: 'HTTP 代理 URL（可选）',
      httpsProxy: 'HTTPS 代理 URL（可选）',
      proxyOverrideHint: '留空时 HTTP 和 HTTPS 都使用上面的主代理；填写后只覆盖对应协议。',
      bypass: '直连域名（NO_PROXY）',
      bypassPlaceholder: 'localhost, .internal.example',
      bypassHint: '使用逗号或换行分隔。本机回环地址始终直连；填写 * 可让所有目标直连。',
      timeout: '检测超时（毫秒）',
      timeoutHint: '范围为 1000–60000，每次连接检测单独计时。',
      save: '保存并应用',
      saving: '正在保存…',
      test: '测试连接',
      testing: '正在测试…',
      cancelTest: '取消检测',
      reset: '恢复默认（跟随启动设置）',
      resetConfirm: '确认恢复默认',
      resetCancel: '取消',
      resetHint: '恢复默认会保存为“跟随现有配置”，停止手动代理并清空自定义高级设置。请再次点击确认。',
      resetting: '正在恢复…',
      unsaved: '有未保存的修改',
      saved: '代理配置已保存并应用。',
      resetDone: '已恢复默认配置：跟随现有配置。',
      'summary.loading': '正在读取代理设置…',
      'summary.error': '代理设置暂时不可用',
      'current.title': '当前生效设置',
      'current.http': 'HTTP 代理',
      'current.https': 'HTTPS 代理',
      'current.bypass': '直连规则',
      'current.none': '不经过代理',
      'current.unset': '未设置',
      'current.source': '来源',
      'current.source.launch': '启动环境',
      'current.source.manual': '手动配置',
      'current.source.direct': '强制直连',
      'current.installer': '安装器同步',
      'current.baseline': '启动时代理',
      'current.installer.applied': '已同步到插件安装器子进程',
      'current.installer.pending': '将在保存后同步',
      'current.installer.follow': '跟随启动环境，不接管安装器环境',
      'current.installer.unavailable': '未同步到插件安装器',
      'current.installer.none': '当前 Host 未提供内置包管理器',
      'current.restart': 'Host 代理策略已变更。请查看安装器同步状态。如果社区插件市场仍使用旧代理，请完全重启 DSH。',
      'warning.title': '需要注意',
      'warning.installerOverlayUnavailable': 'DSH 的插件安装器环境不可写，无法强制同步新代理。请重启 DSH 或检查现有代理配置。',
      'warning.installerRestoreFailed': '插件安装器环境已被其他设置接管，或其恢复操作失败。本插件没有覆盖外部值；请检查并重启 DSH 以确认安装器设置。',
      'warning.launchProxyMayOverrideChildren': 'DSH 启动时已设置代理变量。部分工具启动的子进程可能继续使用原代理。',
      'warning.processEnvConflict': '其他组件修改了 Host 的代理环境变量。已保留外部修改，部分子进程的网络路径可能与 Host 不同。',
      'warning.proxyLibraryDiagnostic': 'DSH 代理模块报告了一条诊断。',
      'warning.invalidStoredConfig': '已保存的配置无效。请检查当前生效设置，重新保存或恢复默认。',
      'warning.storedConfigDiverged': '已保存的设置可能与当前生效设置不一致。请重新保存或恢复默认。',
      'warning.applyFailedFallback': '无法应用已保存的代理，当前暂时跟随启动环境。',
      'warning.applyFailed': '代理配置未能应用，请检查当前网络设置。',
      'warning.applyFailedRolledBack': '新配置未能应用，运行时已恢复之前的代理策略。',
      'warning.generic': '代理运行时报告了一个问题。',
      'test.legend': '网络连接检测',
      'test.desc': '只验证当前表单中的配置，不会自动保存。收到任何 HTTP 响应都说明目标可达；5xx、代理拒绝或网络错误会标记为失败。',
      'test.saved': '当前表单与已保存配置一致。',
      'test.unsaved': '正在测试未保存的草稿；点击“保存并应用”后才会生效。',
      'test.ok': '检测通过',
      'test.warn': '通过，但有注意事项',
      'test.failed': '存在失败项',
      'test.incomplete': '检测未完成',
      'test.noTargets': '未检测任何网络目标，请重试。',
      'test.cancelled': '检测已取消，未更改代理。',
      'test.summary': '{passed} 通过 · {warn} 注意 · {fail} 失败',
      'test.hint': '“测试连接”只检查当前表单，不保存，也不会切换正在使用的代理。',
      'test.duration': '耗时 {ms} 毫秒',
      'test.at': '检测时间 {time}',
      'test.empty': '还没有检测结果。',
      'diag.targets.localProxy': '本地代理端口',
      'diag.targets.discovery': '获取检测目标',
      'diag.targets.proxyPrivacy': '启动代理隐私设置',
      'diag.codes.proxyDetailsOmitted': '本次检测仅使用代理协议、主机和端口。需要认证的代理可能拒绝检测请求。',
      'diag.codes.discoveryTimeout': '读取服务配置超时，部分检测目标可能使用默认地址。',
      'diag.codes.discoveryFailed': '无法读取服务配置，部分检测目标可能使用默认地址。',
      'diag.codes.noTargets': '没有可用的网络检测目标。',
      'diag.targets.deepseek': 'DeepSeek API',
      'diag.targets.officialMarket': '官方插件市场索引',
      'diag.targets.communityMarket': '社区插件市场目录',
      'diag.targets.npmRegistry': 'npm 仓库元数据',
      'diag.targets.github': 'GitHub',
      'diag.targets.installer': '插件安装器环境',
      'diag.status.pass': '通过',
      'diag.status.fail': '失败',
      'diag.status.warn': '注意',
      'diag.status.skip': '跳过',
      'diag.codes.ok': '连接正常',
      'diag.codes.httpError': '目标返回 HTTP {status}',
      'diag.codes.directMode': '当前为强制直连，不检测本地代理端口',
      'diag.codes.noProxyConfigured': '当前启动配置未设置 HTTP(S) 代理',
      'diag.codes.followMode': '跟随现有配置，无需写入安装器环境',
      'diag.codes.noPackageManager': '当前 Host 未提供内置包管理器，安装器使用正常子进程配置',
      'diag.codes.willSyncOnSave': '保存后会把代理环境同步到插件安装器',
      'diag.codes.synchronized': '代理环境已同步到插件安装器',
      'diag.codes.installerOverlayUnavailable': '插件安装器环境不可写，无法同步代理',
      'diag.codes.proxyAuthRequired': '代理要求认证；首版不支持用户名和密码',
      'diag.codes.timeout': '连接超时',
      'diag.codes.dnsFailed': '无法解析域名',
      'diag.codes.connectionRefused': '连接被拒绝，请检查代理地址和端口',
      'diag.codes.connectionReset': '连接被对方重置',
      'diag.codes.certificate': 'TLS 证书校验失败',
      'diag.codes.network': '网络请求失败',
      'diag.codes.aborted': '检测已取消',
      'diag.codes.dispatcherUnavailable': '无法创建检测用代理连接',
      'diag.detail': '技术详情',
      'diag.target': '目标',
      'unit.ms': '毫秒',
      'error.prefix': '操作失败：',
      'error.INVALID_CONFIG': '配置未通过校验，请检查以下项目。',
      'error.CONFIG_UNAVAILABLE': '当前 Host 没有提供配置编辑服务，无法保存设置。',
      'error.SAVE_FAILED': '保存配置失败，请稍后重试。',
      'error.APPLY_FAILED': '新代理未能应用，请检查当前生效设置和提示。',
      'error.INVALID_BODY': '请求内容格式无效。',
      'error.HOST_UNAVAILABLE': '无法连接 DSH Host，请确认应用仍在运行。',
      'error.generic': '发生未知错误。',
      'validation.title': '请检查以下配置：',
      'field.mode': '代理模式',
      'field.scheme': '代理协议',
      'field.host': '代理地址',
      'field.port': '端口',
      'field.httpProxy': 'HTTP 代理 URL',
      'field.httpsProxy': 'HTTPS 代理 URL',
      'field.bypass': '直连域名',
      'field.timeoutMs': '检测超时',
      'validation.invalidMode': '不是受支持的代理模式',
      'validation.invalidScheme': '只支持 HTTP 或 HTTPS',
      'validation.hostRequired': '不能为空',
      'validation.invalidHost': '地址格式无效',
      'validation.proxyMustBeLoopback': '必须填写本机回环地址（127.0.0.1、localhost 或 ::1）',
      'validation.invalidPort': '端口必须是 1–65535 的整数',
      'validation.invalidProxyUrl': '必须是有效的 http:// 或 https:// 地址，不能包含路径、查询参数或片段',
      'validation.unsupportedProxyScheme': '只支持 http:// 或 https:// 代理',
      'validation.credentialsUnsupported': '首版不支持在代理 URL 中填写用户名或密码',
      'validation.invalidBypass': '直连条目只能包含主机名、域名后缀、IP 或端口，不能包含协议或路径',
      'validation.invalidTimeout': '超时必须是 1000–60000 的整数',
    }

    const en = {
      title: 'Network proxy',
      subtitle: 'Configure a local proxy for DSH model calls, web tools, the plugin market, and the installer.',
      loading: 'Reading proxy settings…',
      retry: 'Retry',
      loadError: 'Could not read proxy settings. Confirm the plugin is still running, then try again.',
      modeLegend: 'Proxy mode',
      'mode.follow': 'Follow existing settings',
      'mode.follow.desc': 'Keep the proxy setup that DSH had at launch and do not change the network path.',
      'mode.manual': 'Manual proxy',
      'mode.manual.desc': 'Use a local HTTP/HTTPS proxy for DSH model requests, web tools, and the plugin installer.',
      'mode.direct': 'Force direct',
      'mode.direct.desc': 'Ignore launch-time proxy settings. Networks that require a proxy may become unreachable.',
      manualLegend: 'Local proxy address',
      scheme: 'Proxy protocol',
      host: 'Proxy host',
      port: 'Port',
      manualHint: 'This release supports loopback addresses such as 127.0.0.1 and unauthenticated proxies. Most proxy apps work with their HTTP or Mixed port.',
      hostPlaceholder: '127.0.0.1',
      portPlaceholder: '7890',
      advanced: 'Advanced settings',
      httpProxy: 'HTTP proxy URL (optional)',
      httpsProxy: 'HTTPS proxy URL (optional)',
      proxyOverrideHint: 'Leave both blank to use the main proxy for HTTP and HTTPS. A value overrides only that protocol.',
      bypass: 'Bypass hosts (NO_PROXY)',
      bypassPlaceholder: 'localhost, .internal.example',
      bypassHint: 'Separate entries with commas or newlines. Loopback is always direct; * bypasses all targets.',
      timeout: 'Probe timeout (ms)',
      timeoutHint: 'Between 1000 and 60000; each connection probe has its own deadline.',
      save: 'Save and apply',
      saving: 'Saving…',
      test: 'Test connection',
      testing: 'Testing…',
      cancelTest: 'Cancel test',
      reset: 'Restore defaults (follow launch settings)',
      resetConfirm: 'Confirm reset to default',
      resetCancel: 'Cancel',
      resetHint: 'Restoring defaults saves “Follow existing settings”, stops the manual proxy, and clears custom advanced fields. Click again to confirm.',
      resetting: 'Restoring…',
      unsaved: 'Unsaved changes',
      saved: 'Proxy settings saved and applied.',
      resetDone: 'Defaults restored: follow existing settings.',
      'summary.loading': 'Reading proxy settings…',
      'summary.error': 'Proxy settings unavailable',
      'current.title': 'Active settings',
      'current.http': 'HTTP proxy',
      'current.https': 'HTTPS proxy',
      'current.bypass': 'Bypass rules',
      'current.none': 'Direct (no proxy)',
      'current.unset': 'Not set',
      'current.source': 'Source',
      'current.source.launch': 'Launch environment',
      'current.source.manual': 'Manual configuration',
      'current.source.direct': 'Forced direct',
      'current.installer': 'Installer sync',
      'current.baseline': 'Launch proxy',
      'current.installer.applied': 'Synced to plugin installer subprocesses',
      'current.installer.pending': 'Will sync after saving',
      'current.installer.follow': 'Following launch environment; installer unchanged',
      'current.installer.unavailable': 'Not synced to the plugin installer',
      'current.installer.none': 'This Host provides no bundled package manager',
      'current.restart': 'The Host proxy policy changed. Check installer sync above. Restart DSH if the community market still uses the old proxy.',
      'warning.title': 'Needs attention',
      'warning.installerOverlayUnavailable': 'DSH plugin installer environment is not writable, so the new proxy could not be forced for installs. Restart DSH or review existing proxy settings.',
      'warning.installerRestoreFailed': 'The plugin installer environment was taken over by another setting or could not be restored. This plugin did not overwrite the external value; review installer settings and restart DSH.',
      'warning.launchProxyMayOverrideChildren': 'DSH had proxy variables at launch. Some child processes started by tools may still use the launch-time proxy.',
      'warning.processEnvConflict': 'Another component changed the Host proxy environment. Its changes were kept. Some child processes may now use a different route from the Host.',
      'warning.proxyLibraryDiagnostic': 'The DSH proxy module reported a diagnostic.',
      'warning.invalidStoredConfig': 'The saved configuration is invalid. Review the active settings, then save again or restore defaults.',
      'warning.storedConfigDiverged': 'Saved settings may differ from the active ones. Save again or restore defaults.',
      'warning.applyFailedFallback': 'The saved proxy could not be applied; DSH is following the launch environment for now.',
      'warning.applyFailed': 'The proxy configuration could not be applied. Check the active network settings.',
      'warning.applyFailedRolledBack': 'The new configuration could not be applied; the previous proxy was restored.',
      'warning.generic': 'The proxy runtime reported a problem.',
      'test.legend': 'Network diagnostics',
      'test.desc': 'Only tests the configuration in this form; nothing is saved. Any HTTP response proves reachability; 5xx, proxy rejection, and network errors are failures.',
      'test.saved': 'The form matches the saved configuration.',
      'test.unsaved': 'Testing an unsaved draft. Click Save and apply to make it active.',
      'test.ok': 'All checks passed',
      'test.warn': 'Passed with warnings',
      'test.failed': 'Some checks failed',
      'test.incomplete': 'Test incomplete',
      'test.noTargets': 'No network targets were tested. Try again.',
      'test.cancelled': 'Test cancelled; the proxy was not changed.',
      'test.summary': '{passed} passed · {warn} warnings · {fail} failed',
      'test.hint': 'Test connection only checks this form; it does not save or switch the active proxy.',
      'test.duration': '{ms} ms',
      'test.at': 'Tested at {time}',
      'test.empty': 'No test results yet.',
      'diag.targets.localProxy': 'Local proxy port',
      'diag.targets.discovery': 'Network target discovery',
      'diag.targets.proxyPrivacy': 'Launch proxy privacy',
      'diag.codes.proxyDetailsOmitted': 'This test uses only the proxy scheme, host and port. Proxies that require authentication may reject it.',
      'diag.codes.discoveryTimeout': 'Service discovery timed out. Some checks may use default addresses.',
      'diag.codes.discoveryFailed': 'Service settings were unavailable. Some checks may use default addresses.',
      'diag.codes.noTargets': 'No usable network targets were found.',
      'diag.targets.deepseek': 'DeepSeek API',
      'diag.targets.officialMarket': 'Official plugin market index',
      'diag.targets.communityMarket': 'Community plugin market catalog',
      'diag.targets.npmRegistry': 'npm registry metadata',
      'diag.targets.github': 'GitHub',
      'diag.targets.installer': 'Plugin installer environment',
      'diag.status.pass': 'Pass',
      'diag.status.fail': 'Fail',
      'diag.status.warn': 'Warning',
      'diag.status.skip': 'Skipped',
      'diag.codes.ok': 'Reachable',
      'diag.codes.httpError': 'Target returned HTTP {status}',
      'diag.codes.directMode': 'Forced direct mode does not probe a local proxy port',
      'diag.codes.noProxyConfigured': 'The launch configuration sets no HTTP(S) proxy',
      'diag.codes.followMode': 'Following launch settings; installer environment is unchanged',
      'diag.codes.noPackageManager': 'No bundled package manager; installers use normal child-process settings',
      'diag.codes.willSyncOnSave': 'The installer receives this proxy environment after saving',
      'diag.codes.synchronized': 'Proxy environment is already synced to the plugin installer',
      'diag.codes.installerOverlayUnavailable': 'Installer environment is not writable; proxy cannot be synced',
      'diag.codes.proxyAuthRequired': 'The proxy requires authentication; this release does not support passwords',
      'diag.codes.timeout': 'Connection timed out',
      'diag.codes.dnsFailed': 'Could not resolve hostname',
      'diag.codes.connectionRefused': 'Connection refused; check proxy address and port',
      'diag.codes.connectionReset': 'Connection was reset',
      'diag.codes.certificate': 'TLS certificate verification failed',
      'diag.codes.network': 'Network request failed',
      'diag.codes.aborted': 'Test was cancelled',
      'diag.codes.dispatcherUnavailable': 'Could not create a probe dispatcher',
      'diag.detail': 'Technical details',
      'diag.target': 'Target',
      'unit.ms': 'ms',
      'error.prefix': 'Operation failed: ',
      'error.INVALID_CONFIG': 'Configuration validation failed. Review the fields below.',
      'error.CONFIG_UNAVAILABLE': 'This Host does not expose configuration editing, so settings cannot be saved.',
      'error.SAVE_FAILED': 'Saving the configuration failed. Try again.',
      'error.APPLY_FAILED': 'The new proxy could not be applied. Review the active settings and notices.',
      'error.INVALID_BODY': 'The request body is invalid.',
      'error.HOST_UNAVAILABLE': 'Could not reach the DSH Host. Confirm the app is still running.',
      'error.generic': 'An unexpected error occurred.',
      'validation.title': 'Check these settings:',
      'field.mode': 'Proxy mode',
      'field.scheme': 'Proxy protocol',
      'field.host': 'Proxy host',
      'field.port': 'Port',
      'field.httpProxy': 'HTTP proxy URL',
      'field.httpsProxy': 'HTTPS proxy URL',
      'field.bypass': 'Bypass hosts',
      'field.timeoutMs': 'Probe timeout',
      'validation.invalidMode': 'Not a supported proxy mode',
      'validation.invalidScheme': 'Only HTTP or HTTPS is supported',
      'validation.hostRequired': 'Required',
      'validation.invalidHost': 'Host format is invalid',
      'validation.proxyMustBeLoopback': 'Must be a loopback address (127.0.0.1, localhost, or ::1)',
      'validation.invalidPort': 'Must be an integer from 1 to 65535',
      'validation.invalidProxyUrl': 'Must be a valid http:// or https:// address without path, query, or fragment',
      'validation.unsupportedProxyScheme': 'Only http:// or https:// proxies are supported',
      'validation.credentialsUnsupported': 'This release does not support usernames or passwords in proxy URLs',
      'validation.invalidBypass': 'Entries may contain hostnames, suffixes, IPs, or ports; protocols and paths are not allowed',
      'validation.invalidTimeout': 'Must be an integer from 1000 to 60000',
    }

    const CSS = `
      .dsh-proxy-page {
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        gap: 16px;
        width: 100%;
        max-width: 760px;
        color: var(--dsw-alias-label-primary);
        font-size: 14px;
        line-height: 1.55;
      }
      .dsh-proxy-page *, .dsh-proxy-page *::before, .dsh-proxy-page *::after { box-sizing: border-box; }
      .dsh-proxy-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px; }
      .dsh-proxy-title { margin: 0; font-size: 19px; font-weight: 650; letter-spacing: -0.01em; }
      .dsh-proxy-subtitle { margin: 4px 0 0; color: var(--dsw-alias-label-secondary); font-size: 13px; max-width: 56ch; }
      .dsh-proxy-card {
        border: 1px solid var(--dsw-alias-border-l1);
        background: var(--dsw-alias-bg-layer-1);
        border-radius: 12px;
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .dsh-proxy-card-title { margin: 0; font-size: 13px; font-weight: 650; color: var(--dsw-alias-label-secondary); letter-spacing: 0.01em; }
      .dsh-proxy-modes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
      .dsh-proxy-mode {
        display: flex; flex-direction: column; gap: 5px;
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 10px; padding: 12px; cursor: pointer;
        background: var(--dsw-alias-bg-base);
      }
      .dsh-proxy-mode[data-selected="true"] { border-color: var(--dsw-alias-brand-primary); }
      .dsh-proxy-mode input { accent-color: var(--dsw-alias-brand-primary); margin: 0 6px 0 0; width: 14px; height: 14px; }
      .dsh-proxy-mode:has(input:focus-visible) { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
      .dsh-proxy-mode input:focus-visible { outline: none; }
      .dsh-proxy-mode-title { display: flex; align-items: center; gap: 2px; font-weight: 600; font-size: 13px; }
      .dsh-proxy-mode-desc { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; }
      .dsh-proxy-grid { display: grid; grid-template-columns: minmax(0, 0.75fr) minmax(0, 1.6fr) minmax(0, 0.8fr); gap: 12px; }
      .dsh-proxy-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; margin: 0; }
      .dsh-proxy-label { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
      .dsh-proxy-input, .dsh-proxy-select, .dsh-proxy-textarea {
        width: 100%; font: inherit; font-size: 13px; color: var(--dsw-alias-label-primary);
        background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l2);
        border-radius: 8px; padding: 7px 10px; min-height: 36px;
      }
      .dsh-proxy-textarea { min-height: 76px; resize: vertical; line-height: 1.5; }
      .dsh-proxy-input:focus, .dsh-proxy-select:focus, .dsh-proxy-textarea:focus, .dsh-proxy-button:focus-visible, .dsh-proxy-advanced summary:focus-visible {
        outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; border-color: transparent;
      }
      .dsh-proxy-input:disabled, .dsh-proxy-select:disabled, .dsh-proxy-textarea:disabled { opacity: 0.6; cursor: not-allowed; }
      .dsh-proxy-hint { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.55; }
      .dsh-proxy-field-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 1.45; }
      .dsh-proxy-advanced { border-top: 1px solid var(--dsw-alias-border-l1); padding-top: 12px; display: flex; flex-direction: column; gap: 12px; }
      .dsh-proxy-advanced summary { cursor: pointer; font-weight: 600; font-size: 13px; color: var(--dsw-alias-label-primary); user-select: none; width: fit-content; }
      .dsh-proxy-advanced-inner { display: flex; flex-direction: column; gap: 12px; padding-top: 12px; }
      .dsh-proxy-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
      .dsh-proxy-button {
        appearance: none; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-primary); border-radius: 8px; padding: 7px 13px; min-height: 34px;
        font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;
      }
      .dsh-proxy-button:hover:not(:disabled) { border-color: var(--dsw-alias-label-secondary); }
      .dsh-proxy-button:disabled { opacity: 0.5; cursor: not-allowed; }
      .dsh-proxy-button-primary { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-2); }
      .dsh-proxy-button-quiet { background: transparent; border-color: transparent; color: var(--dsw-alias-label-secondary); }
      .dsh-proxy-button-quiet:hover:not(:disabled) { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l1); }
      .dsh-proxy-dirty { color: var(--dsw-alias-state-warn-primary); font-size: 12px; }
      .dsh-proxy-progress { height: 3px; width: 100%; overflow: hidden; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); }
      .dsh-proxy-progress-bar { width: 34%; height: 100%; border-radius: inherit; background: var(--dsw-alias-brand-primary); animation: dsh-proxy-slide 1.15s ease-in-out infinite; }
      @keyframes dsh-proxy-slide { 0% { transform: translateX(-115%); } 100% { transform: translateX(305%); } }
      @media (prefers-reduced-motion: reduce) { .dsh-proxy-progress-bar { animation: none; width: 100%; } }
      .dsh-proxy-alert { border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; padding: 10px 12px; font-size: 13px; display: flex; flex-direction: column; gap: 6px; background: var(--dsw-alias-bg-layer-1); }
      .dsh-proxy-alert[data-kind="error"] { border-color: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-state-error-primary); }
      .dsh-proxy-alert[data-kind="success"] { border-color: var(--dsw-alias-state-success-primary); color: var(--dsw-alias-state-success-primary); }
      .dsh-proxy-alert[data-kind="warn"] { border-color: var(--dsw-alias-state-warn-primary); }
      .dsh-proxy-alert-title { font-weight: 650; }
      .dsh-proxy-alert ul { margin: 0; padding-left: 18px; }
      .dsh-proxy-alert-detail { font-size: 12px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
      .dsh-proxy-runtime { border-top: 1px solid var(--dsw-alias-border-l1); padding-top: 12px; display: grid; gap: 8px; }
      .dsh-proxy-runtime-title { margin: 0; font-size: 12px; font-weight: 650; color: var(--dsw-alias-label-secondary); }
      .dsh-proxy-runtime-grid { display: grid; grid-template-columns: 110px minmax(0, 1fr); gap: 5px 12px; font-size: 12px; }
      .dsh-proxy-runtime-label { color: var(--dsw-alias-label-secondary); }
      .dsh-proxy-runtime-value { overflow-wrap: anywhere; color: var(--dsw-alias-label-primary); }
      .dsh-proxy-state-pass { color: var(--dsw-alias-state-success-primary); }
      .dsh-proxy-state-fail { color: var(--dsw-alias-state-error-primary); }
      .dsh-proxy-state-warn { color: var(--dsw-alias-state-warn-primary); }
      .dsh-proxy-state-skip { color: var(--dsw-alias-state-idle-primary); }
      .dsh-proxy-diag-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
      .dsh-proxy-diag-summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px 12px; }
      .dsh-proxy-diag-summary strong { font-size: 14px; }
      .dsh-proxy-diag-meta { color: var(--dsw-alias-label-secondary); font-size: 12px; }
      .dsh-proxy-diag-list { display: flex; flex-direction: column; border-top: 1px solid var(--dsw-alias-border-l1); }
      .dsh-proxy-diag-row { display: grid; grid-template-columns: 22px minmax(0, 1fr) auto; align-items: start; gap: 4px 8px; padding: 10px 0; border-bottom: 1px solid var(--dsw-alias-border-l1); }
      .dsh-proxy-diag-row:last-child { border-bottom: 0; }
      .dsh-proxy-diag-symbol { font-weight: 700; font-size: 14px; line-height: 1.5; text-align: center; }
      .dsh-proxy-diag-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .dsh-proxy-diag-name { font-weight: 600; font-size: 13px; }
      .dsh-proxy-diag-detail { font-size: 12px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
      .dsh-proxy-diag-side { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; padding-left: 8px; }
      .dsh-proxy-diag-status { font-weight: 600; font-size: 12px; white-space: nowrap; }
      .dsh-proxy-diag-latency { font-size: 12px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
      .dsh-proxy-tech { font-size: 12px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
      .dsh-proxy-tech summary { cursor: pointer; width: fit-content; }
      .dsh-proxy-tech code { display: block; margin-top: 4px; padding: 6px 8px; border-radius: 6px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); white-space: pre-wrap; word-break: break-word; font-size: 11px; }
      .dsh-proxy-pill { border: 1px solid var(--dsw-alias-border-l2); border-radius: 999px; padding: 3px 9px; font-size: 11px; font-weight: 600; white-space: nowrap; color: var(--dsw-alias-label-secondary); }
      .dsh-proxy-pill[data-mode="manual"] { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); }
      .dsh-proxy-pill[data-mode="direct"] { border-color: var(--dsw-alias-state-warn-primary); color: var(--dsw-alias-state-warn-primary); }
      @media (max-width: 620px) {
        .dsh-proxy-modes { grid-template-columns: 1fr; }
        .dsh-proxy-grid { grid-template-columns: 1fr 1fr; }
        .dsh-proxy-grid > :nth-child(2) { grid-column: 1 / -1; grid-row: 1; }
        .dsh-proxy-runtime-grid { grid-template-columns: 92px minmax(0, 1fr); }
        .dsh-proxy-card { padding: 13px; }
        .dsh-proxy-diag-row { grid-template-columns: 22px minmax(0, 1fr); }
        .dsh-proxy-diag-side { grid-column: 2; flex-direction: row; align-items: baseline; padding-left: 0; gap: 8px; }
      }
    `

    function tf(t, key, params) {
      let text = t(key)
      if (params) {
        for (const name of Object.keys(params)) text = text.split(`{${name}}`).join(String(params[name]))
      }
      return text
    }

    function normalizeLoaded(config) {
      const result = { ...DEFAULT_FORM }
      if (config && typeof config === 'object') {
        for (const key of Object.keys(DEFAULT_FORM)) {
          if (config[key] !== undefined && config[key] !== null) result[key] = config[key]
        }
      }
      return result
    }

    function candidateFromForm(form) {
      const asNumber = value => {
        if (value === '' || value === null || value === undefined) return ''
        const number = Number(value)
        return Number.isFinite(number) ? number : value
      }
      return { ...form, port: asNumber(form.port), timeoutMs: asNumber(form.timeoutMs) }
    }

    async function apiRequest(path, init) {
      const options = { cache: 'no-store', credentials: 'same-origin', ...(init || {}) }
      options.headers = { accept: 'application/json', ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(options.headers || {}) }
      let response
      try {
        response = await fetch(`${API}/${path}`, options)
      } catch (error) {
        if (error && (error.name === 'AbortError' || error.name === 'TimeoutError' || error.code === 'ABORT_ERR')) throw error
        const wrapped = new Error(error && error.message ? error.message : 'Host unreachable')
        wrapped.code = 'HOST_UNAVAILABLE'
        throw wrapped
      }
      const text = await response.text()
      let payload
      try {
        payload = text.trim() === '' ? null : JSON.parse(text)
      } catch {
        payload = null
      }
      if (!response.ok || !payload || payload.ok !== true) {
        const info = payload && typeof payload === 'object' && payload.error && typeof payload.error === 'object' ? payload.error : {}
        const error = new Error(typeof info.message === 'string' && info.message !== '' ? info.message : `HTTP ${response.status}`)
        error.code = typeof info.code === 'string' ? info.code : `HTTP_${response.status}`
        error.status = response.status
        error.fields = Array.isArray(info.fields) ? info.fields : []
        throw error
      }
      return payload.value
    }

    function describeFailure(error, t) {
      const code = error && error.code ? error.code : ''
      if (code === 'INVALID_CONFIG' && Array.isArray(error.fields) && error.fields.length > 0) {
        const lines = error.fields.map(item => {
          const field = t(`field.${item.field}`)
          const message = t(`validation.${item.code}`)
          return `${field === `field.${item.field}` ? item.field : field}: ${message === `validation.${item.code}` ? item.code : message}`
        })
        return { message: t('error.INVALID_CONFIG'), lines, fields: error.fields.map(item => ({ ...item })) }
      }
      const known = [
        'CONFIG_UNAVAILABLE', 'SAVE_FAILED', 'APPLY_FAILED', 'INVALID_BODY',
        'HOST_UNAVAILABLE', 'INVALID_CONFIG',
      ]
      if (known.includes(code)) {
        return { message: t(`error.${code}`), detail: error && error.message ? error.message : '' }
      }
      return { message: t('error.generic'), detail: error && error.message ? error.message : '' }
    }

    function diagLabel(t, check) {
      if (check && typeof check.labelKey === 'string' && check.labelKey !== '') return t(check.labelKey)
      if (check && check.id === 'local-proxy') return t('diag.targets.localProxy')
      if (check && check.id === 'installer') return t('diag.targets.installer')
      if (check && check.kind === 'market') return t('diag.targets.communityMarket')
      return check && typeof check.id === 'string' ? check.id : t('test.legend')
    }

    function diagCodeText(t, check) {
      const code = check && typeof check.code === 'string' ? check.code : 'network'
      const text = tf(t, `diag.codes.${code}`, { status: check && check.statusCode !== undefined && check.statusCode !== null ? check.statusCode : '?' })
      return text === `diag.codes.${code}` ? t('diag.codes.network') : text
    }

    function warningText(t, warning) {
      const code = warning && warning.code ? warning.code : ''
      const text = t(`warning.${code}`)
      if (text !== `warning.${code}`) return text
      if (code === 'proxyLibraryDiagnostic') return t('warning.proxyLibraryDiagnostic')
      return t('warning.generic')
    }

    function WarningNotice(props) {
      const { t, warnings, storedConfigErrors } = props
      if (!Array.isArray(warnings) || warnings.length === 0) return null
      const unique = []
      for (const warning of warnings) {
        const key = warning && warning.code ? warning.code : 'generic'
        const found = unique.find(item => item.key === key && item.message === (warning && warning.message ? warning.message : ''))
        if (!found) unique.push({ key, message: warning && warning.message ? String(warning.message) : '', raw: warning })
      }
      return h('div', { className: 'dsh-proxy-alert', 'data-kind': 'warn', role: 'status', 'aria-live': 'polite' },
        h('div', { className: 'dsh-proxy-alert-title' }, t('warning.title')),
        h('div', null, ...unique.map((item, index) => h('div', { key: `${item.key}-${index}` },
          h('div', null, warningText(t, item.raw)),
          item.raw && item.raw.code === 'invalidStoredConfig' && Array.isArray(storedConfigErrors) && storedConfigErrors.length > 0
            ? h('ul', { className: 'dsh-proxy-alert-detail' }, ...storedConfigErrors.map((error, position) => h('li', { key: `stored-${position}` },
              `${t(`field.${error.field}`) === `field.${error.field}` ? error.field : t(`field.${error.field}`)}: ${t(`validation.${error.code}`) === `validation.${error.code}` ? error.code : t(`validation.${error.code}`)}`)))
            : (item.message ? h('div', { className: 'dsh-proxy-alert-detail' }, item.message) : null)))),
      )
    }

    function RuntimeSummary(props) {
      const { t, data, form } = props
      const effective = data && data.effective ? data.effective : {}
      const runtime = data && data.runtime ? data.runtime : {}
      const baseline = data && data.baseline ? data.baseline : {}
      const sourceKey = effective.source === 'launch' ? 'current.source.launch' : effective.source === 'manual' ? 'current.source.manual' : 'current.source.direct'
      let installerText = t('current.installer.none')
      if (runtime.installerDetected) {
        if ((runtime.mode || effective.mode) === 'follow') installerText = t('current.installer.follow')
        else installerText = runtime.installerOverlayApplied ? t('current.installer.applied') : t('current.installer.unavailable')
      }
      const rows = [
        [t('current.source'), t(sourceKey)],
        [t('current.http'), effective.httpProxy ? effective.httpProxy : t('current.none')],
        [t('current.https'), effective.httpsProxy ? effective.httpsProxy : t('current.none')],
        [t('current.bypass'), effective.noProxy ? effective.noProxy : t('current.unset')],
        [t('current.installer'), installerText],
      ]
      if (baseline.hasLaunchProxy && effective.source !== 'launch') {
        rows.splice(1, 0, [t('current.baseline'), baseline.httpProxy || baseline.httpsProxy || t('current.none')])
      }
      return h('div', { className: 'dsh-proxy-runtime' },
        h('div', { className: 'dsh-proxy-runtime-grid' },
          ...rows.flatMap(([label, value], index) => [
            h('div', { key: `l-${index}`, className: 'dsh-proxy-runtime-label' }, label),
            h('div', { key: `v-${index}`, className: 'dsh-proxy-runtime-value' }, value),
          ])),
        runtime.restartRecommended ? h('div', { className: 'dsh-proxy-alert', 'data-kind': 'warn', role: 'status' },
          h('div', { className: 'dsh-proxy-alert-detail' }, t('current.restart'))) : null,
      )
    }

    function Diagnostics(props) {
      const { t, result, testing, localeTag } = props
      if (testing) {
        return h('div', { className: 'dsh-proxy-card' },
          h('div', { className: 'dsh-proxy-card-title' }, t('test.legend')),
          h('div', { className: 'dsh-proxy-progress', role: 'progressbar', 'aria-label': t('testing') },
            h('div', { className: 'dsh-proxy-progress-bar' })),
          h('div', { className: 'dsh-proxy-hint' }, t('testing')),
        )
      }
      if (!result) return null
      if (result.cancelled === true) {
        return h('div', { className: 'dsh-proxy-card' },
          h('div', { className: 'dsh-proxy-card-title' }, t('test.legend')),
          h('p', { className: 'dsh-proxy-hint', style: { margin: 0 }, role: 'status', 'aria-live': 'polite' }, t('test.cancelled')),
        )
      }
      const checks = Array.isArray(result.checks) ? result.checks : []
      const passedCount = checks.filter(check => check && check.status === 'pass').length
      const warningCount = checks.filter(check => check && check.status === 'warn').length
      const failedCount = checks.filter(check => check && check.status === 'fail').length
      const incomplete = result.incomplete || !checks.some(check => check && !['installer', 'local-proxy', 'discovery', 'proxy-privacy'].includes(check.id) && check.status !== 'skip')
      const hasFailures = failedCount > 0 || result.ok === false
      const hasWarnings = warningCount > 0
      const summaryKey = incomplete ? 'test.incomplete' : hasFailures ? 'test.failed' : hasWarnings ? 'test.warn' : 'test.ok'
      const summaryClass = incomplete ? 'dsh-proxy-state-warn' : hasFailures ? 'dsh-proxy-state-fail' : hasWarnings ? 'dsh-proxy-state-warn' : 'dsh-proxy-state-pass'
      return h('div', { className: 'dsh-proxy-card' },
        h('div', { className: 'dsh-proxy-card-title' }, t('test.legend')),
        h('div', { className: 'dsh-proxy-diag-head' },
          h('div', { className: 'dsh-proxy-diag-summary', role: 'status', 'aria-live': 'polite' },
            h('strong', { className: summaryClass }, t(summaryKey)),
            incomplete ? h('span', null, t('test.noTargets')) : null,
            h('span', { className: 'dsh-proxy-diag-meta' }, tf(t, 'test.summary', { passed: passedCount, warn: warningCount, fail: failedCount })),
            Number.isFinite(result.durationMs) ? h('span', { className: 'dsh-proxy-diag-meta' }, tf(t, 'test.duration', { ms: result.durationMs })) : null,
          ),
          result.testedAt ? h('span', { className: 'dsh-proxy-diag-meta' }, tf(t, 'test.at', { time: new Date(result.testedAt).toLocaleTimeString(localeTag || undefined) })) : null,
        ),
        h('p', { className: 'dsh-proxy-hint', style: { margin: 0 } }, t('test.desc')),
        h('p', { className: 'dsh-proxy-hint', style: { margin: 0 } }, result.saved ? t('test.saved') : t('test.unsaved')),
        h('div', { className: 'dsh-proxy-diag-list' },
          ...checks.map((check, index) => {
            const status = check && typeof check.status === 'string' ? check.status : 'fail'
            const symbol = status === 'pass' ? '✓' : status === 'fail' ? '×' : status === 'warn' ? '!' : '–'
            const statusClass = `dsh-proxy-state-${status === 'pass' || status === 'fail' || status === 'warn' ? status : 'skip'}`
            const statusText = t(`diag.status.${status}`)
            const target = check && check.target ? check.target : ''
            const latency = Number.isFinite(check && check.latencyMs) ? `${check.latencyMs} ${t('unit.ms')}` : ''
            const codeText = diagCodeText(t, check)
            const showMessage = check && typeof check.message === 'string' && check.message !== ''
            return h('div', { key: `diag-${index}`, className: 'dsh-proxy-diag-row' },
              h('div', { className: `dsh-proxy-diag-symbol ${statusClass}`, 'aria-hidden': 'true' }, symbol),
              h('div', { className: 'dsh-proxy-diag-main' },
                h('div', { className: 'dsh-proxy-diag-name' }, diagLabel(t, check)),
                h('div', { className: 'dsh-proxy-diag-detail' }, codeText, target ? ` · ${t('diag.target')}: ${target}` : ''),
                showMessage ? h('details', { className: 'dsh-proxy-tech' },
                  h('summary', null, t('diag.detail')),
                  h('code', null, check.message),
                ) : null,
              ),
              h('div', { className: 'dsh-proxy-diag-side' },
                h('span', { className: `dsh-proxy-diag-status ${statusClass}` }, statusText),
                latency ? h('span', { className: 'dsh-proxy-diag-latency' }, latency) : null,
              ),
            )
          }),
        ),
      )
    }

    function ProxySummary(props) {
      const locale = props && props.locale ? props.locale : null
      const [, bumpLocale] = React.useState(0)
      React.useEffect(() => {
        if (!locale || typeof locale.subscribe !== 'function') return undefined
        return locale.subscribe(() => bumpLocale(value => value + 1))
      }, [locale])
      const t = locale && typeof locale.bind === 'function' ? locale.bind(NS) : key => (zh[key] || en[key] || key)
      const [summary, setSummary] = React.useState({ status: 'loading', data: null })
      React.useEffect(() => {
        const controller = new AbortController()
        let active = true
        apiRequest('state', { method: 'GET', signal: controller.signal })
          .then(value => { if (active) setSummary({ status: 'ready', data: value }) })
          .catch(() => { if (active) setSummary({ status: 'error', data: null }) })
        return () => { active = false; controller.abort() }
      }, [])
      if (summary.status === 'loading') return h('span', null, t('summary.loading'))
      if (summary.status === 'error' || !summary.data) return h('span', null, t('summary.error'))
      const effective = summary.data.effective || {}
      let detail = t('mode.follow')
      if (effective.mode === 'manual') {
        detail = `${t('mode.manual')} · ${effective.httpProxy || ''}${effective.httpsProxy && effective.httpsProxy !== effective.httpProxy ? ` / ${effective.httpsProxy}` : ''}`
      } else if (effective.mode === 'direct') {
        detail = t('mode.direct')
      }
      return h('span', null, `${t('title')} · ${detail}`)
    }

    function ProxySettingsPage(props) {
      const locale = props && props.locale ? props.locale : null
      const [, bumpLocale] = React.useState(0)
      React.useEffect(() => {
        if (!locale || typeof locale.subscribe !== 'function') return undefined
        return locale.subscribe(() => bumpLocale(value => value + 1))
      }, [locale])
      const t = locale && typeof locale.bind === 'function' ? locale.bind(NS) : key => (zh[key] || en[key] || key)
      const [loadState, setLoadState] = React.useState({ status: 'loading', data: null })
      const [form, setForm] = React.useState(DEFAULT_FORM)
      const [dirty, setDirty] = React.useState(false)
      const [reloadKey, setReloadKey] = React.useState(0)
      const [savingAction, setSavingAction] = React.useState(null)
      const [testing, setTesting] = React.useState(false)
      const [feedback, setFeedback] = React.useState(null)
      const [testResult, setTestResult] = React.useState(null)
      const [confirmReset, setConfirmReset] = React.useState(false)
      const testAbort = React.useRef(null)
      const page = React.useRef(null)
      React.useEffect(() => () => testAbort.current?.abort(), [])
      const busy = savingAction !== null || testing
      React.useEffect(() => {
        if (busy || !feedback?.fields?.length || !page.current) return
        const invalid = page.current.querySelectorAll('[aria-invalid="true"]')
        for (const input of invalid) {
          const advanced = input.closest('details')
          if (advanced) advanced.open = true
        }
        invalid[0]?.focus()
      }, [feedback, busy])
      const summaryView = props && props.view === 'summary'
      const activeLocale = locale && typeof locale.getSnapshot === 'function' ? locale.getSnapshot().active : ''
      const localeTag = String(activeLocale || 'en').toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US'

      React.useEffect(() => {
        if (summaryView) return undefined
        const controller = new AbortController()
        let active = true
        setLoadState(previous => ({ status: 'loading', data: previous.data }))
        apiRequest('state', { method: 'GET', signal: controller.signal })
          .then(value => {
            if (!active) return
            setForm(normalizeLoaded(value.config))
            setLoadState({ status: 'ready', data: value })
            setDirty(Boolean(value.storedConfigInvalid || value.storedConfigDiverged))
          })
          .catch(error => {
            if (!active || (error && error.name === 'AbortError')) return
            setLoadState({ status: 'error', data: null, error })
          })
        return () => { active = false; controller.abort() }
      }, [reloadKey, summaryView])

      if (summaryView) return null

      function updateField(key, value) {
        setForm(previous => ({ ...previous, [key]: value }))
        setDirty(true)
        setConfirmReset(false)
        setFeedback(null)
        setTestResult(null)
      }

      async function save() {
        setSavingAction('save')
        setConfirmReset(false)
        setFeedback(null)
        try {
          const state = await apiRequest('save', { method: 'POST', body: JSON.stringify({ config: candidateFromForm(form) }) })
          setLoadState({ status: 'ready', data: state })
          setForm(normalizeLoaded(state.config))
          setDirty(false)
          setTestResult(previous => previous && previous.cancelled !== true ? { ...previous, saved: true } : null)
          setFeedback({ kind: 'success', message: t('saved') })
        } catch (error) {
          setFeedback({ kind: 'error', ...describeFailure(error, t) })
          try {
            const fresh = await apiRequest('state', { method: 'GET' })
            setLoadState({ status: 'ready', data: fresh })
          } catch {
            // Keep the original error feedback; a later page reload will retry state.
          }
        } finally {
          setSavingAction(null)
        }
      }

      async function reset() {
        if (!confirmReset) {
          setConfirmReset(true)
          return
        }
        setSavingAction('reset')
        setConfirmReset(false)
        setFeedback(null)
        try {
          const state = await apiRequest('reset', { method: 'POST', body: '{}' })
          setLoadState({ status: 'ready', data: state })
          setForm(normalizeLoaded(state.config))
          setDirty(false)
          setTestResult(null)
          setFeedback({ kind: 'success', message: t('resetDone') })
        } catch (error) {
          setFeedback({ kind: 'error', ...describeFailure(error, t) })
          try {
            const fresh = await apiRequest('state', { method: 'GET' })
            setLoadState({ status: 'ready', data: fresh })
          } catch {
            // Keep the original error feedback; a later page reload will retry state.
          }
        } finally {
          setSavingAction(null)
        }
      }

      async function test() {
        const controller = new AbortController()
        testAbort.current = controller
        setTesting(true)
        setFeedback(null)
        setTestResult(null)
        try {
          const result = await apiRequest('test', { method: 'POST', body: JSON.stringify({ config: candidateFromForm(form) }), signal: controller.signal })
          setTestResult(controller.signal.aborted ? { cancelled: true } : result)
        } catch (error) {
          if (controller.signal.aborted || (error && (error.name === 'AbortError' || error.code === 'ABORT_ERR'))) {
            setTestResult({ cancelled: true })
          } else {
            setFeedback({ kind: 'error', ...describeFailure(error, t) })
          }
        } finally {
          if (testAbort.current === controller) testAbort.current = null
          setTesting(false)
        }
      }

      function cancelTest() {
        if (testAbort.current) testAbort.current.abort()
      }

      const data = loadState.data
      const ready = loadState.status === 'ready' && data !== null
      const mode = form.mode
      const fieldErrors = feedback && feedback.kind === 'error' && Array.isArray(feedback.fields) ? feedback.fields : []
      const fieldError = key => fieldErrors.find(item => item && item.field === key)
      const fieldA11y = (key, describedBy) => {
        const error = fieldError(key)
        const errorId = error && FIELD_INPUT_IDS[key] ? `${FIELD_INPUT_IDS[key]}-error` : ''
        return {
          'aria-invalid': error ? 'true' : undefined,
          'aria-describedby': [describedBy, error ? 'dsh-proxy-feedback' : '', errorId].filter(Boolean).join(' ') || undefined,
        }
      }
      const isDefaultConfig = ready && Object.keys(DEFAULT_FORM).every(key => String(data.config && data.config[key] !== undefined ? data.config[key] : DEFAULT_FORM[key]) === String(DEFAULT_FORM[key]))

      const modeCard = (value, titleKey, descKey) => h('label', {
        key: value,
        className: 'dsh-proxy-mode',
        'data-selected': mode === value ? 'true' : 'false',
      },
        h('span', { className: 'dsh-proxy-mode-title' },
          h('input', {
            type: 'radio',
            name: 'dsh-proxy-mode',
            value,
            checked: mode === value,
            disabled: busy,
            ...(fieldError('mode') ? { 'aria-invalid': 'true', 'aria-describedby': 'dsh-proxy-feedback' } : {}),
            onChange: () => updateField('mode', value),
          }),
          t(titleKey),
        ),
        h('span', { className: 'dsh-proxy-mode-desc' }, t(descKey)),
      )

      const field = (id, labelKey, input, fieldKey) => h('div', { className: 'dsh-proxy-field' },
        h('label', { className: 'dsh-proxy-label', htmlFor: id }, t(labelKey)),
        input,
        fieldError(fieldKey) ? h('div', { id: `${id}-error`, className: 'dsh-proxy-field-error', role: 'alert' },
          `${t(`field.${fieldKey}`) === `field.${fieldKey}` ? fieldKey : t(`field.${fieldKey}`)}: ${t(`validation.${fieldError(fieldKey).code}`) === `validation.${fieldError(fieldKey).code}` ? fieldError(fieldKey).code : t(`validation.${fieldError(fieldKey).code}`)}`) : null,
      )

      const manualPanel = mode === 'manual' ? h('div', { className: 'dsh-proxy-card' },
        h('div', { className: 'dsh-proxy-card-title' }, t('manualLegend')),
        h('div', { className: 'dsh-proxy-grid' },
          field('dsh-proxy-scheme', 'scheme', h('select', {
            id: 'dsh-proxy-scheme', className: 'dsh-proxy-select', value: form.scheme, disabled: busy,
            ...fieldA11y('scheme'),
            onChange: event => updateField('scheme', event.target.value),
          },
            h('option', { value: 'http' }, 'HTTP'),
            h('option', { value: 'https' }, 'HTTPS'),
          ), 'scheme'),
          field('dsh-proxy-host', 'host', h('input', {
            id: 'dsh-proxy-host', className: 'dsh-proxy-input', type: 'text', value: form.host,
            placeholder: t('hostPlaceholder'), disabled: busy, spellCheck: false, autoComplete: 'off',
            ...fieldA11y('host', 'dsh-proxy-manual-hint'),
            onChange: event => updateField('host', event.target.value),
          }), 'host'),
          field('dsh-proxy-port', 'port', h('input', {
            id: 'dsh-proxy-port', className: 'dsh-proxy-input', type: 'number', inputMode: 'numeric',
            min: 1, max: 65535, step: 1, required: true, value: form.port, placeholder: t('portPlaceholder'), disabled: busy,
            ...fieldA11y('port', 'dsh-proxy-manual-hint'),
            onChange: event => updateField('port', event.target.value),
          }), 'port'),
        ),
        h('p', { id: 'dsh-proxy-manual-hint', className: 'dsh-proxy-hint' }, t('manualHint')),
        h('details', { className: 'dsh-proxy-advanced' },
          h('summary', null, t('advanced')),
          h('div', { className: 'dsh-proxy-advanced-inner' },
            field('dsh-proxy-http-url', 'httpProxy', h('input', {
              id: 'dsh-proxy-http-url', className: 'dsh-proxy-input', type: 'text', value: form.httpProxy,
              placeholder: 'http://127.0.0.1:7890', disabled: busy, spellCheck: false, autoComplete: 'off',
              ...fieldA11y('httpProxy', 'dsh-proxy-proxy-hint'),
              onChange: event => updateField('httpProxy', event.target.value),
            }), 'httpProxy'),
            field('dsh-proxy-https-url', 'httpsProxy', h('input', {
              id: 'dsh-proxy-https-url', className: 'dsh-proxy-input', type: 'text', value: form.httpsProxy,
              placeholder: 'http://127.0.0.1:7890', disabled: busy, spellCheck: false, autoComplete: 'off',
              ...fieldA11y('httpsProxy', 'dsh-proxy-proxy-hint'),
              onChange: event => updateField('httpsProxy', event.target.value),
            }), 'httpsProxy'),
            h('p', { id: 'dsh-proxy-proxy-hint', className: 'dsh-proxy-hint' }, t('proxyOverrideHint')),
            field('dsh-proxy-bypass', 'bypass', h('textarea', {
              id: 'dsh-proxy-bypass', className: 'dsh-proxy-textarea', rows: 3, value: form.bypass,
              placeholder: t('bypassPlaceholder'), disabled: busy, spellCheck: false,
              ...fieldA11y('bypass', 'dsh-proxy-bypass-hint'),
              onChange: event => updateField('bypass', event.target.value),
            }), 'bypass'),
            h('p', { id: 'dsh-proxy-bypass-hint', className: 'dsh-proxy-hint' }, t('bypassHint')),
            field('dsh-proxy-timeout', 'timeout', h('input', {
              id: 'dsh-proxy-timeout', className: 'dsh-proxy-input', type: 'number', inputMode: 'numeric',
              min: 1000, max: 60000, step: 1, required: true, value: form.timeoutMs, disabled: busy,
              ...fieldA11y('timeoutMs', 'dsh-proxy-timeout-hint'),
              onChange: event => updateField('timeoutMs', event.target.value),
            }), 'timeoutMs'),
            h('p', { id: 'dsh-proxy-timeout-hint', className: 'dsh-proxy-hint' }, t('timeoutHint')),
          ),
        ),
      ) : null

      const feedbackBanner = feedback ? h('div', { id: 'dsh-proxy-feedback', tabIndex: -1, className: 'dsh-proxy-alert', 'data-kind': feedback.kind, role: feedback.kind === 'error' ? 'alert' : 'status', 'aria-live': 'polite' },
        h('div', { className: 'dsh-proxy-alert-title' }, feedback.kind === 'error' ? `${t('error.prefix')}${feedback.message}` : feedback.message),
        Array.isArray(feedback.lines) && feedback.lines.length > 0 ? h('ul', null, ...feedback.lines.map((line, index) => h('li', { key: `line-${index}` }, line))) : null,
        feedback.detail && feedback.detail !== feedback.message ? h('div', { className: 'dsh-proxy-alert-detail' }, feedback.detail) : null,
      ) : null
      const resetDisabled = busy || (!confirmReset && !dirty && isDefaultConfig
        && !(data && (data.storedConfigInvalid || data.storedConfigDiverged)))

      return h(React.Fragment, null,
        h('style', null, CSS),
        h('section', { ref: page, className: 'dsh-proxy-page', 'aria-busy': loadState.status === 'loading' || busy },
          h('header', { className: 'dsh-proxy-head' },
            h('div', null,
              h('h3', { className: 'dsh-proxy-title' }, t('title')),
              h('p', { className: 'dsh-proxy-subtitle' }, t('subtitle')),
            ),
            ready && data.effective ? h('span', { className: 'dsh-proxy-pill', 'data-mode': data.effective.mode }, t(`mode.${data.effective.mode}`)) : null,
          ),
          loadState.status === 'loading' ? h('div', { className: 'dsh-proxy-card' },
            h('div', { className: 'dsh-proxy-card-title' }, t('loading')),
            h('div', { className: 'dsh-proxy-progress', role: 'progressbar', 'aria-label': t('loading') },
              h('div', { className: 'dsh-proxy-progress-bar' })),
          ) : null,
          loadState.status === 'error' ? h('div', { className: 'dsh-proxy-card' },
            h('div', { className: 'dsh-proxy-alert', 'data-kind': 'error', role: 'alert' },
              h('div', { className: 'dsh-proxy-alert-title' }, t('loadError')),
              loadState.error && loadState.error.message ? h('div', { className: 'dsh-proxy-alert-detail' }, loadState.error.message) : null,
            ),
            h('div', { className: 'dsh-proxy-actions' },
              h('button', { type: 'button', className: 'dsh-proxy-button dsh-proxy-button-primary', onClick: () => setReloadKey(value => value + 1) }, t('retry')),
            ),
          ) : null,
          ready ? h(React.Fragment, null,
            savingAction ? h('div', { className: 'dsh-proxy-progress', role: 'progressbar', 'aria-label': savingAction === 'save' ? t('saving') : t('resetting') },
              h('div', { className: 'dsh-proxy-progress-bar' })) : null,
            h('div', { className: 'dsh-proxy-card' },
              h('div', { className: 'dsh-proxy-card-title' }, t('modeLegend')),
              h('div', { className: 'dsh-proxy-modes', role: 'radiogroup', 'aria-label': t('modeLegend') },
                modeCard('follow', 'mode.follow', 'mode.follow.desc'),
                modeCard('manual', 'mode.manual', 'mode.manual.desc'),
                modeCard('direct', 'mode.direct', 'mode.direct.desc'),
              ),
            ),
            manualPanel,
            h('p', { className: 'dsh-proxy-hint' }, t('test.hint')),
            h('div', { className: 'dsh-proxy-actions' },
              h('button', {
                type: 'button', className: 'dsh-proxy-button dsh-proxy-button-primary',
                disabled: busy || !dirty, onClick: save,
              }, savingAction === 'save' ? t('saving') : t('save')),
              h('button', {
                type: 'button', className: 'dsh-proxy-button',
                disabled: savingAction !== null, onClick: testing ? cancelTest : test,
              }, testing ? t('cancelTest') : t('test')),
              h('button', {
                type: 'button', className: 'dsh-proxy-button dsh-proxy-button-quiet',
                disabled: resetDisabled, onClick: reset,
              }, savingAction === 'reset' ? t('resetting') : confirmReset ? t('resetConfirm') : t('reset')),
              confirmReset ? h('button', {
                type: 'button', className: 'dsh-proxy-button dsh-proxy-button-quiet',
                disabled: busy, onClick: () => setConfirmReset(false),
              }, t('resetCancel')) : null,
              dirty ? h('span', { className: 'dsh-proxy-dirty' }, t('unsaved')) : null,
            ),
            confirmReset ? h('div', { className: 'dsh-proxy-alert', 'data-kind': 'warn', role: 'status', 'aria-live': 'polite' },
              h('div', { className: 'dsh-proxy-alert-detail' }, t('resetHint'))) : null,
            feedbackBanner,
            h(WarningNotice, { t, warnings: data.warnings, storedConfigErrors: data.storedConfigErrors }),
            h(Diagnostics, { t, result: testResult, testing, localeTag }),
            h('div', { className: 'dsh-proxy-card' },
              h('div', { className: 'dsh-proxy-card-title' }, t('current.title')),
              h(RuntimeSummary, { t, data, form }),
            ),
          ) : null,
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => {
          try {
            return ctx.locale.register(NS, { zh, en })
          } catch {
            return () => {}
          }
        }, 'dsh-proxy: dictionaries')
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: NS,
          locale: NS,
        }, ownerProps => (ownerProps && ownerProps.view === 'summary'
          ? h(ProxySummary, { locale: ctx.locale })
          : h(ProxySettingsPage, { ...(ownerProps || {}), locale: ctx.locale }))))
      },
    }
  },
})
