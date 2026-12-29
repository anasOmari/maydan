import { describe, expect, it } from 'vitest';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DELETED_USER_MESSAGE_AR } from './account-deletion.policy.js';
import {
  FULL_NAME_CONTACT_MESSAGE_AR,
  FULL_NAME_INVALID_MESSAGE_AR,
  parseFullName,
} from './profile-update.policy.js';
import { UsersService } from './users.service.js';

/**
 * T85 PATCH /users/me fullName. In-memory Prisma mock; me()
 * reads roles, updateMe locks the user row (mocked $queryRaw).
 */
function makeHarness() {
  const me = '11111111-1111-1111-1111-111111111111';
  const banned = '22222222-2222-2222-2222-222222222222';
  const deleted = '33333333-3333-3333-3333-333333333333';
  const users = new Map<string, any>([
    [
      me,
      {
        id: me,
        phone: '+962791111111',
        fullName: 'الاسم القديم',
        isActive: true,
        deletedAt: null,
        roles: [{ role: { code: 'customer' } }],
      },
    ],
    [
      banned,
      {
        id: banned,
        phone: '+962792222222',
        fullName: 'محظور',
        isActive: false,
        deletedAt: null,
        roles: [],
      },
    ],
    [
      deleted,
      {
        id: deleted,
        phone: '+962793333333',
        fullName: 'محذوف',
        isActive: false,
        deletedAt: new Date('2027-01-01T00:00:00.000Z'),
        roles: [],
      },
    ],
  ]);
  const prisma: any = {
    $queryRaw: async () => [],
    $transaction: async (cb: any) => cb(prisma),
    user: {
      findUnique: async ({ where }: any) => users.get(where.id) ?? null,
      update: async ({ where, data }: any) => {
        Object.assign(users.get(where.id), data);
        return users.get(where.id);
      },
    },
  };
  const svc = new UsersService(prisma as PrismaService);
  return { svc, users, me, banned, deleted };
}

describe('T85 profile update', () => {
  it('trims/collapses whitespace, stores, and returns the updated me', async () => {
    const h = makeHarness();
    const updated = await h.svc.updateMe(h.me, {
      fullName: '  أنس   العمري  ',
    });
    expect(updated.name).toBe('أنس العمري');
    expect(updated.fullName).toBe('أنس العمري');
    expect(updated.phone).toBe('+962791111111');
    expect(updated.roles).toEqual(['customer']);
    expect(h.users.get(h.me).fullName).toBe('أنس العمري');
  });

  it('accepts the 2 and 80 char boundaries, rejects 1 and 81', async () => {
    const h = makeHarness();
    expect((await h.svc.updateMe(h.me, { fullName: 'أب' })).fullName).toBe('أب');
    const eighty = 'أ'.repeat(80);
    expect((await h.svc.updateMe(h.me, { fullName: eighty })).fullName).toBe(eighty);
    for (const fullName of ['أ', 'أ'.repeat(81), '   ', '']) {
      await expect(h.svc.updateMe(h.me, { fullName })).rejects.toMatchObject({
        status: 400,
        message: FULL_NAME_INVALID_MESSAGE_AR,
      });
    }
    // Rejections stored nothing: the 80-char name is still there.
    expect(h.users.get(h.me).fullName).toBe(eighty);
  });

  it('rejects non-string/missing fullName with Arabic 400', async () => {
    const h = makeHarness();
    for (const body of [{}, { fullName: 42 }, { fullName: null }, null, 'أنس']) {
      await expect(h.svc.updateMe(h.me, body)).rejects.toMatchObject({
        status: 400,
        message: FULL_NAME_INVALID_MESSAGE_AR,
      });
    }
    expect(parseFullName({ fullName: ' أنس ' })).toEqual({
      ok: true,
      fullName: 'أنس',
    });
  });

  it('contact-leak names are rejected Arabic 400 and never stored', async () => {
    const h = makeHarness();
    for (const fullName of [
      'أنس 0791234567',
      'واتساب +962791234567',
      'anas@example.com',
      'www.example.com',
    ]) {
      await expect(h.svc.updateMe(h.me, { fullName })).rejects.toMatchObject({
        status: 400,
        message: FULL_NAME_CONTACT_MESSAGE_AR,
      });
    }
    expect(h.users.get(h.me).fullName).toBe('الاسم القديم');
  });

  it('banned 403 Arabic, deleted 403 deleted message, nothing stored', async () => {
    const h = makeHarness();
    await expect(
      h.svc.updateMe(h.banned, { fullName: 'اسم جديد' }),
    ).rejects.toMatchObject({ status: 403, message: BANNED_USER_MESSAGE_AR });
    await expect(
      h.svc.updateMe(h.deleted, { fullName: 'اسم جديد' }),
    ).rejects.toMatchObject({ status: 403, message: DELETED_USER_MESSAGE_AR });
    expect(h.users.get(h.banned).fullName).toBe('محظور');
    expect(h.users.get(h.deleted).fullName).toBe('محذوف');
  });
});
