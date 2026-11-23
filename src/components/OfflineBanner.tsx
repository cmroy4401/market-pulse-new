import { useEffect, useRef, useState } from 'react';
import { useMarketStore } from '../store/useMarketStore';

/** IST me "23 Nov, 10:41:05" */
const fmtIST = (ms: number) =>
  new Date(ms).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

/** NSE session (09:15–15:30 IST, Mon–Fri), thoda margin ke saath */
const inSessionNow = () => {
  const ist = new Date(new Date(Date.now()).toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const day = ist.getDay();
  const mins = ist.getHours() * 60 + ist.getMinutes();
  return day >= 1 && day <= 5 && mins >= 9 * 60 + 15 && mins <= 15 * 60 + 35;
};

export type BannerKind = 'none' | 'connecting' | 'offline' | 'stale';

/** Pure logic (alag function taaki test ho sake) */
export function bannerKind(
  status: string,
  waitedSec: number,
  lastTickAt: number | null,
  nowMs: number,
  inSession: boolean
): BannerKind {
  if (status !== 'connected') {
    return status === 'connecting' && waitedSec <= 20 ? 'connecting' : 'offline';
  }
  if (inSession && lastTickAt && nowMs - lastTickAt > 45_000) return 'stale';
  return 'none';
}

/**
 * Backend se connection toot jaye (ya 20 sec se zyada connecting me atka rahe) to
 * screen ke upar laal OFFLINE nishaan. Purane prices ko live samajhne se bachata hai.
 * Connecting / feed-ruka wale peele alerts header ki bell me pehle se hain.
 */
export function OfflineBanner() {
  const status = useMarketStore((s) => s.connectionStatus);
  const error = useMarketStore((s) => s.connectionError);
  const lastTickAt = useMarketStore((s) => s.lastTickAt);

  const [now, setNow] = useState(() => Date.now());
  const since = useRef(Date.now());
  const prev = useRef(status);

  useEffect(() => {
    if (prev.current !== status) {
      prev.current = status;
      since.current = Date.now();
    }
  }, [status]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const lastTxt = lastTickAt ? `Aakhri data: ${fmtIST(lastTickAt)} IST` : 'Abhi tak koi live data nahi mila';
  const kind = bannerKind(status, (now - since.current) / 1000, lastTickAt, now, inSessionNow());

  // Peela (connecting / feed ruka) alerts header ki bell me pehle se hain; banner sirf asli OFFLINE par
  if (kind !== 'offline') return null;

  return (
    <div
      role="alert"
      className="w-full shrink-0 bg-red-600 px-3 py-1.5 text-center text-[11px] font-bold leading-snug text-white sm:text-xs"
    >
      🔴 OFFLINE — Live data nahi aa raha, dikh rahe prices purane hain. {lastTxt}.
      {error ? ` (${error})` : ''}
    </div>
  );
}

export default OfflineBanner;
