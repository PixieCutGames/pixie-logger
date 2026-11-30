# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

pixie-logger is a lightweight logging service for personal apps (web, Android, iOS). Apps batch log events and POST them to a Cloudflare Worker (Hono), which stores them in D1. It is a pnpm monorepo (`apps/*`, `packages/*`).

## Commands

Use **pnpm only** (never npm/yarn, despite `apps/api/README.md` showing npm). Run from the repo root.

```sh
pnpm install
pnpm test                 # vitest in every package
pnpm typecheck            # tsc --noEmit in every package
pnpm --filter @pixie-logger/shared exec vitest run test/<file>.test.ts   # single test file (same for @pixie-logger/api, @pixie-logger/logger)
pnpm --filter @pixie-logger/shared exec vitest run -t "<test name>"       # single test by name

pnpm --filter @pixie-logger/api dev                 # wrangler dev, http://localhost:8787
cp apps/api/.dev.vars.example apps/api/.dev.vars    # enables the localhost-only Access bypass for /v1/admin/*
pnpm --filter @pixie-logger/api db:migrate:local    # apply D1 migrations to the local database
pnpm --filter @pixie-logger/api cf-typegen          # regenerate worker-configuration.d.ts after changing wrangler.jsonc bindings/vars
pnpm --filter @pixie-logger/api exec wrangler deploy --dry-run --outdir .wrangler/dry-run   # check the Worker bundles without deploying
pnpm --filter @pixie-logger/api exec wrangler dev --test-scheduled   # then: curl "http://localhost:8787/cdn-cgi/handler/scheduled?cron=0+3+*+*+*"

pnpm --filter @pixie-logger/logger build        # tsup: ESM + CJS + types into dist/
pnpm --filter @pixie-logger/logger check:build  # checks dist: no zod, self-contained types, 12 KB core budget
pnpm --filter @pixie-logger/logger pack:local   # build + check + .tgz for local app installs

pnpm keys list                                       # app/key management CLI (local D1 by default)
pnpm keys create-app <id> "<display name>"           # prints the new key once
pnpm keys add-key|revoke-key|disable-app|enable-app …   # run `pnpm keys` for usage
```

`pnpm test` and `pnpm typecheck` do not build or inspect `dist/` (vitest aliases the logger to `src/`), so run `check:build` after changing the logger's exports, dependencies or shared imports.

**Never touch the live database or deploy.** `deploy`, `db:migrate:remote` and `pnpm keys … --remote` are for the user only.

**Branches:** work merges into `dev`; merging `dev` into `main` is a release (see `docs/specs/phase-5/README.md#releases`). **CI (`.github/workflows/ci.yml`):** every PR runs typecheck, tests, the logger build check and a Worker deploy dry-run. A merge to `main` (or **Run workflow** on `main`) runs the same checks, then deploys with the `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` repository secrets. CI never runs migrations; the user applies them to the live database before merging. Keep the CI commands in sync when adding packages or changing scripts.

## Architecture

- **`packages/shared`** (`@pixie-logger/shared`): single source of truth for the logging contract: zod v4 schemas, types, `LIMITS`, error codes/`errorResponse`, `validateEvents`, `utf8ByteLength`. It ships **TypeScript source with no build step** (`main` points at `src/index.ts`); consumers bundle it. It must run in Workers, browsers, Capacitor WebViews and React Native (Hermes), so `src/` must not use `TextEncoder`, `Buffer`, `crypto`, `window` or any Node/DOM API (tsconfig is `lib: ["ES2022"]` only).
- **`apps/api`** (`@pixie-logger/api`): the Worker. `src/index.ts` mounts routes and a global `onError` that returns a generic `500 internal_error` (never leaks the message). `src/routes/ingest.ts` implements `POST /v1/logs` as an ordered pipeline: per-IP rate limit → auth → per-app rate limit → Content-Length check → body byte check → JSON parse → envelope schema → per-event `validateEvents` → one `DB.batch` insert (all-or-nothing) → `202 { accepted, rejected }`.
  - `src/routes/admin.ts`: `GET /v1/admin/logs` and `GET /v1/admin/apps`, sent with `Cache-Control: no-store`. Query params are validated by `logsQuerySchema` (`shared/src/query.ts`); invalid ones return 400 `invalid_query`.
  - `src/lib/log-query.ts`: builds the parameterized logs SQL and maps rows to the API shape. Results are newest first, and the cursor is the decimal log id (`id < cursor`). It fetches `limit + 1` rows to detect a next page.
  - `src/lib/api-key.ts`: key format (`pxl_` + 64 hex) and SHA-256 hashing, using Web Crypto. It is shared by the Worker **and** the Node CLI `scripts/keys.ts`, which shells out to `wrangler d1 execute`.
  - `src/lib/auth.ts`: maps `X-Api-Key` → app id. Only hashes are stored; unknown, revoked and disabled keys all return the same 401.
  - `src/lib/rate-limit.ts`: `isWithinLimit` (fails open) and `clientIp`. Bindings `IP_RATE_LIMITER` (120/min per `CF-Connecting-IP`, checked before the key lookup) and `APP_RATE_LIMITER` (600/min per app) in `wrangler.jsonc`. Over the limit → `429 rate_limited` with `Retry-After: 60`, exposed to browsers by `logsCors`.
  - `src/lib/cors.ts`: one shared origin allowlist from the `ALLOWED_ORIGINS` var in `wrangler.jsonc`, applied only to `/v1/logs`.
  - `src/lib/access.ts`: Cloudflare Access check for `/v1/admin/*` (verifies the `Cf-Access-Jwt-Assertion` JWT with `jose` against `ACCESS_TEAM_DOMAIN` + `ACCESS_AUD`; fails closed, so if either var is empty every `/v1/admin/*` request is refused). Local dev bypass only with `ACCESS_DEV_BYPASS=true` in `.dev.vars` **and** a localhost request. `ctx.access` is not used (not available to Workers with static assets).
  - `src/lib/log-rows.ts`: maps a validated event + envelope to a `logs` row (omitted optional fields become `null`, times stored as Unix ms).
  - `src/lib/cleanup.ts`: nightly cron (`triggers.crons` `0 3 * * *` UTC in `wrangler.jsonc`, `scheduled` handler in `src/index.ts`) deletes logs with `received_at` older than `RETENTION_DAYS` (var, default 30; invalid = deletes nothing), 1,000 rows per statement, at most 10,000 per run (D1 free-plan write limits). `src/index.ts` exports `{ fetch: app.fetch, scheduled }`, not the Hono app itself.
  - `migrations/`: D1 schema (`apps`, `api_keys`, `logs`). The DB has its own CHECK constraints that mirror the zod rules, so contract changes may need a new migration.
  - Bindings: D1 `DB` (database `pixie-logs`), static assets `ASSETS` from `public/`: the Phase 4 viewer (`public/admin/`, plain HTML/CSS/JS, no build) and `public/_headers` (CSP for `/admin/*`), vars `ALLOWED_ORIGINS`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `RETENTION_DAYS`, rate limiters `IP_RATE_LIMITER`, `APP_RATE_LIMITER`. Types come from the generated `worker-configuration.d.ts` (`CloudflareBindings`). Viewer code must never insert log data as HTML.
- **`packages/logger`** (`@pixie-logger/logger`): the client library apps install. `createLogger(options)` returns a logger that sanitises/redacts events, queues them, persists the queue through an injected `StorageAdapter`, and flushes batches through a `Transport` (`src/transport.ts`: `fetch` with timeout, `keepalive` for small background flushes, `Retry-After`; retry delays in `src/backoff.ts`). Platform entry points `./web`, `./capacitor`, `./react-native` (see `exports` in `package.json`) supply the `StorageAdapter` and a `LifecycleAdapter` that triggers a flush when the app goes to the background or pauses. Tests that need a DOM opt in per file with `// @vitest-environment jsdom`. Constraints from the phase-3 specs:
  - Nothing exported may throw at runtime. Invalid options give a no-op logger plus a `console.warn`.
  - **No zod in the logger's output.** Import only the allowed constants and helpers (`LIMITS`, `LOG_LEVELS`, `PLATFORMS`, `EVENT_NAME_PATTERN`, `utf8ByteLength`, `levelAtLeast`) and types (`import type`). The `@pixie-logger/shared` barrel re-exports the zod schemas, so this relies on tree-shaking; `check:build` is what enforces it.
  - The tsconfig includes DOM types (for `fetch`/`AbortController`), but `src/` must not *use* `window`, `document`, `localStorage`, `navigator`, `Buffer` or `process` (only `web.ts` may, and only behind `typeof`/existence checks, because it must import cleanly in Node and React Native; `test/web-node.test.ts` checks this). `globalThis.crypto` is allowed only behind an existence check.
  - `@pixie-logger/shared` is a **devDependency**, bundled into `dist/` (JS and `.d.ts`) by tsup. Platform adapters receive the platform module as an argument, so there are no peer dependencies.
  - The logger uses **TypeScript 6** while `shared` and `api` use 7, because tsup's declaration build needs the JavaScript compiler API that TS 7 lacks. Don't align the versions.

Key contract points that span multiple files:
- API is versioned under `/v1` (`POST /v1/logs`, `GET /v1/health`; phase 4 adds the read routes `GET /v1/admin/logs` and `GET /v1/admin/apps`).
- `POST /v1/logs` does **partial accept**: envelope invalid → 400 and nothing stored; each event is validated independently, invalid ones are dropped and reported by index in the `202`; all invalid → 400 `no_valid_events`.
- App identity comes from the `X-Api-Key` header, never from the body. Reads (`/v1/admin/*`) are protected by Cloudflare Access, and the Worker also verifies the Access token (`Cf-Access-Jwt-Assertion`); there is no admin key. `/v1/logs` (ingest) must stay outside Access.
- Unknown fields are stripped; optional fields may be omitted but not sent as `null`; `event` must match `^[a-z0-9][a-z0-9_.:-]*$`. Char limits are UTF-16 length; byte limits (8 KB/event, 512 KB/body) are UTF-8 bytes of `JSON.stringify`.
- Contract types are plain TypeScript in `shared/src/types.ts` (no imports, type aliases rather than interfaces), so the logger's published types don't depend on zod. `ContractTypeChecks` in `schemas.ts` fails typecheck if they drift, so change the type and the schema together.

## Specs drive the work (`docs/specs/`)

Work is planned in `docs/specs/phase-N/`. Each task has a design doc (`NN-name.md`, the *what*) and a technical spec (`NN-name.tech.md`, with exact files, code, tests and verification steps). Start with `docs/specs/ROADMAP.md` (phase status and design notes for later phases), then the phase's `README.md` (task order and decisions already made). Task status is tracked on the GitHub project board, not in these docs; don't add status columns or tick the `- [ ]` checklists in the repo.

When implementing a `.tech.md`, follow its "Rules for the agent":
- Touch only the listed files.
- Don't change the contract (names, limits, shapes). If the spec conflicts with the repo, stop and report instead of improvising.
- Don't commit; the user commits.
- Finish by running every "Verification" command and reporting the output.

Any change to the contract must update the corresponding `docs/specs/` docs in the same commit.
