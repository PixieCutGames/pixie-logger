/** Plain object check: not null, not an array. */
export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** s.slice(0, max), but if the result ends with a high surrogate (0xD800–0xDBFF), drop that last code unit. */
export function truncate(s: string, max: number): string {
  const out = s.slice(0, max);
  const last = out.charCodeAt(out.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? out.slice(0, -1) : out;
}

/**
 * True when the URL's path ends in /v1/logs. Ignores a query string, a #fragment and trailing slashes.
 * Plain string handling (no URL parsing).
 */
export function endpointHasLogsPath(endpoint: string): boolean {
  let end = endpoint.length;
  const q = endpoint.indexOf('?');
  const h = endpoint.indexOf('#');
  if (q !== -1 && q < end) end = q;
  if (h !== -1 && h < end) end = h;
  while (end > 0 && endpoint.charAt(end - 1) === '/') end--;
  return endpoint.slice(0, end).endsWith('/v1/logs');
}
