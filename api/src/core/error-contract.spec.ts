import { normalizeError } from './error-contract.policy.js';

const ctx = { requestId: 'trace-12345678', path: '/bookings', timestamp: '2026-12-28T00:00:00.000Z' };

describe('T68 unified error contract', () => {
  it('Arabic service message passes through with id and code', () => {
    const body = normalizeError(409, 'الحجز مكتمل أصلًا.', ctx);
    expect(body).toEqual({
      statusCode: 409, code: 'CONFLICT', message: 'الحجز مكتمل أصلًا.',
      requestId: 'trace-12345678', timestamp: ctx.timestamp, path: '/bookings',
    });
  });
  it('framework English becomes Arabic fallback; 5xx never leaks internals', () => {
    const notFound = normalizeError(404, { message: 'Cannot GET /nope', error: 'Not Found', statusCode: 404 }, ctx);
    expect(notFound.message).toMatch(/[\u0600-\u06FF]/);
    expect(notFound.code).toBe('NOT_FOUND');
    const boom = normalizeError(500, { message: 'DB password hunter2 at 10.0.0.1', stack: 'at x' }, ctx);
    expect(JSON.stringify(boom)).not.toContain('hunter2');
    expect(boom).not.toHaveProperty('stack');
    const health = normalizeError(503, { status: 'not_ready', database: 'down', secret: 'hunter2' }, ctx);
    expect(health).toMatchObject({ status: 'not_ready', database: 'down' });
    expect(JSON.stringify(health)).not.toContain('hunter2');
    expect(normalizeError(undefined, new Error('hunter2'), ctx).statusCode).toBe(500);
  });
});
