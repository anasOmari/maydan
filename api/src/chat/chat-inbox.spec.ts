import { describe, expect, it } from 'vitest';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CHAT_NOT_MEMBER_MESSAGE_AR } from './chat-abuse.policy.js';
import { ChatService } from './chat.service.js';

/**
 * T82 chat inbox + mark-read. In-memory Prisma mock interpreting
 * membership/order/unread predicates the way Postgres would.
 */
function makeHarness() {
  const t = (min: number) => new Date(Date.UTC(2027, 0, 1, 12, min));
  const me = '11111111-1111-1111-1111-111111111111';
  const sara = '22222222-2222-2222-2222-222222222222';
  const omar = '33333333-3333-3333-3333-333333333333';
  const banned = '44444444-4444-4444-4444-444444444444';
  const users = new Map<string, any>([
    [me, { id: me, fullName: 'أنا', isActive: true, deletedAt: null }],
    [sara, { id: sara, fullName: 'سارة', isActive: true, deletedAt: null }],
    [omar, { id: omar, fullName: 'عمر', isActive: true, deletedAt: null }],
    [banned, { id: banned, fullName: 'محظور', isActive: false, deletedAt: null }],
  ]);
  const msg = (
    id: string,
    conversationId: string,
    senderId: string,
    body: string,
    min: number,
    isBlocked = false,
  ) => ({ id, conversationId, senderId, body, isBlocked, createdAt: t(min) });
  const conversations: any[] = [
    {
      id: 'conv-a',
      listingId: 'listing-1',
      bookingId: null,
      listing: { id: 'listing-1', title: 'مزرعة', status: 'active' },
      createdAt: t(0),
      updatedAt: t(30),
      members: [
        { conversationId: 'conv-a', userId: me, lastReadAt: t(10) },
        { conversationId: 'conv-a', userId: sara, lastReadAt: null },
      ],
      messages: [
        msg('m1', 'conv-a', sara, 'مرحبا', 5),
        msg('m2', 'conv-a', me, 'أهلا', 8),
        msg('m3', 'conv-a', sara, 'متاح الجمعة؟', 20),
        msg('m4', 'conv-a', sara, '0790000000', 25, true),
        msg('m5', 'conv-a', sara, 'بانتظار ردك', 30),
      ],
    },
    {
      id: 'conv-b',
      listingId: null,
      bookingId: 'booking-1',
      listing: null,
      createdAt: t(0),
      updatedAt: t(50),
      members: [
        { conversationId: 'conv-b', userId: me, lastReadAt: t(40) },
        { conversationId: 'conv-b', userId: omar, lastReadAt: null },
      ],
      messages: [
        msg('m6', 'conv-b', omar, 'تم التأكيد', 35),
        msg('m7', 'conv-b', omar, 'نراك غدا', 50),
      ],
    },
    {
      id: 'conv-c',
      listingId: 'listing-2',
      bookingId: null,
      listing: { id: 'listing-2', title: 'رحلة', status: 'active' },
      createdAt: t(1),
      updatedAt: t(1),
      members: [
        { conversationId: 'conv-c', userId: me, lastReadAt: null },
        { conversationId: 'conv-c', userId: sara, lastReadAt: null },
      ],
      messages: [],
    },
    {
      // Not mine: must never appear in my inbox.
      id: 'conv-x',
      listingId: null,
      bookingId: null,
      listing: null,
      createdAt: t(0),
      updatedAt: t(59),
      members: [
        { conversationId: 'conv-x', userId: sara, lastReadAt: null },
        { conversationId: 'conv-x', userId: omar, lastReadAt: null },
      ],
      messages: [msg('m8', 'conv-x', omar, 'سر', 59)],
    },
  ];
  const mine = () =>
    conversations.filter((c) => c.members.some((m: any) => m.userId === me));
  const prisma: any = {
    user: {
      findUnique: async ({ where }: any) => users.get(where.id) ?? null,
    },
    conversation: {
      count: async () => mine().length,
      findMany: async ({ skip = 0, take = 50 }: any) =>
        [...mine()]
          .sort(
            (a, b) =>
              b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1),
          )
          .slice(skip, skip + take)
          .map((c) => ({
            ...c,
            members: c.members.map((m: any) => ({
              ...m,
              user: { id: m.userId, fullName: users.get(m.userId).fullName },
            })),
            messages: [...c.messages]
              .sort((a: any, b: any) => b.createdAt - a.createdAt)
              .slice(0, 1),
          })),
    },
    message: {
      count: async ({ where }: any) => {
        const conv = conversations.find((c) => c.id === where.conversationId);
        return conv.messages.filter(
          (m: any) =>
            m.senderId !== where.senderId.not &&
            m.isBlocked === where.isBlocked &&
            (!where.createdAt || m.createdAt > where.createdAt.gt),
        ).length;
      },
      findMany: async ({ where }: any) =>
        conversations.find((c) => c.id === where.conversationId).messages,
    },
    conversationMember: {
      findFirst: async ({ where }: any) => {
        const conv = conversations.find((c) => c.id === where.conversationId);
        return conv?.members.find((m: any) => m.userId === where.userId) ?? null;
      },
      update: async ({ where, data }: any) => {
        const { conversationId, userId } = where.conversationId_userId;
        const member = conversations
          .find((c) => c.id === conversationId)
          .members.find((m: any) => m.userId === userId);
        Object.assign(member, data);
        return member;
      },
    },
  };
  const svc = new ChatService(prisma as PrismaService);
  return { svc, conversations, me, sara, omar, banned, t };
}

describe('T82 chat inbox', () => {
  it('lists only my conversations, newest first, with other party/last message/exact unread', async () => {
    const h = makeHarness();
    const inbox = await h.svc.inbox(h.me, {});
    expect(inbox.total).toBe(3);
    expect(inbox.items.map((i: any) => i.id)).toEqual([
      'conv-b',
      'conv-a',
      'conv-c',
    ]);
    const [b, a, c] = inbox.items;
    // conv-b: read up to t40, one Omar message after -> unread 1.
    expect(b.otherParty).toEqual({ id: h.omar, name: 'عمر' });
    expect(b.unreadCount).toBe(1);
    expect(b.lastMessage.body).toBe('نراك غدا');
    expect(b.lastMessage.mine).toBe(false);
    // conv-a: read up to t10; Sara t20 + t30 count, blocked t25 and
    // own t8 do not -> unread exactly 2.
    expect(a.otherParty).toEqual({ id: h.sara, name: 'سارة' });
    expect(a.unreadCount).toBe(2);
    expect(a.lastMessage.body).toBe('بانتظار ردك');
    expect(a.listing.title).toBe('مزرعة');
    // conv-c: no messages yet.
    expect(c.unreadCount).toBe(0);
    expect(c.lastMessage).toBeNull();
  });

  it('pagination windows the order and the limit cap is enforced (51 -> 400)', async () => {
    const h = makeHarness();
    const page1 = await h.svc.inbox(h.me, { page: 1, limit: 2 });
    expect(page1.items.map((i: any) => i.id)).toEqual(['conv-b', 'conv-a']);
    expect(page1).toMatchObject({ total: 3, totalPages: 2, hasMore: true });
    const page2 = await h.svc.inbox(h.me, { page: 2, limit: 2 });
    expect(page2.items.map((i: any) => i.id)).toEqual(['conv-c']);
    expect(page2.hasMore).toBe(false);
    await expect(h.svc.inbox(h.me, { limit: 51 })).rejects.toMatchObject({
      status: 400,
    });
    const capped = await h.svc.inbox(h.me, { limit: 50 });
    expect(capped.items).toHaveLength(3);
  });

  it('markRead zeroes unread, is idempotent, and a later message badges again', async () => {
    const h = makeHarness();
    const read = await h.svc.markRead(h.me, 'conv-a', h.t(31));
    expect(read).toMatchObject({ conversationId: 'conv-a', unreadCount: 0 });
    expect(read.lastReadAt).toEqual(h.t(31));
    const again = await h.svc.markRead(h.me, 'conv-a', h.t(20));
    expect(again.lastReadAt).toEqual(h.t(31)); // never moves backwards
    expect(again.unreadCount).toBe(0);
    const inbox = await h.svc.inbox(h.me, {});
    expect(inbox.items.find((i: any) => i.id === 'conv-a').unreadCount).toBe(0);
    // Sara's cursor is untouched: her unread (my t8 message) stays 1.
    const saraInbox = await h.svc.inbox(h.sara, {});
    expect(
      saraInbox.items.find((i: any) => i.id === 'conv-a').unreadCount,
    ).toBe(1);
    h.conversations
      .find((c) => c.id === 'conv-a')
      .messages.push({
        id: 'm9',
        conversationId: 'conv-a',
        senderId: h.sara,
        body: 'جديد',
        isBlocked: false,
        createdAt: h.t(32),
      });
    const after = await h.svc.inbox(h.me, {});
    expect(after.items.find((i: any) => i.id === 'conv-a').unreadCount).toBe(1);
  });

  it('non-participant markRead/messages refused Arabic; banned blocked 403 everywhere', async () => {
    const h = makeHarness();
    await expect(h.svc.markRead(h.me, 'conv-x', h.t(31))).rejects.toMatchObject({
      status: 400,
      message: CHAT_NOT_MEMBER_MESSAGE_AR,
    });
    await expect(h.svc.messages(h.me, 'conv-x')).rejects.toMatchObject({
      status: 400,
      message: CHAT_NOT_MEMBER_MESSAGE_AR,
    });
    for (const call of [
      () => h.svc.inbox(h.banned, {}),
      () => h.svc.markRead(h.banned, 'conv-a', h.t(31)),
      () => h.svc.messages(h.banned, 'conv-a'),
    ]) {
      await expect(call()).rejects.toMatchObject({
        status: 403,
        message: BANNED_USER_MESSAGE_AR,
      });
    }
    const msgs = await h.svc.messages(h.me, 'conv-a');
    expect(msgs).toHaveLength(5);
  });
});
