# dsh-proxy · DeepSeek Harness 本地网络代理插件

在 DeepSeek Harness（DSH）内配置本地 HTTP/HTTPS 代理，立即作用于当前 Host，同步到插件安装器子进程，并检测 DSH 实际使用的网络路径。

[English README](README.md)

## 功能

- **原生插件设置页**：位于「插件 → 网络代理」，使用 `plugins.bundle.config` 插槽。
- **三种模式**：跟随现有配置（启动时的环境）、使用手动本地代理、强制直连。
- **HTTP / HTTPS 代理**：主代理地址与端口，可选分别覆盖 HTTP、HTTPS 代理 URL，自定义 `NO_PROXY` 直连规则。
- **模型与联网工具**：复用 DSH 已安装的 `@deepseek-ai/dsh-http-proxy` 全局策略层，覆盖普通 Node `fetch` 调用方，例如模型请求、网页搜索/抓取与 HTTP MCP。
- **插件安装器**：将代理变量明确叠加到当前 Profile 的包管理器环境，让插件安装、更新所启动的 pnpm/Git 子进程获得所选代理，即使 DSH 启动时已有另一份显式代理环境。桌面版使用启动器提供的环境对象；CLI Profile 在活动插件管理器可用时会注入一个兼容、可恢复的调用描述，并在跟随模式或卸载时移除。
- **连接诊断**：检查本地代理端口，以及 DeepSeek API、已配置的插件市场索引、社区插件市场目录、当前 npm 仓库、GitHub 和安装器环境。
- **安全切换**。保存前校验输入，运行时应用失败会尝试恢复旧配置。插件卸载时恢复启动策略和仍由插件控制的环境变量。正在流式返回的请求会在原代理连接上完成，不会阻塞新设置的切换。
- **中英双语界面与元数据**。

## 环境要求

- DSH `0.4.0-rc.1` 或兼容的 `0.4.x`。
- 本机回环地址上的**免认证 HTTP 或 HTTPS 代理**：`127.0.0.0/8`、`localhost` 或 `::1`。首版有意不支持 SOCKS 与用户名/密码认证，因为代理 URL 可能被子进程读取。
- 需要代理的网络目标必须能够通过该代理访问；“强制直连”会有意绕过启动时的代理。

## 安装

从 1.1.0 开始，本项目的包名为 `dsh-plugin-local-proxy`，GitHub 仓库仍为 `AlwaysAtonal/dsh-proxy`。**npm 上的 `dsh-proxy` 属于其他项目，请勿用它安装本插件。**

### 从 npm 安装并使用 DSH 原生更新

1. 在 DSH 打开 **插件 → 添加插件 → 安装第三方插件**，在「包名或地址」中输入 `dsh-plugin-local-proxy`。
2. 确认包名、版本及来源可信后再安装。首次发布完成前，或当前镜像尚未同步时，可能找不到此包。可在 [npm 公共注册表](https://registry.npmjs.org/dsh-plugin-local-proxy) 核对 `repository.url` 指向 `AlwaysAtonal/dsh-proxy`，再重试或使用下方 GitHub 地址。
3. 安装后打开 **我的插件 → 网络代理 → 版本信息**。点击 **重新检查**，有兼容的新版本时选择 **更新** 并确认。若 DSH 提示重启，请重启后复核版本和设置。DSH 负责查询和安装更新，插件本身不会在后台自动替换代码。

### 从旧版、GitHub 或本地安装迁移到 npm

先确认 npm 安装源能提供本项目的包。记录代理模式、协议、主机、端口、HTTP/HTTPS 覆盖、直连规则和检测超时，并保留原安装包。卸载插件会停止代理，如果访问 npm 依赖此代理，请先准备其他可用的联网方式。

卸载旧包，再按上面的 **npm 包名** 安装。不要同时启用两份。旧版 1.0.x 的设置通常绑定旧模块名，安装后请核对「当前生效设置」，按需重新填写并测试、保存。以后同一 npm 包名的升级可直接使用版本信息页。GitHub 地址、标签、本地目录和压缩包安装都不会自动转为 npm 来源。

### 在 DSH 前端页面直接输入仓库地址安装

DSH `0.4.0-rc.1` 的插件页面已支持 Git 仓库地址安装。这个渠道适合直接使用仓库代码，后续要使用 npm 原生更新，请按上面的迁移步骤切换来源。

1. 打开 DSH 的 **插件** 页面。
2. 点击 **添加插件**；如果出现菜单，选择 **安装第三方插件**。
3. 在 **包名或地址** 输入框中填写：

   ```text
   https://github.com/AlwaysAtonal/dsh-proxy
   ```

   也可以填写 `github:AlwaysAtonal/dsh-proxy`。
4. 点击 **安装**，并按界面提示确认信任该插件来源。
5. 安装完成后如提示启用，请启用插件；随后进入插件详情页的 **网络代理** 设置。

本插件使用的两个 DSH 宿主包已声明为可选 peer，由 DSH 运行时直接提供，安装器不会额外从 npm 下载重复副本。通过 Git 安装时，请确保运行 DSH 的机器能够访问 GitHub。

### 从本地目录或压缩包安装

1. 在本目录生成可安装包：

   ```sh
   npm run release:pack
   ```

   在 `dist/` 下生成 `dsh-plugin-local-proxy-<版本号>.tgz` 和 `SHA256SUMS`。标签构建成功后也可从 [GitHub Releases](https://github.com/AlwaysAtonal/dsh-proxy/releases) 取得对应版本的安装包和校验文件。
2. 在 DSH 中打开「插件」，选择「添加插件」，选择该压缩包或本目录；也可以使用你常用的 `dsh plugin` 安装流程。
3. 打开新组合包的详情页，确认启用后进入「网络代理」。

除了由 DSH 宿主提供的 peer 包之外，本插件没有额外的运行时 npm 依赖，因此打包和安装不需要额外下载打包器或第二份代理库。

## 使用

1. 打开「插件 → 网络代理」。
2. 选择模式：
   - **跟随现有配置**：默认，不改变 DSH 启动时已有的代理策略。
   - **手动代理**：填写代理协议、地址和端口，例如 `HTTP`、`127.0.0.1`、`7890`。
   - **强制直连**：移除 Host 的代理路由，并清空/绕过安装器子进程的代理环境变量。
3. 手动模式下可展开「高级设置」，填写独立的 HTTP/HTTPS URL、附加直连域名和检测超时。端口（1–65535）和超时（1000–60000 毫秒）均须填写整数。清空后点击测试或保存，页面会标出需要补填的字段。
4. 点击「测试连接」只验证当前表单，不保存，也不会修改正在运行的代理。结果会显示耗时、状态、原因和可选的技术详情。
5. 点击「保存并应用」。配置通过 DSH 的 `configEditor` 保存为当前 Profile 插件行的 volatile 字段。

应用失败后，请查看「当前生效设置」。如果保存值和生效值不一致，请在重启前重新保存或恢复默认。延迟到达的配置通知不会自动重试失败的更改。读取检测目标超时时，会使用可用的默认地址并显示提醒。没有可用目标时会显示「检测未完成」。取消或超时只会关闭本次诊断使用的连接。

### 版本说明

- **1.1.0** 使用新的 npm 包名支持 DSH 原生版本检查与升级。保留 GitHub 源码安装、原有的 API 路径与配置行 ID。两个渠道共用同一份打包产物。

- **1.0.2** 按启动时实际生效的 HTTP 和 HTTPS 路由检测连接。npm 检测优先使用 DSH 指定的源，未指定时采用 pnpm 解析的源。保留外部对环境变量的修改，校验手动模式的空数字字段，限制诊断中展示和发送的 URL 信息。
- **1.0.1** 避免保存失败后自动重试，明确提示未完成的检测，在超时或取消时终止挂起的代理隧道。

### 首版覆盖范围

| 功能 | 行为 |
|---|---|
| 模型 API | 通过 DSH 全局 HTTP 代理分发器；覆盖普通 Node `fetch` 调用方。 |
| 网页搜索/抓取 | 所用提供方最终使用 Node fetch / DSH 分发器时生效。 |
| 插件市场 | 官方索引等 Node fetch 请求遵循 Host 分发器；社区市场 `dshmarket` 读取代理环境变量，并可能缓存代理连接。 |
| 插件安装/更新 | 通过 `profileContext.packageManager.env` 向 pnpm/Git 明确注入代理环境，覆盖安装器子进程中的旧值。 |
| HTTP MCP | Host 标准 fetch 分发器覆盖；stdio MCP 是否继承取决于其启动器是否转发进程环境。 |
| DSH 自身 Web 界面/API | 回环地址始终直连，浏览器到 Host 的连接不会绕经代理形成环路。 |

### 已知限制

- **社区市场缓存**。`dshmarket` 会缓存自己的代理分发器。运行中切换代理后，社区市场的下一次目录或搜索请求可能仍使用旧连接。如果仍走旧路由，请完全重启 DSH。
- **社区市场直连重试**：部分版本的 `dshmarket` 在本机代理失败后会再次尝试直连。本插件无法保证第三方代码绝不直连；验收时可使用只有经代理才能到达的测试目标。
- **显式启动代理环境**。DSH 对普通子进程会保留启动时显式设置的代理变量（`scrubbedParentEnv()`）。请查看安装器同步状态和警告。其他工具启动的子进程可能继续使用旧值。
- **CLI 安装器回退**：CLI Profile 通常没有 `profileContext.packageManager`，插件会注入一个可逆的包管理器调用描述来携带代理覆盖。若 Host 对象被冻结，或活动插件管理器没有暴露可用的 `pnpmCommand`，安装器保持 DSH 原有行为，界面会显示告警，不会声称已同步。
- **缓存响应**：连通性检测只证明网络可达，不证明市场列表来自新的网络请求，也不证明受保护接口已授权成功。
- **首版不覆盖**：SOCKS4/SOCKS5、PAC、认证代理、自定义 CA/TLS 拦截、基于旧 `node:http` 的遥测导出器、隔离的模型生成代码 PTC 运行时，以及绕过 Host 的浏览器渲染进程请求。
- **作用范围**：同一 DSH Profile 中的会话共用配置。跟随模式不接管环境变量。切换或卸载时，插件只恢复仍由它控制的字段。其他组件改写或删除字段后，插件会保留该修改并显示警告，直到重新启用插件。按值判断无法识别外部重复写入完全相同的值。
- **不是防火墙**：本插件管理客户端的出站代理配置，不提供强制阻断直连、系统全局代理或透明 TUN。

## 架构

```text
Client：plugins.bundle.config 设置页
   │  fetch api/dsh-proxy/{state,test,save,reset}
   ▼
Host：ProxyRuntime（需认证的精确 fetch 路由）
   ├─ 校验与脱敏状态
   ├─ configEditor → Profile 中插件行的 volatile 配置
   ├─ ProxyController
   │    ├─ DSH installProxyFromEnvironment（全局 Node fetch）
   │    ├─ process.env 覆盖（npm/Git 及其他子进程消费者）
   │    └─ packageManager.env 覆盖（插件安装器子进程）
   └─ runDiagnostics（候选配置的独立分发器）
```

关键实现：

- 在插件做任何修改之前捕获启动代理快照。
- 桌面版把覆盖写入启动器拥有的 `profileContext.packageManager.env`；CLI 则在 `profileContext` 上临时注入兼容的 `packageManager` 调用描述，并在跟随模式或卸载时移除。
- 切换策略时在后台关闭旧连接池；已开始的流继续在旧代理上完成，新请求立即使用新策略，保存操作不会被长回复阻塞。
- 手动输入经过规范化和校验；只接受免认证、无路径、本机回环地址的 `http://` / `https://` 代理。
- 设置页掩盖启动代理的用户名和密码，并隐藏代理路径、查询参数与片段。检测只使用代理协议、主机和端口。如果启动代理需要认证，日常请求正常时也可能出现检测被拒绝的情况。目标检测以 `HEAD` 请求访问配置的路径，移除查询参数与片段，拒绝含用户名或密码的目标地址，不跟随重定向。请勿在路径中包含密钥。依赖查询参数签名的地址可能返回不同结果。
- 通过 `connection.fetch` 注册 owner-only 的鉴权 API，不会把修改代理的能力暴露为匿名端点。

## 开发与测试

可用 `npm test` 运行独立测试。在普通 Node 24 环境运行完整测试时，先用 `npm ci --prefix ci --ignore-scripts` 安装锁定的测试依赖，然后执行 `npm run test:all`。打包和发布步骤见 [维护者说明](https://github.com/AlwaysAtonal/dsh-proxy/blob/master/RELEASING.md)。

也可直接指定单元测试文件。

```sh
node --test \
  tests/config.test.mjs \
  tests/controller.test.mjs \
  tests/diagnostics.test.mjs \
  tests/probes.test.mjs \
  tests/targets.test.mjs \
  tests/client.test.mjs \
  tests/package.test.mjs
```

集成测试使用已安装的 DSH Desktop 运行时和本机模拟代理，可在提供安装环境变量的 DSH 终端中运行。

```sh
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" \
  --test tests/*.integration.test.mjs
```

它验证真实 `fetch` 路由、独立 HTTP/HTTPS 覆盖、安装器环境合并、强制直连、跟随模式恢复、切换期间流式响应不中断，以及插件卸载后的恢复。测试套件不依赖公网可达性。

## 许可证

GPL-3.0-only，见 [LICENSE](LICENSE)。SVG 图标为本包原创绘制。
