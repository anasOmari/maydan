import {
  buildRequestLogLine,
  isValidRequestId,
  resolveRequestId,
  sanitizePath,
} from './request-log.policy.js';

describe('T66 request-id + structured log', () => {
  it('respects a valid incoming id, generates otherwise', () => {
    expect(resolveRequestId('trace-12345678', () => 'generated-id')).toBe('trace-12345678');
    expect(resolveRequestId('bad id with spaces', () => 'generated-id')).toBe('generated-id');
    expect(resolveRequestId('x'.repeat(200), () => 'generated-id')).toBe('generated-id');
    expect(resolveRequestId(undefined)).toMatch(/^[0-9a-f-]{36}$/);
    expect(isValidRequestId('short')).toBe(false);
  });
  it('one JSON line, query/secrets never logged, level by status', () => {
    expect(sanitizePath('/auth/me?token=secret123')).toBe('/auth/me');
    const line = buildRequestLogLine({
      requestId: 'trace-12345678', method: 'get',
      path: '/listings?token=secret123', status: 503, durationMs: 12.6,
      timestamp: '2026-12-28T00:00:00.000Z',
    });
    expect(line).not.toContain('secret123');
    expect(JSON.parse(line)).toEqual({
      ts: '2026-12-28T00:00:00.000Z', level: 'error', msg: 'request',
      requestId: 'trace-12345678', method: 'GET', path: '/listings',
      status: 503, durationMs: 13,
    });
  });
});
