// src/utils/nova/novaChartHelpers.ts
import { TRACKED_INDICES, TRACKED_SECTOR_INDICES, TRACKED_STOCKS } from "../../data/instruments";
import type { Candle } from "../../types/nova.types";
import { niceStep, toMs } from "./novaMath";

export const IST_S = 19800;
export const TF_SEC: Record<string, number> = { "1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600 };
export const srcOf = (tf: string) =>
  tf === "D" || tf === "W" || tf === "M" ? "day" : tf === "30m" || tf === "1h" ? "30minute" : "1minute";
export const CHUNK_DAYS: Record<string, number> = { "1minute": 28, "30minute": 85, day: 360 };
export const HIST_DAYS: Record<string, number> = {
  "1m": 6,
  "3m": 10,
  "5m": 15,
  "15m": 28,
  "30m": 60,
  "1h": 85,
  D: 360,
  W: 1100,
  M: 1830,
};
export const TF_LIST = ["1m", "3m", "5m", "15m", "30m", "1h", "D", "W", "M"];

export const RANGES: { k: string; tf: string; days: number; span: number }[] = [
  { k: "1D", tf: "1m", days: 6, span: 0 },
  { k: "5D", tf: "5m", days: 15, span: 5 * 86400 },
  { k: "1M", tf: "30m", days: 60, span: 30 * 86400 },
  { k: "3M", tf: "1h", days: 95, span: 91 * 86400 },
  { k: "6M", tf: "D", days: 200, span: 182 * 86400 },
  { k: "1Y", tf: "D", days: 370, span: 365 * 86400 },
  { k: "5Y", tf: "W", days: 1850, span: 1826 * 86400 },
  { k: "ALL", tf: "M", days: 3650, span: 0 },
];

// Full 1200-bar window so all 900+ loaded candles are used by SMC & Strategy engines
export const CALC_N = 1200;
export const AXIS_H = 22;
export const MIN_BAR = 1.2;
export const MAX_BAR = 40;

export type View = { barW: number; off: number };
export type ChartType = "candle" | "line" | "area" | "ha";
export type Series = { tf: string; list: Candle[] };
export type RawEntry = { list: Candle[]; oldest: number; exhausted: boolean };
export type PriceRange = { min: number; max: number };
export type TimeTick = { i: number; text: string; day: boolean };

export const priceWOf = (W: number) => Math.max(72, Math.min(96, Math.floor(W * 0.12)));
export const defaultBarW = (chartW: number) => (chartW > 0 ? Math.max(4, Math.min(12, chartW / 70)) : 7);

export const istYmdOf = (ms: number) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));

export function resolveInstrumentKey(symbol: string, name?: string): string {
  const clean = (symbol || "")
    .toUpperCase()
    .trim()
    .replace(/^(NSE|BSE):/, "")
    .replace(/^NSE_EQ\|/, "")
    .replace(/^NSE_INDEX\|/, "")
    .replace(/^BSE_INDEX\|/, "")
    .replace(/\s+/g, " ")
    .trim();
  const compact = clean.replace(/\s+/g, "");

  const INDEX_KEYS: Record<string, string> = {
    NIFTY: "NSE_INDEX|Nifty 50",
    NIFTY50: "NSE_INDEX|Nifty 50",
    "NIFTY 50": "NSE_INDEX|Nifty 50",
    BANKNIFTY: "NSE_INDEX|Nifty Bank",
    "BANK NIFTY": "NSE_INDEX|Nifty Bank",
    FINNIFTY: "NSE_INDEX|Nifty Fin Service",
    MIDCPNIFTY: "NSE_INDEX|NIFTY MID SELECT",
    MIDCAPNIFTY: "NSE_INDEX|NIFTY MID SELECT",
    SENSEX: "BSE_INDEX|SENSEX",
    INDIAVIX: "NSE_INDEX|India VIX",
    "INDIA VIX": "NSE_INDEX|India VIX",
  };
  if (INDEX_KEYS[clean] || INDEX_KEYS[compact]) {
    return INDEX_KEYS[clean] || INDEX_KEYS[compact];
  }

  const all = [
    ...(TRACKED_INDICES || []),
    ...(TRACKED_SECTOR_INDICES || []),
    ...(TRACKED_STOCKS || []),
  ];
  const found = all.find((x: any) => {
    const sym = (x.symbol || "").toUpperCase();
    const nm = (x.name || "").toUpperCase();
    const symC = sym.replace(/[-\s]/g, "");
    return (
      sym === compact ||
      sym === clean ||
      symC === compact.replace(/[-\s]/g, "") ||
      nm === (name || "").toUpperCase() ||
      nm === clean
    );
  });
  if (found?.instrumentKey) return found.instrumentKey;
  return `NSE_EQ|${compact}`;
}

export function bucketStart(t: number, tf: string): number {
  const ist = t + IST_S;
  const days = Math.floor(ist / 86400);
  const dayStart = days * 86400;
  if (tf === "D") return dayStart - IST_S;
  if (tf === "W") return (days - ((days + 3) % 7)) * 86400 - IST_S;
  if (tf === "M") {
    const d = new Date(ist * 1000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000 - IST_S;
  }
  const sec = TF_SEC[tf] || 60;
  const open = dayStart + 9 * 3600 + 15 * 60;
  const off = ist - open;
  if (off < 0) return open - IST_S;
  return open + Math.floor(off / sec) * sec - IST_S;
}

export function aggregateByTf(raw: Candle[], tf: string): Candle[] {
  const out: Candle[] = [];
  for (const c of raw) {
    const k = tf === "1m" ? c.t : bucketStart(c.t, tf);
    const last = out[out.length - 1];
    if (last && last.t === k) {
      last.h = Math.max(last.h, c.h);
      last.l = Math.min(last.l, c.l);
      last.c = c.c;
      last.v += c.v;
    } else {
      out.push({ t: k, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v });
    }
  }
  return out;
}

export function mergeHistoryAndIntraday(hist: Candle[], intra: Candle[], tf: string): Candle[] {
  if (!intra.length) return aggregateByTf(hist, tf);
  if (!hist.length) return aggregateByTf(intra, tf);

  if (tf === "D" || tf === "W" || tf === "M") {
    const intraDays = new Set(intra.map((c) => Math.floor((c.t + IST_S) / 86400)));
    const filteredHist = hist.filter((c) => !intraDays.has(Math.floor((c.t + IST_S) / 86400)));
    return aggregateByTf(mergeRaw(filteredHist, intra), tf);
  }
  return aggregateByTf(mergeRaw(hist, intra), tf);
}

function inSessionNow(nowS: number): boolean {
  const ist = new Date((nowS + IST_S) * 1000);
  const day = ist.getUTCDay();
  if (day === 0 || day === 6) return false;
  const m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return m >= 9 * 60 + 15 && m <= 15 * 60 + 30;
}

export function applyTick(list: Candle[], tf: string, price: number): { next: Candle[]; appended: boolean } | null {
  if (!list.length || !(price > 0)) return null;
  const nowS = Date.now() / 1000;
  const b = bucketStart(nowS, tf);
  const last = list[list.length - 1];
  if (b === last.t) {
    if (last.c === price && last.h >= price && last.l <= price) return null;
    const upd = { ...last, c: price, h: Math.max(last.h, price), l: Math.min(last.l, price) };
    return { next: [...list.slice(0, -1), upd], appended: false };
  }
  if (b > last.t && inSessionNow(nowS)) {
    return { next: [...list, { t: b, o: price, h: price, l: price, c: price, v: 0 }], appended: true };
  }
  return null;
}

const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const p2 = (n: number) => (n < 10 ? "0" + n : String(n));

function istDate(ts: number): Date | null {
  const ms = toMs(ts);
  if (!(ms > 946684800000)) return null;
  return new Date(ms + 19800000);
}

export function fmtHM(ts: number): string {
  const d = istDate(ts);
  return d ? p2(d.getUTCHours()) + ":" + p2(d.getUTCMinutes()) : "";
}

export function fmtDay(ts: number): string {
  const d = istDate(ts);
  return d ? p2(d.getUTCDate()) + " " + MON3[d.getUTCMonth()] : "";
}

const NF_P1 = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const NF_P2 = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function fmtPrice(p: number, step: number): string {
  const abs = Math.abs(p);
  let dec = 2;
  if (step >= 10) dec = 1;
  if (step >= 50) dec = 0;
  if (abs >= 1000) return (abs >= 10000 ? NF_P1 : NF_P2).format(p);
  return p.toFixed(dec);
}

export function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export function drawPill(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  bg: string,
  fg = "#ffffff",
  font = "bold 10px sans-serif",
  padX = 7,
  h = 16
) {
  ctx.font = font;
  const w = ctx.measureText(text).width + padX * 2;
  const x = cx - w / 2;
  const y = cy - h / 2;
  ctx.fillStyle = bg;
  drawRoundedRect(ctx, x, y, w, h, 4);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, cx, cy + 0.5);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
}

export function clampView(v: View, n: number, chartW: number): View {
  const barW = Math.max(MIN_BAR, Math.min(MAX_BAR, v.barW));
  const vb = chartW / barW;
  const minOff = Math.min(0, vb * 0.3 - (n - 1));
  const maxOff = Math.max(4, vb * 0.4);
  return { barW, off: Math.max(minOff, Math.min(maxOff, v.off)) };
}

export function windowOf(v: View, n: number, chartW: number) {
  const rightIdx = n - 1 + v.off;
  const leftIdx = rightIdx - chartW / v.barW;
  const start = Math.max(0, Math.floor(leftIdx));
  const end = Math.min(n - 1, Math.ceil(rightIdx));
  return { start, end, rightIdx, leftIdx };
}

export function layoutOf(H: number, nPanes: number, override?: number | null) {
  if (!nPanes) return { mainH: H, paneH: 0 };
  let paneH = Math.max(64, Math.min(140, H * 0.17));
  let total = Math.min(nPanes * paneH, H * 0.55);
  if (override != null && override > 0) {
    total = Math.max(48 * nPanes, Math.min(H * 0.75, override));
  }
  paneH = total / nPanes;
  return { mainH: H - total, paneH };
}

export function timeTicks(cs: Candle[], tf: string, start: number, end: number, barW: number): TimeTick[] {
  const out: TimeTick[] = [];
  if (!cs.length || end < start) return out;
  const minPx = 64;
  const minBars = Math.max(1, Math.ceil(minPx / barW));
  const push = (i: number, text: string, force: boolean) => {
    const last = out[out.length - 1];
    if (last && i - last.i < minBars) {
      if (!force || last.day) return;
      out.pop();
    }
    out.push({ i, text, day: force });
  };
  const tfSec = TF_SEC[tf];
  if (tfSec) {
    const STEPS = [60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 14400, 21600];
    const target = minBars * tfSec;
    const step = STEPS.find((x) => x >= target && x >= tfSec) ?? 21600;
    let prevDay = start > 0 && cs[start - 1] ? fmtDay(cs[start - 1].t) : "";
    for (let i = start; i <= end; i++) {
      const c = cs[i];
      if (!c) continue;
      const d = fmtDay(c.t);
      if (d && d !== prevDay) {
        push(i, d, true);
        prevDay = d;
        continue;
      }
      const ts = c.t > 1e12 ? Math.floor(c.t / 1000) : c.t;
      const sod = (((ts + IST_S) % 86400) + 86400) % 86400;
      if (sod % step === 0 || (sod - 33300 + 86400) % step === 0) push(i, fmtHM(c.t), false);
    }
  } else {
    let prevM = -1;
    if (start > 0 && cs[start - 1]) {
      const pd = istDate(cs[start - 1].t);
      if (pd) prevM = pd.getUTCFullYear() * 12 + pd.getUTCMonth();
    }
    for (let i = start; i <= end; i++) {
      const c = cs[i];
      const d = c ? istDate(c.t) : null;
      if (!c || !d) continue;
      const m = d.getUTCFullYear() * 12 + d.getUTCMonth();
      if (m !== prevM) {
        push(i, d.getUTCMonth() === 0 ? String(d.getUTCFullYear()) : MON3[d.getUTCMonth()], true);
        prevM = m;
      } else if (tf === "D" && i % minBars === 0) {
        push(i, fmtDay(c.t), false);
      }
    }
  }
  return out;
}

export function mapRawCandles(raw: any[]): Candle[] {
  return (raw || [])
    .map((c: any, idx: number) => ({
      t: Math.floor(new Date(c[0]).getTime() / 1000) || idx,
      o: Number(c[1]),
      h: Number(c[2]),
      l: Number(c[3]),
      c: Number(c[4]),
      v: Number(c[5] || 0),
    }))
    .filter((c) => c.o > 0 && c.c > 0)
    .sort((a, b) => a.t - b.t);
}

export function mergeRaw(a: Candle[], b: Candle[]): Candle[] {
  const m = new Map<number, Candle>();
  for (const c of a) m.set(c.t, c);
  for (const c of b) m.set(c.t, c);
  return Array.from(m.values()).sort((x, y) => x.t - y.t);
}

export function prependOlder(list: Candle[], olderRaw: Candle[], tf: string): Candle[] {
  if (!olderRaw.length) return list;
  const first = list.length ? list[0].t : Infinity;
  const older = aggregateByTf(olderRaw, tf).filter((c) => c.t <= first);
  if (!older.length) return list;
  if (list.length && older[older.length - 1].t === first) {
    const o = older.pop() as Candle;
    const f = list[0];
    const merged = { ...f, o: o.o, h: Math.max(f.h, o.h), l: Math.min(f.l, o.l), v: f.v + o.v };
    return [...older, merged, ...list.slice(1)];
  }
  return [...older, ...list];
}

export const failMsg = (status: number) =>
  status === 401 || status === 403
    ? "Upstox token expire / invalid"
    : status === 429
      ? "Upstox rate limit — thoda ruko"
      : `History HTTP ${status}`;

export const DARK_CSS = `
[data-nova="dark"]{color-scheme:dark;background:#0b1220;color:#e2e8f0}
[data-nova="dark"] .bg-white{background-color:#0b1220}
[data-nova="dark"] .bg-white\\/85{background-color:rgba(11,18,32,.85)}
[data-nova="dark"] .bg-slate-50{background-color:#111a2c}
[data-nova="dark"] .bg-slate-100{background-color:#1a2438}
[data-nova="dark"] .bg-slate-200{background-color:#111a2c}
[data-nova="dark"] .hover\\:bg-slate-100:hover{background-color:#1a2438}
[data-nova="dark"] .bg-teal-100{background-color:rgba(20,184,166,.2)}
[data-nova="dark"] .bg-rose-100{background-color:rgba(244,63,94,.2)}
[data-nova="dark"] .text-slate-900{color:#f1f5f9}
[data-nova="dark"] .text-slate-800{color:#e2e8f0}
[data-nova="dark"] .text-slate-700,[data-nova="dark"] .text-slate-600{color:#cbd5e1}
[data-nova="dark"] .text-slate-500{color:#94a3b8}
[data-nova="dark"] .text-black{color:#e5e7eb}
[data-nova="dark"] .text-teal-800{color:#5eead4}
[data-nova="dark"] .text-rose-800{color:#fda4af}
[data-nova="dark"] .text-rose-600{color:#fb7185}
[data-nova="dark"] .border-slate-200{border-color:#1f2a40}
[data-nova="dark"] .border-slate-300,[data-nova="dark"] .border-slate-400{border-color:#334155}
[data-nova="dark"] .border-slate-700{border-color:#475569}
[data-nova="dark"] input,[data-nova="dark"] textarea,[data-nova="dark"] select{background-color:#0f172a;color:#e2e8f0;border-color:#334155}
[data-nova="dark"] button{color-scheme:dark}
`;

export { niceStep };