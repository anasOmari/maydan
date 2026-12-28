/**
 * T74 admin audit-log read policy: audit rows were written by every
 * admin action but no endpoint could read them, so moderation history
 * was invisible. Single source for filter sanitising and page bounds.
 */
export const AUDIT_LOG_DEFAULT_LIMIT = 50;
export const AUDIT_LOG_MAX_LIMIT = 100;

export interface AuditLogQuery {
  entity?: string;
  action?: string;
  adminId?: string;
  limit?: number | string;
  offset?: number | string;
}

function clean(value?: string): string | undefined {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 ? trimmed.slice(0, 128) : undefined;
}

export function auditLogWhere(query: AuditLogQuery) {
  const where: Record<string, string> = {};
  const entity = clean(query.entity);
  const action = clean(query.action);
  const adminId = clean(query.adminId);
  if (entity) where.entity = entity;
  if (action) where.action = action;
  if (adminId) where.adminId = adminId;
  return where;
}

export function auditLogPage(query: AuditLogQuery) {
  const rawLimit = Number(query.limit);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(AUDIT_LOG_MAX_LIMIT, Math.max(1, Math.floor(rawLimit)))
    : AUDIT_LOG_DEFAULT_LIMIT;
  const rawOffset = Number(query.offset);
  const offset = Number.isFinite(rawOffset)
    ? Math.max(0, Math.floor(rawOffset))
    : 0;
  return { limit, offset };
}
