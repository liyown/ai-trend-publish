# Releasing & Automation (`ai-trend-publish`)

本仓库通过 **Conventional Commits + `release-please` + BecomeOPC Releases（GitHub OIDC）** 实现全自动发版。日常开发只需正常合入 `main`，发版时只需合并 Release PR。

**制品唯一真相源**：BecomeOPC Releases（`https://becomeopc.com/dl/trendpublish/...` / `downloads.becomeopc.com`）。GitHub Release 仅保留 `release-please` 创建的 Git Tag 与 CHANGELOG 归档说明，**不再上传二进制资产**。

## 1. 日常流水线（无需发版）

| 触发条件                           | Workflow                                                   | 产物与行为                                                                                        |
| ---------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| PR / Push `main`                   | [ci.yml](.github/workflows/ci.yml)                         | 运行 `pnpm run verify`（lint、format、typecheck、全量单测、全量构建）                             |
| Push `main`（命中 `apps/docs/**`） | [docs-pages.yml](.github/workflows/docs-pages.yml)         | 自动构建并部署 GitHub Pages 文档                                                                  |
| `CI` 在 `main` 通过后              | [docker-image.yml](.github/workflows/docker-image.yml)     | 构建多架构镜像并推送 `:edge`、`:main`、`:<sha>`（**绝不覆盖 `:latest`**）                         |
| Push `main`                        | [release-please.yml](.github/workflows/release-please.yml) | 自动创建或刷新常驻 **Release PR**（更新 `package.json`、`apps/cli/package.json`、`CHANGELOG.md`） |

## 2. 发版流程（合并 Release PR 触发）

1. 确保 `main` 提交遵循 Conventional Commits（`feat:`、`fix:`、`perf:`、`feat!:` 等）。
2. 检查 `release-please` 自动维护的 **Release PR** 中的版本号与 `CHANGELOG.md`。
3. **点击 Merge 该 Release PR**。合并后 [release-please.yml](.github/workflows/release-please.yml) 按固定顺序执行：
   1. **版本与通道判定（`release-please` job）**：创建 `ai-trend-publish-vX.Y.Z` tag 与 GitHub Release 文本说明，并在同一处基于 prerelease 判定计算 `platform_channel` 与 `npm_dist_tag`。`release.yml` 与 `docker-image.yml` 均会自动剥离组件前缀，归一化为干净语义化版本（如 `4.0.0`、`v4.0.0`），确保正式版正确识别为稳定发布并自动更新 `:latest` / `:4.0` / `:4`。
   2. **构建与平台发布（`release-platform` → [release.yml](.github/workflows/release.yml)）**：
      - 运行 `pnpm run verify`、`pnpm --filter @becomeopc/trendpublish build` 与 `pnpm run zip:extension`。
      - 打包 4 个固定名产物：
        - `trendpublish-extension-chrome.zip` + `trendpublish-extension-chrome.zip.sha256`
        - `trendpublish-bundle.tar.gz` + `trendpublish-bundle.tar.gz.sha256`
      - 通过 **GitHub Actions OIDC**（无长期密钥）调用 [scripts/publish-release.mjs](scripts/publish-release.mjs) 直传 R2 并原子发布/切换通道指针。
   3. **下游渠道分发（仅在 `release-platform` 成功后并行触发）**：
      - [npm-publish.yml](.github/workflows/npm-publish.yml)：通过 npm OIDC Trusted Publishing 发布 `@becomeopc/trendpublish`（供开发者使用）。
      - [docker-image.yml](.github/workflows/docker-image.yml)：推送多架构 Docker 镜像（`ghcr.io/liyown/ai-trend-publish` 与 `docker.io/liuyaowen0925/ai-trend-publish`）。
      - **Homebrew Tap（`becomeopc/homebrew-tap`）**：由 `becomeopc/homebrew-tap` 仓库内无密钥自同步工作流 `.github/workflows/update-formulae.yml` 每 6 小时自动拉取 BecomeOPC Releases（优先 `stable` 通道，无稳定版时回退 `next`），并将 `Formula/trendpublish.rb` 指向版本化 `/dl/trendpublish/v<version>/trendpublish-bundle.tar.gz`；正式版发版后如需立刻生效，可在 `becomeopc/homebrew-tap` 手动触发一次 `update-formulae.yml` 的 `workflow_dispatch`。
   4. **首发与日常验收校验**：目前流水线未内置跨渠道漂移校验 job，发版后可核对 `/api/v1/releases/public/products/trendpublish/latest?channel=<channel>`、npm dist-tag、Homebrew `Formula/trendpublish.rb` 与 Docker tag 是否指向同一版本；下游渠道失败不会回滚已发布的平台版本。

## 3. Channel / npm dist-tag / Docker 标签对照

`release-please.yml` 在 `release-please` job 的同一判定步计算所有渠道目标（`release-please` 标记 `prerelease == true` 或版本号含 `-` 均视为预发布）：

| 版本类型                  | 示例           | BecomeOPC Releases channel | R2 `latest/` 镜像 | npm dist-tag | Docker 标签                                  |
| ------------------------- | -------------- | -------------------------- | ----------------- | ------------ | -------------------------------------------- |
| 预发布（beta / alpha）    | `4.0.0-beta.4` | `next`                     | **不镜像**        | `next`       | `:v4.0.0-beta.4`, `:4.0.0-beta.4`, `:next`   |
| 正式稳定版                | `4.0.0`        | `stable`                   | **同步镜像**      | `latest`     | `:v4.0.0`, `:4.0.0`, `:4.0`, `:4`, `:latest` |
| `main` 日常构建（非发版） | `main` HEAD    | 不发布                     | 不发布            | 不发布       | `:edge`, `:main`, `:<7位sha>`                |

## 4. 从 `beta`（`next`）转正为稳定版 `4.0.0`（`stable`）

在 `release-please-config.json` 中将 `"prerelease": true` 改为 `false`，移除 `"versioning": "prerelease"` 与 `"prerelease-type": "beta"`，并临时添加 `"release-as": "4.0.0"` 合入 `main`（待 `4.0.0` 正式发版完成后，再以一条 `chore(release): remove release-as` 提交移除该字段以恢复后续常规 semver 自动递增）：

> **注意**：`release-please` 切回默认版本策略后不会自动把 `4.0.0-beta.x` 剥离成 `4.0.0`（无 releasable commit 时不会开 PR，有 `fix:`/`feat:` 时会直接跳到 `4.0.1` / `4.1.0`）；且仓库默认使用 GitHub Squash Merge（会丢弃分支内单条提交的 footer），因此在 `release-please-config.json` 中显式设置 `"release-as": "4.0.0"` 是最稳妥的转正方式。

1. `release-please` 创建目标版本为 `4.0.0` 的 Release PR。
2. 合并该 Release PR 后：
   - 平台发布写入 `stable` channel 并自动镜像到 `latest/`；
   - `becomeopc.com` 的 `/trendpublish/downloads/extension.zip` 与 `/trendpublish/install.{sh,ps1}` 会自动感知 `stable` 通道上线并切到 `/dl/trendpublish/stable/...`，无需任何跨仓 sync PR；
   - npm 自动发布至 `latest`，Docker 自动更新 `:latest` / `:4.0` / `:4`；
   - 如需立即同步 Homebrew，可在 `becomeopc/homebrew-tap` 手动触发一次 `update-formulae.yml`；
   - 正式版发布完成后，记得移除 `release-please-config.json` 中的 `"release-as": "4.0.0"`。

## 5. 回滚与失败重试

- **平台发布失败（上传中断仍处于 draft 状态）**：`publish-release.mjs` 使用 `upsert: true`，直接重跑 `release.yml`（或点击 GitHub Actions **Re-run failed jobs**）即可幂等续传并完成发布。若通过 `workflow_dispatch` 手动重跑 `release.yml`，**Use workflow from 必须保持 `main` 分支**（勿选 tag，否则 OIDC `ref` / `job_workflow_ref` 会不匹配策略而被 403 拒绝），并通过 `tag` 输入项传入目标 tag。
- **平台已发布版本不可覆盖**：BecomeOPC Releases 对已 `published` 版本的产物强制不可变（重复上传同版本同文件名会返回 `409 artifact_immutable`）。如需修复产物，请发布新版本号；如需紧急回退线上下载指针，在 `https://becomeopc.com/admin/releases` 将上一稳定版本重新 **Promote** 为对应 channel 的最新指针（`POST .../promote` 原子切回 `<channel>/` 与 `latest/`）。
- **下游渠道（npm / Docker）失败**：不会回滚已发布的平台版本。由于平台版本不可覆盖，**不要重跑整个 `release-platform` job**；直接点击 GitHub Actions 的 **Re-run failed jobs**，或单独手动触发 [npm-publish.yml](.github/workflows/npm-publish.yml)（通过 `tag` 与可选 `dist_tag` 参数）/ [docker-image.yml](.github/workflows/docker-image.yml) 的 `workflow_dispatch` 补发对应 tag（手动补发稳定版 Docker tag 时，**务必将 `prerelease` 设为 `false`**，其默认值为 `true`）。
- **npm 紧急回滚 / 改指 dist-tag**（将 `next` 或 `latest` 指回指定已发布版本）：
  ```bash
  npm dist-tag add @becomeopc/trendpublish@4.0.0-beta.5 latest
  ```
  也可手动触发 [npm-publish.yml](.github/workflows/npm-publish.yml) 的 `workflow_dispatch` 并填写 `retag_version` 与 `dist_tag`（需在 npmjs.com 的 Trusted Publishers 配置中开启 **Allow npm dist-tag**）。
- **Docker 紧急回滚 / 无重建改标**：使用固定版本 tag（如 `:v4.0.0-beta.5`），或通过 [docker-image.yml](.github/workflows/docker-image.yml) 的 `workflow_dispatch` 传入 `retag_source`（如 `next`）与 `retag_targets`（如 `latest`）直接复刻多架构 OCI manifest 索引（不重跑构建）；若需按 tag 重建镜像，传入 `tag` 并将正式版 `prerelease` 设为 `false`。
- **代码回滚**：`git revert <sha>` 并合入 `main`，合并下一个自动生成的 Release PR 发布修复版本。

## 6. 必需的 GitHub 配置与 Secrets

- **Repository Settings → Actions → General → Workflow permissions**：勾选 **Allow GitHub Actions to create and approve pull requests**（`release-please` 必需）。
- **BecomeOPC Releases OIDC（无长期密钥）**：
  - [release-please.yml](.github/workflows/release-please.yml) 与 [release.yml](.github/workflows/release.yml) 均已声明 `permissions: id-token: write`，CI 通过 GitHub OIDC 自动换取短期发布凭证，**无需配置 `BECOMEOPC_RELEASE_TOKEN`**。
  - 前置条件：需已在 `https://becomeopc.com/admin/releases` 注册产品 `trendpublish`（`visibility=public`、`default_channel=stable`，确保 `next` 通道不会镜像污染 `latest/`）。
  - 需在 `https://becomeopc.com/admin/releases?tab=oidc` 核对信任策略：
    - `repository`: `liyown/ai-trend-publish`
    - `ref_pattern`: `refs/heads/main`
    - `workflow_ref`: `liyown/ai-trend-publish/.github/workflows/release.yml@refs/heads/main`
    - `products`: `["trendpublish"]`
    - `scopes`: `["releases:write", "releases:publish"]`
- **npm Trusted Publishing（无长期密钥）**：`release-please.yml`（自动发版 `workflow_call` 调用方）与 `npm-publish.yml`（手动 `workflow_dispatch`）均通过 OIDC 鉴权，无需 `NPM_TOKEN`。若需通过 CI 调整 dist-tag，需在 npmjs.com 对应 Trusted Publisher 中勾选 **Allow npm dist-tag**。
- **Secrets**：
  - `DOCKERHUB_USERNAME`、`DOCKERHUB_TOKEN`（Docker Hub 推送必需）
  - ~~`BECOMEOPC_SYNC_TOKEN`~~（旧跨仓 `repository_dispatch` 同步链已移除，不再使用；首发验收完成后请人工从 GitHub Repository Secrets 与个人 Fine-grained PAT 中删除）
- **Repository Variables（可选）**：
  - `BECOMEOPC_API_BASE`（默认 `https://becomeopc.com`）
