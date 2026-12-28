// src/PROFILE_PAGE/TRADE_FORM_MODAL.tsx
/**
 * ============================================================================
 * FILE: src/PROFILE_PAGE/TRADE_FORM_MODAL.tsx — STEP 05 (FILE 08/13)
 * ACCESSIBLE ADD / EDIT TRADE MODAL (AUTOCOMPLETE, CHARGES, STRATEGY & CHECKLIST)
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide the modal form for creating or editing a `JournalTradeRecord`
 *   using verified `SHARED_LIB` hooks & UI primitives with zero Futures logic
 *   and zero fabricated market prices:
 *     - Full keyboard/focus-trap/scroll-lock lifecycle via `useDialog` and
 *       LIFO outside-click handling via `useOutsideDismiss`.
 *     - Live symbol autocomplete backed by `searchUnderlyings()` +
 *       `StockLogoBadge` (with automatic canonical symbol normalization).
 *     - Strategy dropdown grouped across all 68 `STRATEGIES_LIB` descriptors
 *       (`ALL_INTRADAY_DESCRIPTORS` + `ALL_SWING_DESCRIPTORS`) plus optional
 *       custom setup tag.
 *     - Real-time Indian statutory charges, gross/net P&L, breakeven points,
 *       and R-multiple preview computed via `calculateTradeCharges()` and
 *       `computeTradeRMultiple()`.
 *     - Interactive pre-trade checklist (`settings.defaultChecklistItems`),
 *       objective grade suggestion (`suggestTradeGrade`), Before/After
 *       emotion chips, mistake chips, multi-leg/execution notes, and inline
 *       validation errors.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `AlertTriangleIcon`, `Button`, `CheckMarkIcon`, `CloseIcon`,
 *              `fmtInr`, `fmtPrice`, `fmtR`, `SearchIcon`, `searchUnderlyings`,
 *              `StockLogoBadge`, `toIstDateKey`, `useDialog`,
 *              `useOutsideDismiss`, `Underlying` from `../SHARED_LIB`;
 *              `ALL_INTRADAY_DESCRIPTORS`, `ALL_SWING_DESCRIPTORS` from
 *              `../STRATEGIES_LIB`; `evaluateChecklistStatus`,
 *              `suggestTradeGrade` from `./DISCIPLINE_ENGINE`;
 *              `calculateTradeCharges`, `computeTradeRMultiple` from
 *              `./INDIA_CHARGES_CALC`; `generateTradeId` from `./JOURNAL_DB`;
 *              domain types & catalogs from `./JOURNAL_TYPES`.
 *   - Exports: `TradeFormModalProps`, `TRADE_FORM_MODAL`.
 *   - State:   Form draft state, autocomplete dropdown open flag, inline
 *              validation error list, and modal/autocomplete DOM refs.
 *
 * Connected Modules:
 *   - Upstream:   `src/SHARED_LIB`, `src/STRATEGIES_LIB`, `JOURNAL_TYPES.ts`
 *                 (01/13), `INDIA_CHARGES_CALC.ts` (02/13), `JOURNAL_DB.ts`
 *                 (03/13), `DISCIPLINE_ENGINE.ts` (05/13).
 *   - Downstream: `PROFILE_PAGE.tsx` (11/13) and `index.ts` (13/13).
 * ============================================================================
 */

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  AlertTriangleIcon,
  Button,
  CheckMarkIcon,
  CloseIcon,
  fmtInr,
  fmtPrice,
  fmtR,
  SearchIcon,
  searchUnderlyings,
  StockLogoBadge,
  toIstDateKey,
  useDialog,
  useOutsideDismiss,
  type Underlying,
} from "../SHARED_LIB";
import {
  ALL_INTRADAY_DESCRIPTORS,
  ALL_SWING_DESCRIPTORS,
} from "../STRATEGIES_LIB";
import {
  evaluateChecklistStatus,
  suggestTradeGrade,
} from "./DISCIPLINE_ENGINE";
import {
  calculateTradeCharges,
  computeTradeRMultiple,
} from "./INDIA_CHARGES_CALC";
import { generateTradeId } from "./JOURNAL_DB";
import {
  EMOTION_TAGS,
  formatTagLabel,
  INSTRUMENT_TYPE_OPTIONS,
  MISTAKE_TAGS,
  normalizeCanonicalSymbol,
  TRADE_GRADES,
  TRADE_SIDES,
  TRADE_STATUSES,
  type EmotionTag,
  type InstrumentType,
  type JournalTradeRecord,
  type MistakeTag,
  type TradeGrade,
  type TraderProfileSettings,
  type TradeSide,
  type TradeStatus,
} from "./JOURNAL_TYPES";

export interface TradeFormModalProps {
  readonly open: boolean;
  readonly initialTrade?: JournalTradeRecord | null;
  readonly initialDateKey?: string | null;
  readonly settings: TraderProfileSettings;
  readonly onClose: () => void;
  readonly onSave: (trade: JournalTradeRecord) => void | Promise<void>;
}

interface TradeFormDraft {
  readonly symbol: string;
  readonly instrumentType: InstrumentType;
  readonly optionStrike: string;
  readonly optionExpiry: string;
  readonly side: TradeSide;
  readonly status: TradeStatus;
  readonly entryTimeLocal: string;
  readonly exitTimeLocal: string;
  readonly entryPrice: string;
  readonly exitPrice: string;
  readonly qty: string;
  readonly stopLoss: string;
  readonly target: string;
  readonly mae: string;
  readonly mfe: string;
  readonly strategyId: string;
  readonly customSetupTag: string;
  readonly grade: TradeGrade | "";
  readonly emotionsBefore: readonly EmotionTag[];
  readonly emotionsAfter: readonly EmotionTag[];
  readonly mistakes: readonly MistakeTag[];
  readonly checklistPassedIds: readonly string[];
  readonly notes: string;
  readonly lessonLearned: string;
}

const IST_OFFSET_MS = 19_800_000; // +05:30 fixed

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function epochMsToIstInput(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const shifted = new Date(ms + IST_OFFSET_MS);
  const yyyy = shifted.getUTCFullYear();
  const mm = pad2(shifted.getUTCMonth() + 1);
  const dd = pad2(shifted.getUTCDate());
  const hh = pad2(shifted.getUTCHours());
  const mi = pad2(shifted.getUTCMinutes());
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}`;
}

function istInputToEpochMs(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const iso =
    trimmed.length === 16 ? `${trimmed}:00+05:30` : `${trimmed}+05:30`;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseOptionalNumber(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : undefined;
}

function createInitialDraft(
  initialTrade: JournalTradeRecord | null | undefined,
  initialDateKey: string | null | undefined,
): TradeFormDraft {
  if (initialTrade) {
    return {
      symbol: initialTrade.symbol,
      instrumentType: initialTrade.instrumentType,
      optionStrike:
        initialTrade.optionStrike !== undefined
          ? String(initialTrade.optionStrike)
          : "",
      optionExpiry: initialTrade.optionExpiry ?? "",
      side: initialTrade.side,
      status: initialTrade.status,
      entryTimeLocal: epochMsToIstInput(initialTrade.entryTimeMs),
      exitTimeLocal:
        initialTrade.exitTimeMs !== undefined
          ? epochMsToIstInput(initialTrade.exitTimeMs)
          : "",
      entryPrice: String(initialTrade.entryPrice),
      exitPrice:
        initialTrade.exitPrice !== undefined
          ? String(initialTrade.exitPrice)
          : "",
      qty: String(initialTrade.qty),
      stopLoss:
        initialTrade.stopLoss !== undefined
          ? String(initialTrade.stopLoss)
          : "",
      target:
        initialTrade.target !== undefined ? String(initialTrade.target) : "",
      mae: initialTrade.mae !== undefined ? String(initialTrade.mae) : "",
      mfe: initialTrade.mfe !== undefined ? String(initialTrade.mfe) : "",
      strategyId: initialTrade.strategyId ?? "",
      customSetupTag: initialTrade.customSetupTag ?? "",
      grade: initialTrade.grade ?? "",
      emotionsBefore: [...initialTrade.emotionsBefore],
      emotionsAfter: [...initialTrade.emotionsAfter],
      mistakes: [...initialTrade.mistakes],
      checklistPassedIds: [...initialTrade.checklistPassedIds],
      notes: initialTrade.notes,
      lessonLearned: initialTrade.lessonLearned,
    };
  }

  const defaultEntry = initialDateKey
    ? `${initialDateKey}T09:30`
    : epochMsToIstInput(Date.now());
  const defaultExit = initialDateKey
    ? `${initialDateKey}T10:15`
    : epochMsToIstInput(Date.now());

  return {
    symbol: "",
    instrumentType: "EQUITY_INTRADAY",
    optionStrike: "",
    optionExpiry: "",
    side: "LONG",
    status: "CLOSED",
    entryTimeLocal: defaultEntry,
    exitTimeLocal: defaultExit,
    entryPrice: "",
    exitPrice: "",
    qty: "",
    stopLoss: "",
    target: "",
    mae: "",
    mfe: "",
    strategyId: "",
    customSetupTag: "",
    grade: "",
    emotionsBefore: [],
    emotionsAfter: [],
    mistakes: [],
    checklistPassedIds: [],
    notes: "",
    lessonLearned: "",
  };
}

function toggleArrayItem<T extends string>(
  list: readonly T[],
  value: T,
): readonly T[] {
  return list.includes(value)
    ? list.filter((item) => item !== value)
    : [...list, value];
}
/**
 * Accessible Add / Edit Trade modal with symbol autocomplete, 68-strategy
 * catalog selector, live NSE statutory charges preview, checklist, and inline
 * validation.
 */
export const TRADE_FORM_MODAL = memo(function TRADE_FORM_MODAL({
  open,
  initialTrade = null,
  initialDateKey = null,
  settings,
  onClose,
  onSave,
}: TradeFormModalProps) {
  const [draft, setDraft] = useState<TradeFormDraft>(() =>
    createInitialDraft(initialTrade, initialDateKey),
  );
  const [suggestionsOpen, setSuggestionsOpen] = useState<boolean>(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState<number>(-1);
  const [errors, setErrors] = useState<readonly string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const modalRef = useRef<HTMLDivElement | null>(null);
  const symbolInputRef = useRef<HTMLInputElement | null>(null);
  const autocompleteRef = useRef<HTMLDivElement | null>(null);
  const submittingRef = useRef<boolean>(false);
  const initialTradeRef = useRef<JournalTradeRecord | null>(initialTrade);
  initialTradeRef.current = initialTrade;
  const initialTradeId = initialTrade?.id ?? null;

  useEffect(() => {
    if (!open) return;
    setDraft(createInitialDraft(initialTradeRef.current, initialDateKey));
    setErrors([]);
    setSuggestionsOpen(false);
    setActiveSuggestionIdx(-1);
    setIsSubmitting(false);
    submittingRef.current = false;
  }, [open, initialTradeId, initialDateKey]);

  useDialog(open, onClose, {
    ref: modalRef,
    initialFocusRef: symbolInputRef,
    lockScroll: true,
    closeOnEscape: true,
    onEscapeKeyDown: (event) => {
      if (suggestionsOpen) {
        event.preventDefault();
        setSuggestionsOpen(false);
        setActiveSuggestionIdx(-1);
      }
    },
  });

  useOutsideDismiss(open, modalRef, () => {
    onClose();
  });

  useOutsideDismiss(suggestionsOpen, autocompleteRef, () => {
    setSuggestionsOpen(false);
    setActiveSuggestionIdx(-1);
  });

  const isOptionInstrument =
    draft.instrumentType === "OPTION_CE" ||
    draft.instrumentType === "OPTION_PE";

  const symbolMatches = useMemo<readonly Underlying[]>(() => {
    if (!open || !suggestionsOpen) return [];
    return searchUnderlyings(draft.symbol, undefined, {
      limit: 8,
      optionsOnly: isOptionInstrument,
    });
  }, [open, suggestionsOpen, draft.symbol, isOptionInstrument]);

  const liveCalc = useMemo(() => {
    const entryPrice = parseOptionalNumber(draft.entryPrice);
    const exitPrice =
      draft.status === "CLOSED"
        ? parseOptionalNumber(draft.exitPrice)
        : undefined;
    const qty = parseOptionalNumber(draft.qty);
    const stopLoss = parseOptionalNumber(draft.stopLoss);

    if (
      entryPrice === undefined ||
      entryPrice < 0 ||
      qty === undefined ||
      qty <= 0
    ) {
      return null;
    }

    const charges = calculateTradeCharges({
      instrumentType: draft.instrumentType,
      side: draft.side,
      entryPrice,
      exitPrice,
      qty,
      brokeragePerOrderInr: settings.brokeragePerOrderInr,
    });

    const rMultiple =
      draft.status === "CLOSED" && exitPrice !== undefined
        ? computeTradeRMultiple({
            side: draft.side,
            entryPrice,
            exitPrice,
            stopLoss,
            qty,
            netPnl: charges.netPnl,
          })
        : null;

    return { charges, rMultiple };
  }, [
    draft.instrumentType,
    draft.side,
    draft.status,
    draft.entryPrice,
    draft.exitPrice,
    draft.qty,
    draft.stopLoss,
    settings.brokeragePerOrderInr,
  ]);

  const checklistEval = useMemo(
    () =>
      evaluateChecklistStatus(
        draft.checklistPassedIds,
        settings.defaultChecklistItems,
      ),
    [draft.checklistPassedIds, settings.defaultChecklistItems],
  );

  const recommendedGrade = useMemo(() => {
    const entryPrice = parseOptionalNumber(draft.entryPrice) ?? 0;
    const stopLoss = parseOptionalNumber(draft.stopLoss);
    return suggestTradeGrade(
      {
        entryPrice,
        ...(stopLoss !== undefined ? { stopLoss } : {}),
        side: draft.side,
        checklistPassedIds: draft.checklistPassedIds,
        mistakes: draft.mistakes,
      },
      settings.defaultChecklistItems,
      draft.emotionsBefore.includes("REVENGE") ||
        draft.emotionsAfter.includes("REVENGE") ||
        draft.mistakes.includes("REVENGE_TRADE"),
    );
  }, [
    draft.entryPrice,
    draft.stopLoss,
    draft.side,
    draft.checklistPassedIds,
    draft.mistakes,
    draft.emotionsBefore,
    draft.emotionsAfter,
    settings.defaultChecklistItems,
  ]);

  const handleSelectUnderlying = useCallback((item: Underlying) => {
    setDraft((prev) => {
      const optionLike =
        prev.instrumentType === "OPTION_CE" ||
        prev.instrumentType === "OPTION_PE";
      return {
        ...prev,
        symbol: item.symbol,
        qty:
          optionLike &&
          prev.qty.trim() === "" &&
          item.lot !== null &&
          item.lot > 0
            ? String(item.lot)
            : prev.qty,
      };
    });
    setSuggestionsOpen(false);
    setActiveSuggestionIdx(-1);
  }, []);

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (submittingRef.current) return;
      const validationErrors: string[] = [];

      const canonicalSymbol = normalizeCanonicalSymbol(draft.symbol);
      if (!canonicalSymbol) {
        validationErrors.push("Symbol is required.");
      }

      const entryTimeMs = istInputToEpochMs(draft.entryTimeLocal);
      if (entryTimeMs === null) {
        validationErrors.push("Enter a valid entry date and time (IST).");
      }

      const exitTimeMs =
        draft.status === "CLOSED" && draft.exitTimeLocal.trim().length > 0
          ? istInputToEpochMs(draft.exitTimeLocal)
          : undefined;
      if (draft.status === "CLOSED") {
        if (exitTimeMs === undefined || exitTimeMs === null) {
          validationErrors.push(
            "Exit date & time (IST) is required for closed trades.",
          );
        } else if (entryTimeMs !== null && exitTimeMs < entryTimeMs) {
          validationErrors.push(
            "Exit time must be greater than or equal to entry time.",
          );
        }
      }

      const qty = parseOptionalNumber(draft.qty);
      if (qty === undefined || qty <= 0) {
        validationErrors.push("Quantity must be a positive number.");
      }

      const entryPrice = parseOptionalNumber(draft.entryPrice);
      if (entryPrice === undefined || entryPrice <= 0) {
        validationErrors.push("Entry price must be greater than zero.");
      }

      const exitPrice =
        draft.status === "CLOSED"
          ? parseOptionalNumber(draft.exitPrice)
          : undefined;
      if (draft.status === "CLOSED") {
        if (exitPrice === undefined || exitPrice < 0) {
          validationErrors.push(
            "Exit price must be 0 or greater for closed trades.",
          );
        }
      }

      const stopLoss = parseOptionalNumber(draft.stopLoss);
      if (stopLoss !== undefined && stopLoss < 0) {
        validationErrors.push("Stop loss cannot be negative.");
      }

      const target = parseOptionalNumber(draft.target);
      if (target !== undefined && target < 0) {
        validationErrors.push("Target price cannot be negative.");
      }

      const optionStrike = isOptionInstrument
        ? parseOptionalNumber(draft.optionStrike)
        : undefined;
      if (
        isOptionInstrument &&
        draft.optionStrike.trim().length > 0 &&
        (optionStrike === undefined || optionStrike <= 0)
      ) {
        validationErrors.push("Option strike must be greater than zero.");
      }

      const mae = parseOptionalNumber(draft.mae);
      const mfe = parseOptionalNumber(draft.mfe);

      if (validationErrors.length > 0) {
        setErrors(validationErrors);
        return;
      }

      setErrors([]);
      const safeEntryTimeMs = entryTimeMs!;
      const safeEntryPrice = entryPrice!;
      const safeQty = qty!;

      const isClosed = draft.status === "CLOSED" && exitPrice !== undefined;
      const calc = calculateTradeCharges({
        instrumentType: draft.instrumentType,
        side: draft.side,
        entryPrice: safeEntryPrice,
        exitPrice: isClosed ? exitPrice : undefined,
        qty: safeQty,
        brokeragePerOrderInr: settings.brokeragePerOrderInr,
      });

      const rMult = isClosed
        ? computeTradeRMultiple({
            side: draft.side,
            entryPrice: safeEntryPrice,
            exitPrice,
            stopLoss,
            qty: safeQty,
            netPnl: calc.netPnl,
          })
        : null;

      const now = Date.now();
      const record: JournalTradeRecord = {
        id: initialTrade?.id ?? generateTradeId(),
        symbol: canonicalSymbol,
        instrumentType: draft.instrumentType,
        side: draft.side,
        status: draft.status,
        entryTimeMs: safeEntryTimeMs,
        entryPrice: safeEntryPrice,
        qty: safeQty,
        charges: {
          brokerage: calc.brokerage,
          stt: calc.stt,
          exchangeTxn: calc.exchangeTxn,
          sebiFee: calc.sebiFee,
          stampDuty: calc.stampDuty,
          gst: calc.gst,
          totalCharges: calc.totalCharges,
        },
        emotionsBefore: [...draft.emotionsBefore],
        emotionsAfter: [...draft.emotionsAfter],
        mistakes: [...draft.mistakes],
        checklistPassedIds: [...draft.checklistPassedIds],
        notes: draft.notes.trim(),
        lessonLearned: draft.lessonLearned.trim(),
        createdAtMs: initialTrade?.createdAtMs ?? now,
        updatedAtMs: now,
        ...(optionStrike !== undefined ? { optionStrike } : {}),
        ...(isOptionInstrument && draft.optionExpiry.trim()
          ? { optionExpiry: draft.optionExpiry.trim() }
          : {}),
        ...(isClosed && exitTimeMs !== undefined && exitTimeMs !== null
          ? { exitTimeMs }
          : {}),
        ...(isClosed ? { exitPrice } : {}),
        ...(stopLoss !== undefined ? { stopLoss } : {}),
        ...(target !== undefined ? { target } : {}),
        ...(isClosed ? { grossPnl: calc.grossPnl, netPnl: calc.netPnl } : {}),
        ...(rMult !== null ? { rMultiple: rMult } : {}),
        ...(mae !== undefined ? { mae } : {}),
        ...(mfe !== undefined ? { mfe } : {}),
        ...(draft.strategyId.trim()
          ? { strategyId: draft.strategyId.trim() }
          : {}),
        ...(draft.customSetupTag.trim()
          ? { customSetupTag: draft.customSetupTag.trim() }
          : {}),
        ...(draft.grade !== "" ? { grade: draft.grade } : {}),
        ...(initialTrade?.importHash
          ? { importHash: initialTrade.importHash }
          : {}),
      };

      submittingRef.current = true;
      setIsSubmitting(true);
      try {
        await onSave(record);
        onClose();
      } catch (error) {
        const msg =
          error instanceof Error ? error.message : "Unable to save trade.";
        setErrors([msg]);
      } finally {
        submittingRef.current = false;
        setIsSubmitting(false);
      }
    },
    [draft, initialTrade, isOptionInstrument, settings.brokeragePerOrderInr, onSave, onClose],
  );

  if (!open) return null;

  const todayIst = String(toIstDateKey(new Date()));

  return (
    <div className="sp-profile-modal-backdrop" role="presentation">
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sp-trade-form-title"
        className="sp-profile-modal sp-profile-modal--lg"
      >
        <header className="sp-profile-modal-header">
          <div>
            <h2 id="sp-trade-form-title" className="sp-profile-modal-title">
              {initialTrade ? `Edit Trade · ${initialTrade.symbol}` : "Log Trade"}
            </h2>
            <p className="sp-profile-card-sub">
              Spot Equity &amp; Options CE/PE · IST ({todayIst}) · Local IndexedDB
            </p>
          </div>
          <Button
            size="SM"
            intent="tertiary"
            iconOnly={true}
            aria-label="Close trade form"
            onClick={onClose}
            leadingIcon={<CloseIcon size={16} />}
          />
        </header>

        <form className="sp-profile-modal-body" onSubmit={handleSubmit} noValidate>
          {errors.length > 0 ? (
            <div className="sp-profile-alert sp-profile-alert--critical" role="alert">
              <AlertTriangleIcon size={15} />
              <ul className="sp-profile-error-list">
                {errors.map((err) => (
                  <li key={err}>{err}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* Row 1: Symbol Autocomplete + Instrument + Side + Status */}
          <div className="sp-profile-form-grid sp-profile-form-grid--4">
            <div ref={autocompleteRef} className="sp-profile-field sp-profile-autocomplete">
              <label htmlFor="sp-tf-symbol">Symbol *</label>
              <div className="sp-profile-input-icon-wrap">
                <SearchIcon size={14} />
                <input
                  ref={symbolInputRef}
                  id="sp-tf-symbol"
                  type="text"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={suggestionsOpen && symbolMatches.length > 0}
                  aria-controls="sp-tf-symbol-listbox"
                  aria-activedescendant={
                    suggestionsOpen && activeSuggestionIdx >= 0 && symbolMatches[activeSuggestionIdx]
                      ? `sp-tf-opt-${activeSuggestionIdx}`
                      : undefined
                  }
                  autoComplete="off"
                  className="sp-profile-input sp-profile-input--with-icon"
                  placeholder="NIFTY, BANKNIFTY, RELIANCE..."
                  value={draft.symbol}
                  onClick={() => setSuggestionsOpen(true)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      if (!suggestionsOpen) {
                        setSuggestionsOpen(true);
                        setActiveSuggestionIdx(0);
                      } else if (symbolMatches.length > 0) {
                        setActiveSuggestionIdx((prev) => (prev + 1) % symbolMatches.length);
                      }
                    } else if (e.key === "ArrowUp" && suggestionsOpen && symbolMatches.length > 0) {
                      e.preventDefault();
                      setActiveSuggestionIdx((prev) =>
                        prev <= 0 ? symbolMatches.length - 1 : prev - 1,
                      );
                    } else if (
                      e.key === "Enter" &&
                      suggestionsOpen &&
                      activeSuggestionIdx >= 0 &&
                      symbolMatches[activeSuggestionIdx]
                    ) {
                      e.preventDefault();
                      handleSelectUnderlying(symbolMatches[activeSuggestionIdx]);
                    }
                  }}
                  onChange={(e) => {
                    setDraft((prev) => ({
                      ...prev,
                      symbol: e.target.value.toUpperCase(),
                    }));
                    setSuggestionsOpen(true);
                    setActiveSuggestionIdx(-1);
                  }}
                />
              </div>

              {suggestionsOpen && symbolMatches.length > 0 ? (
                <ul
                  id="sp-tf-symbol-listbox"
                  role="listbox"
                  aria-label="Matching instruments"
                  className="sp-profile-autocomplete-list"
                >
                  {symbolMatches.map((item, idx) => (
                    <li key={item.apiKey}>
                      <button
                        id={`sp-tf-opt-${idx}`}
                        type="button"
                        role="option"
                        aria-selected={
                          activeSuggestionIdx === idx || draft.symbol === item.symbol
                        }
                        className={`sp-profile-autocomplete-item${
                          activeSuggestionIdx === idx ? " is-active" : ""
                        }`}
                        onClick={() => handleSelectUnderlying(item)}
                      >
                        <StockLogoBadge
                          symbol={item.symbol}
                          size="xs"
                          decorative={true}
                        />
                        <span className="sp-profile-ac-sym">{item.symbol}</span>
                        <span className="sp-profile-ac-name">{item.name}</span>
                        {item.lot !== null ? (
                          <span className="sp-profile-chip-mini sp-profile-num">
                            Lot {item.lot}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            <label className="sp-profile-field">
              <span>Instrument *</span>
              <select
                className="sp-profile-input"
                value={draft.instrumentType}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    instrumentType: e.target.value as InstrumentType,
                  }))
                }
              >
                {INSTRUMENT_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="sp-profile-field">
              <span>Side *</span>
              <select
                className="sp-profile-input"
                value={draft.side}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    side: e.target.value as TradeSide,
                  }))
                }
              >
                {TRADE_SIDES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>

            <label className="sp-profile-field">
              <span>Status *</span>
              <select
                className="sp-profile-input"
                value={draft.status}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    status: e.target.value as TradeStatus,
                  }))
                }
              >
                {TRADE_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Conditional Option Fields (CE / PE only) */}
          {isOptionInstrument ? (
            <div className="sp-profile-form-grid sp-profile-form-grid--2">
              <label className="sp-profile-field">
                <span>Option Strike</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  className="sp-profile-input sp-profile-num"
                  placeholder="e.g. 24500"
                  value={draft.optionStrike}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, optionStrike: e.target.value }))
                  }
                />
              </label>

              <label className="sp-profile-field">
                <span>Option Expiry (YYYY-MM-DD)</span>
                <input
                  type="date"
                  className="sp-profile-input sp-profile-num"
                  value={draft.optionExpiry}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, optionExpiry: e.target.value }))
                  }
                />
              </label>
            </div>
          ) : null}

          {/* Row 2: Entry/Exit Timestamps (IST) */}
          <div className="sp-profile-form-grid sp-profile-form-grid--2">
            <label className="sp-profile-field">
              <span>Entry Time (IST) *</span>
              <input
                type="datetime-local"
                className="sp-profile-input sp-profile-num"
                value={draft.entryTimeLocal}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    entryTimeLocal: e.target.value,
                  }))
                }
              />
            </label>

            <label className="sp-profile-field">
              <span>
                Exit Time (IST) {draft.status === "CLOSED" ? "*" : "(Optional)"}
              </span>
              <input
                type="datetime-local"
                className="sp-profile-input sp-profile-num"
                value={draft.exitTimeLocal}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    exitTimeLocal: e.target.value,
                  }))
                }
              />
            </label>
          </div>

          {/* Row 3: Quantity, Entry, Exit, SL, Target */}
          <div className="sp-profile-form-grid sp-profile-form-grid--5">
            <label className="sp-profile-field">
              <span>Quantity *</span>
              <input
                type="number"
                step="any"
                min="0"
                className="sp-profile-input sp-profile-num"
                placeholder="e.g. 75"
                value={draft.qty}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, qty: e.target.value }))
                }
              />
            </label>

            <label className="sp-profile-field">
              <span>Entry Price *</span>
              <input
                type="number"
                step="any"
                min="0"
                className="sp-profile-input sp-profile-num"
                placeholder="0.00"
                value={draft.entryPrice}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, entryPrice: e.target.value }))
                }
              />
            </label>

            <label className="sp-profile-field">
              <span>
                Exit Price {draft.status === "CLOSED" ? "*" : "(Opt)"}
              </span>
              <input
                type="number"
                step="any"
                min="0"
                className="sp-profile-input sp-profile-num"
                placeholder="0.00"
                value={draft.exitPrice}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, exitPrice: e.target.value }))
                }
              />
            </label>

            <label className="sp-profile-field">
              <span>Stop Loss</span>
              <input
                type="number"
                step="any"
                min="0"
                className="sp-profile-input sp-profile-num"
                placeholder="Structural SL"
                value={draft.stopLoss}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, stopLoss: e.target.value }))
                }
              />
            </label>

            <label className="sp-profile-field">
              <span>Target</span>
              <input
                type="number"
                step="any"
                min="0"
                className="sp-profile-input sp-profile-num"
                placeholder="Planned target"
                value={draft.target}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, target: e.target.value }))
                }
              />
            </label>
          </div>

          {/* Live Auto-Calculated Charges & Net P&L Preview */}
          {liveCalc ? (
            <div className="sp-profile-preview-strip" aria-live="polite">
              <div className="sp-profile-preview-metric">
                <span>Gross P&amp;L</span>
                <strong className="sp-profile-num">
                  {draft.status === "CLOSED"
                    ? fmtInr(liveCalc.charges.grossPnl)
                    : "Open"}
                </strong>
              </div>
              <div className="sp-profile-preview-metric">
                <span>Est. Charges</span>
                <strong className="sp-profile-num">
                  {fmtInr(liveCalc.charges.totalCharges)}
                </strong>
              </div>
              <div className="sp-profile-preview-metric">
                <span>Net P&amp;L</span>
                <strong
                  className={`sp-profile-num ${
                    draft.status !== "CLOSED"
                      ? ""
                      : liveCalc.charges.netPnl >= 0
                        ? "sp-profile-pos"
                        : "sp-profile-neg"
                  }`}
                >
                  {draft.status === "CLOSED"
                    ? fmtInr(liveCalc.charges.netPnl)
                    : "—"}
                </strong>
              </div>
              <div className="sp-profile-preview-metric">
                <span>Breakeven</span>
                <strong className="sp-profile-num">
                  {fmtPrice(liveCalc.charges.breakevenPoints, { decimals: 2 })} pts
                </strong>
              </div>
              <div className="sp-profile-preview-metric">
                <span>Realized R</span>
                <strong className="sp-profile-num">
                  {liveCalc.rMultiple !== null ? fmtR(liveCalc.rMultiple) : "—"}
                </strong>
              </div>
            </div>
          ) : null}

          {/* Row 4: Strategy Picker (68 catalog) + Custom Setup + Grade + MAE/MFE */}
          <div className="sp-profile-form-grid sp-profile-form-grid--4">
            <label className="sp-profile-field">
              <span>Strategy (68 Catalog)</span>
              <select
                className="sp-profile-input"
                value={draft.strategyId}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, strategyId: e.target.value }))
                }
              >
                <option value="">— Select strategy —</option>
                <optgroup
                  label={`Intraday (${ALL_INTRADAY_DESCRIPTORS.length})`}
                >
                  {ALL_INTRADAY_DESCRIPTORS.map((desc) => (
                    <option key={desc.id} value={desc.id}>
                      {desc.name} [{desc.group}]
                    </option>
                  ))}
                </optgroup>
                <optgroup label={`Swing (${ALL_SWING_DESCRIPTORS.length})`}>
                  {ALL_SWING_DESCRIPTORS.map((desc) => (
                    <option key={desc.id} value={desc.id}>
                      {desc.name} [{desc.group}]
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>

            <label className="sp-profile-field">
              <span>Custom Setup Tag</span>
              <input
                type="text"
                className="sp-profile-input"
                placeholder="e.g. Opening Range Retest"
                value={draft.customSetupTag}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    customSetupTag: e.target.value,
                  }))
                }
              />
            </label>

            <div className="sp-profile-field">
              <span className="sp-profile-field-row">
                <span>Execution Grade</span>
                <button
                  type="button"
                  className="sp-profile-inline-link"
                  onClick={() =>
                    setDraft((prev) => ({ ...prev, grade: recommendedGrade }))
                  }
                >
                  Suggest: {recommendedGrade}
                </button>
              </span>
              <div className="sp-profile-chip-row" role="group" aria-label="Trade grade">
                {TRADE_GRADES.map((g) => (
                  <button
                    key={g}
                    type="button"
                    aria-pressed={draft.grade === g}
                    className={`sp-profile-chip ${
                      draft.grade === g ? "is-active" : ""
                    }`}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        grade: prev.grade === g ? "" : g,
                      }))
                    }
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>

            <div className="sp-profile-form-grid sp-profile-form-grid--2">
              <label className="sp-profile-field">
                <span>MAE (₹/pts)</span>
                <input
                  type="number"
                  step="any"
                  className="sp-profile-input sp-profile-num"
                  placeholder="Optional"
                  value={draft.mae}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, mae: e.target.value }))
                  }
                />
              </label>
              <label className="sp-profile-field">
                <span>MFE (₹/pts)</span>
                <input
                  type="number"
                  step="any"
                  className="sp-profile-input sp-profile-num"
                  placeholder="Optional"
                  value={draft.mfe}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, mfe: e.target.value }))
                  }
                />
              </label>
            </div>
          </div>

          {/* Pre-Trade Rule Checklist */}
          {settings.defaultChecklistItems.length > 0 ? (
            <fieldset className="sp-profile-fieldset">
              <legend className="sp-profile-section-label">
                Pre-Trade Checklist ({checklistEval.passedCount}/
                {checklistEval.totalItems}
                {checklistEval.completionPct !== null
                  ? ` · ${checklistEval.completionPct}%`
                  : ""}
                )
              </legend>
              <div className="sp-profile-checklist-grid">
                {settings.defaultChecklistItems.map((item) => {
                  const checked = draft.checklistPassedIds.includes(item.id);
                  return (
                    <label key={item.id} className="sp-profile-check-item">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setDraft((prev) => ({
                            ...prev,
                            checklistPassedIds: toggleArrayItem(
                              prev.checklistPassedIds,
                              item.id,
                            ),
                          }))
                        }
                      />
                      <span>
                        {item.label}
                        {item.required ? (
                          <em className="sp-profile-req-tag">Required</em>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ) : null}

          {/* Psychology: Emotions Before / After & Mistakes */}
          <div className="sp-profile-form-grid sp-profile-form-grid--2">
            <div className="sp-profile-field">
              <span id="sp-tf-emo-before-label">Emotions Before Entry</span>
              <div
                className="sp-profile-chip-row"
                role="group"
                aria-labelledby="sp-tf-emo-before-label"
              >
                {EMOTION_TAGS.map((tag) => {
                  const active = draft.emotionsBefore.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      aria-pressed={active}
                      className={`sp-profile-chip ${active ? "is-active" : ""}`}
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          emotionsBefore: toggleArrayItem(
                            prev.emotionsBefore,
                            tag,
                          ),
                        }))
                      }
                    >
                      {formatTagLabel(tag)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="sp-profile-field">
              <span id="sp-tf-emo-after-label">Emotions After Exit</span>
              <div
                className="sp-profile-chip-row"
                role="group"
                aria-labelledby="sp-tf-emo-after-label"
              >
                {EMOTION_TAGS.map((tag) => {
                  const active = draft.emotionsAfter.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      aria-pressed={active}
                      className={`sp-profile-chip ${active ? "is-active" : ""}`}
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          emotionsAfter: toggleArrayItem(
                            prev.emotionsAfter,
                            tag,
                          ),
                        }))
                      }
                    >
                      {formatTagLabel(tag)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="sp-profile-field">
            <span id="sp-tf-mistakes-label">Execution Mistakes (if any)</span>
            <div
              className="sp-profile-chip-row"
              role="group"
              aria-labelledby="sp-tf-mistakes-label"
            >
              {MISTAKE_TAGS.map((tag) => {
                const active = draft.mistakes.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    className={`sp-profile-chip sp-profile-chip--warn ${
                      active ? "is-active" : ""
                    }`}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        mistakes: toggleArrayItem(prev.mistakes, tag),
                      }))
                    }
                  >
                    {formatTagLabel(tag)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Multi-Leg Execution Notes & Lesson Learned */}
          <div className="sp-profile-form-grid sp-profile-form-grid--2">
            <label className="sp-profile-field">
              <span>Trade &amp; Multi-Leg Execution Notes</span>
              <textarea
                rows={3}
                className="sp-profile-input sp-profile-textarea"
                placeholder="Context, partial exits / scaling legs, VWAP/PDH confluence..."
                value={draft.notes}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, notes: e.target.value }))
                }
              />
            </label>

            <label className="sp-profile-field">
              <span>Lesson Learned</span>
              <textarea
                rows={3}
                className="sp-profile-input sp-profile-textarea"
                placeholder="What worked, what to repeat or avoid next time..."
                value={draft.lessonLearned}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    lessonLearned: e.target.value,
                  }))
                }
              />
            </label>
          </div>

          <footer className="sp-profile-modal-footer">
            <Button
              size="SM"
              intent="secondary"
              disabled={isSubmitting}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="SM"
              intent="primary"
              loading={isSubmitting}
              disabled={isSubmitting}
              loadingText="Saving..."
              leadingIcon={<CheckMarkIcon size={14} />}
            >
              {initialTrade ? "Update Trade" : "Save Trade"}
            </Button>
          </footer>
        </form>
      </div>
    </div>
  );
});
