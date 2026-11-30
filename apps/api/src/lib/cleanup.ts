export const CLEANUP_CHUNK_SIZE = 1000;
export const CLEANUP_MAX_CHUNKS = 10;
export const MAX_RETENTION_DAYS = 3650;
const DAY_MS = 86_400_000;

export const DELETE_OLD_LOGS_SQL = `DELETE FROM logs
WHERE id IN (SELECT id FROM logs WHERE received_at < ?1 ORDER BY received_at LIMIT ?2)`;

/** Whole number 1..MAX_RETENTION_DAYS written as digits only (surrounding spaces allowed); anything else → null. */
export function parseRetentionDays(value: string | undefined): number | null {
	if (value === undefined) return null;
	const trimmed = value.trim();
	if (!/^\d+$/.test(trimmed)) return null;
	const days = Number(trimmed);
	if (days < 1 || days > MAX_RETENTION_DAYS) return null;
	return days;
}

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
): Promise<{ deleted: number; finished: boolean }> {
	let deleted = 0;
	for (let i = 0; i < maxChunks; i++) {
		const result = await db.prepare(DELETE_OLD_LOGS_SQL).bind(cutoffMs, chunkSize).run();
		const changes = result.meta?.changes ?? 0;
		deleted += changes;
		if (changes < chunkSize) return { deleted, finished: true };
	}
	return { deleted, finished: false };
}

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
): Promise<void> {
	const days = parseRetentionDays(env.RETENTION_DAYS);
	if (days === null) {
		console.error('cleanup skipped: RETENTION_DAYS must be a whole number from 1 to 3650');
		return;
	}
	const cutoff = now - days * DAY_MS;
	const { deleted, finished } = await deleteOldLogs(env.DB, cutoff);
	const suffix = finished ? '' : ' (limit reached; the rest is deleted on the next runs)';
	console.log(`cleanup: deleted ${deleted} logs received before ${new Date(cutoff).toISOString()}${suffix}`);
}
