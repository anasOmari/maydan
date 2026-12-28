import { describe, expect, it } from 'vitest';
import { hashRefreshToken } from './session.policy.js';
import { TokenService } from './token.service.js';

/**
 * T72 refresh rotation + logout. In-memory Prisma mock honoring
 * tokenHash lookup with session/user include and conditional
 * updateMany claims. Real PostgreSQL concurrency is only proven on
 * staging/CI with a DB.
 */
function makeHarness() {
  const now = new Date('2027-01-01T12:00:00.000Z');
  const state = {
    sessions: [] as Array<Record<string, any>>,
    tokens: [] as Array<Record<string, any>>,
    user: { id: 'user-1', isActive: true },
  };
  let seq = 0;
  const match = (row: any, where: any) =>
    Object.entries(where).every(([k, v]) => row[k] === v);
  const client: any = {
    userSession: {
      create: async ({ data }: any) => {
        const row = { id: `session-${++seq}`, revokedAt: null, ...data };
        state.sessions.push(row);
        return row;
      },
      updateMany: async ({ where, data }: any) => {
        const hit = state.sessions.filter((r) => match(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      },
    },
    refreshToken: {
      create: async ({ data }: any) => {
        const row = { id: `token-${++seq}`, revokedAt: null, ...data };
        state.tokens.push(row);
        return row;
      },
      findUnique: async ({ where }: any) => {
        const row = state.tokens.find((t) => t.tokenHash === where.tokenHash);
        if (!row) return null;
        const session = state.sessions.find((s) => s.id === row.sessionId);
        return { ...row, session: { ...session, user: state.user } };
      },
      updateMany: async ({ where, data }: any) => {
        const hit = state.tokens.filter((r) => match(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      },
    },
    $transaction: async (fn: any) => fn(client),
  };
  return { now, state, service: new TokenService(client) };
}

describe('T72 session refresh and logout', () => {
  it('rotates: old token revoked, new token same session, access verifies', async () => {
    const { now, state, service } = makeHarness();
    const issued = await service.issue('user-1');
    const rotated = await service.refresh(issued.refreshToken, now);
    expect(rotated.refreshToken).not.toBe(issued.refreshToken);
    expect(rotated.userId).toBe('user-1');
    expect(service.verifyAccess(rotated.accessToken).sub).toBe('user-1');
    expect(state.tokens).toHaveLength(2);
    expect(state.tokens[0].revokedAt).toEqual(now);
    expect(state.tokens[1].revokedAt).toBeNull();
    expect(state.tokens[1].sessionId).toBe(state.tokens[0].sessionId);
    expect(state.tokens[1].tokenHash).toBe(hashRefreshToken(rotated.refreshToken));
  });

  it('reuse of a rotated token revokes the whole session', async () => {
    const { now, state, service } = makeHarness();
    const issued = await service.issue('user-1');
    const rotated = await service.refresh(issued.refreshToken, now);
    await expect(service.refresh(issued.refreshToken, now)).rejects.toThrow();
    expect(state.sessions[0].revokedAt).toEqual(now);
    await expect(service.refresh(rotated.refreshToken, now)).rejects.toThrow();
  });

  it('expired and unknown tokens fail without writing a new token', async () => {
    const { now, state, service } = makeHarness();
    const issued = await service.issue('user-1');
    state.tokens[0].expiresAt = new Date(now.getTime() - 1000);
    await expect(service.refresh(issued.refreshToken, now)).rejects.toThrow();
    await expect(service.refresh('deadbeef'.repeat(8), now)).rejects.toThrow();
    expect(state.tokens).toHaveLength(1);
  });

  it('banned user refresh fails and revokes the session', async () => {
    const { now, state, service } = makeHarness();
    const issued = await service.issue('user-1');
    state.user.isActive = false;
    await expect(service.refresh(issued.refreshToken, now)).rejects.toThrow();
    expect(state.sessions[0].revokedAt).toEqual(now);
    expect(state.tokens).toHaveLength(1);
  });

  it('logout revokes token and session, idempotent and leak-free', async () => {
    const { now, state, service } = makeHarness();
    const issued = await service.issue('user-1');
    await expect(service.logout(issued.refreshToken, now)).resolves.toEqual({
      loggedOut: true,
    });
    expect(state.sessions[0].revokedAt).toEqual(now);
    expect(state.tokens[0].revokedAt).toEqual(now);
    await expect(service.logout(issued.refreshToken, now)).resolves.toEqual({
      loggedOut: true,
    });
    await expect(service.logout('unknown-token', now)).resolves.toEqual({
      loggedOut: true,
    });
    await expect(service.refresh(issued.refreshToken, now)).rejects.toThrow();
  });

  it('missing token is an Arabic 400', async () => {
    const { service } = makeHarness();
    await expect(service.refresh(undefined)).rejects.toThrow('رمز الجلسة مطلوب');
    await expect(service.logout('')).rejects.toThrow('رمز الجلسة مطلوب');
  });
});
