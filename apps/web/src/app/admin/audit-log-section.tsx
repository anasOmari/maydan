'use client';
import { useCallback, useEffect, useState } from 'react';
import {
  auditEntityLabel,
  auditLogPageInfo,
  auditLogQuery,
  type AuditLogFilters,
  type AuditLogPage,
} from './admin.domain';

/**
 * T76 audit-log section. Rendered only for a verified admin token
 * (the parent sets `visible` after an admin-only endpoint succeeds);
 * the API still enforces admin on GET /admin/audit-logs itself.
 * Presentation only: filters/pagination/labels come from domain.
 */
export default function AuditLogSection({
  visible,
  authedFetch,
}: {
  visible: boolean;
  // T80: goes through AdminSession (401 -> single-flight refresh ->
  // retry once); this section never touches raw tokens.
  authedFetch: (path: string) => Promise<Response>;
}) {
  const [filters, setFilters] = useState<AuditLogFilters>({
    entity: '',
    action: '',
    adminId: '',
  });
  const [page, setPage] = useState<AuditLogPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(
    async (nextFilters: AuditLogFilters, offset: number) => {
      setLoading(true);
      setError('');
      try {
        const res = await authedFetch(
          `/admin/audit-logs?${auditLogQuery(nextFilters, offset)}`,
        );
        if (!res.ok) {
          setError(`تعذر تحميل سجل التدقيق (${res.status})`);
          setPage(null);
          return;
        }
        setPage((await res.json()) as AuditLogPage);
      } catch (e) {
        setError(
          e instanceof Error && /[\u0600-\u06FF]/.test(e.message)
            ? e.message
            : 'تعذر الاتصال بالخادم لتحميل سجل التدقيق',
        );
        setPage(null);
      } finally {
        setLoading(false);
      }
    },
    [authedFetch],
  );

  useEffect(() => {
    if (visible) load(filters, 0);
    // Reload from page one when the section becomes visible; filter
    // edits apply only via the search button below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, load]);

  if (!visible) return null;
  const info = page ? auditLogPageInfo(page) : null;

  return (
    <section style={{ marginTop: 32 }}>
      <h2>سجل تدقيق الأدمن{page ? ` (${page.total})` : ''}</h2>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input
          placeholder="الكيان (مثال: listing)"
          value={filters.entity}
          style={{ padding: 6 }}
          onChange={(e) => setFilters({ ...filters, entity: e.target.value })}
        />
        <input
          placeholder="الإجراء (مثال: listing.active)"
          value={filters.action}
          style={{ padding: 6 }}
          onChange={(e) => setFilters({ ...filters, action: e.target.value })}
        />
        <input
          placeholder="معرف الأدمن"
          value={filters.adminId}
          style={{ padding: 6 }}
          onChange={(e) =>
            setFilters({ ...filters, adminId: e.target.value })
          }
        />
        <button
          onClick={() => load(filters, 0)}
          style={{ minHeight: 40, padding: '6px 14px' }}
        >
          بحث
        </button>
      </div>

      {loading && <p>جاري تحميل سجل التدقيق...</p>}
      {error && <p style={{ color: 'crimson' }}>{error}</p>}
      {!loading && !error && page && page.items.length === 0 && (
        <p>لا توجد سجلات تدقيق مطابقة.</p>
      )}
      {page?.items.map((log) => (
        <div
          key={log.id}
          style={{ border: '1px solid #ddd', padding: 12, marginTop: 8 }}
        >
          <div>
            <b>{log.action}</b> — {auditEntityLabel(log.entity)}
            {log.entityId ? (
              <>
                {' '}
                (<span dir="ltr">{log.entityId}</span>)
              </>
            ) : null}
          </div>
          <div style={{ marginTop: 4 }}>
            الأدمن: <span dir="ltr">{log.adminId}</span> — الوقت:{' '}
            {new Date(log.createdAt).toLocaleString('ar-JO')}
          </div>
          {log.details != null && (
            <div dir="ltr" style={{ marginTop: 4, textAlign: 'left' }}>
              {JSON.stringify(log.details)}
            </div>
          )}
        </div>
      ))}

      {info && page && page.total > 0 && (
        <div
          style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12 }}
        >
          <button
            disabled={!info.hasPrev || loading}
            onClick={() => load(filters, info.prevOffset)}
            style={{ minHeight: 40, padding: '6px 14px' }}
          >
            السابق
          </button>
          <span>
            عرض {info.from}–{info.to} من {page.total}
          </span>
          <button
            disabled={!info.hasNext || loading}
            onClick={() => load(filters, info.nextOffset)}
            style={{ minHeight: 40, padding: '6px 14px' }}
          >
            التالي
          </button>
        </div>
      )}
    </section>
  );
}
