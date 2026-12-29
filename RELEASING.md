# 从 GitHub 发布 dsh-proxy

本项目仅通过 [GitHub 仓库](https://github.com/AlwaysAtonal/dsh-proxy) 和 [GitHub Releases](https://github.com/AlwaysAtonal/dsh-proxy/releases) 分发。包清单保持 `private: true`。开发环境只使用 npm 安装测试依赖和本地打包，无需登录 npm。

## 本地验证

使用 Node 24.24.0 及其附带的 npm，在仓库根目录执行以下命令。锁定的测试依赖安装在 `ci/` 下，不进入安装包。

```sh
npm ci --prefix ci --ignore-scripts --no-audit --no-fund
npm run test:all
npm run release:pack
```

检查 `dist/` 中的安装包及 `SHA256SUMS`。在 macOS 上可以运行 `(cd dist && shasum -a 256 -c SHA256SUMS)`。

## 发布新版本

1. 在 `master` 更新代码和双语说明，设置新的稳定版版本号，例如 `npm version patch --no-git-tag-version`。Host 直接读取包版本。保持包名、配置行和设置页注册键一致。
2. 提交并推送经过审阅的变更，等待分支测试通过。为该提交创建匹配的标签并推送。

   ```sh
   version=$(node -p "require('./package.json').version")
   git tag "v$version"
   git push origin "refs/tags/v$version"
   ```

3. 在 [Actions](https://github.com/AlwaysAtonal/dsh-proxy/actions) 查看结果。只有匹配稳定版版本号的标签才能生成 GitHub Release。工作流会测试指定提交，检查安装包内容和校验值，再上传 `.tgz` 与 `SHA256SUMS`。
4. 下载附件并校验，使用隔离的 DSH Profile 验证安装来源、版本及配置。使用 GitHub 分发时，已安装的用户需要手动升级。

网络异常时可重新运行同一标签的失败作业。已有附件必须逐字节匹配。不要移动已发布的标签或覆盖同版本文件。需要修复内容时发布更高版本。
