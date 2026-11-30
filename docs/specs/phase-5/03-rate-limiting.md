# Phase 5 — Task 3: Rate Limiting

Part of [Phase 5](README.md). Stop floods of requests to `POST /v1/logs` before they fill the database or use up D1's daily limits.

## How it works

Two limits, both using Cloudflare's built-in rate limiting for Workers (set in `wrangler.jsonc`, nothing to click in the dashboard):

| Limit | Counted per | Checked | Why |
|---|---|---|---|
| 120 requests / minute | IP address | **before** the API key is looked up | Floods with fake keys never reach the database |
| 600 requests / minute | app (all its users together) | after the key is looked up | One app sending far too much can't flood the database |

Over a limit, the Worker answers:

```
429 Too Many Requests
Retry-After: 60
{ "error": { "code": "rate_limited", "message": "Too many requests; retry later" } }
```

- The logger already handles this: it keeps the events and retries after `Retry-After`.
- **New:** the Worker lets browsers read the `Retry-After` header (CORS `Access-Control-Expose-Headers`). Until now a web app couldn't see it and fell back to its own backoff.
- Only `POST /v1/logs` is limited. Admin routes are behind Access. Preflight (`OPTIONS`) requests aren't counted.
- **Fails open:** if the rate limiter itself has a problem, the request is let through and the error goes to the Worker log.

### For context

- A normal app sends about one request every 10 seconds per open app, so 6 a minute per device. 120 per IP leaves room for several devices behind one mobile-carrier IP.
- The counts are approximate: Cloudflare counts per location, not globally. Good enough to stop floods.
- Numbers are easy to change later in `wrangler.jsonc`.

## Checklist

- [ ] Two rate limit bindings in `wrangler.jsonc`, types regenerated
- [ ] Per-IP check before auth, per-app check after auth
- [ ] `429` with `Retry-After: 60`, readable by browsers
- [ ] Unit tests for the limiter helper
- [ ] Local check with `wrangler dev`
- [ ] Contract doc and `CLAUDE.md` updated

## Done when

- Locally, request number 601 from one app within a minute gets `429` with `Retry-After: 60`.
- Normal sending still gets `202`.
- After the release in [Task 7](07-live-checks.md), the live check there passes.
