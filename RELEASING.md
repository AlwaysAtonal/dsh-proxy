# 发布 dsh-plugin-local-proxy

仓库为 `AlwaysAtonal/dsh-proxy`，插件在 npm 上的名称为 `dsh-plugin-local-proxy`。DSH 只有通过包名安装的副本才会查询 npm 新版本。npm 上的 `dsh-proxy` 属于另一个项目。

## 首次发布

1. 使用 Node 24.24.0 及其附带的 npm，在仓库根目录执行下列命令。`ci/` 的锁文件只用于测试，依赖不会打进插件包。

   ```sh
   npm ci --prefix ci --ignore-scripts --no-audit --no-fund
   npm run test:all
   npm run release:pack -- v1.1.0
   npm publish ./dist/dsh-plugin-local-proxy-1.1.0.tgz --dry-run --ignore-scripts --access public --registry=https://registry.npmjs.org/
   ```

2. 核对 [GitHub Release](https://github.com/AlwaysAtonal/dsh-proxy/releases) 中的 `SHA256SUMS`。从同一标签发布经过校验的 `.tgz`。如果本地构建结果不同，请先排查差异。
3. 在本机终端以个人 npm 账号登录并按 npm 提示完成二次验证。不要把令牌或验证码贴到聊天、仓库或工作流中。确认包名仍可注册，并在 `npm whoami` 返回预期账号后发布。

   ```sh
   npm login --auth-type=web --registry=https://registry.npmjs.org/
   npm whoami --registry=https://registry.npmjs.org/
   npm publish ./dist/dsh-plugin-local-proxy-1.1.0.tgz --access public --ignore-scripts --registry=https://registry.npmjs.org/
   npm view dsh-plugin-local-proxy@1.1.0 version repository.url dist.integrity --registry=https://registry.npmjs.org/
   ```

4. 包创建后，以开启双重验证的维护者身份在 npm 上配置 [Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)。指定 GitHub Actions、所有者 `AlwaysAtonal`、仓库 `dsh-proxy`、工作流文件 `release.yml`，环境留空，允许 `npm publish`。也可用支持 [npm trust](https://docs.npmjs.com/cli/v12/commands/npm-trust) 的 CLI 执行下列命令。工作流使用 OIDC，无需保存长期 npm 令牌。

   ```sh
   npm trust github dsh-plugin-local-proxy --repo=AlwaysAtonal/dsh-proxy --file=release.yml --allow-publish --registry=https://registry.npmjs.org/
   npm trust list dsh-plugin-local-proxy --registry=https://registry.npmjs.org/
   ```

## 后续版本

1. 在干净的 `master` 分支更新代码和双语版本说明。设置新的稳定版版本号，如 `npm version patch --no-git-tag-version`。Host 直接读取包版本。保持包名、配置行和设置页注册键一致。
2. 运行测试和 `npm run release:pack`。提交并推送已审阅的变更，等待分支测试通过。为该提交创建匹配的标签并推送。

   ```sh
   version=$(node -p "require('./package.json').version")
   git tag "v$version"
   git push origin "refs/tags/v$version"
   ```

3. 在 [Actions](https://github.com/AlwaysAtonal/dsh-proxy/actions) 分别检查 GitHub 和 npm 作业。只有版本号匹配的稳定版标签才会触发发布。两个作业使用测试阶段生成的同一个安装包。首次发布前，注册表返回 404 时 npm 作业会写出待处理提醒，GitHub 产物仍可下载。GitHub 作业成功不代表 npm 已上架。
4. 用 `npm view dsh-plugin-local-proxy version repository.url dist.integrity --registry=https://registry.npmjs.org/` 核对最新版本。安装源可能有同步延迟或新包等待期。检查旧的同名 npm 副本能否在 DSH 版本信息页发现更新。

## 失败和重试

网络异常或授权未完成时，修复后重新运行同一个标签的失败作业。工作流核对已有 npm 版本的完整性，遇到不一致会停止。已有的 GitHub 附件也必须逐字节匹配。不要移动已发布的标签或覆盖同版本文件。需要修复内容时发布更高版本。
