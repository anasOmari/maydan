'use client';
import { useEffect, useState } from 'react';

type Listing = { id: string; title: string; section: string; price: number; status: string };
const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';

export default function AdminPage() {
  const [items, setItems] = useState<Listing[]>([]);
  const [token, setToken] = useState('');
  const [error, setError] = useState('');

  async function load(t: string) {
    const r = await fetch(`${API}/admin/listings/pending`, { headers: { Authorization: `Bearer ${t}` } });
    if (!r.ok) { setError(`خطأ ${r.status}`); return; }
    setError(''); setItems(await r.json());
  }
  async function act(id: string, status: string) {
    await fetch(`${API}/admin/listings/${id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ status }),
    });
    load(token);
  }
  useEffect(() => {
    const t = localStorage.getItem('adminToken') ?? '';
    setToken(t);
    if (t) load(t);
  }, []);

  return (
    <main dir="rtl" style={{ fontFamily: 'sans-serif', padding: 24 }}>
      <h1>ميدان — لوحة الأدمن</h1>
      <input placeholder="توكن الأدمن" value={token} style={{ width: 420 }}
        onChange={(e) => { setToken(e.target.value); localStorage.setItem('adminToken', e.target.value); }} />
      <button onClick={() => load(token)}>جلب الإعلانات المعلقة</button>
      {error && <p style={{ color: 'red' }}>{error}</p>}
      {items.length === 0 && !error && <p>ما في إعلانات معلقة</p>}
      {items.map((l) => (
        <div key={l.id} style={{ border: '1px solid #ddd', padding: 12, marginTop: 8 }}>
          <b>{l.title}</b> — {l.section} — {l.price} د.أ — {l.status}
          <div>
            <button onClick={() => act(l.id, 'active')}>اعتماد</button>
            <button onClick={() => act(l.id, 'rejected')}>رفض</button>
            <button onClick={() => act(l.id, 'suspended')}>إيقاف</button>
          </div>
        </div>
      ))}
    </main>
  );
}
