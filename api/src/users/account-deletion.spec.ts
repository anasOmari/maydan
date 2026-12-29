import { createHash } from 'crypto';
import { describe, expect, it } from 'vitest';
import { AuthService } from '../auth/auth.service.js';
import { SESSION_INVALID_MESSAGE_AR, hashRefreshToken } from '../auth/session.policy.js';
import { TokenService } from '../auth/token.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ACCOUNT_DELETE_ADMIN_MESSAGE_AR,
  ACCOUNT_DELETE_BLOCKED_BOOKING_MESSAGE_AR,
  ACCOUNT_DELETE_BLOCKED_DISPUTE_MESSAGE_AR,
  ACCOUNT_DELETE_BLOCKED_ESCROW_MESSAGE_AR,
  DELETED_USER_MESSAGE_AR,
} from './account-deletion.policy.js';
import { UsersService } from './users.service.js';

/**
 * T83 account deletion + post-deletion OTP/refresh refusal.
 * In-memory Prisma mock interpreting the predicates the way
 * Postgres would; real locking only proven with a DB.
 */
function makeHarness() {
  const now = new Date('2027-01-01T12:00:00.000Z');
  const me = '11111111-1111-1111-1111-111111111111';
  const other = '22222222-2222-2222-2222-222222222222';
  const admin = '33333333-3333-3333-3333-333333333333';
  const banned = '44444444-4444-4444-4444-444444444444';
  const users = new Map<string, any>([
    [me, { id: me, phone: '+962791111111', fullName: 'أنا', isActive: true, deletedAt: null }],
    [other, { id: other, phone: '+962792222222', fullName: 'غيري', isActive: true, deletedAt: null }],
    [admin, { id: admin, phone: '+962793333333', fullName: 'إدارة', isActive: true, deletedAt: null }],
    [banned, { id: banned, phone: '+962794444444', fullName: 'محظور', isActive: false, deletedAt: null }],
  ]);
  const oldDeletedAt = new Date('2026-12-01T00:00:00.000Z');
  const listings: any[] = [
    { id: 'l1', sellerId: me, status: 'active', deletedAt: null },
    { id: 'l2', sellerId: me, status: 'pending_review', deletedAt: null },
    { id: 'l3', sellerId: me, status: 'deactivated', deletedAt: oldDeletedAt },
    { id: 'l4', sellerId: other, status: 'active', deletedAt: null },
  ];
  const sessions: any[] = [
    { id: 's1', userId: me, revokedAt: null },
    { id: 's2', userId: me, revokedAt: null },
    { id: 's3', userId: me, revokedAt: oldDeletedAt },
    { id: 's4', userId: other, revokedAt: null },
  ];
  const refreshTokens: any[] = [
    { id: 'r1', sessionId: 's1', tokenHash: hashRefreshToken('raw-1'), expiresAt: new Date(now.getTime() + 86400_000), revokedAt: null },
    { id: 'r2', sessionId: 's1', tokenHash: hashRefreshToken('raw-2'), expiresAt: new Date(now.getTime() + 86400_000), revokedAt: oldDeletedAt },
    { id: 'r3', sessionId: 's2', tokenHash: hashRefreshToken('raw-3'), expiresAt: new Date(now.getTime() + 86400_000), revokedAt: null },
    { id: 'r4', sessionId: 's4', tokenHash: hashRefreshToken('raw-4'), expiresAt: new Date(now.getTime() + 86400_000), revokedAt: null },
  ];
  const pushTokens: any[] = [
    { id: 'p1', userId: me, token: 'tok-1' },
    { id: 'p2', userId: me, token: 'tok-2' },
    { id: 'p3', userId: other, token: 'tok-3' },
  ];
  const otpCodes: any[] = [
    {
      id: 'o1',
      phone: '+962791111111',
      purpose: 'login',
      codeHash: createHash('sha256').update('123456').digest('hex'),
      attempts: 0,
      expiresAt: new Date(now.getTime() + 300_000),
      consumedAt: null,
      createdAt: now,
    },
  ];
  const bookings: any[] = [];
  const payments: any[] = [];
  const userRoles: any[] = [{ userId: admin, role: { code: 'admin' } }];

  const involved = (b: any, userId: string) =>
    b.customerId === userId ||
    b.delegateId === userId ||
    listings.find((l) => l.id === b.listingId)?.sellerId === userId;
  const bookingWhereUser = (where: any) => where.OR[0].customerId;

  const prisma: any = {
    $queryRaw: async () => [],
    $transaction: async (cb: any) => cb(prisma),
    user: {
      findUnique: async ({ where }: any) =>
        where.id
          ? (users.get(where.id) ?? null)
          : ([...users.values()].find((u) => u.phone === where.phone) ?? null),
      update: async ({ where, data }: any) => {
        Object.assign(users.get(where.id), data);
        return users.get(where.id);
      },
      upsert: async ({ where, create }: any) => {
        const existing = [...users.values()].find((u) => u.phone === where.phone);
        if (existing) return existing;
        const row = { id: 'new-user', isActive: true, deletedAt: null, ...create };
        users.set(row.id, row);
        return row;
      },
    },
    userRole: {
      findFirst: async ({ where }: any) =>
        userRoles.find(
          (r) => r.userId === where.userId && r.role.code === where.role.code,
        ) ?? null,
    },
    booking: {
      count: async ({ where }: any) =>
        bookings.filter(
          (b) =>
            involved(b, bookingWhereUser(where)) &&
            (where.status.in
              ? where.status.in.includes(b.status)
              : b.status === where.status),
        ).length,
    },
    payment: {
      count: async ({ where }: any) =>
        payments.filter((p) => {
          const b = bookings.find((x) => x.id === p.bookingId);
          return (
            p.status === where.status &&
            b &&
            involved(b, bookingWhereUser(where.booking))
          );
        }).length,
    },
    listing: {
      updateMany: async ({ where, data }: any) => {
        const rows = listings.filter(
          (l) => l.sellerId === where.sellerId && l.deletedAt === where.deletedAt,
        );
        rows.forEach((l) => Object.assign(l, data));
        return { count: rows.length };
      },
    },
    userSession: {
      updateMany: async ({ where, data }: any) => {
        const rows = sessions.filter(
          (s) =>
            (where.userId ? s.userId === where.userId : s.id === where.id) &&
            (where.revokedAt !== null || s.revokedAt === null),
        );
        rows.forEach((s) => Object.assign(s, data));
        return { count: rows.length };
      },
    },
    refreshToken: {
      updateMany: async ({ where, data }: any) => {
        const rows = refreshTokens.filter((r) => {
          const session = sessions.find((s) => s.id === r.sessionId);
          const userOk = where.id
            ? r.id === where.id
            : where.session
              ? session.userId === where.session.userId
              : r.sessionId === where.sessionId;
          return userOk && (where.revokedAt !== null || r.revokedAt === null);
        });
        rows.forEach((r) => Object.assign(r, data));
        return { count: rows.length };
      },
      create: async ({ data }: any) => {
        const row = { id: `r${refreshTokens.length + 1}`, revokedAt: null, ...data };
        refreshTokens.push(row);
        return row;
      },
      findUnique: async ({ where }: any) => {
        const row = refreshTokens.find((r) => r.tokenHash === where.tokenHash);
        if (!row) return null;
        const session = sessions.find((s) => s.id === row.sessionId);
        return { ...row, session: { ...session, user: users.get(session.userId) } };
      },
    },
    pushToken: {
      deleteMany: async ({ where }: any) => {
        const before = pushTokens.length;
        for (let i = pushTokens.length - 1; i >= 0; i--) {
          if (pushTokens[i].userId === where.userId) pushTokens.splice(i, 1);
        }
        return { count: before - pushTokens.length };
      },
    },
    otpCode: {
      count: async () => otpCodes.length,
      create: async ({ data }: any) => {
        const row = { id: `o${otpCodes.length + 1}`, attempts: 0, consumedAt: null, createdAt: now, ...data };
        otpCodes.push(row);
        return row;
      },
      findFirst: async ({ where }: any) =>
        otpCodes.find((o) => o.phone === where.phone && o.consumedAt === null) ?? null,
      update: async ({ where, data }: any) => {
        const row = otpCodes.find((o) => o.id === where.id);
        Object.assign(row, data);
        return row;
      },
      deleteMany: async ({ where }: any) => {
        const before = otpCodes.length;
        for (let i = otpCodes.length - 1; i >= 0; i--) {
          if (otpCodes[i].phone === where.phone && otpCodes[i].consumedAt === null)
            otpCodes.splice(i, 1);
        }
        return { count: before - otpCodes.length };
      },
    },
  };
  const usersSvc = new UsersService(prisma as PrismaService);
  const tokens = new TokenService(prisma as PrismaService);
  const auth = new AuthService(prisma as PrismaService, tokens);
  return {
    usersSvc, auth, tokens, users, listings, sessions, refreshTokens,
    pushTokens, otpCodes, bookings, payments, me, other, admin, banned,
    now, oldDeletedAt,
  };
}

describe('T83 account deletion', () => {
  it('deletes: listings hidden, all sessions/refresh revoked, push+OTP removed, exact counts', async () => {
    const h = makeHarness();
    const result = await h.usersSvc.deleteMe(h.me, h.now);
    expect(result).toEqual({
      deleted: true,
      alreadyDeleted: false,
      deletedAt: h.now,
      listingsHidden: 2,
      sessionsRevoked: 2,
      refreshTokensRevoked: 2,
      pushTokensRemoved: 2,
    });
    expect(h.users.get(h.me)).toMatchObject({ deletedAt: h.now, isActive: false });
    expect(h.listings[0]).toMatchObject({ status: 'deactivated', deletedAt: h.now });
    expect(h.listings[1]).toMatchObject({ status: 'deactivated', deletedAt: h.now });
    // Already-deactivated row keeps its original deletedAt.
    expect(h.listings[2].deletedAt).toEqual(h.oldDeletedAt);
    // Other user completely unaffected.
    expect(h.listings[3]).toMatchObject({ status: 'active', deletedAt: null });
    expect(h.sessions[3].revokedAt).toBeNull();
    expect(h.refreshTokens[3].revokedAt).toBeNull();
    expect(h.pushTokens.map((p) => p.id)).toEqual(['p3']);
    expect(h.otpCodes).toHaveLength(0);
    expect(h.users.get(h.other).deletedAt).toBeNull();
  });

  it('repeat is idempotent with zero new effects', async () => {
    const h = makeHarness();
    await h.usersSvc.deleteMe(h.me, h.now);
    const again = await h.usersSvc.deleteMe(
      h.me,
      new Date(h.now.getTime() + 60_000),
    );
    expect(again).toMatchObject({
      deleted: true,
      alreadyDeleted: true,
      deletedAt: h.now,
      listingsHidden: 0,
      sessionsRevoked: 0,
      pushTokensRemoved: 0,
    });
  });

  it('active booking as customer, seller or delegate blocks Arabic 409, nothing written', async () => {
    for (const booking of [
      { id: 'b1', customerId: '11111111-1111-1111-1111-111111111111', delegateId: null, listingId: 'l4', status: 'pending_payment' },
      { id: 'b1', customerId: '22222222-2222-2222-2222-222222222222', delegateId: null, listingId: 'l1', status: 'confirmed' },
      { id: 'b1', customerId: '22222222-2222-2222-2222-222222222222', delegateId: '11111111-1111-1111-1111-111111111111', listingId: 'l4', status: 'in_progress' },
    ]) {
      const h = makeHarness();
      h.bookings.push(booking);
      await expect(h.usersSvc.deleteMe(h.me, h.now)).rejects.toMatchObject({
        status: 409,
        message: ACCOUNT_DELETE_BLOCKED_BOOKING_MESSAGE_AR,
      });
      expect(h.users.get(h.me).deletedAt).toBeNull();
      expect(h.listings[0].status).toBe('active');
      expect(h.sessions[0].revokedAt).toBeNull();
      expect(h.pushTokens).toHaveLength(3);
    }
  });

  it('open dispute and unsettled escrow block with their own Arabic 409', async () => {
    const h1 = makeHarness();
    h1.bookings.push({ id: 'b1', customerId: h1.me, delegateId: null, listingId: 'l4', status: 'disputed' });
    await expect(h1.usersSvc.deleteMe(h1.me, h1.now)).rejects.toMatchObject({
      status: 409,
      message: ACCOUNT_DELETE_BLOCKED_DISPUTE_MESSAGE_AR,
    });
    // Completed booking but escrow still held: escrow alone blocks.
    const h2 = makeHarness();
    h2.bookings.push({ id: 'b1', customerId: h2.other, delegateId: null, listingId: 'l1', status: 'completed' });
    h2.payments.push({ id: 'pay1', bookingId: 'b1', status: 'held_in_escrow' });
    await expect(h2.usersSvc.deleteMe(h2.me, h2.now)).rejects.toMatchObject({
      status: 409,
      message: ACCOUNT_DELETE_BLOCKED_ESCROW_MESSAGE_AR,
    });
    expect(h2.users.get(h2.me).deletedAt).toBeNull();
    // Settled escrow + finished bookings do not block.
    const h3 = makeHarness();
    h3.bookings.push({ id: 'b1', customerId: h3.me, delegateId: null, listingId: 'l4', status: 'completed' });
    h3.payments.push({ id: 'pay1', bookingId: 'b1', status: 'released' });
    const ok = await h3.usersSvc.deleteMe(h3.me, h3.now);
    expect(ok.deleted).toBe(true);
  });

  it('admin account cannot self-delete (409) and stays fully active; banned user may delete', async () => {
    const h = makeHarness();
    await expect(h.usersSvc.deleteMe(h.admin, h.now)).rejects.toMatchObject({
      status: 409,
      message: ACCOUNT_DELETE_ADMIN_MESSAGE_AR,
    });
    expect(h.users.get(h.admin)).toMatchObject({ deletedAt: null, isActive: true });
    const bannedResult = await h.usersSvc.deleteMe(h.banned, h.now);
    expect(bannedResult.deleted).toBe(true);
    expect(h.users.get(h.banned).deletedAt).toEqual(h.now);
  });

  it('OTP request and verify after deletion are refused Arabic; no OTP row, no fresh account', async () => {
    const h = makeHarness();
    await h.usersSvc.deleteMe(h.me, h.now);
    const usersBefore = h.users.size;
    await expect(h.auth.requestOtp('+962791111111', h.now)).rejects.toMatchObject({
      status: 403,
      message: DELETED_USER_MESSAGE_AR,
    });
    expect(h.otpCodes).toHaveLength(0);
    await expect(h.auth.verifyOtp('+962791111111', '123456')).rejects.toMatchObject({
      status: 403,
      message: DELETED_USER_MESSAGE_AR,
    });
    expect(h.users.size).toBe(usersBefore);
    expect(h.users.get(h.me).deletedAt).toEqual(h.now);
  });

  it('refresh after deletion is refused; a live session of a deleted user gets the deleted message', async () => {
    const h = makeHarness();
    await h.usersSvc.deleteMe(h.me, h.now);
    await expect(h.tokens.refresh('raw-1', h.now)).rejects.toMatchObject({
      status: 401,
      message: SESSION_INVALID_MESSAGE_AR,
    });
    // Legacy/race case: session somehow not revoked -> deleted message
    // and the session is revoked on the spot.
    h.sessions[0].revokedAt = null;
    h.refreshTokens[0].revokedAt = null;
    await expect(h.tokens.refresh('raw-1', h.now)).rejects.toMatchObject({
      status: 401,
      message: DELETED_USER_MESSAGE_AR,
    });
    expect(h.sessions[0].revokedAt).toEqual(h.now);
    // Other user's refresh still rotates normally after my deletion.
    const rotated = await h.tokens.refresh('raw-4', h.now);
    expect(rotated.userId).toBe(h.other);
    expect(rotated.refreshToken).toBeTruthy();
    expect(rotated.refreshToken).not.toBe('raw-4');
  });
});
