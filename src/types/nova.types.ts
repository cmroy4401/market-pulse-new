// src/types/nova.types.ts

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export type Side = "BUY" | "SELL";

export type ParamDef = { key: string; label: string; def: number; min?: number; max?: number };

export type IndType = { id: string; name: string; pane: boolean; params: ParamDef[] };

export type IndInst = {
  uid: string;
  type: string;
  params: Record<string, number>;
  color: string;
  visible: boolean;
  title?: string;
  formula?: string;
  pane?: boolean;
};

export type IndLine = { name: string; v: number[]; color: string; w?: number; dash?: boolean };

export type IndOut = {
  lines: IndLine[];
  hist?: { v: number[]; mode: "candle" | "sign"; up: string; down: string };
  fill?: { a: number[]; b: number[]; color: string };
  levels?: number[];
  range?: [number, number];
  error?: string;
};