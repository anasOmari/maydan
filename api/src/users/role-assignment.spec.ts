import { ForbiddenException, HttpException } from '@nestjs/common';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  parseSelfRoleCode,
  ROLE_INVALID_MESSAGE_AR,
  ROLE_UNAVAILABLE_MESSAGE_AR,
  ROLE_USER_NOT_FOUND_MESSAGE_AR,
} from './role-assignment.policy.js';
import { UsersService } from './users.service.js';

/**
 * T58 role-assignment guard. In-memory Prisma mock; $transaction
 * serialized to simulate the user-row lock.
 */
function makeHarness() {
  const user = '11111111-1111-1111-1111-111111111111';
  const banned = '33333333-3333-3333-3333-333333333333';
  const users = new Map<string, any>([
    [
      user,
      {
        id: user,
        phone: '+962700000001',
        fullName: 'مستخدم',
        isActive: true,
        deletedAt: null,
      },
    ],
    [
      banned,
      {
        id: banned,
        phone: '+962700000003',
        fullName: 'محظور',
        isActive: false,
        deletedAt: null,
      },
    ],
  ]);
  const roles = new Map<string, any>(
    ['customer', 'tourism_office', 'delegate', 'merchant', 'farm_owner'].map(
      (code, i) => [code, { id: `role-${i}`, code }],
    ),
  );
  const state = { userRoles: [] as Array<Record<string, any>> };
  let chain: Promise<unknown> = Promise.resolve();

  const prisma: any = {
    user: {
      findUnique: async ({ where, include }: any) => {
        const row = users.get(where.id);
        if (!row) return null;
        if (!include) return row;
        return {
          ...row,
          roles: state.userRoles
            .filter((ur) => ur.userId === row.id)
            .map((ur) => ({
              role: [...roles.values()].find((r) => r.id === ur.roleId),
            })),
        };
      },
    },
    role: {
      findUnique: async ({ where }: any) => roles.get(where.code) ?? null,
    },
    userRole: {
      upsert: async ({ where, create }: any) => {
        const key = where.userId_roleId;
        const existing = state.userRoles.find(
          (ur) => ur.userId === key.userId && ur.roleId === key.roleId,
        );
        if (existing) return existing;
        state.userRoles.push(create);
        return create;
      },
    },
    $queryRaw: async () => [],
    $transaction: (fn: any) => {
      const run = chain.then(() => fn(prisma));
      chain = run.catch(() => undefined);
      return run;
    },
  };
  return {
    user,
    banned,
    roles,
    state,
    service: new UsersService(prisma as PrismaService),
  };
}

describe('Role assignment guard (T58)', () => {
  it('policy: whitelist only, admin never self-assignable', () => {
    expect(parseSelfRoleCode('merchant')).toBe('merchant');
    expect(parseSelfRoleCode(' delegate ')).toBe('delegate');
    expect(parseSelfRoleCode('admin')).toBeNull();
    expect(parseSelfRoleCode('superuser')).toBeNull();
    expect(parseSelfRoleCode(null)).toBeNull();
    expect(parseSelfRoleCode(42)).toBeNull();
  });

  it('active user adds a seller role once; repeat idempotent (1 row)', async () => {
    const h = makeHarness();
    const me = await h.service.addRole(h.user, 'merchant');
    expect(me.roles).toEqual(['merchant']);
    expect(me.isActive).toBe(true);
    await h.service.addRole(h.user, 'merchant');
    expect(h.state.userRoles).toHaveLength(1);
  });

  it('admin/invalid role refused Arabic 400, zero rows', async () => {
    const h = makeHarness();
    for (const bad of ['admin', 'ADMIN', 'x', '', null]) {
      const err: any = await h.service.addRole(h.user, bad).catch((e) => e);
      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(400);
      expect(err.message).toBe(ROLE_INVALID_MESSAGE_AR);
    }
    expect(h.state.userRoles).toHaveLength(0);
  });

  it('banned user cannot arm seller roles: 403 Arabic, zero rows', async () => {
    const h = makeHarness();
    for (const code of ['merchant', 'delegate', 'tourism_office']) {
      const err: any = await h.service.addRole(h.banned, code).catch((e) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      expect(err.message).toBe(BANNED_USER_MESSAGE_AR);
    }
    expect(h.state.userRoles).toHaveLength(0);
  });

  it('missing user 404 Arabic; unseeded role 400 Arabic; zero rows', async () => {
    const h = makeHarness();
    const errMissing: any = await h.service
      .addRole('88888888-8888-8888-8888-888888888888', 'merchant')
      .catch((e) => e);
    expect(errMissing.getStatus()).toBe(404);
    expect(errMissing.message).toBe(ROLE_USER_NOT_FOUND_MESSAGE_AR);

    h.roles.delete('farm_owner');
    const errRole: any = await h.service
      .addRole(h.user, 'farm_owner')
      .catch((e) => e);
    expect(errRole.getStatus()).toBe(400);
    expect(errRole.message).toBe(ROLE_UNAVAILABLE_MESSAGE_AR);
    expect(h.state.userRoles).toHaveLength(0);
  });

  it('me: banned profile still readable with isActive=false; missing 404 Arabic', async () => {
    const h = makeHarness();
    const me = await h.service.me(h.banned);
    expect(me.isActive).toBe(false);
    const err: any = await h.service
      .me('88888888-8888-8888-8888-888888888888')
      .catch((e) => e);
    expect(err.getStatus()).toBe(404);
    expect(err.message).toBe(ROLE_USER_NOT_FOUND_MESSAGE_AR);
  });
});
