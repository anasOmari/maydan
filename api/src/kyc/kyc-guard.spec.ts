import { ForbiddenException, HttpException } from '@nestjs/common';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  aggregateKycStatus,
  KYC_ADMIN_ONLY_MESSAGE_AR,
  KYC_ALREADY_REVIEWED_MESSAGE_AR,
  KYC_DOC_TYPE_INVALID_MESSAGE_AR,
  KYC_FILE_URL_INVALID_MESSAGE_AR,
  KYC_PENDING_LIMIT_MESSAGE_AR,
  MAX_PENDING_KYC_DOCUMENTS,
} from './kyc-guard.policy.js';
import { KycService } from './kyc.service.js';

/**
 * T59 KYC guards. In-memory Prisma mock; $transaction serialized to
 * simulate the per-user advisory lock. Guards throw before any write,
 * so zero-row assertions hold without rollback simulation.
 */
function makeHarness() {
  const user = '11111111-1111-1111-1111-111111111111';
  const admin = '22222222-2222-2222-2222-222222222222';
  const banned = '33333333-3333-3333-3333-333333333333';
  const bannedAdmin = '44444444-4444-4444-4444-444444444444';
  const users = new Map<string, any>([
    [user, { id: user, phone: '+962700000001', fullName: 'بائع', kycStatus: 'pending', isActive: true, deletedAt: null }],
    [admin, { id: admin, phone: '+962700000002', fullName: 'أدمن', kycStatus: 'verified', isActive: true, deletedAt: null }],
    [banned, { id: banned, phone: '+962700000003', fullName: 'محظور', kycStatus: 'pending', isActive: false, deletedAt: null }],
    [bannedAdmin, { id: bannedAdmin, phone: '+962700000004', fullName: 'أدمن محظور', kycStatus: 'verified', isActive: false, deletedAt: null }],
  ]);
  const adminIds = new Set([admin, bannedAdmin]);
  const state = {
    docs: [] as Array<Record<string, any>>,
    listings: [{ id: 'l1', sellerId: user, isVerified: false }],
    audit: [] as Array<Record<string, any>>,
  };
  let seq = 0;
  let chain: Promise<unknown> = Promise.resolve();

  const prisma: any = {
    user: {
      findUnique: async ({ where }: any) => users.get(where.id) ?? null,
      update: async ({ where, data }: any) => {
        Object.assign(users.get(where.id), data);
        return users.get(where.id);
      },
      updateMany: async ({ where, data }: any) => {
        const row = users.get(where.id);
        if (row && where.kycStatus?.not !== row.kycStatus) {
          Object.assign(row, data);
          return { count: 1 };
        }
        return { count: 0 };
      },
    },
    userRole: {
      findFirst: async ({ where }: any) => {
        const row = users.get(where.userId);
        const ok =
          adminIds.has(where.userId) &&
          row?.isActive === where.user.isActive &&
          row?.deletedAt === where.user.deletedAt;
        return ok ? { userId: where.userId } : null;
      },
    },
    kycDocument: {
      findFirst: async ({ where }: any) =>
        state.docs.find(
          (d) =>
            d.userId === where.userId &&
            d.docType === where.docType &&
            d.fileUrl === where.fileUrl &&
            d.status === where.status,
        ) ?? null,
      count: async ({ where }: any) =>
        state.docs.filter(
          (d) => d.userId === where.userId && d.status === where.status,
        ).length,
      create: async ({ data }: any) => {
        const row = { id: `doc-${++seq}`, createdAt: new Date(), ...data };
        state.docs.push(row);
        return row;
      },
      findUnique: async ({ where }: any) =>
        state.docs.find((d) => d.id === where.id) ?? null,
      findMany: async ({ where }: any) =>
        state.docs.filter(
          (d) =>
            (where.userId === undefined || d.userId === where.userId) &&
            (where.status === undefined || d.status === where.status),
        ),
      update: async ({ where, data }: any) => {
        const row = state.docs.find((d) => d.id === where.id);
        Object.assign(row, data);
        return row;
      },
    },
    listing: {
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const l of state.listings) {
          if (l.sellerId === where.sellerId) {
            Object.assign(l, data);
            count++;
          }
        }
        return { count };
      },
    },
    adminAuditLog: {
      create: async ({ data }: any) => {
        state.audit.push(data);
        return data;
      },
    },
    $queryRaw: async () => [],
    $transaction: (fn: any) => {
      const run = chain.then(() => fn(prisma));
      chain = run.catch(() => undefined);
      return run;
    },
  };
  return {
    user,
    admin,
    banned,
    bannedAdmin,
    users,
    state,
    service: new KycService(prisma as PrismaService),
  };
}

const doc = (n: number) => ({
  docType: 'national_id',
  fileUrl: `https://files.example.com/id-${n}.jpg`,
});

describe('KYC guards (T59)', () => {
  it('aggregate: verified > pending > rejected, empty = pending', () => {
    expect(aggregateKycStatus(['rejected', 'verified'])).toBe('verified');
    expect(aggregateKycStatus(['rejected', 'pending'])).toBe('pending');
    expect(aggregateKycStatus(['rejected'])).toBe('rejected');
    expect(aggregateKycStatus([])).toBe('pending');
    expect(MAX_PENDING_KYC_DOCUMENTS).toBe(5);
  });

  it('submit succeeds pending; identical pending duplicate returns same row', async () => {
    const h = makeHarness();
    const first = await h.service.submit(h.user, doc(1));
    const again = await h.service.submit(h.user, doc(1));
    expect(again.id).toBe(first.id);
    expect(h.state.docs).toHaveLength(1);
    expect(h.users.get(h.user).kycStatus).toBe('pending');
  });

  it('banned 403 Arabic, missing 404, invalid type/url 400 Arabic — zero rows', async () => {
    const h = makeHarness();
    const errBanned: any = await h.service.submit(h.banned, doc(1)).catch((e) => e);
    expect(errBanned).toBeInstanceOf(ForbiddenException);
    expect(errBanned.message).toBe(BANNED_USER_MESSAGE_AR);

    const errMissing: any = await h.service
      .submit('88888888-8888-8888-8888-888888888888', doc(1))
      .catch((e) => e);
    expect(errMissing.getStatus()).toBe(404);

    const errType: any = await h.service
      .submit(h.user, { docType: 'passport', fileUrl: 'https://x.example/a.jpg' })
      .catch((e) => e);
    expect(errType.getStatus()).toBe(400);
    expect(errType.message).toBe(KYC_DOC_TYPE_INVALID_MESSAGE_AR);

    const errUrl: any = await h.service
      .submit(h.user, { docType: 'license', fileUrl: 'not-a-url' })
      .catch((e) => e);
    expect(errUrl.getStatus()).toBe(400);
    expect(errUrl.message).toBe(KYC_FILE_URL_INVALID_MESSAGE_AR);
    expect(h.state.docs).toHaveLength(0);
  });

  it('pending cap: 5 accepted, 6th 429 Arabic zero rows; after a rejection resubmit works', async () => {
    const h = makeHarness();
    for (let i = 1; i <= 5; i++) await h.service.submit(h.user, doc(i));
    const err: any = await h.service.submit(h.user, doc(6)).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(429);
    expect(err.message).toBe(KYC_PENDING_LIMIT_MESSAGE_AR);
    expect(h.state.docs).toHaveLength(5);

    await h.service.adminReview(h.admin, h.state.docs[0].id, 'rejected');
    expect(h.users.get(h.user).kycStatus).toBe('pending'); // 4 still pending
    await h.service.submit(h.user, doc(6));
    expect(h.state.docs).toHaveLength(6);
  });

  it('verified account submitting a new document is not downgraded', async () => {
    const h = makeHarness();
    h.users.get(h.user).kycStatus = 'verified';
    await h.service.submit(h.user, doc(1));
    expect(h.users.get(h.user).kycStatus).toBe('verified');
  });

  it('verify sets aggregate + badge + audit once; replay flip refused 409 zero changes', async () => {
    const h = makeHarness();
    const submitted = await h.service.submit(h.user, doc(1));
    await h.service.adminReview(h.admin, submitted.id, 'verified');
    expect(h.users.get(h.user).kycStatus).toBe('verified');
    expect(h.state.listings[0].isVerified).toBe(true);
    expect(h.state.audit).toHaveLength(1);

    const err: any = await h.service
      .adminReview(h.admin, submitted.id, 'rejected')
      .catch((e) => e);
    expect(err.getStatus()).toBe(409);
    expect(err.message).toBe(KYC_ALREADY_REVIEWED_MESSAGE_AR);
    expect(h.users.get(h.user).kycStatus).toBe('verified');
    expect(h.state.listings[0].isVerified).toBe(true);
    expect(h.state.audit).toHaveLength(1);
  });

  it('rejecting a second document never strips verification from the first', async () => {
    const h = makeHarness();
    const first = await h.service.submit(h.user, doc(1));
    const second = await h.service.submit(h.user, {
      docType: 'license',
      fileUrl: 'https://files.example.com/license.jpg',
    });
    await h.service.adminReview(h.admin, first.id, 'verified');
    await h.service.adminReview(h.admin, second.id, 'rejected');
    expect(h.users.get(h.user).kycStatus).toBe('verified');
    expect(h.state.listings[0].isVerified).toBe(true);
    expect(h.state.audit).toHaveLength(2);
  });

  it('rejecting the only document clears a stale verified badge', async () => {
    const h = makeHarness();
    h.state.listings[0].isVerified = true; // stale badge
    const submitted = await h.service.submit(h.user, doc(1));
    await h.service.adminReview(h.admin, submitted.id, 'rejected');
    expect(h.users.get(h.user).kycStatus).toBe('rejected');
    expect(h.state.listings[0].isVerified).toBe(false);
  });

  it('non-admin and banned admin refused 403 Arabic; bad status 400; missing doc 404', async () => {
    const h = makeHarness();
    const submitted = await h.service.submit(h.user, doc(1));
    for (const actor of [h.user, h.bannedAdmin]) {
      const err: any = await h.service
        .adminReview(actor, submitted.id, 'verified')
        .catch((e) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      expect(err.message).toBe(KYC_ADMIN_ONLY_MESSAGE_AR);
      const errQueue: any = await h.service.adminPending(actor).catch((e) => e);
      expect(errQueue.getStatus()).toBe(403);
    }
    const errStatus: any = await h.service
      .adminReview(h.admin, submitted.id, 'pending')
      .catch((e) => e);
    expect(errStatus.getStatus()).toBe(400);
    const errMissing: any = await h.service
      .adminReview(h.admin, 'doc-404', 'verified')
      .catch((e) => e);
    expect(errMissing.getStatus()).toBe(404);
    expect(h.state.docs[0].status).toBe('pending');
    expect(h.state.audit).toHaveLength(0);
  });
});
