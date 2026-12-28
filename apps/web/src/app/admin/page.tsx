'use client';
import { useEffect, useState } from 'react';
import {
  bookingStatusLabel,
  disputeDecisionLabel,
  listingStatusLabel,
  type DisputeDecision,
  type OpenDispute,
  type OpenReport,
  type PendingListing,
  type ResolveDisputeResponse,
  type ResolveReportResponse,
} from './admin.domain';

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';

export default function AdminPage() {
  const [items, setItems] = useState<PendingListing[]>([]);
  const [reports, setReports] = useState<OpenReport[]>([]);
  const [disputes, setDisputes] = useState<OpenDispute[]>([]);
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadAll(t: string) {
    if (!t.trim()) return;
    setLoading(true);
    setError('');
    try {
      const headers = { Authorization: `Bearer ${t}` };
      const [listingsRes, reportsRes, disputesRes] = await Promise.all([
        fetch(`${API}/admin/listings/pending`, { headers }),
        fetch(`${API}/admin/reports/open`, { headers }),
        fetch(`${API}/admin/disputes/open`, { headers }),
      ]);
      if (!listingsRes.ok) {
        setError(`خطأ تحميل الإعلانات (${listingsRes.status})`);
        return;
      }
      if (!reportsRes.ok) {
        setError(`خطأ تحميل البلاغات (${reportsRes.status})`);
        return;
      }
      if (!disputesRes.ok) {
        setError(`خطأ تحميل النزاعات (${disputesRes.status})`);
        return;
      }
      setItems(await listingsRes.json());
      setReports(await reportsRes.json());
      setDisputes(await disputesRes.json());
    } catch {
      setError('تعذر الاتصال بالخادم');
    } finally {
      setLoading(false);
    }
  }

  async function actListing(id: string, status: string) {
    setError('');
    const r = await fetch(`${API}/admin/listings/${id}/status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ status }),
    });
    if (!r.ok) {
      setError(`تعذر تحديث الإعلان (${r.status})`);
      return;
    }
    await loadAll(token);
  }

  async function resolveReport(id: string, decision: 'confirm' | 'dismiss') {
    setError('');
    setNotice('');
    const r = await fetch(`${API}/admin/reports/${id}/resolve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ decision }),
    });
    if (!r.ok) {
      setError(`تعذر معالجة البلاغ (${r.status})`);
      return;
    }
    const result: ResolveReportResponse = await r.json();
    const suspendedText = result.autoSuspended
      ? ' — تم إيقاف الإعلان تلقائيًا'
      : '';
    setNotice(
      `تمت معالجة البلاغ (${result.status}) — البلاغات المؤكدة على الإعلان: ${result.confirmedReportsCount} — حالة الإعلان: ${listingStatusLabel(result.listingStatus)}${suspendedText}`,
    );
    await loadAll(token);
  }

  async function resolveDispute(bookingId: string, decision: DisputeDecision) {
    setError('');
    setNotice('');
    const r = await fetch(`${API}/admin/disputes/${bookingId}/resolve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ decision }),
    });
    if (!r.ok) {
      setError(`تعذر حسم النزاع (${r.status})`);
      return;
    }
    const result: ResolveDisputeResponse = await r.json();
    setNotice(
      `تم حسم النزاع (${disputeDecisionLabel(result.decision)}) — الحالة: ${bookingStatusLabel(result.status)} — المسترد للزبون: ${result.refundAmount} ${result.currency} — المحرر لمقدم الخدمة: ${result.providerReleasedAmount} ${result.currency}`,
    );
    await loadAll(token);
  }

  useEffect(() => {
    const t = localStorage.getItem('adminToken') ?? '';
    setToken(t);
    if (t) loadAll(t);
  }, []);

  return (
    <main dir="rtl" style={{ fontFamily: 'sans-serif', padding: 24, maxWidth: 920 }}>
      <h1>ميدان — لوحة الأدمن</h1>
      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <input
          placeholder="توكن الأدمن"
          value={token}
          style={{ width: 420, padding: 8 }}
          onChange={(e) => {
            setToken(e.target.value);
            localStorage.setItem('adminToken', e.target.value);
          }}
        />
        <button onClick={() => loadAll(token)} style={{ padding: '8px 16px' }}>
          تحديث البيانات
        </button>
      </div>

      {loading && <p>جاري التحميل...</p>}
      {error && <p style={{ color: 'crimson' }}>{error}</p>}
      {notice && (
        <p style={{ background: '#eef7ee', padding: 10, border: '1px solid #8bc34a' }}>
          {notice}
        </p>
      )}

      <section style={{ marginTop: 24 }}>
        <h2>النزاعات المفتوحة ({disputes.length})</h2>
        {!loading && disputes.length === 0 && !error && (
          <p>لا توجد نزاعات مفتوحة حاليًا.</p>
        )}
        {disputes.map((d) => (
          <div
            key={d.bookingId}
            style={{ border: '1px solid #ddd', padding: 12, marginTop: 8 }}
          >
            <div>
              <b>{d.listingTitle}</b> — المبلغ المحجوز:{' '}
              <b>
                {d.escrowAmount} {d.currency}
              </b>{' '}
              — الحالة: {bookingStatusLabel(d.status)}
            </div>
            <div style={{ marginTop: 4 }}>
              الزبون: {d.customer?.fullName ?? d.customer?.phone ?? 'غير معروف'} |
              مقدم الخدمة:{' '}
              {d.provider?.fullName ?? d.provider?.phone ?? 'غير معروف'}
            </div>
            <div style={{ marginTop: 4 }}>السبب: {d.reason || 'بدون تفاصيل'}</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button
                onClick={() => resolveDispute(d.bookingId, 'refund_customer')}
                style={{ minHeight: 40, padding: '6px 14px' }}
              >
                {disputeDecisionLabel('refund_customer')}
              </button>
              <button
                onClick={() => resolveDispute(d.bookingId, 'release_provider')}
                style={{ minHeight: 40, padding: '6px 14px' }}
              >
                {disputeDecisionLabel('release_provider')}
              </button>
            </div>
          </div>
        ))}
      </section>

      <section style={{ marginTop: 32 }}>
        <h2>البلاغات المفتوحة ({reports.length})</h2>
        {!loading && reports.length === 0 && !error && (
          <p>لا توجد بلاغات مفتوحة حاليًا.</p>
        )}
        {reports.map((rep) => (
          <div
            key={rep.id}
            style={{ border: '1px solid #ddd', padding: 12, marginTop: 8 }}
          >
            <div>
              <b>{rep.listing?.title ?? 'بلاغ على مستخدم'}</b> — حالة الإعلان:{' '}
              {listingStatusLabel(rep.listing?.status)} — البلاغات المؤكدة:{' '}
              <b>{rep.confirmedReportsCount}</b>
            </div>
            <div style={{ marginTop: 4 }}>
              المُبلِّغ: {rep.reporter?.fullName ?? rep.reporter?.phone ?? 'غير معروف'} — السبب:{' '}
              {rep.reason}
              {rep.details ? ` (${rep.details})` : ''}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button
                onClick={() => resolveReport(rep.id, 'confirm')}
                style={{ minHeight: 40, padding: '6px 14px' }}
              >
                تأكيد البلاغ
              </button>
              <button
                onClick={() => resolveReport(rep.id, 'dismiss')}
                style={{ minHeight: 40, padding: '6px 14px' }}
              >
                رفض البلاغ
              </button>
            </div>
          </div>
        ))}
      </section>

      <section style={{ marginTop: 32 }}>
        <h2>الإعلانات المعلقة ({items.length})</h2>
        {!loading && items.length === 0 && !error && (
          <p>ما في إعلانات معلقة.</p>
        )}
        {items.map((l) => (
          <div
            key={l.id}
            style={{ border: '1px solid #ddd', padding: 12, marginTop: 8 }}
          >
            <b>{l.title}</b> — {l.section} — {l.price} د.أ —{' '}
            {listingStatusLabel(l.status)}
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button onClick={() => actListing(l.id, 'active')}>اعتماد</button>
              <button onClick={() => actListing(l.id, 'rejected')}>رفض</button>
              <button onClick={() => actListing(l.id, 'suspended')}>إيقاف</button>
            </div>
          </div>
        ))}
      </section>
    </main>
  );
}
