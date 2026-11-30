# Phase 5 — Task 7: Release and Live Checks

Part of [Phase 5](README.md). **You do this task**; there's no agent spec. Tasks 1–6 are merged into `dev`. This task releases them (merging into `main` deploys, see [Releases](README.md#releases)), then checks everything on the live Worker and in Taqa.

> Do [Task 2](02-ci-setup.md) (secrets) first.

Dashboard labels change from time to time; if a name below doesn't match exactly, look for the closest one.

## 1. Release `v0.5.0`

1. Small PR into `dev`: set `"version"` to `0.5.0` in the root `package.json` and to `0.2.0` in `packages/logger/package.json`. (Two lines; the agent can do it.)
2. Open a PR from `dev` into `main` titled `Release v0.5.0` and merge it with a **merge commit** (not squash).
3. GitHub → **Actions**: the CI run for that merge shows `check` and `deploy` green, ending with the health check. (The first release also brings Phases 1–4 to `main`; that's what is already live.)
4. GitHub → **Releases → Draft a new release** → new tag `v0.5.0` on `main` → **Generate release notes**, then add a few lines on top, e.g.:
   > Phase 5 (hardening): rate limiting on `POST /v1/logs` (`429` + `Retry-After`), nightly 30-day cleanup, deploys from GitHub Actions. Logger `0.2.0`: endpoint warning, one saved queue per browser tab; apps should reinstall the logger. No migration.
5. Optional, to see a failing test block a deploy: on a throwaway branch, break one test, open a PR, see `check` go red, then close the PR without merging.

## 2. Rate limit (per IP)

Run in Terminal on your Mac. It uses a fake key, so nothing is written to the database. Your own IP is limited for about a minute afterwards; apps on other networks aren't affected.

```sh
for i in $(seq 1 121); do
  curl -s -o /dev/null -w '%{http_code}\n' -X POST https://pixie-logger.pixie-cut-games.workers.dev/v1/logs \
    -H "Content-Type: application/json" -H "X-Api-Key: pxl_test" -d '{}'
done | sort | uniq -c
```

Expected: about `120 401` and at least one `429`. (Counts are approximate, so a few more `401`s are fine.) Then, still within the minute:

```sh
curl -si -X POST https://pixie-logger.pixie-cut-games.workers.dev/v1/logs \
  -H "Origin: http://localhost:4200" -H "Content-Type: application/json" -H "X-Api-Key: pxl_test" -d '{}' | head -20
```

Expected: `429`, `retry-after: 60`, `access-control-expose-headers: Retry-After`, and `"code":"rate_limited"`.

The per-app limit can't be reached from one IP (the IP limit hits first); it was checked locally in Task 3.

Wait a minute, then check normal sending still works, e.g. by opening Taqa (step 4).

## 3. Nightly cleanup

1. Cloudflare dashboard → **Workers & Pages → pixie-logger → Settings → Trigger events** (or **Triggers / Cron Triggers**): the schedule `0 3 * * *` is listed.
2. The next morning (after 05:00 Cairo time): Worker → **Observability / Logs**, search for `cleanup:`. Expected a line like `cleanup: deleted 0 logs received before …`. (0 is normal while all logs are newer than 30 days.)
3. If you don't want to wait: some dashboard versions have a **Trigger** / **Test** button next to the cron; use it and check the log the same way.

Optional, if you want to see a real delete: insert one old test row in the live database yourself, e.g. for `taqa-local` with `received_at` 40 days ago, before the next run, and check it's gone afterwards.

## 4. Logger in Taqa (local test bed)

1. `pnpm --filter @pixie-logger/logger pack:local` and install the new `.tgz` in Taqa as in [Phase 3 Task 5](../phase-3/05-integration.md). Don't commit anything in Taqa.
2. **Endpoint warning:** temporarily set `endpoint` to the base URL (no `/v1/logs`), run `ionic serve`, check the console shows the `does not end in /v1/logs` warning once. Put the full URL back.
3. **Two tabs:** open the app in two tabs, do a few actions in each. In the viewer (`/admin/`, session filter), each event appears **once**. In DevTools → Application → Local Storage you see two `pixie-logger:queue:tab:…` keys (they may be empty `{"v":1,"items":[]}` once sent).
4. **Closed tab, offline:** DevTools → Network → **Offline** in tab A, log a few events there, close tab A. Set tab B back online and reload it. A's events arrive in the viewer, once, and A's key is gone from Local Storage.

## 5. Close the phase

- `ROADMAP.md`: set Phase 5 to **Done**.
- Board: move the Phase 5 cards to done.

## Checklist

- [ ] Released: `dev` merged into `main`, deploy green, `v0.5.0` tagged with release notes, logger `0.2.0`
- [ ] Live `429` with `Retry-After: 60` and the expose header
- [ ] Cron listed; first `cleanup:` log line seen
- [ ] Endpoint warning seen in Taqa
- [ ] Two tabs: no duplicates; closed tab's events arrive once
- [ ] ROADMAP and board updated

## Done when

- Every item in the checklist is ticked.
