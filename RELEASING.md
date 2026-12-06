# Releasing & Automation (`ai-trend-publish`)

本仓库通过 **Conventional Commits + `release-please` + GitHub Actions** 实现全自动发版，日常开发只需正常合入 `main`，发版时只需合并 Release PR。

## 1. 日常流水线（无需发版）

| 触发条件                           | Workflow                                                   | 产物与行为                                                                                        |
| ---------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| PR / Push `main`                   | [ci.yml](.github/workflows/ci.yml)                         | 运行 `pnpm run verify`（lint、format、typecheck、全量单测、全量构建）                             |
| Push `main`（命中 `apps/docs/**`） | [docs-pages.yml](.github/workflows/docs-pages.yml)         | 自动构建并部署 GitHub Pages 文档                                                                  |
| `CI` 在 `main` 通过后              | [docker-image.yml](.github/workflows/docker-image.yml)     | 构建多架构镜像并推送 `:edge`、`:main`、`:<sha>`（**绝不覆盖 `:latest`**）                         |
| Push `main`                        | [release-please.yml](.github/workflows/release-please.yml) | 自动创建或刷新常驻 **Release PR**（更新 `package.json`、`apps/cli/package.json`、`CHANGELOG.md`） |

## 2. 正式 / 预发布发版流程（仅 1 步）

1. 确保 `main` 上提交遵循 Conventional Commits（`feat:`、`fix:`、`perf:`、`feat!:` 等）。
2. 检查由 `release-please` 自动维护的 **Release PR** 中的版本号与 `CHANGELOG.md`（如需润色说明，可直接在该 PR 分支上补充提交）。
3. **点击 Merge 该 Release PR**。合并后 [release-please.yml](.github/workflows/release-please.yml) 自动串行/并行完成全部发布动作：
   - 创建 Git Tag（`vX.Y.Z`）与 GitHub Release
   - [release.yml](.github/workflows/release.yml)：跑 `pnpm run verify`，打包并上传源码 tarball、浏览器扩展 `trendpublish-extension-chrome.zip`（含版本号副本）及 `.sha256` 校验文件
   - [npm-publish.yml](.github/workflows/npm-publish.yml)：通过 npm OIDC Trusted Publishing 发布 `@becomeopc/trendpublish`（含 `-` 预发布走 `--tag next`，稳定版走 `--tag latest`）
   - [docker-image.yml](.github/workflows/docker-image.yml)：推送带版本号的多架构 Docker 镜像（见下方标签表）
   - `notify-becomeopc`：校验 GitHub Release 扩展包可用，并向 `liyown/becomeopc` 发送 `trendpublish-released` 跨仓同步事件（校验 `becomeopc.com/trendpublish/downloads/extension.zip`，并在 `next`/`latest` 切换时自动提 PR）

## 3. Docker 镜像标签策略

镜像同时推送至 `ghcr.io/liyown/ai-trend-publish` 与 `docker.io/liuyaowen0925/ai-trend-publish`（`linux/amd64` + `linux/arm64`）：

| 触发来源                          | 推送标签                                     |
| --------------------------------- | -------------------------------------------- |
| `main` 分支（CI 通过后）          | `:edge`, `:main`, `:<7位sha>`                |
| Pre-release（如 `v4.0.0-beta.4`） | `:v4.0.0-beta.4`, `:4.0.0-beta.4`, `:next`   |
| Stable Release（如 `v4.0.0`）     | `:v4.0.0`, `:4.0.0`, `:4.0`, `:4`, `:latest` |

## 4. 从 `beta`（`next`）转正为稳定版 `4.0.0`（`latest`）

当准备发布正式版 `4.0.0` 时，在 `release-please-config.json` 中移除预发布配置（将 `"prerelease": true` 改为 `false`，并移除 `"versioning": "prerelease"` 与 `"prerelease-type": "beta"`）后合入 `main`：

1. `release-please` 会自动把 Release PR 的目标版本切到 `4.0.0`。
2. 合并该 Release PR 后，npm 自动发布至 `latest`，Docker 自动更新 `:latest` / `:4.0` / `:4`。
3. `notify-becomeopc` 自动向 `liyown/becomeopc` 发送 `dist_tag: "latest"`，`becomeopc` 自动提 PR 将一键安装脚本的 `INSTALL_DIST_TAG` 切回 `"latest"`。

## 5. 紧急回滚

- **npm CLI 回滚**（把 `next` 或 `latest` 指回上一个稳定版本）：
  ```bash
  npm dist-tag add @becomeopc/trendpublish@4.0.0-beta.3 next
  ```
- **Docker 回滚**：直接拉取固定版本号 tag（如 `:v4.0.0-beta.3`），或对上一版本 tag 重新触发 `docker-image.yml`。
- **代码回滚**：`git revert <sha>` 并合入 `main`，合并下一个自动生成的 Release PR 即可发布修复版本。

## 6. 必需的 GitHub 配置与 Secrets

- **Repository Settings → Actions → General → Workflow permissions**：勾选 **Allow GitHub Actions to create and approve pull requests**（`release-please` 必需）。
- **Secrets**：
  - `DOCKERHUB_USERNAME`、`DOCKERHUB_TOKEN`（Docker Hub 推送必需）
  - `BECOMEOPC_SYNC_TOKEN`（可选，向 `liyown/becomeopc` 发送 `repository_dispatch` 必需：Fine-grained PAT，仅授予 `liyown/becomeopc` 的 `Contents: Read and write` 权限；未配置时仅跳过跨仓事件，`becomeopc.com/trendpublish/downloads/extension.zip` 仍会通过 GitHub `releases.atom` 在 30 分钟内自动更新）
  - npm 使用 OIDC Trusted Publishing，无需长期 `NPM_TOKEN`。
