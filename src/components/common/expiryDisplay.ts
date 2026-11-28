import { marketParts } from '../../lib/marketSession';

export function expiryDisplay(expiry: string, at: number = Date.now()): { label: string; days: number | null } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry)) return { label: expiry, days: null };
  const todayKey = marketParts(at).dateKey;
  const startMs = Date.parse(`${todayKey}T00:00:00+05:30`);
  const endMs = Date.parse(`${expiry}T00:00:00+05:30`);
  const days = Math.max(0, Math.round((endMs - startMs) / 86_400_000));
  const [, m, d] = expiry.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const label = `${Number(d)} ${months[Number(m) - 1] || m}`;
  return { label, days };
}
