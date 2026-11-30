# Technical Spec — Phase 5, Task 3: Rate Limiting on `POST /v1/logs`

> **Prerequisites:** [01-ci.tech.md](01-ci.tech.md) merged (so this PR is checked by CI).

Design reference: [03-rate-limiting.md](03-rate-limiting.md). Contract: [../phase-1/02-api-endpoints.md](../phase-1/02-api-endpoints.md) (`429`, already updated for this phase).

## Rules for the agent

1. Only create or modify the files listed in "Files" below (plus the generated `apps/api/worker-configuration.d.ts`).
2. Don't change the contract. `rate_limited` already exists in `ERROR_CODES`; don't add codes. If something conflicts or fails, **stop and report it**.
3. **Never use `--remote`, never deploy.** Local database and `wrangler dev` only.
4. Don't change the order of the existing ingest steps; only insert the two checks where shown.
5. pnpm only. Do not commit. Finish by running "Verification" and reporting the output of each step.

## Repo context

```
apps/api/wrangler.jsonc        # d1_databases DB, assets, vars ALLOWED_ORIGINS / ACCESS_*
apps/api/src/routes/ingest.ts  # ingest.use('*', logsCors()); ingest.post('/'): 1. auth → 2. size … 8. 202
apps/api/src/lib/cors.ts       # logsCors(): hono/cors with allowMethods ['POST'], allowHeaders ['Content-Type','X-Api-Key']
apps/api/src/lib/auth.ts       # findAppIdForKey(db, key) → app id | null
packages/shared               # errorResponse('rate_limited', …), ErrorResponse
apps/api/test/*.test.ts        # plain vitest (Node), unit tests of src/lib only
```

Cloudflare's rate limiting binding: `env.X.limit({ key })` resolves to `{ success: boolean }`. `period` must be `10` or `60`.

## Files

### Modify `apps/api/wrangler.jsonc`

Add after the `d1_databases` array (keep everything else as is):

```jsonc
	/**
	 * Rate limiting for POST /v1/logs (Phase 5). namespace_id must be unique in the Cloudflare account.
	 * Counts are per Cloudflare location (approximate). period must be 10 or 60 seconds.
	 */
	"ratelimits": [
		{ "name": "IP_RATE_LIMITER", "namespace_id": "1001", "simple": { "limit": 120, "period": 60 } },
		{ "name": "APP_RATE_LIMITER", "namespace_id": "1002", "simple": { "limit": 600, "period": 60 } }
	],
```

Then run `pnpm --filter @pixie-logger/api cf-typegen` so `CloudflareBindings` gains `IP_RATE_LIMITER` and `APP_RATE_LIMITER`.

### Create `apps/api/src/lib/rate-limit.ts`

```ts
/** The part of Cloudflare's rate limiting binding we use (structural, so tests can pass a fake). */
export interface RateLimiterLike {
	limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** Seconds sent in Retry-After with a 429. Matches the 60 s period in wrangler.jsonc. */
export const RATE_LIMIT_RETRY_AFTER_SECONDS = 60;

/**
 * true = allowed. Fails open: a missing binding, an empty key, or a limiter that throws/rejects
 * all return true. A thrown error is logged with console.error('Rate limiter failed', err).
 */
export async function isWithinLimit(limiter: RateLimiterLike | undefined, key: string): Promise<boolean>

/** The client IP from the CF-Connecting-IP header: trimmed; empty or missing → null. */
export function clientIp(header: string | undefined): string | null
```

### Modify `apps/api/src/routes/ingest.ts`

- Import `isWithinLimit`, `clientIp`, `RATE_LIMIT_RETRY_AFTER_SECONDS` from `../lib/rate-limit`, and the `Context` type from `hono` if needed.
- Add a helper in the file:

```ts
function rateLimited(c: Context<{ Bindings: CloudflareBindings }>) {
	c.header('Retry-After', String(RATE_LIMIT_RETRY_AFTER_SECONDS));
	return c.json<ErrorResponse>(errorResponse('rate_limited', 'Too many requests; retry later'), 429);
}
```

- In `ingest.post('/')`, **before** `// 1. Auth`:

```ts
	// 0. Per-IP rate limit, before the key lookup (no database work for floods)
	const ip = clientIp(c.req.header('cf-connecting-ip'));
	if (ip !== null && !(await isWithinLimit(c.env.IP_RATE_LIMITER, `ip:${ip}`))) {
		return rateLimited(c);
	}
```

- Directly **after** the `if (appId === null) { … 401 }` block:

```ts
	// 1b. Per-app rate limit
	if (!(await isWithinLimit(c.env.APP_RATE_LIMITER, `app:${appId}`))) {
		return rateLimited(c);
	}
```

Change nothing else in the pipeline. (`ingest.use('*', logsCors())` runs first, so `429` responses carry the CORS headers, and preflight `OPTIONS` never reaches the handler.)

### Modify `apps/api/src/lib/cors.ts`

In `logsCors()`, add `exposeHeaders: ['Retry-After'],` to the `cors({ … })` options. Nothing else.

### Create `apps/api/test/rate-limit.test.ts`

Use a fake limiter: `{ limit: vi.fn(async () => ({ success })) }`.

- `isWithinLimit(fake(true), 'k')` → `true`; the fake was called with `{ key: 'k' }`.
- `isWithinLimit(fake(false), 'k')` → `false`.
- `isWithinLimit(undefined, 'k')` → `true`.
- `isWithinLimit(fake(false), '')` → `true`, and the fake was **not** called.
- A limiter whose `limit` rejects → `true`, and `console.error` was called (spy on it and restore).
- A limiter whose `limit` throws synchronously → `true`.
- `clientIp(undefined)` → `null`; `clientIp('')` → `null`; `clientIp('  ')` → `null`; `clientIp(' 203.0.113.7 ')` → `'203.0.113.7'`; `clientIp('2001:db8::1')` → `'2001:db8::1'`.

### Modify `CLAUDE.md`

1. In the `apps/api` bullet, replace the pipeline sentence `auth → Content-Length check → …` with:
   `per-IP rate limit → auth → per-app rate limit → Content-Length check → body byte check → JSON parse → envelope schema → per-event \`validateEvents\` → one \`DB.batch\` insert (all-or-nothing) → \`202 { accepted, rejected }\`.`
2. Add a sub-bullet after the `src/lib/auth.ts` one:
   ``  - `src/lib/rate-limit.ts`: `isWithinLimit` (fails open) and `clientIp`. Bindings `IP_RATE_LIMITER` (120/min per `CF-Connecting-IP`, checked before the key lookup) and `APP_RATE_LIMITER` (600/min per app) in `wrangler.jsonc`. Over the limit → `429 rate_limited` with `Retry-After: 60`, exposed to browsers by `logsCors`.``
3. In the `Bindings:` sentence, add `rate limiters \`IP_RATE_LIMITER\`, \`APP_RATE_LIMITER\`` to the list.

## Verification

Run from the repo root and report the output of each step:

1. `pnpm typecheck`
2. `pnpm test`
3. `pnpm --filter @pixie-logger/api exec wrangler deploy --dry-run --outdir .wrangler/dry-run` (the output lists the two rate limit bindings)
4. Local setup: `pnpm --filter @pixie-logger/api db:migrate:local`, then `pnpm keys create-app ratelimit-test "Rate limit test"` and keep the printed key in a shell variable `KEY` (local database only; if the app already exists, use `pnpm keys add-key ratelimit-test`).
5. Start `pnpm --filter @pixie-logger/api dev` in the background and wait for `http://localhost:8787/v1/health`.
6. Per-app limit: send 601 valid requests and count status codes:
   ```sh
   BODY='{"appVersion":"1.0.0","platform":"web","sessionId":"rl-test","events":[{"level":"info","event":"rl_test","clientTs":"2026-12-01T00:00:00Z"}]}'
   for i in $(seq 1 601); do curl -s -o /dev/null -w '%{http_code}\n' -X POST http://localhost:8787/v1/logs \
     -H "Content-Type: application/json" -H "X-Api-Key: $KEY" -H "CF-Connecting-IP: 198.51.100.$(( i % 250 + 1 ))" -d "$BODY"; done | sort | uniq -c
   ```
   Expected: `600 202` and `1 429` (if the loop took longer than a minute, a few more 202s are fine; report the counts).
   Each request uses a different `CF-Connecting-IP` (at most 3 per address), so only the per-app limit applies. Without that header, the per-IP limit (120) fires first.
7. Headers of a limited response, sent with an allowed origin:
   `curl -si -X POST http://localhost:8787/v1/logs -H "Origin: http://localhost:4200" -H "Content-Type: application/json" -H "X-Api-Key: $KEY" -d "$BODY" | head -20`
   Expected: `429`, `retry-after: 60`, `access-control-expose-headers: Retry-After`, body code `rate_limited`.
8. Per-IP limit: after 60 s, send 121 requests with a bad key and `-H "CF-Connecting-IP: 203.0.113.7"`. Expected: `120 401`, `1 429`. **If all are `401`**, the local runtime may not pass that header through; report it (not a failure; Task 7 checks it live).
9. Stop the dev server. `git status --short` (expected: the files listed above, plus `apps/api/worker-configuration.d.ts`).

## Done when

- Steps 1–3 pass, step 6 shows a `429` after 600 requests, and step 7 shows the headers.
