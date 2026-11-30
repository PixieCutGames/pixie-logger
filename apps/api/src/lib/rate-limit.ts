/** The part of Cloudflare's rate limiting binding we use (structural, so tests can pass a fake). */
export interface RateLimiterLike {
	limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** Seconds sent in Retry-After with a 429. Matches the 60 s period in wrangler.jsonc. */
export const RATE_LIMIT_RETRY_AFTER_SECONDS = 60;

/**
 * true = allowed. Fails open: a missing binding, an empty key, or a limiter that throws/rejects
 * all return true. A thrown error is logged with console.error('Rate limiter failed', err).
 */
export async function isWithinLimit(
	limiter: RateLimiterLike | undefined,
	key: string,
): Promise<boolean> {
	if (limiter === undefined || key === '') return true;
	try {
		const { success } = await limiter.limit({ key });
		return success;
	} catch (err) {
		console.error('Rate limiter failed', err);
		return true;
	}
}

/** The client IP from the CF-Connecting-IP header: trimmed; empty or missing → null. */
export function clientIp(header: string | undefined): string | null {
	if (header === undefined) return null;
	const ip = header.trim();
	return ip === '' ? null : ip;
}
