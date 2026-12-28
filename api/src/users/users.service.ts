import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

const ALLOWED_ROLES = ['customer', 'tourism_office', 'delegate', 'merchant', 'farm_owner'];

@Injectable()
export class UsersService {
    constructor(private prisma: PrismaService) { }

    async me(userId: string) {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
            include: { roles: { include: { role: true } } },
        });
        if (!user) throw new BadRequestException('User not found');
        return {
            id: user.id,
            phone: user.phone,
            name: user.fullName,
            roles: user.roles.map((r) => r.role.code),
        };
    }

    async addRole(userId: string, code: string) {
        if (!ALLOWED_ROLES.includes(code)) {
            throw new BadRequestException('Role not allowed');
        }
        const role = await this.prisma.role.findUnique({ where: { code } });
        if (!role) throw new BadRequestException('Role not found');
        await this.prisma.userRole.upsert({
            where: { userId_roleId: { userId, roleId: role.id } },
            update: {},
            create: { userId, roleId: role.id },
        });
        return this.me(userId);
    }
}