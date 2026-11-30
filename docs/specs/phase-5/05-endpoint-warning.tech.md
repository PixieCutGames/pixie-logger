# Technical Spec — Phase 5, Task 5: Endpoint Path Warning (logger)

> **Prerequisites:** [01-ci.tech.md](01-ci.tech.md) merged.

Design reference: [05-endpoint-warning.md](05-endpoint-warning.md). Option reference: [../phase-3/01-core.md](../phase-3/01-core.md) (`endpoint`: full URL of `POST /v1/logs`).

## Rules for the agent

1. Only create or modify the files listed in "Files" below.
2. Don't change the logger's options, types or behaviour beyond this warning. Nothing exported may throw. If something conflicts or fails, **stop and report it**.
3. `src/` must not use `URL`, `window`, `document`, `navigator` or other platform APIs for this; plain string handling only.
4. **Never deploy.** pnpm only. Do not commit. Finish by running "Verification" and reporting the output of each step.

## Repo context

```
packages/logger/src/logger.ts  # PREFIX '[pixie-logger]'; alwaysWarn(...args); createLoggerUnsafe(options, deps):
                               #   options check → no-op logger + alwaysWarn when invalid; then settings; transport
packages/logger/src/util.ts    # small pure helpers (isRecord, truncate)
packages/logger/test/util.test.ts, logger.test.ts
packages/logger/scripts/check-build.mjs  # core budget 12288 bytes minified
```

## Files

### Modify `packages/logger/src/util.ts`

Add:

```ts
/**
 * True when the URL's path ends in /v1/logs. Ignores a query string, a #fragment and trailing slashes.
 * Plain string handling (no URL parsing).
 */
export function endpointHasLogsPath(endpoint: string): boolean
```

Algorithm: cut at the first `?` or `#` (whichever comes first), remove trailing `/` characters, then `endsWith('/v1/logs')`.

### Modify `packages/logger/src/logger.ts`

In `createLoggerUnsafe`, directly after the invalid-options `if` block (after `return createNoopLogger();` and its closing `}`), add:

```ts
  if (!endpointHasLogsPath(options.endpoint)) {
    alwaysWarn(
      `endpoint "${options.endpoint}" does not end in /v1/logs; logs will probably not arrive. Use the full URL of POST /v1/logs.`,
    );
  }
```

Import `endpointHasLogsPath` from `./util`. Change nothing else.

### Modify `packages/logger/test/util.test.ts`

`endpointHasLogsPath`:
- `true`: `'https://x.workers.dev/v1/logs'`, `'https://x.workers.dev/v1/logs/'`, `'https://x.workers.dev/v1/logs//'`, `'https://x.workers.dev/v1/logs?a=1'`, `'https://x.workers.dev/v1/logs#f'`, `'https://proxy.example.com/api/v1/logs'`, `'/v1/logs'`.
- `false`: `'https://x.workers.dev'`, `'https://x.workers.dev/'`, `'https://x.workers.dev/v1'`, `'https://x.workers.dev/v1/logs/extra'`, `'https://x.workers.dev/v1/logsx'`, `'https://x.workers.dev/?p=/v1/logs'`, `''`.

### Modify `packages/logger/test/logger.test.ts`

Add a `describe('endpoint warning')` using the file's existing helpers for creating a logger with a fake transport:
- Base URL endpoint → `console.warn` called exactly once with `'[pixie-logger]'` and a message containing `does not end in /v1/logs`; the logger is **not** the no-op logger (`sessionId` is non-empty) and still hands events to the transport on `flush()`.
- Full `…/v1/logs` endpoint → no warning containing `does not end in /v1/logs`.
- Warning is printed with `debug` off (default).
- Invalid options (e.g. missing `apiKey`) → only the existing invalid-options warning, not the endpoint one.

## Verification

Run from the repo root and report the output of each step:

1. `pnpm typecheck`
2. `pnpm test`
3. `pnpm --filter @pixie-logger/logger build && pnpm --filter @pixie-logger/logger check:build` (report the `core budget: N / 12288 bytes` line; if over budget, **stop and report**)
4. `git status --short` (expected: only the four files above)

## Done when

- Steps 1–3 pass.
