import { describe, it, expect } from 'vitest';
import { endpointHasLogsPath, isRecord, truncate } from '../src/util';

describe('isRecord', () => {
  it('is true only for plain objects', () => {
    expect(isRecord({})).toBe(true);
    for (const v of [null, [], 'x', 1]) expect(isRecord(v)).toBe(false);
  });
});

describe('truncate', () => {
  it('leaves short strings alone', () => {
    expect(truncate('ab', 5)).toBe('ab');
  });

  it('never leaves a lone high surrogate', () => {
    expect(truncate('a😀b', 2)).toBe('a');
    expect(truncate('a😀b', 3)).toBe('a😀');
  });
});

describe('endpointHasLogsPath', () => {
  it.each([
    'https://x.workers.dev/v1/logs',
    'https://x.workers.dev/v1/logs/',
    'https://x.workers.dev/v1/logs//',
    'https://x.workers.dev/v1/logs?a=1',
    'https://x.workers.dev/v1/logs#f',
    'https://proxy.example.com/api/v1/logs',
    '/v1/logs',
  ])('true for %s', (endpoint) => {
    expect(endpointHasLogsPath(endpoint)).toBe(true);
  });

  it.each([
    'https://x.workers.dev',
    'https://x.workers.dev/',
    'https://x.workers.dev/v1',
    'https://x.workers.dev/v1/logs/extra',
    'https://x.workers.dev/v1/logsx',
    'https://x.workers.dev/?p=/v1/logs',
    '',
  ])('false for %j', (endpoint) => {
    expect(endpointHasLogsPath(endpoint)).toBe(false);
  });
});
