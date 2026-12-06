import React from "react";
import type { Candle, IndInst, IndType } from "../../types/nova.types";
import { IND_TYPES, indTitle, isPaneInd, typeOf } from "../../utils/nova/novaIndicators";

interface ChartIndicatorsModalProps {
  open: boolean;
  onClose: () => void;
  inds: IndInst[];
  editUid: string | null;
  setEditUid: (uid: string | null) => void;
  cName: string;
  setCName: (v: string) => void;
  cFormula: string;
  setCFormula: (v: string) => void;
  cPane: boolean;
  setCPane: (v: boolean) => void;
  cErr: string;
  setCErr: (v: string) => void;
  cEditUid: string | null;
  setCEditUid: (uid: string | null) => void;
  addBuiltin: (t: IndType) => void;
  patchInd: (uid: string, patch: Partial<IndInst>) => void;
  removeInd: (uid: string) => void;
  saveCustom: () => void;
}

export const ChartIndicatorsModal: React.FC<ChartIndicatorsModalProps> = ({
  open,
  onClose,
  inds,
  editUid,
  setEditUid,
  cName,
  setCName,
  cFormula,
  setCFormula,
  cPane,
  setCPane,
  cErr,
  setCErr,
  cEditUid,
  setCEditUid,
  addBuiltin,
  patchInd,
  removeInd,
  saveCustom,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center"
      onClick={onClose}
    >
      <div
        className="max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-4 shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">ƒx Indicators</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-500 hover:bg-slate-100"
          >
            ✕
          </button>
        </div>

        {inds.length > 0 && (
          <div className="mb-4">
            <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Active
            </div>
            <ul className="space-y-1.5">
              {inds.map((i) => {
                const t = typeOf(i.type);
                const isEditing = editUid === i.uid;
                return (
                  <li key={i.uid} className="rounded-lg border border-slate-200 p-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={i.color}
                        onChange={(e) => patchInd(i.uid, { color: e.target.value })}
                        className="h-6 w-6 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                        aria-label="Color"
                      />
                      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800">
                        {indTitle(i)}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {isPaneInd(i) ? "pane" : "overlay"}
                      </span>
                      <button
                        type="button"
                        className="px-1 text-sm"
                        onClick={() => patchInd(i.uid, { visible: !i.visible })}
                      >
                        {i.visible ? "👁" : "◌"}
                      </button>
                      <button
                        type="button"
                        className="px-1 text-sm"
                        onClick={() => {
                          if (i.type === "CUSTOM") {
                            setCEditUid(i.uid);
                            setCName(i.title || "");
                            setCFormula(i.formula || "");
                            setCPane(!!i.pane);
                            setCErr("");
                          } else setEditUid(isEditing ? null : i.uid);
                        }}
                      >
                        ⚙
                      </button>
                      <button
                        type="button"
                        className="px-1 text-sm text-rose-600"
                        onClick={() => removeInd(i.uid)}
                      >
                        🗑
                      </button>
                    </div>
                    {isEditing && t && (
                      <div className="mt-2 grid grid-cols-3 gap-2">
                        {t.params.length === 0 && (
                          <span className="col-span-3 text-xs text-slate-400">Koi setting nahi</span>
                        )}
                        {t.params.map((p) => (
                          <label key={p.key} className="text-[11px] font-semibold text-slate-500">
                            {p.label}
                            <input
                              type="number"
                              value={i.params[p.key] ?? p.def}
                              min={p.min}
                              max={p.max}
                              step="any"
                              onChange={(e) => {
                                const v = parseFloat(e.target.value);
                                if (!Number.isFinite(v)) return;
                                const lo = p.min ?? -Infinity;
                                const hi = p.max ?? Infinity;
                                patchInd(i.uid, {
                                  params: { ...i.params, [p.key]: Math.max(lo, Math.min(hi, v)) },
                                });
                              }}
                              className="mt-0.5 w-full rounded border border-slate-300 px-1.5 py-1 text-sm text-slate-900"
                            />
                          </label>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <div className="mb-4">
          <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Add indicator
          </div>
          <div className="flex flex-wrap gap-1.5">
            {IND_TYPES.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => addBuiltin(t)}
                className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                + {t.name}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
            {cEditUid ? "Custom indicator edit" : "Custom indicator (formula)"}
          </div>
          <input
            value={cName}
            onChange={(e) => setCName(e.target.value)}
            placeholder="Naam (jaise: EMA Cross)"
            className="mb-1.5 w-full rounded border border-slate-300 px-2 py-1.5 text-sm text-slate-900"
          />
          <textarea
            value={cFormula}
            onChange={(e) => setCFormula(e.target.value)}
            rows={4}
            spellCheck={false}
            placeholder={"fast = ema(close, 9)\nslow = ema(close, 21)\nfast - slow"}
            className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs text-slate-900"
          />
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
              <input
                type="checkbox"
                checked={cPane}
                onChange={(e) => setCPane(e.target.checked)}
              />
              Alag pane me dikhao
            </label>
            <button
              type="button"
              onClick={saveCustom}
              className="ml-auto rounded bg-sky-600 px-3 py-1.5 text-xs font-bold text-white"
            >
              {cEditUid ? "Update" : "Add"}
            </button>
            {cEditUid && (
              <button
                type="button"
                onClick={() => {
                  setCEditUid(null);
                  setCName("");
                  setCFormula("");
                  setCErr("");
                }}
                className="rounded bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
            )}
          </div>
          {cErr && <div className="mt-1.5 text-xs font-semibold text-rose-600">{cErr}</div>}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[
              ["EMA diff", "ema(close, 9) - ema(close, 21)", true],
              ["RSI smooth", "sma(rsi(close, 14), 5)", true],
              ["Range %", "(high - low) / close * 100", true],
              ["Hi/Lo 20", "highest(high, 20)\nlowest(low, 20)", false],
            ].map(([label, f, pane]) => (
              <button
                key={label as string}
                type="button"
                onClick={() => {
                  setCName(label as string);
                  setCFormula(f as string);
                  setCPane(pane as boolean);
                  setCErr("");
                }}
                className="rounded border border-dashed border-slate-300 px-2 py-0.5 text-[11px] text-slate-600"
              >
                {label as string}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11px] leading-snug text-slate-500">
            Series: open high low close volume hl2 hlc3 ohlc4 tr · Functions: sma ema wma rma rsi
            stdev highest lowest sum atr ref change abs sqrt log exp max min iff crossover
            crossunder · x[1] = pichhli candle.
          </p>
        </div>
      </div>
    </div>
  );
};