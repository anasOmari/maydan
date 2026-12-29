import { describe, expect, it } from 'vitest';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DELETED_USER_MESSAGE_AR } from '../users/account-deletion.policy.js';
import { FcmService } from './fcm.service.js';
import { NOTIFICATION_NOT_FOUND_MESSAGE_AR } from './notifications-inbox.policy.js';
import { NotificationsService } from './notifications.service.js';

/**
 * T89 notifications inbox. In-memory Prisma mock interpreting
 * owner scope/order/pagination and the conditional read updates
 * the way Postgres would; rows carry a `data` payload to prove
 * the allowlist never maps it.
 */
function makeHarness() {
  const id = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const t = (min: number) => new Date(Date.UTC(2027, 0, 1, 12, min));
  const me = id(100);
  const other = id(200);
  const banned = id(300);
  const deleted = id(400);
  const users = new Map<string, any>([
    [me, { id: me, isActive: true, deletedAt: null }],
    [other, { id: other, isActive: true, deletedAt: null }],
    [banned, { id: banned, isActive: false, deletedAt: null }],
    [deleted, { id: deleted, isActive: false, deletedAt: t(0) }],
  ]);
  const row = (n: number, over: any = {}) => ({
    id: id(n),
    userId: me,
    type: 'booking',
    title: `إشعار ${n}`,
    body: 'نص الإشعار',
    data: { internal: 'data-secret' },
    readAt: null,
    createdAt: t(n),
    ...over,
  });
  const rows: any[] = [
    row(1, { createdAt: t(10), readAt: t(11) }),
    row(2, { createdAt: t(20) }),
    // Same createdAt as row 2: larger id must win the tie-break.
    row(3, { createdAt: t(20) }),
    row(4, { createdAt: t(30) }),
    // Someone else's, newest of all: never listed, never marked.
    row(5, { userId: other, createdAt: t(59) }),
  ];
  const matches = (r: any, where: any) =>
    (where.id === undefined || r.id === where.id) &&
    (where.userId === undefined || r.userId === where.userId) &&
    (where.readAt === undefined ||
      (where.readAt === null ? r.readAt === null : r.readAt === where.readAt));
  const prisma: any = {
    user: {
      findUnique: async ({ where }: any) => users.get(where.id) ?? null,
    },
    notification: {
      count: async ({ where }: any) =>
        rows.filter((r) => matches(r, where)).length,
      findMany: async ({ where, skip = 0, take = 50 }: any) =>
        rows
          .filter((r) => matches(r, where))
          .sort(
            (a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1),
          )
          .slice(skip, skip + take)
          .map((r) => ({ ...r })),
      findFirst: async ({ where }: any) => {
        const found = rows.find((r) => matches(r, where));
        return found ? { ...found } : null;
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const r of rows) {
          if (matches(r, where)) {
            r.readAt = data.readAt;
            count += 1;
          }
        }
        return { count };
      },
    },
  };
  const svc = new NotificationsService(
    prisma as PrismaService,
    { isConfigured: false } as FcmService,
  );
  return { svc, id, me, other, banned, deleted, rows, t };
}

describe('T89 notifications inbox', () => {
  it('mine: only mine, newest first id tie, paginated, unreadCount, allowlist', async () => {
    const h = makeHarness();
    const inbox = await h.svc.mine(h.me, {});
    expect(inbox.total).toBe(4);
    expect(inbox.unreadCount).toBe(3);
    expect(inbox.items.map((i: any) => i.id)).toEqual([
      h.id(4),
      h.id(3),
      h.id(2),
      h.id(1),
    ]);
    expect(inbox.items[0]).toEqual({
      id: h.id(4),
      type: 'booking',
      title: 'إشعار 4',
      body: 'نص الإشعار',
      readAt: null,
      createdAt: h.t(30),
    });
    expect(JSON.stringify(inbox)).not.toContain('data-secret');
    const page1 = await h.svc.mine(h.me, { page: 1, limit: 2 });
    expect(page1.items.map((i: any) => i.id)).toEqual([h.id(4), h.id(3)]);
    expect(page1).toMatchObject({
      total: 4,
      totalPages: 2,
      hasMore: true,
      unreadCount: 3,
    });
    const page2 = await h.svc.mine(h.me, { page: 2, limit: 2 });
    expect(page2.items.map((i: any) => i.id)).toEqual([h.id(2), h.id(1)]);
    expect(page2.hasMore).toBe(false);
    await expect(h.svc.mine(h.me, { limit: 51 })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('read-all marks only my unread, returns count + unreadCount 0, idempotent', async () => {
    const h = makeHarness();
    const result = await h.svc.markAllRead(h.me, h.t(40));
    expect(result).toEqual({ count: 3, unreadCount: 0 });
    // Already-read row keeps its original readAt; other's untouched.
    expect(h.rows[0].readAt).toEqual(h.t(11));
    expect(h.rows[4].readAt).toBeNull();
    const inbox = await h.svc.mine(h.me, {});
    expect(inbox.unreadCount).toBe(0);
    const again = await h.svc.markAllRead(h.me, h.t(41));
    expect(again).toEqual({ count: 0, unreadCount: 0 });
    expect(h.rows[1].readAt).toEqual(h.t(40));
  });

  it('markRead: owner only, idempotent preserving original readAt, unreadCount drops', async () => {
    const h = makeHarness();
    const read = await h.svc.markRead(h.me, h.id(4), h.t(40));
    expect(read.id).toBe(h.id(4));
    expect(read.readAt).toEqual(h.t(40));
    expect(read.unreadCount).toBe(2);
    const again = await h.svc.markRead(h.me, h.id(4), h.t(50));
    expect(again.readAt).toEqual(h.t(40));
    expect(again.unreadCount).toBe(2);
    // Already-read before this batch: original readAt preserved too.
    const old = await h.svc.markRead(h.me, h.id(1), h.t(50));
    expect(old.readAt).toEqual(h.t(11));
  });

  it('markRead: other owner, unknown and malformed ids are the same Arabic 404', async () => {
    const h = makeHarness();
    for (const bad of [h.id(5), h.id(999), 'not-a-uuid', 'read-all', '']) {
      await expect(h.svc.markRead(h.me, bad, h.t(40))).rejects.toMatchObject({
        status: 404,
        message: NOTIFICATION_NOT_FOUND_MESSAGE_AR,
      });
    }
    expect(h.rows[4].readAt).toBeNull();
  });

  it('banned/deleted Arabic 403 on mine, read-all and markRead', async () => {
    const h = makeHarness();
    for (const [who, message] of [
      [h.banned, BANNED_USER_MESSAGE_AR],
      [h.deleted, DELETED_USER_MESSAGE_AR],
    ] as const) {
      await expect(h.svc.mine(who, {})).rejects.toMatchObject({
        status: 403,
        message,
      });
      await expect(h.svc.markAllRead(who, h.t(40))).rejects.toMatchObject({
        status: 403,
        message,
      });
      await expect(h.svc.markRead(who, h.id(4), h.t(40))).rejects.toMatchObject({
        status: 403,
        message,
      });
    }
    expect(h.rows[3].readAt).toBeNull();
  });
});
