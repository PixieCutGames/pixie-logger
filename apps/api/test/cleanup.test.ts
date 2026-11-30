import { afterEach, describe, expect, it, vi } from 'vitest';
import { DELETE_OLD_LOGS_SQL, deleteOldLogs, parseRetentionDays, runCleanup } from '../src/lib/cleanup';

type Call = { sql: string; args: unknown[] };

/** Fake D1: each run() returns the next value from `next()` as meta.changes; records SQL and bound args. */
function fakeDb(next: () => number | undefined, runImpl?: () => Promise<unknown>) {
	const calls: Call[] = [];
	const prepare = vi.fn((sql: string) => ({
		bind: (...args: unknown[]) => {
			calls.push({ sql, args });
			return {
				run: runImpl ?? (async () => ({ meta: { changes: next() } })),
			};
		},
	}));
	return { db: { prepare } as unknown as D1Database, prepare, calls };
}

const fromList = (values: (number | undefined)[]) => {
	let i = 0;
	return () => values[i++];
};

describe('parseRetentionDays', () => {
	it('accepts whole numbers from 1 to 3650', () => {
		expect(parseRetentionDays('30')).toBe(30);
		expect(parseRetentionDays(' 30 ')).toBe(30);
		expect(parseRetentionDays('1')).toBe(1);
		expect(parseRetentionDays('3650')).toBe(3650);
	});

	it('rejects everything else', () => {
		for (const value of ['0', '3651', '-5', '1.5', '30d', '', undefined]) {
			expect(parseRetentionDays(value)).toBeNull();
		}
	});
});

describe('deleteOldLogs', () => {
	const cutoff = 1_700_000_000_000;

	it('stops when a statement deletes fewer than chunkSize rows', async () => {
		const { db, calls } = fakeDb(fromList([1000, 1000, 250]));
		expect(await deleteOldLogs(db, cutoff)).toEqual({ deleted: 2250, finished: true });
		expect(calls).toHaveLength(3);
		for (const call of calls) {
			expect(call.sql).toBe(DELETE_OLD_LOGS_SQL);
			expect(call.args).toEqual([cutoff, 1000]);
		}
	});

	it('stops after maxChunks statements when every chunk is full', async () => {
		const { db, calls } = fakeDb(() => 1000);
		expect(await deleteOldLogs(db, cutoff, 1000, 10)).toEqual({ deleted: 10000, finished: false });
		expect(calls).toHaveLength(10);
	});

	it('runs one statement when nothing is old', async () => {
		const { db, calls } = fakeDb(fromList([0]));
		expect(await deleteOldLogs(db, cutoff)).toEqual({ deleted: 0, finished: true });
		expect(calls).toHaveLength(1);
	});

	it('treats missing meta.changes as 0', async () => {
		const { db, calls } = fakeDb(() => undefined);
		expect(await deleteOldLogs(db, cutoff)).toEqual({ deleted: 0, finished: true });
		expect(calls).toHaveLength(1);
	});

	it('honours a custom chunkSize and maxChunks', async () => {
		const { db, calls } = fakeDb(fromList([2, 2, 2]));
		expect(await deleteOldLogs(db, cutoff, 2, 3)).toEqual({ deleted: 6, finished: false });
		expect(calls).toHaveLength(3);
		expect(calls[0]!.args).toEqual([cutoff, 2]);
	});
});

describe('runCleanup', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	const now = 1_800_000_000_000;

	it('does nothing on an invalid RETENTION_DAYS', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { db, prepare } = fakeDb(() => 0);
		await runCleanup({ DB: db, RETENTION_DAYS: 'abc' }, now);
		expect(prepare).not.toHaveBeenCalled();
		expect(error).toHaveBeenCalledTimes(1);
	});

	it('deletes with cutoff = now - days and logs one line', async () => {
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		const { db, calls } = fakeDb(fromList([5]));
		await runCleanup({ DB: db, RETENTION_DAYS: '30' }, now);
		expect(calls).toHaveLength(1);
		expect(calls[0]!.args).toEqual([now - 30 * 86_400_000, 1000]);
		expect(log).toHaveBeenCalledTimes(1);
		expect(String(log.mock.calls[0]![0])).toMatch(/^cleanup: deleted/);
	});

	it('deletes nothing when RETENTION_DAYS is missing', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { db, prepare } = fakeDb(() => 0);
		await runCleanup({ DB: db }, now);
		expect(prepare).not.toHaveBeenCalled();
	});

	it('rejects when the database fails', async () => {
		const { db } = fakeDb(
			() => 0,
			async () => {
				throw new Error('D1 down');
			},
		);
		await expect(runCleanup({ DB: db, RETENTION_DAYS: '30' }, now)).rejects.toThrow('D1 down');
	});
});
