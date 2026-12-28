import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  parseSelfRoleCode,
  ROLE_INVALID_MESSAGE_AR,
  ROLE_UNAVAILABLE_MESSAGE_AR,
  ROLE_USER_NOT_FOUND_MESSAGE_AR,
} from './role-assignment.policy.js';

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { roles: { include: { role: true } } },
    });
    if (!user || user.deletedAt !== null) {
      throw new NotFoundException(ROLE_USER_NOT_FOUND_MESSAGE_AR);
    }
    return {
      id: user.id,
      phone: user.phone,
      name: user.fullName,
      isActive: user.isActive,
      roles: user.roles.map((r) => r.role.code),
    };
  }

  /**
   * T58 guards: self-service roles only (admin is never assignable
   * here), and only for an existing active account — a banned user
   * gets 403 Arabic and zero rows instead of arming seller/delegate
   * roles while banned. The user row is locked FOR UPDATE so a
   * concurrent ban either commits first and is seen here, or waits.
   * Re-adding a role stays idempotent.
   */
  async addRole(userId: string, codeRaw: unknown) {
    const code = parseSelfRoleCode(codeRaw);
    if (!code) {
      throw new BadRequestException(ROLE_INVALID_MESSAGE_AR);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { isActive: true, deletedAt: true },
      });
      if (!user || user.deletedAt !== null) {
        throw new NotFoundException(ROLE_USER_NOT_FOUND_MESSAGE_AR);
      }
      if (!user.isActive) {
        throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
      }
      const role = await tx.role.findUnique({ where: { code } });
      if (!role) {
        throw new BadRequestException(ROLE_UNAVAILABLE_MESSAGE_AR);
      }
      await tx.userRole.upsert({
        where: { userId_roleId: { userId, roleId: role.id } },
        update: {},
        create: { userId, roleId: role.id },
      });
    });
    return this.me(userId);
  }
}
