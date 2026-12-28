import { BadRequestException, Injectable } from '@nestjs/common';
import { createHash, randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { TokenService } from './token.service.js';

@Injectable()
export class AuthService {
    constructor(
        private prisma: PrismaService,
        private tokens: TokenService,
    ) { }

    private hash(code: string) {
        return createHash('sha256').update(code).digest('hex');
    }

    async requestOtp(phone: string) {
        const code = String(randomInt(100000, 1000000));
        await this.prisma.otpCode.create({
            data: {
                phone,
                codeHash: this.hash(code),
                purpose: 'login',
                expiresAt: new Date(Date.now() + 5 * 60 * 1000),
            },
        });
        console.log(`OTP for ${phone}: ${code}`);
        return { sent: true };
    }

    async verifyOtp(phone: string, code: string) {
        const otp = await this.prisma.otpCode.findFirst({
            where: { phone, purpose: 'login', consumedAt: null },
            orderBy: { createdAt: 'desc' },
        });
        if (!otp || otp.expiresAt < new Date()) {
            throw new BadRequestException('Code expired');
        }
        if (otp.attempts >= 5) throw new BadRequestException('Too many attempts');
        if (otp.codeHash !== this.hash(code)) {
            await this.prisma.otpCode.update({
                where: { id: otp.id },
                data: { attempts: { increment: 1 } },
            });
            throw new BadRequestException('Wrong code');
        }
        await this.prisma.otpCode.update({
            where: { id: otp.id },
            data: { consumedAt: new Date() },
        });
        const user = await this.prisma.user.upsert({
            where: { phone },
            update: {},
            create: { phone },
        });
        const issued = await this.tokens.issue(user.id);
        return { userId: user.id, phone: user.phone, ...issued };
    }
}