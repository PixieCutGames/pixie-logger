# Phase 5 — Task 2: Cloudflare Token and GitHub Secrets

Part of [Phase 5](README.md). **You do this task**; there's no agent spec. It gives the GitHub workflow from [Task 1](01-ci.md) permission to deploy the Worker.

> **Do this before the first merge of `dev` into `main`** (the release at the start of [Task 7](07-live-checks.md)). That merge starts the first automatic deploy, which fails without these secrets. (Nothing breaks if it fails: the live Worker stays as it is, and you can press **Run workflow** after adding them.)

Dashboard labels change from time to time; if a name below doesn't match exactly, look for the closest one.

## 1. Create the API token (Cloudflare)

1. Cloudflare dashboard → **Manage account → Account API Tokens** (older layout: profile icon → **My Profile → API Tokens**).
2. **Create Token** → next to **Edit Cloudflare Workers**, choose **Use template**.
3. Token name: `pixie-logger GitHub deploy`.
4. **Account Resources:** Include → your account (the one with `pixie-logger`).
5. **Zone Resources:** if asked, choose **All zones from an account** → your account. (The Worker uses `workers.dev`, so no zone is really needed.)
6. Leave IP filtering and TTL empty (or set an expiry date you'll remember to renew).
7. **Continue to summary → Create Token.** The token is shown **once**. Keep the page open for step 3. Never paste it into a chat or a file.

## 2. Find your account ID

Cloudflare dashboard → **Workers & Pages** → the **Account ID** is on the right side of the overview (or in the account menu → **Copy account ID**).

## 3. Add both as GitHub secrets

1. GitHub → `PixieCutGames/pixie-logger` → **Settings → Secrets and variables → Actions**.
2. **New repository secret**: name `CLOUDFLARE_API_TOKEN`, value = the token from step 1.
3. **New repository secret**: name `CLOUDFLARE_ACCOUNT_ID`, value = the account ID from step 2.

The names must match exactly; the workflow reads them by name.

## 4. First deploy

This happens at the release in [Task 7](07-live-checks.md), when you merge `dev` into `main`:

1. GitHub → **Actions** → the **CI** run for that merge: `check` then `deploy` should go green, ending with the health check.
2. Optional: open `https://pixie-logger.pixie-cut-games.workers.dev/v1/health` yourself.

### If the deploy fails

- **Authentication error (e.g. code `10000`):** the token is wrong or lacks Workers permission. Recreate it from the **Edit Cloudflare Workers** template and replace the `CLOUDFLARE_API_TOKEN` secret.
- **Error mentioning D1:** edit the token and add the permission **Account → D1 → Edit**.
- **Account ID error:** check the `CLOUDFLARE_ACCOUNT_ID` secret (no spaces, no quotes).
- After fixing, **Actions → CI → Run workflow** on `main`.

## 5. Optional: require the check before merging

GitHub → **Settings → Rules → Rulesets** (or **Branches → Branch protection rules**) → for `main`, require the status check **check** to pass. On a free plan this may not be available for private repositories; then just don't merge a PR with a red check.

## Checklist

- [ ] Token created from the **Edit Cloudflare Workers** template
- [ ] `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets added
- [ ] First release merge (`dev` → `main`): `deploy` job green
- [ ] `/v1/health` responds
- [ ] (Optional) `main` requires the `check` status

## Done when

- Merging `dev` into `main` deploys the Worker without you running anything locally.
