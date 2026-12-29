# dsh-proxy · Network proxy for DeepSeek Harness

Configure a local HTTP/HTTPS proxy inside DeepSeek Harness (DSH), apply it to the running Host, synchronize it with plugin installer subprocesses, and diagnose the actual network paths used by DSH.

[简体中文说明](README.zh-CN.md)

## Features

- **Native plugin page** under **Plugins → Network proxy** (built on the `plugins.bundle.config` slot).
- **Three modes**: follow existing settings (the launch configuration), use a manual local proxy, or force direct connections.
- **HTTP and HTTPS proxies**: one main local address/port pair plus optional per-protocol URL overrides and `NO_PROXY` bypass rules.
- **DSH model and web traffic**: reuses the installed `@deepseek-ai/dsh-http-proxy` policy layer, covering ordinary Node `fetch` callers such as model requests, web search/fetch, and HTTP MCP transports.
- **Plugin installers**: explicitly overlays the npm/pnpm proxy variables into the profile's package-manager environment, so child processes receive the selected proxy even when DSH launched with a different explicit environment. Desktop supplies this environment directly; CLI profiles receive a compatible, reversible invocation when the active plugin manager is available.
- **Connection diagnostics**: checks the local proxy endpoint and read-only targets for DeepSeek API, configured plugin-market indexes, the community market catalog, the active npm registry, GitHub, and the installer environment.
- **Safe switching** validates settings before saving, attempts to roll back failed changes, restores the launch policy and plugin-owned environment values on unload, and lets in-flight streams finish on their original proxy.
- **Bilingual UI and metadata**: Simplified Chinese and English.

## Requirements

- DSH `0.4.0-rc.1` or compatible `0.4.x`.
- A local **unauthenticated HTTP or HTTPS proxy** on a loopback address (`127.0.0.0/8`, `localhost`, or `::1`). This release deliberately does not support SOCKS or username/password proxy authentication, because proxy URLs can be read by child processes.
- Traffic that needs a proxy must be able to reach it. “Force direct” intentionally bypasses any launch-time proxy.

## Install

The plugin is a standard DSH bundle. Keep the DSH installation and user profile untouched until you choose to install it.

### Install directly from GitHub inside DSH

DSH `0.4.0-rc.1` already provides the repository-address installer in its plugin page; no separate download is needed.

1. Open **Plugins** in DSH.
2. Click **Add plugin** and choose **Install a third-party plugin** if the menu appears.
3. In **Package name or address**, enter:

   ```text
   https://github.com/AlwaysAtonal/dsh-proxy
   ```

   `github:AlwaysAtonal/dsh-proxy` is also accepted.
4. Click **Install** and confirm that you trust the source.
5. If DSH asks you to enable the installed plugin, enable it. Then open the plugin's detail page and select **Network proxy**.

The two DSH host packages used by this plugin are declared as optional peers, so DSH supplies them at runtime and the installer does not download duplicate copies from npm. Git installation requires GitHub to be reachable from the machine running DSH.

### Install from a local directory or archive

1. Build an installable archive from this directory:

   ```sh
   npm pack --cache ./.npm-cache
   ```

   The result is `dsh-proxy-1.0.2.tgz`.
2. In DSH, open **Plugins**, choose **Add plugin**, and select the archive or this directory. You can also install the archive with your normal `dsh plugin` workflow.
3. Open the new bundle's detail page, enable it if needed, and go to **Network proxy**.

The package declares no runtime npm dependencies beyond Host-provided peers, so packaging and installation do not require downloading a bundler or a second copy of DSH's proxy library.

## Use

1. Open **Plugins → Network proxy**.
2. Choose a mode:
   - **Follow existing settings** — default. Leaves DSH's launch-time policy in place.
   - **Manual proxy** — enter protocol, host, and port, for example `HTTP`, `127.0.0.1`, `7890`.
   - **Force direct** — removes proxy routing for the Host and neutralizes proxy variables for installer children.
3. In manual mode, expand **Advanced settings** to set separate HTTP/HTTPS proxy URLs, custom `NO_PROXY` entries, and the probe timeout. Both port (1–65535) and timeout (1000–60000 ms) require whole numbers. Clear a field and the form will flag it before saving or testing.
4. Choose **Test connection** to test the current draft without saving it. The checks show latency, status, a translated reason, and optional technical detail.
5. Choose **Save and apply**. Settings are stored as volatile fields in the current profile's plugin row through DSH's `configEditor`.

If a change fails, check **Active settings**. When saved and active settings differ, save again or restore defaults before restarting. A delayed profile notification cannot retry a failed change. A discovery timeout uses the available default targets with a warning. No usable targets means the test is incomplete. Cancelling or timing out closes only the disposable diagnostic connections.

### Changes in the patch releases

- **1.0.2** uses the launcher's resolved HTTP and HTTPS routes for tests and checks the DSH registry first. If DSH defers to pnpm, the check uses pnpm's resolved registry. It preserves external proxy environment changes, rejects empty numeric fields in manual mode, and limits the URL data exposed or sent in diagnostics.
- **1.0.1** prevents automatic retries after a failed save, reports incomplete tests, and ends stalled proxy tunnels on cancellation or timeout.

### Supported scope

| Area | Behavior |
|---|---|
| Model API calls | Uses DSH's global HTTP proxy dispatcher. Covers ordinary Node `fetch` callers. |
| Web search / page fetch | Covered when the provider ultimately uses Node fetch / the DSH dispatcher. |
| Plugin market | Official indexes using Node fetch follow the Host dispatcher. The community `dshmarket` plugin reads proxy environment variables and may cache its proxy connection. |
| Plugin install / update | The installer (pnpm/Git) receives an explicit proxy environment overlay on `profileContext.packageManager.env`. |
| MCP over HTTP | Covered by the Host's standard fetch dispatcher; stdio MCP servers inherit the process environment only when their launcher forwards it. |
| DSH's own Web UI / API | Loopback is always direct, so the browser-to-Host connection does not loop through the proxy. |

### Known limits

- **Community market cache**. `dshmarket` caches its proxy dispatcher. Its next catalog or search request may still use an older connection. Restart DSH if the community market keeps using the old route.
- **Community market fallback**: some versions of `dshmarket` retry a loopback proxy failure directly. This plugin cannot guarantee a no-direct-egress policy for that third-party code; choose a network where the test target is only reachable through the proxy when validating.
- **Explicit launch environment**. DSH preserves explicitly exported proxy variables for ordinary child processes (`scrubbedParentEnv()`). Check installer sync and any warnings. Other tools may start child processes with the launch-time values.
- **CLI installer fallback**: CLI profiles normally have no `profileContext.packageManager`; the plugin injects a reversible package-manager invocation carrying the overlay. If the Host is frozen or does not expose the active manager's `pnpmCommand`, installers retain DSH's normal behavior and the UI shows a warning instead of claiming they were synchronized.
- **Cached config or models**: probes are reachability checks. They do not prove that a marketplace hit came from a fresh network request, that a protected endpoint authorized the request, or that every third-party SDK honors the dispatcher.
- **Not proxied by this first release**: SOCKS4/SOCKS5, PAC, authenticated proxies, custom CAs/TLS interception, telemetry exporters on legacy `node:http`, isolated model-authored PTC runtimes, and browser renderer network requests that bypass the Host.
- **Profile scope**: all sessions in the current profile share its configuration. Follow mode leaves the environment alone. On a switch or unload, the plugin restores the fields it still owns. If another component changes or deletes a field after the plugin sets it, the plugin preserves that edit and warns about the conflict. That field remains under external control until the plugin is enabled again. Writing exactly the same value cannot be distinguished from leaving it untouched.
- **No port blocking or firewall**: this is a client-side proxy configuration plugin, not a transparent system proxy or a demand-allow egress firewall.

## Architecture

```text
Client: plugins.bundle.config slot
   │  fetch api/dsh-proxy/{state,test,save,reset}
   ▼
Host: ProxyRuntime (authenticated exact fetch routes)
   ├─ validation + redacted state
   ├─ configEditor → volatile row config in the profile
   ├─ ProxyController
   │    ├─ DSH installProxyFromEnvironment (global Node fetch)
   │    ├─ process.env overlay (npm/Git and child consumers)
   │    └─ packageManager.env overlay (plugin installer children)
   └─ runDiagnostics (disposable candidate dispatcher)
```

Important implementation details:

- The launch proxy is captured **before** the plugin changes anything.
- For Desktop profiles the overlay is applied to the launcher-owned `profileContext.packageManager.env`. For CLI profiles, a reversible `packageManager` invocation with the same env is installed on `profileContext` and removed on follow mode or unload.
- Runtime switches retire the previous dispatcher without blocking on the graceful drain of already-dispatched streams; new requests use the new layer immediately. The old stream finishes on its original dispatcher.
- Manual entries are validated and canonicalized. Only loopback `http://`/`https://` proxies without credentials or paths are accepted.
- The settings page masks launch proxy credentials and hides proxy paths, queries and fragments. Diagnostic requests use only the proxy scheme, host and port. A launch proxy that requires authentication can reject the test even if normal traffic works. Target checks use `HEAD` with the configured path, omit URL queries and fragments, reject embedded user credentials, and do not follow redirects. Keep secrets out of target paths. Signed URLs may behave differently without their query parameters.
- `connection.fetch` provides authenticated owner-only routes, so settings cannot be changed through a public unauthenticated endpoint.

## Development and tests

Run the self-contained tests with Node 22+:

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

The integration tests use the installed Desktop runtime and synthetic loopback proxies. Run them from a DSH shell with the installation environment available.

```sh
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" \
  --test tests/*.integration.test.mjs
```

It verifies real `fetch` routing, HTTP/HTTPS override installation, package-manager environment inheritance, direct mode, follow restore, in-flight streaming across a switch, and unload restoration. Public internet connectivity is intentionally not assumed by the test suite.

## License

GPL-3.0-only. See [LICENSE](LICENSE). The SVG icon is original artwork for this package.
