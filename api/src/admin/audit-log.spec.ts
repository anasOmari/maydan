import { describe, expect, it } from 'vitest';
import { AdminService } from './admin.service.js';
import { auditLogPage, auditLogWhere } from './audit-log.policy.js';

/** T74: audit trail readable by admins only, filtered, page-capped. */
function makeHarness(isAdmin: boolean) {
  const calls: Array<Record<string, any>> = [];
  const prisma: any = {
    userRole: {
      findFirst: async () => (isAdmin ? { id: 'role-1' } : null),
    },
    adminAuditLog: {
      findMany: async (args: any) => {
        calls.push(args);
        return [{ id: 'log-1', ...args.where }];
      },
      count: async ({ where }: any) => {
        calls.push({ countWhere: where });
        return 7;
      },
    },
  };
  return { calls, service: new AdminService(prisma) };
}

describe('T74 admin audit log read', () => {
  it('non-admin is refused before any audit read', async () => {
    const { calls, service } = makeHarness(false);
    await expect(service.auditLogs('user-1')).rejects.toThrow('Admin only');
    expect(calls).toHaveLength(0);
  });

  it('admin gets newest-first page with filters and total', async () => {
    const { calls, service } = makeHarness(true);
    const result = await service.auditLogs('admin-1', {
      entity: ' listing ',
      action: 'listing.ban',
      limit: '500',
      offset: '-3',
    });
    expect(result.total).toBe(7);
    expect(result.limit).toBe(100);
    expect(result.offset).toBe(0);
    expect(calls[0].where).toEqual({ entity: 'listing', action: 'listing.ban' });
    expect(calls[0].orderBy).toEqual({ createdAt: 'desc' });
    expect(calls[0].take).toBe(100);
  });

  it('policy: empty filters dropped, page bounds clamped', () => {
    expect(auditLogWhere({ entity: '  ', adminId: 'a-1' })).toEqual({
      adminId: 'a-1',
    });
    expect(auditLogPage({})).toEqual({ limit: 50, offset: 0 });
    expect(auditLogPage({ limit: 'abc', offset: 'x' })).toEqual({
      limit: 50,
      offset: 0,
    });
    expect(auditLogPage({ limit: 0, offset: 2.9 })).toEqual({
      limit: 1,
      offset: 2,
    });
  });
});
