import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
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
      return tx.message.create({
        data: { conversationId, senderId: userId, body },
      });
    });
  }

  async messages(userId: string, conversationId: string) {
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
