# Phase 5 — Task 6: One Saved Queue per Browser Tab

Part of [Phase 5](README.md). Fixes the Phase 3 [known limitation](../phase-3/README.md#known-limitations): all tabs of a web app save their unsent events under the same key (`pixie-logger:queue`), so a new tab re-sends what another tab is still sending (duplicates), and tabs overwrite each other's saved queue (lost events).

Capacitor and React Native apps have one "tab" and aren't affected. Nothing changes for them.

## How it works

The fix lives only in the web storage adapter (`webStorage`). The logger itself, the saved-queue format and the size budget don't change.

1. **Each tab saves under its own key:** `pixie-logger:queue:tab:<random id>`.
2. **Each tab holds a lock while it's open.** The browser's Web Locks API gives a tab a named lock and frees it automatically when the tab closes or crashes. The lock's name is the tab's key.
3. **On start, a tab takes over the queues of closed tabs.** It looks at every saved tab key; if that key's lock is free, the tab is gone, so it reads that queue, deletes the key, and sends the events. Keys of tabs still open are left alone.
4. **The old shared key is taken over too**, so events saved by the previous logger version aren't lost after updating.
5. **Only one tab takes over at a time** (a second lock), so two tabs opening together can't both grab the same queue.

Without the Web Locks API (very old browsers) or without `localStorage`, the adapter behaves exactly as before.

### Example

- Tab A and tab B are open. Each saves its own queue; neither touches the other's.
- You close tab A while offline, with 5 unsent events. Its key stays in `localStorage`; its lock is freed.
- Tab B keeps running and doesn't notice. Next time a tab starts (a reload, or a new tab), it takes over A's 5 events and sends them.

## Limits that remain

- **Rare duplicates:** if a browser frees a frozen or cached tab's lock, another tab may take over its queue while the first still has the events in memory.
- **While updating:** a tab still running the old logger version keeps using the shared key; a new-version tab takes that key over, so both may send the same events until the old tab is closed.
- Events from a closed tab are sent when **some tab next starts**, not right away.

## Checklist

- [ ] `webStorage` uses per-tab keys and locks when available
- [ ] Takes over closed tabs' queues and the old shared key, once
- [ ] Falls back to the old behaviour without Web Locks
- [ ] Tests with a fake lock manager
- [ ] Phase 3 docs and `CLAUDE.md` updated
- [ ] Manual check in Taqa with two tabs ([Task 7](07-live-checks.md))

## Done when

- Tests show: open tabs never take each other's queue; a closed tab's queue is taken over exactly once; the old key is migrated; without locks nothing changes.
