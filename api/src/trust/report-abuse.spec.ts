import {
  BadRequestException,
  ForbiddenException,
  HttpException,
} from '@nestjs/common';
import { countDistinctReporters } from '../admin/moderation.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  MAX_REPORTS_PER_DAY,
  REPORT_DUPLICATE_MESSAGE_AR,
  REPORT_RATE_LIMIT_MESSAGE_AR,
} from './report-abuse.policy.js';
import { TrustService } from './trust.service.js';

/**
 * T52 report guards + distinct-reporter auto-suspend counting.
 * In-memory Prisma mock; $transaction callbacks serialized to simulate
 * the per-reporter advisory lock. Real PostgreSQL locking is only
 * proven on staging/CI with a DB.
 */
function makeHarness() {
  const now = new Date('2027-01-01T12:00:00.000Z');
  const reporter = '11111111-1111-1111-1111-111111111111';
  const seller = '22222222-2222-2222-2222-222222222222';
  const banned = '33333333-3333-3333-3333-333333333333';
  const listingId = '55555555-5555-5555-5555-555555555551';
  const users = new Map([
    [reporter, { id: reporter, isActive: true }],
    [seller, { id: seller, isActive: true }],
    [banned, { id: banned, isActive: false }],
  ]);
  const state = { reports: [] as Array<Record<string, any>> };
  let seq = 0;
  let chain: Promise<unknown> = Promise.resolve();

  const reportClient = {
    findFirst: async ({ where }: any) =>
      state.reports.find(
        (r) =>
          r.reporterId === where.reporterId &&
          r.listingId === where.listingId &&
          r.targetUserId === where.targetUserId &&
          r.status === where.status,
      ) ?? null,
    count: async ({ where }: any) =>
      state.reports.filter(
        (r) => r.reporterId === where.reporterId && r.createdAt > where.createdAt.gt,
      ).length,
    create: async ({ data }: any) => {
      const row = { id: `rep-${++seq}`, createdAt: now, ...data };
      state.reports.push(row);
      return row;
    },
  };
  const prisma: any = {
    user: {
      findUnique: async ({ where }: any) => users.get(where.id) ?? null,
    },
    listing: {
      findUnique: async ({ where }: any) =>
        where.id === listingId ? { id: listingId, sellerId: seller } : null,
    },
    report: reportClient,
    $transaction: (fn: any) => {
      const run = chain.then(() =>
        fn({ report: reportClient, $queryRaw: async () => [] }),
      );
      chain = run.catch(() => undefined);
      return run;
    },
  };
  return {
    now,
    reporter,
    seller,
    banned,
    listingId,
    state,
    service: new TrustService(prisma as PrismaService),
  };
}

describe('Report abuse guards (T52)', () => {
  it('distinct counting: 3 confirmed from one reporter = 1, from three = 3', () => {
    expect(
      countDistinctReporters([
        { reporterId: 'u1' },
        { reporterId: 'u1' },
        { reporterId: 'u1' },
      ]),
    ).toBe(1);
    expect(
      countDistinctReporters([
        { reporterId: 'u1' },
        { reporterId: 'u2' },
        { reporterId: 'u3' },
      ]),
    ).toBe(3);
    expect(MAX_REPORTS_PER_DAY).toBe(10);
  });

  it('first report succeeds trimmed; duplicate open report refused 409 Arabic, no new row', async () => {
    const h = makeHarness();
    const created = await h.service.report(
      h.reporter,
      { listingId: h.listingId, reason: '  صور وهمية  ' },
      h.now,
    );
    expect(created.reason).toBe('صور وهمية');
    expect(created.status).toBe('open');
    const err: any = await h.service
      .report(h.reporter, { listingId: h.listingId, reason: 'احتيال' }, h.now)
      .catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(409);
    expect(err.message).toBe(REPORT_DUPLICATE_MESSAGE_AR);
    expect(h.state.reports).toHaveLength(1);
    // After dismissal the same target can be reported again.
    h.state.reports[0].status = 'dismissed';
    await h.service.report(
      h.reporter,
      { listingId: h.listingId, reason: 'احتيال جديد' },
      h.now,
    );
    expect(h.state.reports).toHaveLength(2);
  });

  it('self-report, own listing, banned reporter, missing target, bad text all refused, zero rows', async () => {
    const h = makeHarness();
    await expect(
      h.service.report(h.reporter, { targetUserId: h.reporter, reason: 'احتيال' }, h.now),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.report(h.seller, { listingId: h.listingId, reason: 'احتيال' }, h.now),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.report(h.banned, { listingId: h.listingId, reason: 'احتيال' }, h.now),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.service.report(h.reporter, { listingId: 'nope', reason: 'احتيال' }, h.now),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.report(h.reporter, { listingId: h.listingId, reason: 'x' }, h.now),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.report(h.reporter, { reason: 'احتيال' }, h.now),
    ).rejects.toBeInstanceOf(BadRequestException);
    // Both targets at once: refused, so dedup cannot be bypassed by
    // toggling the second field.
    await expect(
      h.service.report(
        h.reporter,
        { listingId: h.listingId, targetUserId: h.seller, reason: 'احتيال' },
        h.now,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.state.reports).toHaveLength(0);
  });

  it('daily cap: 10 reports succeed, 11th refused 429 Arabic; yesterday does not count', async () => {
    const h = makeHarness();
    for (let i = 0; i < 10; i++) {
      h.state.reports.push({
        id: `old-${i}`,
        reporterId: h.reporter,
        listingId: `other-${i}`,
        targetUserId: null,
        status: 'dismissed',
        createdAt: new Date(h.now.getTime() - 60 * 60000),
      });
    }
    const err: any = await h.service
      .report(h.reporter, { listingId: h.listingId, reason: 'احتيال' }, h.now)
      .catch((e) => e);
    expect(err.getStatus()).toBe(429);
    expect(err.message).toBe(REPORT_RATE_LIMIT_MESSAGE_AR);
    expect(h.state.reports).toHaveLength(10);
    // Same 10 rows aged past 24h: allowed again.
    for (const r of h.state.reports) {
      r.createdAt = new Date(h.now.getTime() - 25 * 60 * 60000);
    }
    await h.service.report(
      h.reporter,
      { listingId: h.listingId, reason: 'احتيال' },
      h.now,
    );
    expect(h.state.reports).toHaveLength(11);
  });

  it('two concurrent duplicates: exactly one row created', async () => {
    const h = makeHarness();
    const results = await Promise.allSettled([
      h.service.report(h.reporter, { listingId: h.listingId, reason: 'احتيال' }, h.now),
      h.service.report(h.reporter, { listingId: h.listingId, reason: 'احتيال' }, h.now),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(h.state.reports).toHaveLength(1);
  });
});
