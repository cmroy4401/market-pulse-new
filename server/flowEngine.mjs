import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

const API = 'https://upstox.com';
const INSTRUMENTS_URLS = [
  'https://upstox.com',
  'https://upstox.com',
];

const DAY_MS = 86_400_000;
const INDEX_NAME = {
  NIFTY: 'NIFTY',
  BANKNIFTY: 'BANKNIFTY',
  FINNIFTY: 'FINNIFTY',
  MIDCPNIFTY: 'MIDCPNIFTY',
  NIFTYNXT50: 'NIFTYNXT50',
  SENSEX: 'SENSEX',
  BANKEX: 'BANKEX',
  SENSEX50: 'SENSEX50',
};

const ymdIst = (ms = Date.now()) => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);
const finite = v => typeof v === 'number' && Number.isFinite(v);
const num = v => (finite(v) ? v : 0);
const orNull = v => (finite(v) ? v : null);
const posOrNull = v => (finite(v) && v > 0 ? v : null);
const round2 = v => Math.round(v * 100) / 100;

function legRow(strike, side, leg, keepIdle = false) {
  const oi = num(leg.oi);
  const volume = num(leg.volume);
  if (!keepIdle && !(oi > 0) && !(volume > 0)) return null;
  return [
    strike, side, round2(num(leg.ltp)), posOrNull(leg.prevClose), oi, orNull(leg.prevOi), volume, orNull(leg.prevVolume),
    round2(num(leg.avgPrice) || num(leg.ltp)), finite(leg.iv) ? round2(leg.iv) : null, round2(num(leg.bid)), round2(num(leg.ask)),
    num(leg.bidQty), num(leg.askQty), posOrNull(leg.dayHigh), posOrNull(leg.dayLow), orNull(leg.lastTradeAt), orNull(leg.delta),
  ];
}

const byStrikeThenSide = (a, b) => a[0] - b[0] || a[1] - b[1];

function encodeSeries(underlying, chain, readAt) {
  const spot = num(chain?.spot);
  if (!(spot > 0)) return null;
  const rows = [];
  const idle = [];
  const ladder = [];
  for (const row of chain.strikes ?? []) {
    const strike = num(row?.strike);
    if (!(strike > 0)) continue;
    let listed = false;
    for (const [side, leg] of [[0, row.call], [1, row.put]]) {
      if (!leg) continue;
      listed = true;
      const encoded = legRow(strike, side, leg);
      if (encoded) rows.push(encoded);
      else idle.push(legRow(strike, side, leg, true));
    }
    if (listed) ladder.push(strike);
  }
  ladder.sort((a, b) => a - b);
  const atm = posOrNull(chain.atm) ?? (ladder.length ? ladder.reduce((best, k) => (Math.abs(k - spot) < Math.abs(best - spot) ? k : best)) : null);
  return {
    s: underlying.symbol,
    k: underlying.kind === 'index' ? 'index' : 'stock',
    e: chain.expiry,
    lot: underlying.lot,
    ls: 'catalogue',
    t: Math.round(readAt),
    tp: posOrNull(chain.at),
    sp: round2(spot),
    pc: posOrNull(chain.prevClose),
    atm,
    r: rows.sort(byStrikeThenSide),
    ks: ladder,
    z: idle.sort(byStrikeThenSide),
  };
}
