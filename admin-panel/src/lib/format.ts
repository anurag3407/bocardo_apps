export const formatPaise = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const formatDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—';
export const humanize = (s: string) => s.replace(/_/g, ' ').toLowerCase();
export const statusTone = (status: string): 'success' | 'danger' | 'warning' | 'brand' | 'neutral' =>
  ['DELIVERED', 'approved', 'active', 'paid', 'resolved', 'processed'].includes(status)
    ? 'success'
    : ['CANCELLED', 'REJECTED', 'PAYMENT_FAILED', 'UNDELIVERED', 'FAILED', 'rejected', 'suspended', 'failed'].includes(status)
      ? 'danger'
      : ['pending', 'open', 'PAYMENT_PENDING', 'PLACED'].includes(status)
        ? 'warning'
        : 'brand';

/** ₹ with Indian short scales: ₹950 · ₹12.4k · ₹3.2L · ₹1.1Cr. */
export const compactRupees = (paise: number) => {
  const r = paise / 100;
  const a = Math.abs(r);
  return a >= 1e7 ? `₹${(r / 1e7).toFixed(1)}Cr` : a >= 1e5 ? `₹${(r / 1e5).toFixed(1)}L` : a >= 1e3 ? `₹${(r / 1e3).toFixed(1)}k` : `₹${Math.round(r)}`;
};
/** 950 · 12.4k · 3.2L — for tiles and axes. */
export const compactNumber = (v: number) => {
  const a = Math.abs(v);
  return a >= 1e7 ? `${(v / 1e7).toFixed(1)}Cr` : a >= 1e5 ? `${(v / 1e5).toFixed(1)}L` : a >= 1e4 ? `${(v / 1e3).toFixed(1)}k` : Math.round(v).toLocaleString('en-IN');
};
export const pct = (ratio: number | null | undefined, digits = 1) => (ratio === null || ratio === undefined ? '—' : `${(ratio * 100).toFixed(digits)}%`);
export const mins = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v} min`);
/** "4 Dec" from an ISO date (YYYY-MM-DD) without timezone drift. */
export const shortDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
export const weekdayDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
