# Technical Spec — Phase 5, Task 4: Nightly Cleanup Cron

> **Prerequisites:** [01-ci.tech.md](01-ci.tech.md) merged. Independent of Task 3, but if Task 3 is merged, keep its `ratelimits` block in `wrangler.jsonc`.

Design reference: [04-cleanup.md](04-cleanup.md). Contract: [../phase-1/02-api-endpoints.md](../phase-1/02-api-endpoints.md) ("Retention", already updated for this phase).

## Rules for the agent

1. Only create or modify the files listed in "Files" below (plus the generated `apps/api/worker-configuration.d.ts`).
2. No migration. No change to routes or the contract. If something conflicts or fails, **stop and report it**.
3. **Never use `--remote`, never deploy.** Local database and `wrangler dev` only.
4. All SQL uses prepared statements with `.bind()`.
5. pnpm only. Do not commit. Finish by running "Verification" and reporting the output of each step.

## Repo context

```
apps/api/src/index.ts           # const app = new Hono<{ Bindings: CloudflareBindings }>(); … export default app;
apps/api/wrangler.jsonc         # vars ALLOWED_ORIGINS, ACCESS_TEAM_DOMAIN, ACCESS_AUD
apps/api/migrations/0001_init.sql
  # logs(id INTEGER PRIMARY KEY AUTOINCREMENT, app_id TEXT NOT NULL REFERENCES apps(id), level, event,
  #      message, route, params, context, app_version, platform, session_id, client_ts INTEGER NOT NULL,
  #      received_at INTEGER NOT NULL)   -- times in Unix ms
  # CREATE INDEX idx_logs_received_at ON logs (received_at);
apps/api/test/*.test.ts         # plain vitest (Node)
```

## Files

### Modify `apps/api/wrangler.jsonc`

1. In `vars`, add after `ACCESS_AUD`:

```jsonc
		// Logs older than this many days (by received_at) are deleted nightly. 1–3650; invalid = nothing deleted.
		"RETENTION_DAYS": "30"
```

2. Add a top-level block (e.g. after `vars`):

```jsonc
	/**
	 * Cron triggers (UTC). 03:00 daily: delete old logs (src/lib/cleanup.ts).
	 */
	"triggers": {
		"crons": ["0 3 * * *"]
	},
```

Then run `pnpm --filter @pixie-logger/api cf-typegen`.

### Create `apps/api/src/lib/cleanup.ts`

```ts
export const CLEANUP_CHUNK_SIZE = 1000;
export const CLEANUP_MAX_CHUNKS = 10;
export const MAX_RETENTION_DAYS = 3650;
const DAY_MS = 86_400_000;

export const DELETE_OLD_LOGS_SQL = `DELETE FROM logs
WHERE id IN (SELECT id FROM logs WHERE received_at < ?1 ORDER BY received_at LIMIT ?2)`;

/** Whole number 1..MAX_RETENTION_DAYS written as digits only (surrounding spaces allowed); anything else → null. */
export function parseRetentionDays(value: string | undefined): number | null

/**
 * Deletes logs with received_at < cutoffMs, chunkSize rows per statement, at most maxChunks statements.
 * Stops early when a statement deletes fewer than chunkSize rows (finished: true).
 * Uses result.meta.changes (missing → 0).
 */
export async function deleteOldLogs(
	db: D1Database,
	cutoffMs: number,
	chunkSize = CLEANUP_CHUNK_SIZE,
	maxChunks = CLEANUP_MAX_CHUNKS,
): Promise<{ deleted: number; finished: boolean }>

/**
 * Reads RETENTION_DAYS; invalid → console.error('cleanup skipped: RETENTION_DAYS must be a whole number from 1 to 3650')
 * and return without touching the database.
 * Otherwise cutoff = now - days * DAY_MS, runs deleteOldLogs and logs exactly one line with console.log:
 *   `cleanup: deleted ${deleted} logs received before ${new Date(cutoff).toISOString()}`
 * plus ` (limit reached; the rest is deleted on the next runs)` when finished is false.
 * Database errors are not caught (the cron run is then marked as failed in the dashboard).
 */
export async function runCleanup(
	env: { DB: D1Database; RETENTION_DAYS?: string },
	now: number = Date.now(),
): Promise<void>
```

### Modify `apps/api/src/index.ts`

- Import `runCleanup` from `./lib/cleanup`.
- Replace `export default app;` with:

```ts
export default {
	fetch: app.fetch,
	// Cron trigger (wrangler.jsonc "triggers"): nightly cleanup of old logs.
	scheduled(_controller, env, ctx) {
		ctx.waitUntil(runCleanup(env));
	},
} satisfies ExportedHandler<CloudflareBindings>;
```

Change nothing else. If `satisfies ExportedHandler<CloudflareBindings>` doesn't typecheck with `app.fetch`, **stop and report** the error.

### Create `apps/api/test/cleanup.test.ts`

Fake D1: `prepare(sql)` returns `{ bind: (...args) => ({ run: async () => ({ meta: { changes: next() } }) }) }`, recording the SQL and bound args. Cast it `as unknown as D1Database`.

- `parseRetentionDays`: `'30'` → 30; `' 30 '` → 30; `'1'` → 1; `'3650'` → 3650; `'0'`, `'3651'`, `'-5'`, `'1.5'`, `'30d'`, `''`, `undefined` → `null`.
- `deleteOldLogs` with changes `[1000, 1000, 250]` → `{ deleted: 2250, finished: true }`, 3 statements, each bound with `(cutoff, 1000)` and using `DELETE_OLD_LOGS_SQL`.
- With changes always `1000` and `maxChunks` 10 → `{ deleted: 10000, finished: false }`, exactly 10 statements.
- With changes `[0]` → `{ deleted: 0, finished: true }`, 1 statement.
- Missing `meta.changes` → treated as 0 (finished, deleted 0).
- Custom `chunkSize` 2 and `maxChunks` 3 with changes `[2, 2, 2]` → `{ deleted: 6, finished: false }`.
- `runCleanup` with `RETENTION_DAYS: 'abc'` → `prepare` never called, `console.error` called once.
- `runCleanup` with `RETENTION_DAYS: '30'` and fixed `now` → bound cutoff is `now - 30 * 86_400_000`; `console.log` called once with a line starting `cleanup: deleted`.
- `runCleanup` with `RETENTION_DAYS` missing → nothing deleted.
- A `run` that rejects → `runCleanup` rejects.

### Modify `CLAUDE.md`

1. Add a sub-bullet in the `apps/api` list, after `src/lib/log-rows.ts`:
   ``  - `src/lib/cleanup.ts`: nightly cron (`triggers.crons` `0 3 * * *` UTC in `wrangler.jsonc`, `scheduled` handler in `src/index.ts`) deletes logs with `received_at` older than `RETENTION_DAYS` (var, default 30; invalid = deletes nothing), 1,000 rows per statement, at most 10,000 per run (D1 free-plan write limits). `src/index.ts` exports `{ fetch: app.fetch, scheduled }`, not the Hono app itself.``
2. In the `Bindings:` sentence, add `RETENTION_DAYS` to the vars list.
3. In `## Commands`, after the `wrangler deploy --dry-run` line, add:
   ```sh
   pnpm --filter @pixie-logger/api exec wrangler dev --test-scheduled   # then: curl "http://localhost:8787/cdn-cgi/handler/scheduled?cron=0+3+*+*+*"
   ```

## Verification

Run from the repo root and report the output of each step:

1. `pnpm typecheck`
2. `pnpm test`
3. `pnpm --filter @pixie-logger/api exec wrangler deploy --dry-run --outdir .wrangler/dry-run` (the output shows the `RETENTION_DAYS` var; report whether it mentions the schedule)
4. Local data:
   ```sh
   pnpm --filter @pixie-logger/api db:migrate:local
   pnpm keys create-app cleanup-test "Cleanup test"   # ignore "already exists"
   NOW=$(( $(date +%s) * 1000 )); OLD=$(( NOW - 40 * 86400000 ))
   pnpm --filter @pixie-logger/api exec wrangler d1 execute pixie-logs --local --command \
     "INSERT INTO logs (app_id, level, event, app_version, platform, session_id, client_ts, received_at) VALUES
      ('cleanup-test','info','cleanup_old','1.0.0','web','s1',$OLD,$OLD),
      ('cleanup-test','info','cleanup_old','1.0.0','web','s1',$OLD,$OLD),
      ('cleanup-test','info','cleanup_new','1.0.0','web','s1',$NOW,$NOW)"
   ```
5. Start `pnpm --filter @pixie-logger/api exec wrangler dev --test-scheduled` in the background, wait for `/v1/health`, then
   `curl -s "http://localhost:8787/cdn-cgi/handler/scheduled?cron=0+3+*+*+*"` (if that returns 404, use `/__scheduled?cron=0+3+*+*+*`). Report the dev server's `cleanup:` log line.
6. `pnpm --filter @pixie-logger/api exec wrangler d1 execute pixie-logs --local --command "SELECT event, COUNT(*) AS n FROM logs WHERE app_id='cleanup-test' GROUP BY event"`. Expected: only `cleanup_new` with `n = 1` (plus any `cleanup_new` rows from earlier runs).
7. Stop the dev server. `git status --short` (expected: the files listed above plus `apps/api/worker-configuration.d.ts`).

## Done when

- Steps 1–3 pass and steps 5–6 show the old rows deleted and the new row kept.
