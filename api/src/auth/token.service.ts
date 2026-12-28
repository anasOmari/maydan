import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { createRequire } from 'module';
import { PrismaService } from '../prisma/prisma.service.js';
const jwt = createRequire(import.meta.url)('jsonwebtoken');

@Injectable()
export class TokenService {
    constructor(private prisma: PrismaService) { }

    private secret() {
        const s = process.env.JWT_SECRET;
        if (!s && process.env.NODE_ENV === 'production') {
            throw new Error('JWT_SECRET environment variable is required in production');
        }
        return s || 'dev-only-jwt-fallback';
    }

    async issue(userId: string) {
        const accessToken = jwt.sign({ sub: userId }, this.secret(), {
            expiresIn: '15m',
        });
        const session = await this.prisma.userSession.create({
            data: { userId },
        });
        const refreshToken = randomBytes(32).toString('hex');
        await this.prisma.refreshToken.create({
            data: {
                sessionId: session.id,
                tokenHash: createHash('sha256').update(refreshToken).digest('hex'),
                expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
            },
        });
        return { accessToken, refreshToken };
    }

    verifyAccess(token: string) {
        return jwt.verify(token, this.secret()) as { sub: string };
    }
}