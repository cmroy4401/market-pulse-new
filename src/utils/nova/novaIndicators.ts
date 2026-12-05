// src/utils/nova/novaIndicators.ts
import { Candle, IndInst, IndOut, IndType } from '../../types/nova.types';
import {
  nanArr,
  smaS,
  emaS,
  wmaS,
  stdevS,
  extremeS,
  rsiS,
  atrS,
  istDayKey,
} from './novaMath';
import { runFormula } from './novaParser';

export const PALETTE = ["#2563eb", "#f59e0b", "#10b981", "#8b5cf6", "#ef4444", "#06b6d4", "#ec4899", "#84cc16"];

export const IND_TYPES: IndType[] = [
  { id: "SMA", name: "SMA", pane: false, params: [{ key: "period", label: "Period", def: 20, min: 1, max: 500 }] },
  { id: "EMA", name: "EMA", pane: false, params: [{ key: "period", label: "Period", def: 20, min: 1, max: 500 }] },
  { id: "WMA", name: "WMA", pane: false, params: [{ key: "period", label: "Period", def: 20, min: 1, max: 500 }] },
  { id: "VWAP", name: "VWAP", pane: false, params: [] },
  {
    id: "BB",
    name: "Bollinger Bands",
    pane: false,
    params: [
      { key: "period", label: "Period", def: 20, min: 2, max: 500 },
      { key: "mult", label: "Mult", def: 2, min: 0.1, max: 10 },
    ],
  },
  {
    id: "ST",
    name: "Supertrend",
    pane: false,
    params: [
      { key: "period", label: "ATR Period", def: 10, min: 1, max: 200 },
      { key: "mult", label: "Mult", def: 3, min: 0.1, max: 20 },
    ],
  },
  { id: "VOL", name: "Volume", pane: true, params: [{ key: "ma", label: "MA Period", def: 20, min: 1, max: 500 }] },
  { id: "RSI", name: "RSI", pane: true, params: [{ key: "period", label: "Period", def: 14, min: 2, max: 200 }] },
  {
    id: "MACD",
    name: "MACD",
    pane: true,
    params: [
      { key: "fast", label: "Fast", def: 12, min: 1, max: 200 },
      { key: "slow", label: "Slow", def: 26, min: 2, max: 400 },
      { key: "signal", label: "Signal", def: 9, min: 1, max: 200 },
    ],
  },
  {
    id: "STOCH",
    name: "Stochastic",
    pane: true,
    params: [
      { key: "k", label: "%K", def: 14, min: 1, max: 200 },
      { key: "smooth", label: "Smooth", def: 3, min: 1, max: 50 },
      { key: "d", label: "%D", def: 3, min: 1, max: 50 },
    ],
  },
  { id: "ATR", name: "ATR", pane: true, params: [{ key: "period", label: "Period", def: 14, min: 1, max: 200 }] },
];

export const typeOf = (id: string) => IND_TYPES.find((t) => t.id === id);
export const isPaneInd = (i: IndInst) => (i.type === "CUSTOM" ? !!i.pane : !!typeOf(i.type)?.pane);
export const indTitle = (i: IndInst) => {
  if (i.type === "CUSTOM") return i.title || "Custom";
  const t = typeOf(i.type);
  const ps = (t?.params || []).map((p) => i.params[p.key] ?? p.def).join(", ");
  return `${t?.name || i.type}${ps ? ` ${ps}` : ""}`;
};
export const newUid = () => `i${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;

function computeBuiltin(inst: IndInst, cs: Candle[], intraday: boolean): IndOut {
  const n = cs.length;
  const close = cs.map((c) => c.c);
  const P = (k: string, d: number) => {
    const v = inst.params[k];
    return Number.isFinite(v) ? v : d;
  };
  const per = (k: string, d: number, lo = 1, hi = 1000) => Math.max(lo, Math.min(hi, Math.floor(P(k, d))));
  const col = inst.color;

  switch (inst.type) {
    case "SMA":
      return { lines: [{ name: "SMA", v: smaS(close, per("period", 20)), color: col, w: 1.6 }] };
    case "EMA":
      return { lines: [{ name: "EMA", v: emaS(close, per("period", 20)), color: col, w: 1.6 }] };
    case "WMA":
      return { lines: [{ name: "WMA", v: wmaS(close, per("period", 20)), color: col, w: 1.6 }] };
    case "VWAP": {
      const v = nanArr(n);
      if (!intraday) return { lines: [{ name: "VWAP", v, color: col }], error: "VWAP sirf intraday timeframe par" };
      let pv = 0;
      let vv = 0;
      let day = -1;
      for (let i = 0; i < n; i++) {
        const dk = istDayKey(cs[i].t);
        if (dk !== day) {
          day = dk;
          pv = 0;
          vv = 0;
        }
        const tp = (cs[i].h + cs[i].l + cs[i].c) / 3;
        pv += tp * cs[i].v;
        vv += cs[i].v;
        v[i] = vv > 0 ? pv / vv : NaN;
      }
      return { lines: [{ name: "VWAP", v, color: col, w: 1.8 }] };
    }
    case "BB": {
      const p = per("period", 20, 2);
      const m = P("mult", 2);
      const mid = smaS(close, p);
      const sd = stdevS(close, p);
      const up = mid.map((x, i) => x + m * sd[i]);
      const lo = mid.map((x, i) => x - m * sd[i]);
      return {
        lines: [
          { name: "Upper", v: up, color: col, w: 1.2 },
          { name: "Basis", v: mid, color: col, w: 1, dash: true },
          { name: "Lower", v: lo, color: col, w: 1.2 },
        ],
        fill: { a: up, b: lo, color: col + "1a" },
      };
    }
    case "ST": {
      const p = per("period", 10);
      const m = P("mult", 3);
      const atr = atrS(cs, p);
      const bull = nanArr(n);
      const bear = nanArr(n);
      let fu = NaN;
      let fl = NaN;
      let dir = 1;
      for (let i = 0; i < n; i++) {
        if (!Number.isFinite(atr[i])) continue;
        const hl2 = (cs[i].h + cs[i].l) / 2;
        const bu = hl2 + m * atr[i];
        const bl = hl2 - m * atr[i];
        const pc = i > 0 ? cs[i - 1].c : cs[i].c;
        fu = !Number.isFinite(fu) || bu < fu || pc > fu ? bu : fu;
        fl = !Number.isFinite(fl) || bl > fl || pc < fl ? bl : fl;
        if (dir === 1 && cs[i].c < fl) dir = -1;
        else if (dir === -1 && cs[i].c > fu) dir = 1;
        if (dir === 1) bull[i] = fl;
        else bear[i] = fu;
      }
      return {
        lines: [
          { name: "ST↑", v: bull, color: "#16a34a", w: 2 },
          { name: "ST↓", v: bear, color: "#dc2626", w: 2 },
        ],
      };
    }
    case "VOL": {
      const vol = cs.map((c) => c.v || 0);
      return {
        lines: [{ name: "MA", v: smaS(vol, per("ma", 20)), color: "#f59e0b", w: 1.2 }],
        hist: { v: vol, mode: "candle", up: "rgba(34,197,94,0.55)", down: "rgba(239,68,68,0.55)" },
      };
    }
    case "RSI":
      return {
        lines: [{ name: "RSI", v: rsiS(close, per("period", 14, 2)), color: col, w: 1.5 }],
        levels: [30, 50, 70],
        range: [0, 100],
      };
    case "MACD": {
      const f = emaS(close, per("fast", 12));
      const s = emaS(close, per("slow", 26, 2));
      const macd = f.map((x, i) => x - s[i]);
      const sig = emaS(macd, per("signal", 9));
      const hist = macd.map((x, i) => x - sig[i]);
      return {
        lines: [
          { name: "MACD", v: macd, color: "#2563eb", w: 1.4 },
          { name: "Signal", v: sig, color: "#f59e0b", w: 1.4 },
        ],
        hist: { v: hist, mode: "sign", up: "rgba(34,197,94,0.6)", down: "rgba(239,68,68,0.6)" },
        levels: [0],
      };
    }
    case "STOCH": {
      const kp = per("k", 14);
      const hh = extremeS(cs.map((c) => c.h), kp, true);
      const ll = extremeS(cs.map((c) => c.l), kp, false);
      const raw = close.map((c, i) => (hh[i] > ll[i] ? (100 * (c - ll[i])) / (hh[i] - ll[i]) : NaN));
      const k = smaS(raw, per("smooth", 3));
      const d = smaS(k, per("d", 3));
      return {
        lines: [
          { name: "%K", v: k, color: "#2563eb", w: 1.4 },
          { name: "%D", v: d, color: "#f59e0b", w: 1.4 },
        ],
        levels: [20, 50, 80],
        range: [0, 100],
      };
    }
    case "ATR":
      return { lines: [{ name: "ATR", v: atrS(cs, per("period", 14)), color: col, w: 1.5 }] };
    default:
      return { lines: [], error: "Unknown indicator" };
  }
}

export function computeInd(inst: IndInst, cs: Candle[], intraday: boolean): IndOut {
  if (!cs.length) return { lines: [] };
  if (inst.type === "CUSTOM") {
    const r = runFormula(inst.formula || "", cs);
    if (r.error) return { lines: [], error: r.error };
    return {
      lines: r.lines.map((v, i) => ({
        name: r.lines.length > 1 ? `L${i + 1}` : inst.title || "Custom",
        v,
        color: i === 0 ? inst.color : PALETTE[(PALETTE.indexOf(inst.color) + i + 1) % PALETTE.length],
        w: 1.6,
      })),
    };
  }
  return computeBuiltin(inst, cs, intraday);
}

const NF_M1 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });
export const fmtIndNum = (v: number) => {
  if (!Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  if (a >= 1e7) return (v / 1e7).toFixed(2) + "Cr";
  if (a >= 1e5) return (v / 1e5).toFixed(2) + "L";
  if (a >= 1e3) return NF_M1.format(v);
  return v.toFixed(2);
};

const IND_STORE_KEY = "nova_inds_v1";
export function loadInds(): IndInst[] {
  try {
    const raw = localStorage.getItem(IND_STORE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter((x) => x && typeof x.uid === "string" && typeof x.type === "string").slice(0, 20);
  } catch {
    return [];
  }
}

export function saveInds(v: IndInst[]) {
  try {
    localStorage.setItem(IND_STORE_KEY, JSON.stringify(v));
  } catch {
    // ignore storage errors
  }
}