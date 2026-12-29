import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import {
  browsePageMeta,
  parseBrowsePagination,
} from '../listings/browse-pagination.policy.js';
import { DELETED_USER_MESSAGE_AR } from '../users/account-deletion.policy.js';
import {
  inboxLastMessage,
  nextLastReadAt,
  unreadMessageWhere,
} from './chat-inbox.policy.js';
import { evaluateContactText } from '../core/contact-leak.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CHAT_CONTACT_LEAK_MESSAGE_AR,
  CHAT_EMPTY_MESSAGE_AR,
  CHAT_LISTING_UNAVAILABLE_MESSAGE_AR,
  CHAT_NOT_MEMBER_MESSAGE_AR,
  CHAT_RATE_LIMIT_MESSAGE_AR,
  CHAT_SELF_MESSAGE_AR,
  CHAT_TOO_LONG_MESSAGE_AR,
  chatWindowStart,
  isAtChatRateLimit,
  MAX_MESSAGE_LENGTH,
  messageLength,
} from './chat-abuse.policy.js';

@Injectable()
export class ChatService {
  constructor(private prisma: PrismaService) {}

  /** T82: banned or deleted accounts are blocked from chat reads. */
  private async assertActiveUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isActive: true, deletedAt: true },
    });
    if (user?.deletedAt) {
      throw new ForbiddenException(DELETED_USER_MESSAGE_AR);
    }
    if (!user || !user.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
  }

  /**
   * T82 inbox: my conversations only, newest activity first
   * (conversations.updated_at), other party + last message + exact
   * unread count per conversation, bounded pagination (limit cap
   * 50 via the shared parser; over-cap is a 400).
   */
  async inbox(userId: string, query: any = {}) {
    await this.assertActiveUser(userId);
    const pagination = parseBrowsePagination(query);
    const where = { members: { some: { userId } } };
    const [total, rows] = await Promise.all([
      this.prisma.conversation.count({ where }),
      this.prisma.conversation.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: pagination.skip,
        take: pagination.limit,
        include: {
          members: {
            include: {
              user: { select: { id: true, fullName: true } },
            },
          },
          listing: { select: { id: true, title: true, status: true } },
          messages: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
      }),
    ]);
    const items = await Promise.all(
      rows.map(async (row: any) => {
        const mine = row.members.find((m: any) => m.userId === userId);
        const others = row.members.filter((m: any) => m.userId !== userId);
        const unreadCount = await this.prisma.message.count({
          where: unreadMessageWhere(row.id, userId, mine?.lastReadAt ?? null),
        });
        return {
          id: row.id,
          listingId: row.listingId,
          bookingId: row.bookingId,
          listing: row.listing ?? null,
          otherParty: others[0]
            ? { id: others[0].userId, name: others[0].user?.fullName ?? null }
            : null,
          participants: row.members.map((m: any) => ({
            id: m.userId,
            name: m.user?.fullName ?? null,
          })),
          lastMessage: inboxLastMessage(row.messages[0], userId),
          unreadCount,
          lastReadAt: mine?.lastReadAt ?? null,
          updatedAt: row.updatedAt,
          createdAt: row.createdAt,
        };
      }),
    );
    return { items, ...browsePageMeta(pagination, total) };
  }

  /**
   * T82: mark my side of a conversation read. Participants only
   * (non-member gets the same Arabic refusal as messages), banned
   * blocked, cursor moves forward only, repeat is idempotent.
   */
  async markRead(userId: string, conversationId: string, now: Date = new Date()) {
    await this.assertActiveUser(userId);
    const member = await this.prisma.conversationMember.findFirst({
      where: { conversationId, userId },
    });
    if (!member) throw new BadRequestException(CHAT_NOT_MEMBER_MESSAGE_AR);
    const lastReadAt = nextLastReadAt(member.lastReadAt ?? null, now);
    if (!member.lastReadAt || member.lastReadAt < lastReadAt) {
      await this.prisma.conversationMember.update({
        where: {
          conversationId_userId: { conversationId, userId },
        },
        data: { lastReadAt },
      });
    }
    const unreadCount = await this.prisma.message.count({
      where: unreadMessageWhere(conversationId, userId, lastReadAt),
    });
    return { conversationId, lastReadAt, unreadCount };
  }

  async start(userId: string, listingId: string) {
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
      include: { seller: { select: { isActive: true } } },
    });
    if (!listing) {
      throw new BadRequestException(CHAT_LISTING_UNAVAILABLE_MESSAGE_AR);
    }
    if (listing.sellerId === userId) {
      throw new BadRequestException(CHAT_SELF_MESSAGE_AR);
    }
    const existing = await this.prisma.conversation.findFirst({
      where: {
        listingId,
        members: { some: { userId } },
      },
      include: { members: true },
    });
    if (existing) return existing;
    // T53: no NEW chats on suspended listings or with banned sellers;
    // an existing conversation stays readable above.
    if (listing.status !== 'active' || !listing.seller?.isActive) {
      throw new BadRequestException(CHAT_LISTING_UNAVAILABLE_MESSAGE_AR);
    }
    const sender = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isActive: true },
    });
    if (sender && !sender.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
    return this.prisma.conversation.create({
      data: {
        listingId,
        members: {
          create: [{ userId }, { userId: listing.sellerId }],
        },
      },
      include: { members: true },
    });
  }

  /**
   * T53 guards: trimmed bounded text, contact-leak block (T42),
   * membership, banned sender refused, per-sender flood cap across
   * all conversations under a per-sender advisory lock.
   */
  async send(
    userId: string,
    conversationId: string,
    text: string,
    now: Date = new Date(),
  ) {
    const body = typeof text === 'string' ? text.trim() : '';
    if (!body) throw new BadRequestException(CHAT_EMPTY_MESSAGE_AR);
    if (messageLength(body) > MAX_MESSAGE_LENGTH) {
      throw new BadRequestException(CHAT_TOO_LONG_MESSAGE_AR);
    }
    if (evaluateContactText(body).flagged) {
      throw new BadRequestException(CHAT_CONTACT_LEAK_MESSAGE_AR);
    }
    const member = await this.prisma.conversationMember.findFirst({
      where: { conversationId, userId },
    });
    if (!member) throw new BadRequestException(CHAT_NOT_MEMBER_MESSAGE_AR);
    const sender = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isActive: true },
    });
    if (!sender || !sender.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'chat:' + userId}))`;
      const sentInWindow = await tx.message.count({
        where: { senderId: userId, createdAt: { gt: chatWindowStart(now) } },
      });
      if (isAtChatRateLimit(sentInWindow)) {
        throw new HttpException(CHAT_RATE_LIMIT_MESSAGE_AR, 429);
      }
      const message = await tx.message.create({
        data: { conversationId, senderId: userId, body },
      });
      // T82: inbox order is last activity.
      await tx.conversation.update({
        where: { id: conversationId },
        data: { updatedAt: now },
      });
      return message;
    });
  }

  async messages(userId: string, conversationId: string) {
    await this.assertActiveUser(userId);
    const member = await this.prisma.conversationMember.findFirst({
      where: { conversationId, userId },
    });
    if (!member) throw new BadRequestException(CHAT_NOT_MEMBER_MESSAGE_AR);
    return this.prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
  }
}
