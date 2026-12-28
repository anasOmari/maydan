import { BadRequestException, Injectable } from '@nestjs/common';
import { evaluateContactText } from '../core/contact-leak.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class ChatService {
  constructor(private prisma: PrismaService) {}

  async start(userId: string, listingId: string) {
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
    });
    if (!listing) throw new BadRequestException('Listing not found');
    if (listing.sellerId === userId) {
      throw new BadRequestException('Cannot chat with yourself');
    }
    const existing = await this.prisma.conversation.findFirst({
      where: {
        listingId,
        members: { some: { userId } },
      },
      include: { members: true },
    });
    if (existing) return existing;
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

  async send(userId: string, conversationId: string, text: string) {
    const member = await this.prisma.conversationMember.findFirst({
      where: { conversationId, userId },
    });
    if (!member) throw new BadRequestException('Not a member');
    if (evaluateContactText(text).flagged) {
      throw new BadRequestException('Phone numbers and links are blocked');
    }
    return this.prisma.message.create({
      data: { conversationId, senderId: userId, body: text },
    });
  }

  async messages(userId: string, conversationId: string) {
    const member = await this.prisma.conversationMember.findFirst({
      where: { conversationId, userId },
    });
    if (!member) throw new BadRequestException('Not a member');
    return this.prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
  }
}
