# Technical Spec — Phase 5, Task 6: Per-Tab Queue in the Web Storage Adapter

> **Prerequisites:** [01-ci.tech.md](01-ci.tech.md) merged.

Design reference: [06-multi-tab-queue.md](06-multi-tab-queue.md). Background: [../phase-3/README.md](../phase-3/README.md) (known limitations, storage decisions), [../phase-3/03-adapters.md](../phase-3/03-adapters.md).

## Rules for the agent

1. Only create or modify the files listed in "Files" below.
2. **Don't touch `logger.ts`, `types.ts` or the saved-queue format** (`{"v":1,"items":[…]}`). The core keeps calling `getItem/setItem/removeItem('pixie-logger:queue')`; all multi-tab handling is inside `webStorage`.
3. `web.ts` must still import cleanly in Node and React Native: access `navigator`, `localStorage` and `crypto` only behind `typeof`/existence checks (`test/web-node.test.ts`). No new dependencies.
4. Errors from the real `Storage` still surface as rejected promises (don't swallow them); only lock-API problems fall back silently.
5. If something conflicts or fails, **stop and report it**. **Never deploy.** pnpm only. Do not commit. Finish by running "Verification" and reporting the output of each step.

## Repo context

```
packages/logger/src/web.ts     # webStorage(storage?: Storage): StorageAdapter — resolves backing once
                               # (given Storage → localStorage if usable → in-memory Map); webLifecycle(...)
packages/logger/src/types.ts   # StorageAdapter { getItem, setItem, removeItem } (all Promise-based)
packages/logger/src/logger.ts  # STORAGE_KEY 'pixie-logger:queue'; restore() calls getItem once at start;
                               # never saves before restore finishes; saved value {"v":1,"items":[QueueItem…]}
packages/logger/test/web.test.ts      # jsdom; existing webStorage tests check raw localStorage keys
packages/logger/test/web-node.test.ts # imports web.ts in Node
```

## Behaviour

**Multi-tab mode** is on when all of these hold; otherwise the adapter behaves exactly as today (**single-key mode**):

- the backing is a real `Storage` (not the in-memory fallback) **and** it has `typeof key === 'function'` and `typeof length === 'number'`;
- a lock manager is available: the `locks` argument, or when it's `undefined`, `navigator.locks` if `typeof navigator !== 'undefined'` and `typeof navigator.locks?.request === 'function'`. Passing `null` turns it off.

In multi-tab mode, for a logical key `K` (the core only uses `pixie-logger:queue`, but handle any key):

- **Tab id:** one per adapter instance, created on first use: `globalThis.crypto.randomUUID()` if it exists (behind an existence check), otherwise 16 hex characters from `Math.random`.
- **Tab key:** `` `${K}:tab:${tabId}` ``. **Claim lock name:** `` `${K}:claim` ``.
- **Own lock:** before the first read or write of `K`, request the lock named after the tab key with a callback that never settles (held until the tab closes). Wait until it's granted. If requesting it throws or rejects, use single-key mode for `K` in this adapter from then on.
- **`setItem(K, v)` / `removeItem(K)`:** after the own lock is held, act on the **tab key** only.
- **`getItem(K)`:** after the own lock is held, run the claim inside `locks.request(claimName, {}, …)` and return its result:
  1. List all storage keys (`key(0)…key(length-1)`) that are exactly `K` (old shared key) or start with `` `${K}:tab:` `` and aren't this tab's key.
  2. Process `K` first (if present), then the tab keys in the order listed.
  3. For `K`: read it and remove it.
  4. For each tab key: `locks.request(tabKey, { ifAvailable: true }, (lock) => …)`. If `lock` is `null` (tab still open), skip it. Otherwise read it and remove it, inside that callback.
  5. Parse each value read. A value that isn't JSON of the shape `{ v: 1, items: Array }` is ignored (it was already removed). Otherwise append its `items` in order.
  6. No items → return `null`. Otherwise return `JSON.stringify({ v: 1, items })`. Don't filter or cap items (the core validates and trims after restore).
- Storage errors (from `getItem`, `setItem`, `removeItem`, `key`) reject as today.

## Files

### Modify `packages/logger/src/web.ts`

Add and export:

```ts
/** The part of the Web Locks API that webStorage uses (structural, so tests can pass a fake). */
export interface WebLocksLike {
  request<T>(
    name: string,
    options: { ifAvailable?: boolean },
    callback: (lock: unknown) => T | Promise<T>,
  ): Promise<T>;
}
```

Change the signature to:

```ts
export function webStorage(storage?: Storage, locks?: WebLocksLike | null): StorageAdapter
```

Implement the behaviour above. Update the function's doc comment to describe per-tab keys, the takeover on `getItem`, and the fallback. Keep `webLifecycle` unchanged. When casting `navigator.locks` to `WebLocksLike`, a cast through `unknown` is fine.

### Modify `packages/logger/test/web.test.ts`

- Existing `webStorage` tests that check raw `localStorage` keys: pass `null` as the second argument (`webStorage(undefined, null)` / `webStorage(storage, null)`) so they keep testing single-key mode. Don't change what they assert.
- Add `describe('webStorage across tabs')` using jsdom's `localStorage` and a **fake lock manager** written in the test file:
  - It tracks held lock names. `request(name, { ifAvailable }, cb)`: if held and `ifAvailable` → `cb(null)`; if held otherwise → wait until released; else mark held, call `cb({ name })`, release when the returned promise settles (a never-settling promise keeps it held).
  - `release(name)` frees a held lock (simulates closing the tab that owns it).
  - Helper to find a tab key: the `localStorage` key starting with `'q:tab:'` that the tab wrote.

  Cases (use logical key `'q'` and values like `JSON.stringify({ v: 1, items: [{ id: 'a' }] })`):
  1. Two adapters (tab A, tab B) on the same fake locks: A `getItem('q')` → `null`; A `setItem('q', vA)` writes only a `q:tab:*` key, not `q`; B `getItem('q')` → `null` (A is open); A's key is still there.
  2. After `release(<A's tab key>)`, a new adapter C `getItem('q')` → A's items; A's key is removed; a second new adapter D then gets `null`.
  3. Old shared key: `localStorage.setItem('q', v)` before start → new adapter's `getItem('q')` returns its items and `q` is removed.
  4. Merge: old key with items `[1]` and two closed tabs with `[2]` and `[3]` → one result whose `items` has all three, old-key items first.
  5. Invalid saved value (`'not json'`, `'{"v":2,"items":[]}'`) in a closed tab's key → ignored and removed; result `null` if nothing else.
  6. `removeItem('q')` removes only this tab's key; other tab keys and other app keys stay.
  7. Two new adapters calling `getItem('q')` at the same time with one closed-tab queue → exactly one of them gets the items.
  8. `webStorage(undefined, null)` → single-key mode (reads/writes `q` directly).
  9. Lock manager whose `request` rejects → single-key mode (writes `q`), no error thrown.
  10. A `Storage` without `key`/`length` (like the existing custom-storage test object) with a fake lock manager → single-key mode.
  11. Auto-detection: with `vi.stubGlobal('navigator', { locks: fake })`, `webStorage()` uses per-tab keys; restore globals afterwards.

### Modify `packages/logger/test/web-node.test.ts`

Add: in Node (no `localStorage`), `webStorage()` still works through memory (`setItem` then `getItem` round-trips the same key), even when `navigator.locks` exists. Don't change existing cases.

### Modify `docs/specs/phase-3/03-adapters.md`

At the end of the `## Behaviour` section (just before `## Out of scope`), add:

```md
> **Changed in Phase 5** ([Task 6](../phase-5/06-multi-tab-queue.md)): when `localStorage` and the Web Locks API are available, each tab saves under `<key>:tab:<id>` and holds a lock named after it; `getItem` takes over the queues of closed tabs and the old shared key. `webStorage(storage?, locks?)` gained an optional lock-manager argument (`null` turns it off).
```


### Modify `CLAUDE.md`

At the end of the `packages/logger` bullet's first paragraph (after "…pauses."), add:
`On the web, \`webStorage\` keeps one saved queue per tab (\`pixie-logger:queue:tab:<id>\`) guarded by a Web Lock, and on start takes over closed tabs' queues and the old shared key; without Web Locks it uses the single shared key.`

## Verification

Run from the repo root and report the output of each step:

1. `pnpm typecheck`
2. `pnpm test`
3. `pnpm --filter @pixie-logger/logger build && pnpm --filter @pixie-logger/logger check:build` (report the core budget line; the core must be unchanged in behaviour)
4. `git diff --stat packages/logger/src` (expected: only `web.ts`)
5. `git status --short` (expected: only the files listed above)

## Done when

- Steps 1–5 pass, with all eleven new cases.
