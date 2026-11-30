# Phase 5 — Task 4: Nightly Cleanup (30 days)

Part of [Phase 5](README.md). Delete old logs automatically so the database stays small.

## How it works

- Every night at **03:00 UTC** (05:00 Cairo time), Cloudflare runs the Worker's cleanup. This is a **cron trigger**: a schedule written in `wrangler.jsonc` that calls the Worker without any request. It is deployed with the Worker; nothing to click.
- It deletes logs whose **server receive time** (`received_at`) is older than **30 days**. The app's own timestamp (`client_ts`) isn't used, because device clocks can be wrong.
- The number of days is a setting, `RETENTION_DAYS` in `wrangler.jsonc`. If it's missing or not a whole number from 1 to 3650, **nothing is deleted** and an error is written to the Worker log. A typo can never wipe the database.
- It deletes **1,000 rows at a time, at most 10,000 per night.** On the Workers Free plan, D1 allows 100,000 rows written per day, and deletes count (each index adds a bit more). If there's more to delete, the following nights catch up.
- Each run writes one line to the Worker log, e.g. `cleanup: deleted 412 logs received before 2026-11-01T03:00:00.000Z`.
- You can see each run under the Worker → **Settings → Trigger Events / Cron Triggers** in the dashboard, and run it on demand there.

No database change is needed: an index on `received_at` already exists.

## Checklist

- [ ] Cron trigger and `RETENTION_DAYS` in `wrangler.jsonc`
- [ ] Cleanup code with chunked deletes and a safe setting check
- [ ] Worker exports a `scheduled` handler next to `fetch`
- [ ] Unit tests
- [ ] Local check: old test rows deleted, new ones kept
- [ ] Contract doc (retention) and `CLAUDE.md` updated

## Done when

- Locally, a test run deletes rows older than 30 days and keeps newer ones.
- After the release, the cron shows in the dashboard ([Task 7](07-live-checks.md)).
