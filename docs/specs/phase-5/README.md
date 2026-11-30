# Phase 5: Hardening

Make the service safe to leave running. By the end of this phase, merging to `main` deploys the Worker automatically once tests pass; floods of requests are cut off with `429`; logs older than 30 days are deleted every night; the logger warns about a wrong endpoint; and several tabs of one web app no longer send duplicates or lose events.

Contract reference: [Phase 1 — API endpoints](../phase-1/02-api-endpoints.md) (updated for this phase: rate limits, retention). Backend: [Phase 2](../phase-2/README.md). Client: [Phase 3](../phase-3/README.md).

## Tasks

| # | Task | Design | Tech spec |
|---|------|--------|-----------|
| 1 | GitHub Actions: checks on every PR, deploy on merge to `main` | [01-ci.md](01-ci.md) | [01-ci.tech.md](01-ci.tech.md) |
| 2 | Cloudflare API token and GitHub secrets (you) | [02-ci-setup.md](02-ci-setup.md) | — (no agent work) |
| 3 | Rate limiting on `POST /v1/logs` (per IP and per app) | [03-rate-limiting.md](03-rate-limiting.md) | [03-rate-limiting.tech.md](03-rate-limiting.tech.md) |
| 4 | Nightly cleanup: delete logs older than 30 days | [04-cleanup.md](04-cleanup.md) | [04-cleanup.tech.md](04-cleanup.tech.md) |
| 5 | Logger: warn when the endpoint doesn't end in `/v1/logs` | [05-endpoint-warning.md](05-endpoint-warning.md) | [05-endpoint-warning.tech.md](05-endpoint-warning.tech.md) |
| 6 | Logger: one saved queue per browser tab (web) | [06-multi-tab-queue.md](06-multi-tab-queue.md) | [06-multi-tab-queue.tech.md](06-multi-tab-queue.tech.md) |
| 7 | Release `v0.5.0` (`dev` → `main`) and live checks (you) | [07-live-checks.md](07-live-checks.md) | — (no agent work) |

**Implement in this order:** 1 → 2 → 3 → 4 → 5 → 6 → 7.

- Task PRs go into `dev`, as before. Task 1 comes first so every later PR into `dev` is checked.
- Nothing deploys while tasks merge into `dev`. Task 7 starts with the **release**: merging `dev` into `main` deploys everything at once (see [Releases](#releases)).
- Do Task 2 **before that first merge of `dev` into `main`**: the deploy needs the secrets.

Before starting: **commit `CLAUDE.md`** (it is untracked). Tasks 1, 3, 4 and 6 update it.

To hand a spec to an agent: *"Implement `docs/specs/phase-5/<file>.tech.md` exactly as written. Follow its 'Rules for the agent' section."*

## Releases

From this phase on (also noted in [ROADMAP.md](../ROADMAP.md#releases)):

- **`dev` is where work lands; `main` is what's live.** Task PRs go into `dev` and get checks only.
- **Merging `dev` into `main` is a release, and CI deploys it.** Normally once per phase, after its tasks are merged; earlier only for an urgent fix. Use a **merge commit** (not squash), so `main` and `dev` don't drift apart. `main` must always be safe to deploy. Fixes also go into `dev` first.
- **Repo version:** the root `package.json`, tagged on `main` as `vX.Y.Z`. A minor bump per phase (Phase 5 → `0.5.0`), a patch bump for fixes between phases. `1.0.0` is planned for Phase 6, when the logger becomes reusable.
- **Logger version:** `packages/logger` is versioned on its own and bumped only when its code changes in a release (Phase 5 → `0.2.0`): patch for fixes, minor for new behaviour, and while below 1.0 a minor bump also marks a breaking change.
- **API version:** stays `/v1` unless the wire format breaks. `shared` and `api` are private and aren't versioned.
- **Release notes:** one GitHub Release per tag, from **Generate release notes**, with 2–3 plain lines on top: what's new, what apps must do (e.g. reinstall the logger), and any manual step (e.g. a migration).

## Decisions made

- **Deploys run from GitHub Actions, on every merge to `main`**, and only after typecheck, tests, the logger build check and a deploy dry-run pass. A **Run workflow** button on `main` redeploys by hand (e.g. after you apply a migration).
- **GitHub Actions rather than Cloudflare Workers Builds:** tests can block a deploy, and the pnpm workspace installs normally from the repo root.
- **Database migrations stay manual and yours.** CI never touches the database. When a PR adds a migration, apply it to the live database **before** merging (each migration must work with the old code too).
- **The Cloudflare API token lives only in GitHub secrets.** It is never pasted into the chat or committed.
- **Rate limiting uses Cloudflare's built-in Workers rate limiting binding**, configured in `wrangler.jsonc`. No table, no dashboard rule. Limits are approximate (counted per Cloudflare location), which is fine for stopping floods.
- **Two limits on `POST /v1/logs` only:** 120 requests a minute per IP, checked **before** the key lookup (so floods of bad keys don't cost database reads), and 600 a minute per app, checked after it. The IP limit is 120 rather than 60 because mobile carriers often put many phones behind one IP address. Admin routes are behind Access and have no limit.
- **A limited request gets `429 rate_limited` with `Retry-After: 60`.** The logger already backs off on `429` and reads `Retry-After`. The Worker now exposes `Retry-After` to browsers through CORS, which it didn't before, so web apps can read it.
- **Rate limiting fails open:** if the limiter itself errors, the request goes through (and the error is logged). Losing logs is worse than a short burst.
- **Cleanup runs daily at 03:00 UTC** from a cron trigger in `wrangler.jsonc` and deletes logs by **`received_at`** (server time), not `client_ts` (device clocks can be wrong). The existing `idx_logs_received_at` index covers it; no migration.
- **Retention is a setting**, `RETENTION_DAYS` in `wrangler.jsonc` (default `30`). If it is missing or invalid, the cleanup **deletes nothing** and logs an error.
- **Cleanup deletes in chunks of 1,000 rows, at most 10,000 rows per night.** On the Workers Free plan, D1 allows 100,000 rows written per day (deletes count, and each index adds more). A bigger backlog is cleared over the following nights.
- **Endpoint check: warn, don't disable.** If `endpoint` doesn't end in `/v1/logs`, the logger prints one warning when it's created and keeps sending to the given URL (a proxy path could be legitimate). The option still means "the full URL of `POST /v1/logs`".
- **Multi-tab fix lives entirely in the web storage adapter** (`webStorage` in `web.ts`). The core logger, the queue format and the 12 KB core budget are unchanged. Each tab saves under its own key and holds a Web Lock while open; on start, a tab takes over the saved queues of closed tabs (lock free) and the old shared key.
- **Without the Web Locks API** (very old browsers), the adapter keeps today's single shared key.

## Known limitations

- **Rate limits are approximate:** they are counted per Cloudflare location, so a client spread across locations could go somewhat over.
- **Multi-tab, rare duplicates:** if a browser releases a frozen or cached tab's lock, another tab may take over its saved queue while the first tab still has the same events in memory. Both may send them.
- **Multi-tab, transition:** while a tab running the old logger version is still open, a tab with the new version takes over the old shared key, and both may send the same events. This ends once all tabs use the new version.
- **Browsers without Web Locks** keep the Phase 3 behaviour (shared key, possible duplicates or lost events across tabs).

## Goals

- Nobody can cheaply flood the database or run up D1 usage.
- The database stays small without manual cleanup.
- Shipping a change is: merge the PR.
- Web apps used in several tabs send each event once.

## Out of scope

- Per-app limits or retention set in an admin UI (Phase 7).
- Deploy previews or a staging Worker.
- Running migrations from CI.
- Publishing the logger package (Phase 6).

## Phase 5 is done when

- All seven tasks are done.
- `v0.5.0` is released: `dev` merged into `main`, tagged, with release notes; the logger is at `0.2.0`.
- A merge to `main` deploys, and a failing test blocks the deploy.
- The live Worker returns `429` with `Retry-After: 60` past the limit, and `POST /v1/logs` with a valid key still returns `202` under normal use.
- The cron run shows in the dashboard and old test rows are gone.
- In Taqa (`ionic serve`), two open tabs don't send duplicates, and events logged in a closed tab arrive after reopening the app.
