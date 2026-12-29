import {
  BadRequestException,
  ForbiddenException,
  HttpException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CHAT_RATE_LIMIT_MESSAGE_AR,
  MAX_MESSAGES_PER_MINUTE,
  MAX_MESSAGE_LENGTH,
} from './chat-abuse.policy.js';
import { ChatService } from './chat.service.js';

/**
 * T53 chat guards. In-memory Prisma mock; $transaction callbacks
 * serialized to simulate the per-sender advisory lock. Real
 * PostgreSQL locking is only proven on staging/CI with a DB.
 */
function makeHarness() {
  const now = new Date('2027-01-01T12:00:00.000Z');
  const sender = '11111111-1111-1111-1111-111111111111';
  const seller = '22222222-2222-2222-2222-222222222222';
  const banned = '33333333-3333-3333-3333-333333333333';
  const convA = '44444444-4444-4444-4444-444444444441';
  const convB = '44444444-4444-4444-4444-444444444442';
  const users = new Map([
    [sender, { id: sender, isActive: true }],
    [seller, { id: seller, isActive: true }],
    [banned, { id: banned, isActive: false }],
  ]);
  const members = new Set([
    `${convA}:${sender}`,
    `${convB}:${sender}`,
    `${convA}:${banned}`,
  ]);
  const state = {
    messages: [] as Array<Record<string, any>>,
    // T82: send touches conversation.updatedAt (inbox order).
    conversationUpdates: [] as Array<Record<string, any>>,
  };
  let seq = 0;
  let chain: Promise<unknown> = Promise.resolve();

  const messageClient = {
    count: async ({ where }: any) =>
      state.messages.filter(
        (m) => m.senderId === where.senderId && m.createdAt > where.createdAt.gt,
      ).length,
    create: async ({ data }: any) => {
      const row = { id: `msg-${++seq}`, createdAt: now, ...data };
      state.messages.push(row);
      return row;
    },
  };
  const prisma: any = {
    user: { findUnique: async ({ where }: any) => users.get(where.id) ?? null },
    conversationMember: {
      findFirst: async ({ where }: any) =>
        members.has(`${where.conversationId}:${where.userId}`)
          ? { conversationId: where.conversationId, userId: where.userId }
          : null,
    },
    message: messageClient,
    $transaction: (fn: any) => {
      const run = chain.then(() =>
        fn({
          message: messageClient,
          conversation: {
            update: async (args: any) => {
              state.conversationUpdates.push(args);
              return args;
            },
          },
          $queryRaw: async () => [],
        }),
      );
      chain = run.catch(() => undefined);
      return run;
    },
  };
  return {
    now,
    sender,
    banned,
    convA,
    convB,
    state,
    service: new ChatService(prisma as PrismaService),
  };
}

describe('Chat abuse guards (T53)', () => {
  it('policy: 20/minute, 1000 chars', () => {
    expect(MAX_MESSAGES_PER_MINUTE).toBe(20);
    expect(MAX_MESSAGE_LENGTH).toBe(1000);
  });

  it('normal message trimmed and stored; empty/oversized/contact-leak/non-member refused, zero rows', async () => {
    const h = makeHarness();
    const sent = await h.service.send(h.sender, h.convA, '  مرحبا، هل المزرعة متاحة؟  ', h.now);
    expect(sent.body).toBe('مرحبا، هل المزرعة متاحة؟');
    await expect(h.service.send(h.sender, h.convA, '   ', h.now)).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.send(h.sender, h.convA, 'ا'.repeat(1001), h.now),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.send(h.sender, h.convA, 'اتصل فيني 0791234567', h.now),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.send(h.sender, 'no-such-conv', 'مرحبا', h.now),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.state.messages).toHaveLength(1);
    // Exactly 1000 chars is allowed.
    await h.service.send(h.sender, h.convA, 'ا'.repeat(1000), h.now);
    expect(h.state.messages).toHaveLength(2);
  });

  it('banned sender refused despite membership; zero rows', async () => {
    const h = makeHarness();
    await expect(
      h.service.send(h.banned, h.convA, 'مرحبا', h.now),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.state.messages).toHaveLength(0);
  });

  it('flood cap across conversations: 20 in a minute pass, 21st refused 429 Arabic; old messages do not count', async () => {
    const h = makeHarness();
    for (let i = 0; i < 20; i++) {
      await h.service.send(h.sender, i % 2 ? h.convA : h.convB, `رسالة ${i}`, h.now);
    }
    expect(h.state.messages).toHaveLength(20);
    const err: any = await h.service
      .send(h.sender, h.convB, 'رسالة زائدة', h.now)
      .catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(429);
    expect(err.message).toBe(CHAT_RATE_LIMIT_MESSAGE_AR);
    expect(h.state.messages).toHaveLength(20);
    // One minute later the window has moved: sending works again.
    const later = new Date(h.now.getTime() + 61 * 1000);
    await h.service.send(h.sender, h.convA, 'بعد دقيقة', later);
    expect(h.state.messages).toHaveLength(21);
  });

  it('two concurrent sends at the cap edge: exactly one succeeds', async () => {
    const h = makeHarness();
    for (let i = 0; i < 19; i++) {
      await h.service.send(h.sender, h.convA, `رسالة ${i}`, h.now);
    }
    const results = await Promise.allSettled([
      h.service.send(h.sender, h.convA, 'واحدة', h.now),
      h.service.send(h.sender, h.convB, 'ثانية', h.now),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(h.state.messages).toHaveLength(20);
  });
});
