# Phase 5 — Task 5: Warn About a Wrong Endpoint

Part of [Phase 5](README.md). Found in the Taqa test: an `endpoint` without `/v1/logs` (just the Worker's base URL) is accepted silently. Requests then go to `/`, which has no CORS headers, so the browser shows a confusing CORS error instead of "wrong URL".

## What changes

- When the logger is created and `endpoint` **doesn't end in `/v1/logs`**, it prints one warning, always (not only in debug mode):

  ```
  [pixie-logger] endpoint "https://pixie-logger.pixie-cut-games.workers.dev" does not end in /v1/logs; logs will probably not arrive. Use the full URL of POST /v1/logs.
  ```

- The logger **keeps working** and sends to the URL as given. A proxy with a different path could be on purpose.
- A trailing slash, a query string or a `#fragment` don't count: `…/v1/logs/` and `…/v1/logs?x=1` don't warn.
- The option's meaning doesn't change: it's still the full URL of `POST /v1/logs`. No app config changes.

## Checklist

- [ ] Helper that checks the path, with tests
- [ ] One warning at creation, logger still works
- [ ] Logger build check still within 12 KB

## Done when

- Creating a logger with the base URL prints the warning once; with the full URL it prints nothing.
