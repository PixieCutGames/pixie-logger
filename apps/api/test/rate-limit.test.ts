import { afterEach, describe, expect, it, vi } from 'vitest';
import { clientIp, isWithinLimit } from '../src/lib/rate-limit';
import type { RateLimiterLike } from '../src/lib/rate-limit';

const fake = (success: boolean) => ({ limit: vi.fn(async () => ({ success })) });

describe('isWithinLimit', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('returns true when the limiter allows, and passes the key', async () => {
		const limiter = fake(true);
		expect(await isWithinLimit(limiter, 'k')).toBe(true);
		expect(limiter.limit).toHaveBeenCalledWith({ key: 'k' });
	});

	it('returns false when the limiter refuses', async () => {
		expect(await isWithinLimit(fake(false), 'k')).toBe(false);
	});

	it('fails open when the binding is missing', async () => {
		expect(await isWithinLimit(undefined, 'k')).toBe(true);
	});

	it('fails open on an empty key without calling the limiter', async () => {
		const limiter = fake(false);
		expect(await isWithinLimit(limiter, '')).toBe(true);
		expect(limiter.limit).not.toHaveBeenCalled();
	});

	it('fails open and logs when the limiter rejects', async () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const limiter: RateLimiterLike = {
			limit: () => Promise.reject(new Error('boom')),
		};
		expect(await isWithinLimit(limiter, 'k')).toBe(true);
		expect(errorSpy).toHaveBeenCalled();
	});

	it('fails open when the limiter throws synchronously', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const limiter: RateLimiterLike = {
			limit: () => {
				throw new Error('boom');
			},
		};
		expect(await isWithinLimit(limiter, 'k')).toBe(true);
	});
});

describe('clientIp', () => {
	it('returns null for missing, empty or blank headers', () => {
		expect(clientIp(undefined)).toBeNull();
		expect(clientIp('')).toBeNull();
		expect(clientIp('  ')).toBeNull();
	});

	it('trims and returns the address', () => {
		expect(clientIp(' 203.0.113.7 ')).toBe('203.0.113.7');
		expect(clientIp('2001:db8::1')).toBe('2001:db8::1');
	});
});
