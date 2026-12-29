import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { createRequire } from 'module';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { DELETED_USER_MESSAGE_AR } from '../users/account-deletion.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  hashRefreshToken,
  isRefreshTokenUsable,
  REFRESH_TOKEN_TTL_MS,
  SESSION_INVALID_MESSAGE_AR,
  SESSION_TOKEN_REQUIRED_MESSAGE_AR,
} from './session.policy.js';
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

    private signAccess(userId: string) {
        return jwt.sign({ sub: userId }, this.secret(), { expiresIn: '15m' });
    }

    private async createRefreshToken(client: any, sessionId: string, now: Date) {
        const refreshToken = randomBytes(32).toString('hex');
        await client.refreshToken.create({
            data: {
                sessionId,
                tokenHash: hashRefreshToken(refreshToken),
                expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
            },
        });
        return refreshToken;
    }

    async issue(userId: string) {
        const session = await this.prisma.userSession.create({
            data: { userId },
        });
        const refreshToken = await this.createRefreshToken(
            this.prisma, session.id, new Date(),
        );
        return { accessToken: this.signAccess(userId), refreshToken };
    }

    verifyAccess(token: string) {
        return jwt.verify(token, this.secret()) as { sub: string };
    }

    private requireRawToken(raw: unknown): string {
        if (typeof raw !== 'string' || raw.trim().length === 0) {
            throw new BadRequestException(SESSION_TOKEN_REQUIRED_MESSAGE_AR);
        }
        return raw.trim();
    }

    private async findToken(raw: string) {
        return this.prisma.refreshToken.findUnique({
            where: { tokenHash: hashRefreshToken(raw) },
            include: { session: { include: { user: true } } },
        });
    }

    private async revokeSession(sessionId: string, now: Date) {
        await this.prisma.$transaction(async (tx) => {
            await tx.userSession.updateMany({
                where: { id: sessionId, revokedAt: null },
                data: { revokedAt: now },
            });
            await tx.refreshToken.updateMany({
                where: { sessionId, revokedAt: null },
                data: { revokedAt: now },
            });
        });
    }

    /**
     * T72: rotate a refresh token. The presented token is claimed
     * atomically (updateMany on revokedAt: null) so parallel calls
     * cannot both mint tokens; the replacement stays in the same
     * session. Presenting an already-revoked token is treated as
     * theft/reuse and revokes the whole session. Expired, revoked,
     * revoked-session and banned-user tokens fail before any new
     * token is written.
     */
    async refresh(rawToken: unknown, now: Date = new Date()) {
        const raw = this.requireRawToken(rawToken);
        const row: any = await this.findToken(raw);
        if (row?.revokedAt && !row.session?.revokedAt) {
            await this.revokeSession(row.sessionId, now);
            throw new UnauthorizedException(SESSION_INVALID_MESSAGE_AR);
        }
        if (!isRefreshTokenUsable(row, row?.session, now)) {
            throw new UnauthorizedException(SESSION_INVALID_MESSAGE_AR);
        }
        if (row.session.user?.deletedAt) {
            // T83: deletion already revoked every session; a token
            // presented anyway is refused with the deleted message.
            await this.revokeSession(row.sessionId, now);
            throw new UnauthorizedException(DELETED_USER_MESSAGE_AR);
        }
        if (!row.session.user?.isActive) {
            await this.revokeSession(row.sessionId, now);
            throw new UnauthorizedException(BANNED_USER_MESSAGE_AR);
        }
        const userId = row.session.userId;
        const refreshToken = await this.prisma.$transaction(async (tx) => {
            const claimed = await tx.refreshToken.updateMany({
                where: { id: row.id, revokedAt: null },
                data: { revokedAt: now },
            });
            if (claimed.count !== 1) {
                throw new UnauthorizedException(SESSION_INVALID_MESSAGE_AR);
            }
            return this.createRefreshToken(tx, row.sessionId, now);
        });
        return { userId, accessToken: this.signAccess(userId), refreshToken };
    }

    /**
     * T72: logout revokes the presented token and its whole session.
     * Idempotent and leak-free: unknown or already-revoked tokens get
     * the same success response, so the endpoint cannot probe which
     * tokens exist.
     */
    async logout(rawToken: unknown, now: Date = new Date()) {
        const raw = this.requireRawToken(rawToken);
        const row: any = await this.findToken(raw);
        if (row && !row.session?.revokedAt) {
            await this.revokeSession(row.sessionId, now);
        }
        return { loggedOut: true };
    }
}
