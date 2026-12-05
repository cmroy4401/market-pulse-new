// src/utils/nova/novaParser.ts
import { Candle } from '../../types/nova.types';
import {
  nanArr,
  smaS,
  emaS,
  wmaS,
  rmaS,
  rsiS,
  stdevS,
  extremeS,
  sumS,
  trS,
  atrS,
} from './novaMath';

type Tok = { t: "num" | "id" | "op" | "sep" | "eof"; v: string; n?: number; p: number };
type FNode =
  | { k: "num"; v: number }
  | { k: "id"; name: string }
  | { k: "bin"; op: string; a: FNode; b: FNode }
  | { k: "un"; op: string; a: FNode }
  | { k: "call"; name: string; args: FNode[] }
  | { k: "idx"; a: FNode; i: FNode };
type FStmt = { assign?: string; expr: FNode };
type FVal = number | number[];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\n" || ch === ";") {
      out.push({ t: "sep", v: ch, p: i });
      i++;
    } else if (/\s/.test(ch)) {
      i++;
    } else if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      const n = parseFloat(src.slice(i, j));
      if (!Number.isFinite(n)) throw new Error(`Galat number (pos ${i + 1})`);
      out.push({ t: "num", v: src.slice(i, j), n, p: i });
      i = j;
    } else if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      out.push({ t: "id", v: src.slice(i, j).toLowerCase(), p: i });
      i = j;
    } else {
      const two = src.slice(i, i + 2);
      if (["==", "!=", "<=", ">="].includes(two)) {
        out.push({ t: "op", v: two, p: i });
        i += 2;
      } else if ("+-*/%^()[],<>=".includes(ch)) {
        out.push({ t: "op", v: ch, p: i });
        i++;
      } else {
        throw new Error(`Ye character allowed nahi: "${ch}" (pos ${i + 1})`);
      }
    }
  }
  out.push({ t: "eof", v: "", p: src.length });
  return out;
}

function parseFormula(src: string): FStmt[] {
  const toks = tokenize(src);
  let pos = 0;
  let guard = 0;
  const checkGuard = () => {
    if (++guard > 5000) throw new Error("Formula too complex or invalid loop");
  };

  const peek = () => toks[pos];
  const next = () => {
    checkGuard();
    return toks[pos++];
  };
  const isOp = (v: string) => peek().t === "op" && peek().v === v;
  const isId = (v: string) => peek().t === "id" && peek().v === v;
  const expect = (v: string) => {
    if (!isOp(v)) throw new Error(`"${v}" chahiye (pos ${peek().p + 1})`);
    next();
  };

  const parseOr = (): FNode => {
    let a = parseAnd();
    while (isId("or")) {
      next();
      a = { k: "bin", op: "or", a, b: parseAnd() };
    }
    return a;
  };
  const parseAnd = (): FNode => {
    let a = parseNot();
    while (isId("and")) {
      next();
      a = { k: "bin", op: "and", a, b: parseNot() };
    }
    return a;
  };
  const parseNot = (): FNode => {
    if (isId("not")) {
      next();
      return { k: "un", op: "not", a: parseNot() };
    }
    return parseCmp();
  };
  const parseCmp = (): FNode => {
    let a = parseAdd();
    while (peek().t === "op" && ["<", ">", "<=", ">=", "==", "!="].includes(peek().v)) {
      const op = next().v;
      a = { k: "bin", op, a, b: parseAdd() };
    }
    return a;
  };
  const parseAdd = (): FNode => {
    let a = parseMul();
    while (isOp("+") || isOp("-")) {
      const op = next().v;
      a = { k: "bin", op, a, b: parseMul() };
    }
    return a;
  };
  const parseMul = (): FNode => {
    let a = parseUnary();
    while (isOp("*") || isOp("/") || isOp("%")) {
      const op = next().v;
      a = { k: "bin", op, a, b: parseUnary() };
    }
    return a;
  };
  const parseUnary = (): FNode => {
    if (isOp("-")) {
      next();
      return { k: "un", op: "-", a: parseUnary() };
    }
    if (isOp("+")) {
      next();
      return parseUnary();
    }
    return parsePow();
  };
  const parsePow = (): FNode => {
    const a = parsePostfix();
    if (isOp("^")) {
      next();
      return { k: "bin", op: "^", a, b: parseUnary() };
    }
    return a;
  };
  const parsePostfix = (): FNode => {
    let a = parsePrimary();
    while (isOp("[")) {
      next();
      const i = parseOr();
      expect("]");
      a = { k: "idx", a, i };
    }
    return a;
  };
  const parsePrimary = (): FNode => {
    const t = peek();
    if (t.t === "num") {
      next();
      return { k: "num", v: t.n as number };
    }
    if (t.t === "id") {
      next();
      if (isOp("(")) {
        next();
        const args: FNode[] = [];
        if (!isOp(")")) {
          args.push(parseOr());
          while (isOp(",")) {
            next();
            args.push(parseOr());
          }
        }
        expect(")");
        return { k: "call", name: t.v, args };
      }
      return { k: "id", name: t.v };
    }
    if (isOp("(")) {
      next();
      const e = parseOr();
      expect(")");
      return e;
    }
    throw new Error(`Yahan kuch aur chahiye (pos ${t.p + 1})`);
  };

  const stmts: FStmt[] = [];
  while (peek().t !== "eof") {
    checkGuard();
    if (peek().t === "sep") {
      next();
      continue;
    }
    if (peek().t === "id" && toks[pos + 1]?.t === "op" && toks[pos + 1].v === "=") {
      const name = next().v;
      next();
      stmts.push({ assign: name, expr: parseOr() });
    } else {
      stmts.push({ expr: parseOr() });
    }
    if (peek().t !== "sep" && peek().t !== "eof") {
      throw new Error(`Extra text (pos ${peek().p + 1})`);
    }
  }
  if (!stmts.length) throw new Error("Formula khali hai");
  return stmts;
}

export function runFormula(src: string, cs: Candle[]): { lines: number[][]; error?: string } {
  try {
    if (src.length > 2000) throw new Error("Formula bahut lamba hai");
    const stmts = parseFormula(src);
    const n = cs.length;
    const env = new Map<string, FVal>();
    env.set("open", cs.map((c) => c.o));
    env.set("high", cs.map((c) => c.h));
    env.set("low", cs.map((c) => c.l));
    env.set("close", cs.map((c) => c.c));
    env.set("volume", cs.map((c) => c.v));
    env.set("hl2", cs.map((c) => (c.h + c.l) / 2));
    env.set("hlc3", cs.map((c) => (c.h + c.l + c.c) / 3));
    env.set("ohlc4", cs.map((c) => (c.o + c.h + c.l + c.c) / 4));
    env.set("tr", trS(cs));
    env.set("pi", Math.PI);

    const arr = (v: FVal): number[] => (typeof v === "number" ? new Array<number>(n).fill(v) : v);
    const map1 = (v: FVal, f: (x: number) => number): FVal => (typeof v === "number" ? f(v) : v.map(f));
    const map2 = (a: FVal, b: FVal, f: (x: number, y: number) => number): FVal => {
      if (typeof a === "number" && typeof b === "number") return f(a, b);
      const x = arr(a);
      const y = arr(b);
      const out = new Array<number>(n);
      for (let i = 0; i < n; i++) out[i] = f(x[i], y[i]);
      return out;
    };
    const per = (v: FVal): number => {
      if (typeof v !== "number" || !(v >= 1)) throw new Error("Period ek number hona chahiye (>=1)");
      return Math.min(1000, Math.floor(v));
    };
    const b2n = (b: boolean) => (b ? 1 : 0);
    const cmp = (f: (x: number, y: number) => boolean) => (x: number, y: number) =>
      Number.isFinite(x) && Number.isFinite(y) ? b2n(f(x, y)) : NaN;

    const BIN: Record<string, (x: number, y: number) => number> = {
      "+": (x, y) => x + y,
      "-": (x, y) => x - y,
      "*": (x, y) => x * y,
      "/": (x, y) => (y === 0 ? NaN : x / y),
      "%": (x, y) => (y === 0 ? NaN : x % y),
      "^": (x, y) => Math.pow(x, y),
      "<": cmp((x, y) => x < y),
      ">": cmp((x, y) => x > y),
      "<=": cmp((x, y) => x <= y),
      ">=": cmp((x, y) => x >= y),
      "==": cmp((x, y) => x === y),
      "!=": cmp((x, y) => x !== y),
      and: (x, y) => (Number.isFinite(x) && Number.isFinite(y) ? b2n(x !== 0 && y !== 0) : NaN),
      or: (x, y) => (Number.isFinite(x) && Number.isFinite(y) ? b2n(x !== 0 || y !== 0) : NaN),
    };

    const shift = (v: FVal, k: number): FVal => {
      const a = arr(v);
      const out = nanArr(n);
      for (let i = 0; i < n; i++) if (i - k >= 0 && i - k < n) out[i] = a[i - k];
      return out;
    };

    const FN: Record<string, (a: FVal[]) => FVal> = {
      sma: (a) => smaS(arr(a[0]), per(a[1])),
      ema: (a) => emaS(arr(a[0]), per(a[1])),
      wma: (a) => wmaS(arr(a[0]), per(a[1])),
      rma: (a) => rmaS(arr(a[0]), per(a[1])),
      rsi: (a) => rsiS(arr(a[0]), per(a[1] ?? 14)),
      stdev: (a) => stdevS(arr(a[0]), per(a[1])),
      highest: (a) => extremeS(arr(a[0]), per(a[1]), true),
      lowest: (a) => extremeS(arr(a[0]), per(a[1]), false),
      sum: (a) => sumS(arr(a[0]), per(a[1])),
      atr: (a) => atrS(cs, per(a[0] ?? 14)),
      ref: (a) => shift(a[0], Math.floor(Number(a[1]))),
      change: (a) => map2(a[0], shift(a[0], Math.floor(Number(a[1] ?? 1))), (x, y) => x - y),
      abs: (a) => map1(a[0], Math.abs),
      sqrt: (a) => map1(a[0], Math.sqrt),
      log: (a) => map1(a[0], Math.log),
      exp: (a) => map1(a[0], Math.exp),
      max: (a) => map2(a[0], a[1], Math.max),
      min: (a) => map2(a[0], a[1], Math.min),
      iff: (a) => {
        const c = arr(a[0]);
        const x = arr(a[1]);
        const y = arr(a[2]);
        return c.map((v, i) => (Number.isFinite(v) ? (v !== 0 ? x[i] : y[i]) : NaN));
      },
      crossover: (a) => {
        const x = arr(a[0]);
        const y = arr(a[1]);
        return x.map((v, i) =>
          i > 0 && Number.isFinite(v + y[i] + x[i - 1] + y[i - 1]) ? b2n(v > y[i] && x[i - 1] <= y[i - 1]) : NaN
        );
      },
      crossunder: (a) => {
        const x = arr(a[0]);
        const y = arr(a[1]);
        return x.map((v, i) =>
          i > 0 && Number.isFinite(v + y[i] + x[i - 1] + y[i - 1]) ? b2n(v < y[i] && x[i - 1] >= y[i - 1]) : NaN
        );
      },
    };

    const ev = (nd: FNode, depth = 0): FVal => {
      if (depth > 60) throw new Error("Formula bahut gehra hai");
      switch (nd.k) {
        case "num":
          return nd.v;
        case "id": {
          const v = env.get(nd.name);
          if (v === undefined) throw new Error(`Unknown naam: ${nd.name}`);
          return v;
        }
        case "un":
          return nd.op === "-"
            ? map1(ev(nd.a, depth + 1), (x) => -x)
            : map1(ev(nd.a, depth + 1), (x) => (Number.isFinite(x) ? b2n(x === 0) : NaN));
        case "bin":
          return map2(ev(nd.a, depth + 1), ev(nd.b, depth + 1), BIN[nd.op]);
        case "idx": {
          const k = ev(nd.i, depth + 1);
          if (typeof k !== "number") throw new Error("[ ] ke andar number chahiye");
          return shift(ev(nd.a, depth + 1), Math.floor(k));
        }
        case "call": {
          const f = FN[nd.name];
          if (!f) throw new Error(`Unknown function: ${nd.name}()`);
          return f(nd.args.map((x) => ev(x, depth + 1)));
        }
      }
    };

    const lines: number[][] = [];
    for (const st of stmts) {
      const v = ev(st.expr);
      if (st.assign) env.set(st.assign, v);
      else if (lines.length < 6) lines.push(arr(v));
    }
    if (!lines.length) throw new Error("Koi line plot nahi hui — last me ek expression likho");
    return { lines };
  } catch (e: any) {
    return { lines: [], error: e?.message || "Formula error" };
  }
}