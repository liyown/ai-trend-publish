# Repository guide

TrendPublish is a TypeScript modular monolith for high-quality content generation and independent multi-channel publication. It is a pnpm workspace; the server runs TypeScript sources directly through `tsx`.

## Layout

- `packages/contracts` holds the shared Zod schemas and TypeScript contracts (`article`, `chatbot`, `connectors`, `execution`, `publishing`, `workspace`, `schemas`). Both apps depend on it; it has no runtime dependencies beyond Zod.
- `apps/server` is the modular monolith and HTTP composition root:
  - `src/runtime` is business-agnostic. It owns runs, sessions, activities, jobs, tasks, checkpoints and unknown side-effect states.
  - `src/connectors` owns external API protocol mapping, connection definitions and one-call capability clients (`builtins/`). Clients do not implement retries, scheduling or business orchestration.
  - `src/agent` owns the generic native tool-calling ReAct loop and the interactive chat agent.
  - `src/domain/article` owns `ContentPackage v5`, `ContentStrategy`, the shared content ReAct session, annotated Markdown source, and the deterministic document compiler. It does not publish or generate channel visuals.
  - `src/domain/publishing` owns the channel registry, `WritingStyle` catalog & controlled adaptation (re-verified against frozen evidence), `ChannelTemplate` layout policies (supporting active-version tracking or pinned versions), checkpointed async image `submit/poll` orchestration, channel adapters, and bounded-concurrency `PublicationRunner`. It consumes frozen content packages and publishes each destination independently.
  - `src/domain/chatbot`, `src/domain/automation` and `src/domain/workspace` own the reusable chatbot, automation and workspace business objects.
  - `src/application/runtime.ts` is the single `ApplicationRuntime` boundary that HTTP routes depend on.
  - `src/db` is the Drizzle ORM + better-sqlite3 store (schema, repositories, migrations under `apps/server/drizzle`).
  - `src/http` is the Hono delivery layer; `src/storage` is local/S3 object storage; `src/shared` is env-based config, logging and observability; `src/relay` is the fixed-IP WeChat relay; `src/ops` holds doctor and relay operations helpers.
- `apps/dashboard` is a TanStack Router + React app. It talks only to the HTTP API through a typed Hono client (`hc<AppType>`), importing `@trendpublish/server/http` as types only.
- `apps/docs` is a Fumadocs + Vite static documentation site (React Router prerender + static search).

## Architectural rules

- The removed `packages/workflow`, `packages/integrations`, `packages/agents`, `packages/article`, `packages/connectors`, `packages/core`, `packages/ops`, `packages/publishing`, `packages/runtime`, `packages/storage` and root `src` trees must not return.
- Server modules use package `#imports` aliases (`#runtime`, `#connectors`, `#article`, `#publishing`, `#chatbot`, `#automation`, `#workspace`, `#db`, `#shared/*`); packages expose only named entry points, never `./*` wildcards.
- The Cloudflare / Wrangler / D1 / R2 stack and the Vite+ (`vp`) toolchain have been removed. Do not reintroduce them.

The authoritative boundary tests are in `tests/architecture-boundaries.test.ts`.

## Commands

```bash
pnpm install
pnpm run dev          # local API + Dashboard dev servers
pnpm run dev:docs     # local Fumadocs Vite docs dev server
pnpm run doctor       # check config and database
pnpm run verify       # lint + format + typecheck + tests + Dashboard & docs build
pnpm test             # full test suite
pnpm run build        # Dashboard production build
pnpm run build:docs   # static docs site build
pnpm run db:generate  # drizzle-kit generate migrations
pnpm run relay        # fixed-IP WeChat relay
```

Before handing off a change, run `pnpm run verify` or the proportional type/test/build subset.

## Releasing

Automated releases are managed by `release-please` and GitHub Actions (see `RELEASING.md`). Use Conventional Commits (`feat:`, `fix:`, `chore:`, `feat!:`) on `main`; do not hand-edit release versions or manually create tags/releases unless performing an emergency override.

## Configuration

Runtime config comes from environment variables (see `.env.example`), loaded by `initializeAppConfig` in `apps/server/src/shared/utils/config`. There is no `trendpublish.config.ts` file. Deployment config contains only server, database, object-storage and observability settings. Connections, credentials and content configuration are Web-managed in SQLite and have no legacy import path.

## Extension paths

- New external API: add a Connector definition and one-call typed capability client under `apps/server/src/connectors/builtins`, then register it in the connector registry. Asynchronous image providers implement one-call `submit` + `poll` and leave polling/checkpointing to `apps/server/src/domain/publishing/image-asset.ts`.
- New article behavior: add model-driven research, writing and repair to `ContentReactAgent`; add deterministic source invariants to `ArticleCompiler` terminal validation. Do not add a second evaluator/reviser loop outside the agent, and keep visual asset generation in the publishing layer.
- New channel or writing style: add a channel adapter and publication-type profile in `apps/server/src/domain/publishing` and register it in the channel registry; platform text adaptation uses `WritingStyle` + `adaptContentForWritingStyle` with frozen-evidence re-verification.
- New business object or use case: add it to the workspace/application layer, expose it through `apps/server/src/http/routes`, then add a Dashboard page and a typed client module under `apps/dashboard/src/platform/api`.
