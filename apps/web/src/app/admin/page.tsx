'use client';
import { useEffect, useState } from 'react';
import {
  bookingStatusLabel,
  contactLeakTypeLabel,
  duplicateReasonLabel,
  disputeDecisionLabel,
  listingStatusLabel,
  userBanStatusLabel,
  type ContactLeakListing,
  type DisputeDecision,
  type DuplicateListing,
  type ResolveContactLeakResponse,
  type ResolveDuplicateResponse,
  type FlaggedUser,
  type OpenDispute,
  type OpenReport,
  type PendingListing,
  type ResolveDisputeResponse,
  type ResolveReportResponse,
  type ResolveSuspiciousPriceResponse,
  type ResolveStolenPhotoResponse,
  type StolenPhotoListing,
  type SuspiciousPriceListing,
  type UserBanResponse,
} from './admin.domain';
import AuditLogSection from './audit-log-section';

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';

export default function AdminPage() {
  const [items, setItems] = useState<PendingListing[]>([]);
  const [reports, setReports] = useState<OpenReport[]>([]);
  const [disputes, setDisputes] = useState<OpenDispute[]>([]);
  const [users, setUsers] = useState<FlaggedUser[]>([]);
  const [suspicious, setSuspicious] = useState<SuspiciousPriceListing[]>([]);
  const [duplicates, setDuplicates] = useState<DuplicateListing[]>([]);
  const [contactLeaks, setContactLeaks] = useState<ContactLeakListing[]>([]);
  const [stolenPhotos, setStolenPhotos] = useState<StolenPhotoListing[]>([]);
  const [banReasons, setBanReasons] = useState<Record<string, string>>({});
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // T76: audit section visible only after an admin-only endpoint
  // succeeds with this token (API enforces admin regardless).
  const [isAdmin, setIsAdmin] = useState(false);

  async function loadAll(t: string) {
    if (!t.trim()) return;
    setLoading(true);
    setError('');
    try {
      const headers = { Authorization: `Bearer ${t}` };
      const [listingsRes, reportsRes, disputesRes, usersRes, suspiciousRes, duplicatesRes, contactLeaksRes, stolenPhotosRes] =
        await Promise.all([
          fetch(`${API}/admin/listings/pending`, { headers }),
          fetch(`${API}/admin/reports/open`, { headers }),
          fetch(`${API}/admin/disputes/open`, { headers }),
          fetch(`${API}/admin/users/flagged`, { headers }),
          fetch(`${API}/admin/listings/suspicious-price`, { headers }),
          fetch(`${API}/admin/listings/duplicates`, { headers }),
          fetch(`${API}/admin/listings/contact-leaks`, { headers }),
          fetch(`${API}/admin/listings/stolen-photos`, { headers }),
        ]);
      if (!listingsRes.ok) {
        setIsAdmin(false);
        setError(`خطأ تحميل الإعلانات (${listingsRes.status})`);
        return;
      }
      setIsAdmin(true);
      if (!reportsRes.ok) {
        setError(`خطأ تحميل البلاغات (${reportsRes.status})`);
        return;
      }
      if (!disputesRes.ok) {
        setError(`خطأ تحميل النزاعات (${disputesRes.status})`);
        return;
      }
      if (!usersRes.ok) {
        setError(`خطأ تحميل المستخدمين (${usersRes.status})`);
        return;
      }
      if (!suspiciousRes.ok) {
        setError(`خطأ تحميل الأسعار المشبوهة (${suspiciousRes.status})`);
        return;
      }
      setItems(await listingsRes.json());
      setReports(await reportsRes.json());
      setDisputes(await disputesRes.json());
      setUsers(await usersRes.json());
      if (!duplicatesRes.ok) {
        setError(`خطأ تحميل الإعلانات المكررة (${duplicatesRes.status})`);
        return;
      }
      if (!contactLeaksRes.ok) {
        setError(`خطأ تحميل تسريبات التواصل (${contactLeaksRes.status})`);
        return;
      }
      if (!stolenPhotosRes.ok) {
        setError(`خطأ تحميل الصور المسروقة (${stolenPhotosRes.status})`);
        return;
      }
      setSuspicious(await suspiciousRes.json());
      setDuplicates(await duplicatesRes.json());
      setContactLeaks(await contactLeaksRes.json());
      setStolenPhotos(await stolenPhotosRes.json());
    } catch {
      setIsAdmin(false);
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

  async function toggleUserBan(userId: string, action: 'ban' | 'reinstate') {
    setError('');
    setNotice('');
    const reason = (banReasons[userId] ?? '').trim();
    const r = await fetch(`${API}/admin/users/${userId}/${action}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(
        action === 'ban'
          ? { reason: reason || 'مخالفة متكررة لسياسات المنصة' }
          : { reason: reason || 'إعادة تفعيل من الأدمن' },
      ),
    });
    if (!r.ok) {
      setError(`تعذر تنفيذ الإجراء على المستخدم (${r.status})`);
      return;
    }
    const result: UserBanResponse = await r.json();
    setNotice(
      `تم تحديث حالة المستخدم — الحالة الحالية: ${userBanStatusLabel(result.banStatus)} — السبب: ${result.reason}`,
    );
    await loadAll(token);
  }

  async function resolveSuspicious(
    listingId: string,
    decision: 'approve' | 'reject',
  ) {
    setError('');
    setNotice('');
    const r = await fetch(
      `${API}/admin/listings/${listingId}/suspicious-price/resolve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ decision }),
      },
    );
    if (!r.ok) {
      setError(`تعذر حسم مراجعة السعر (${r.status})`);
      return;
    }
    const result: ResolveSuspiciousPriceResponse = await r.json();
    setNotice(
      `تم حسم السعر المشبوه (${result.decision}) — الحالة: ${listingStatusLabel(result.status)} — السعر: ${result.price} — الوسيط: ${result.median ?? '-'} — النسبة: ${result.ratio ?? '-'}`,
    );
    await loadAll(token);
  }

  async function resolveDuplicate(
    listingId: string,
    decision: 'approve' | 'reject',
  ) {
    setError('');
    setNotice('');
    const r = await fetch(
      `${API}/admin/listings/${listingId}/duplicate/resolve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ decision }),
      },
    );
    if (!r.ok) {
      setError(`تعذر حسم مراجعة التكرار (${r.status})`);
      return;
    }
    const result: ResolveDuplicateResponse = await r.json();
    setNotice(
      `تم حسم الإعلان المكرر (${result.decision}) — الحالة: ${listingStatusLabel(result.status)} — سبب التطابق: ${duplicateReasonLabel(result.matchReason)}`,
    );
    await loadAll(token);
  }

  async function resolveContactLeak(
    listingId: string,
    decision: 'approve' | 'reject',
  ) {
    setError('');
    setNotice('');
    const r = await fetch(
      `${API}/admin/listings/${listingId}/contact-leak/resolve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ decision }),
      },
    );
    if (!r.ok) {
      setError(`تعذر حسم مراجعة تسريب التواصل (${r.status})`);
      return;
    }
    const result: ResolveContactLeakResponse = await r.json();
    setNotice(
      `تم حسم تسريب التواصل (${result.decision}) — الحالة: ${listingStatusLabel(result.status)} — النوع: ${contactLeakTypeLabel(result.contactLeakType)}`,
    );
    await loadAll(token);
  }

  async function resolveStolenPhoto(
    listingId: string,
    decision: 'approve' | 'reject',
  ) {
    setError('');
    setNotice('');
    const r = await fetch(
      `${API}/admin/listings/${listingId}/stolen-photo/resolve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ decision }),
      },
    );
    if (!r.ok) {
      setError(`تعذر حسم مراجعة الصورة المسروقة (${r.status})`);
      return;
    }
    const result: ResolveStolenPhotoResponse = await r.json();
    setNotice(
      `تم حسم الصورة المسروقة (${result.decision}) — الحالة: ${listingStatusLabel(result.status)} — صور مطابقة: ${result.flaggedCount}`,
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
        <h2>طابور الأسعار المشبوهة ({suspicious.length})</h2>
        {!loading && suspicious.length === 0 && !error && (
          <p>لا توجد إعلانات موقوفة بسبب سعر مشبوه حاليًا.</p>
        )}
        {suspicious.map((s) => (
          <div
            key={s.id}
            style={{ border: '1px solid #ddd', padding: 12, marginTop: 8 }}
          >
            <div>
              <b>{s.title}</b> ({s.section}) — السعر القديم:{' '}
              <b>{s.oldPrice ?? '-'}</b> — السعر الجديد:{' '}
              <b>
                {s.newPrice} {s.currency}
              </b>{' '}
              — وسيط القسم: <b>{s.median ?? '-'}</b> — النسبة:{' '}
              <b>{s.ratio ?? '-'}</b> — الحالة: {listingStatusLabel(s.status)}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button
                onClick={() => resolveSuspicious(s.id, 'approve')}
                style={{ minHeight: 40, padding: '6px 14px' }}
              >
                اعتماد الإعلان
              </button>
              <button
                onClick={() => resolveSuspicious(s.id, 'reject')}
                style={{ minHeight: 40, padding: '6px 14px' }}
              >
                رفض الإعلان
              </button>
            </div>
          </div>
        ))}
      </section>

      <section style={{ marginTop: 32 }}>
        <h2>طابور الإعلانات المكررة ({duplicates.length})</h2>
        {!loading && duplicates.length === 0 && !error && (
          <p>لا توجد إعلانات موقوفة بسبب التكرار حاليًا.</p>
        )}
        {duplicates.map((d) => (
          <div
            key={d.id}
            style={{ border: '1px solid #ddd', padding: 12, marginTop: 8 }}
          >
            <div>
              <b>{d.title}</b> ({d.section}) — {d.price} {d.currency} — سبب
              التطابق: <b>{duplicateReasonLabel(d.matchReason)}</b> — الحالة:{' '}
              {listingStatusLabel(d.status)}
            </div>
            {d.original && (
              <div style={{ marginTop: 6 }}>
                الإعلان الأصلي: <b>{d.original.title}</b> — {d.original.price}{' '}
                {d.currency} — الحالة: {listingStatusLabel(d.original.status)}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button
                onClick={() => resolveDuplicate(d.id, 'approve')}
                style={{ minHeight: 40, padding: '6px 14px' }}
              >
                اعتماد الإعلان
              </button>
              <button
                onClick={() => resolveDuplicate(d.id, 'reject')}
                style={{ minHeight: 40, padding: '6px 14px' }}
              >
                رفض الإعلان
              </button>
            </div>
          </div>
        ))}
      </section>

      <section style={{ marginTop: 32 }}>
        <h2>طابور تسريب التواصل خارج المنصة ({contactLeaks.length})</h2>
        {!loading && contactLeaks.length === 0 && !error && (
          <p>لا توجد إعلانات موقوفة بسبب تسريب تواصل حاليًا.</p>
        )}
        {contactLeaks.map((c) => (
          <div
            key={c.id}
            style={{ border: '1px solid #ddd', padding: 12, marginTop: 8 }}
          >
            <div>
              <b>{c.title}</b> ({c.section}) — {c.price} {c.currency} — نوع
              التسريب: <b>{contactLeakTypeLabel(c.contactLeakType)}</b> —
              المقتطف: <b dir="auto">{c.contactLeakSnippet ?? '-'}</b> —
              الحالة: {listingStatusLabel(c.status)}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button
                onClick={() => resolveContactLeak(c.id, 'approve')}
                style={{ minHeight: 40, padding: '6px 14px' }}
              >
                اعتماد الإعلان
              </button>
              <button
                onClick={() => resolveContactLeak(c.id, 'reject')}
                style={{ minHeight: 40, padding: '6px 14px' }}
              >
                رفض الإعلان
              </button>
            </div>
          </div>
        ))}
      </section>

      <section style={{ marginTop: 32 }}>
        <h2>طابور الصور المسروقة أو المعاد استخدامها ({stolenPhotos.length})</h2>
        {!loading && stolenPhotos.length === 0 && !error && (
          <p>لا توجد إعلانات موقوفة بسبب صور مطابقة لإعلانات بائعين آخرين حاليًا.</p>
        )}
        {stolenPhotos.map((c) => (
          <div
            key={c.id}
            style={{ border: '1px solid #ddd', padding: 12, marginTop: 8 }}
          >
            <div>
              <b>{c.title}</b> ({c.section}) — {c.price} {c.currency} —
              الحالة: {listingStatusLabel(c.status)} — صور مطابقة:{' '}
              {c.flaggedImages.length}
            </div>
            {c.originals.map((o) => (
              <div key={o.id} style={{ marginTop: 6 }}>
                الإعلان الأصلي صاحب الصورة: <b>{o.title}</b> — {o.price}{' '}
                {c.currency} — الحالة: {listingStatusLabel(o.status)}
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button
                onClick={() => resolveStolenPhoto(c.id, 'approve')}
                style={{ minHeight: 40, padding: '6px 14px' }}
              >
                اعتماد الإعلان
              </button>
              <button
                onClick={() => resolveStolenPhoto(c.id, 'reject')}
                style={{ minHeight: 40, padding: '6px 14px' }}
              >
                رفض الإعلان
              </button>
            </div>
          </div>
        ))}
      </section>

      <section style={{ marginTop: 32 }}>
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
        <h2>المستخدمون المبلّغ عنهم والمحظورون ({users.length})</h2>
        {!loading && users.length === 0 && !error && (
          <p>لا يوجد مستخدمون مبلّغ عنهم أو محظورون حاليًا.</p>
        )}
        {users.map((u) => (
          <div
            key={u.id}
            style={{ border: '1px solid #ddd', padding: 12, marginTop: 8 }}
          >
            <div>
              <b>{u.fullName ?? u.phone}</b> ({u.phone}) — الحالة:{' '}
              <b>{userBanStatusLabel(u.banStatus)}</b> — إعلانات موقوفة:{' '}
              {u.suspendedListingsCount} — بلاغات: {u.reportsCount}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <input
                placeholder="سبب الحظر أو إعادة التفعيل"
                value={banReasons[u.id] ?? ''}
                style={{ flex: 1, padding: 6 }}
                onChange={(e) =>
                  setBanReasons((prev) => ({ ...prev, [u.id]: e.target.value }))
                }
              />
              {u.banStatus === 'active' ? (
                <button
                  onClick={() => toggleUserBan(u.id, 'ban')}
                  style={{ minHeight: 40, padding: '6px 14px' }}
                >
                  حظر المستخدم
                </button>
              ) : (
                <button
                  onClick={() => toggleUserBan(u.id, 'reinstate')}
                  style={{ minHeight: 40, padding: '6px 14px' }}
                >
                  إعادة تفعيل
                </button>
              )}
            </div>
          </div>
        ))}
      </section>

      <AuditLogSection token={token} visible={isAdmin} />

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
