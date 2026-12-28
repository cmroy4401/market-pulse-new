// src/PROFILE_PAGE/PROFILE_PAGE.tsx
/**
 * ============================================================================
 * FILE: src/PROFILE_PAGE/PROFILE_PAGE.tsx — STEP 05 (FILE 11/13)
 * INSTITUTIONAL TRADING JOURNAL, ANALYTICS, CALCULATOR & PROFILE SHELL
 * ============================================================================
 *
 * Single Responsibility:
 *   Orchestrate the 100% client-side Stock Pulse Trading Journal workspace
 *   with zero backend dependencies, zero fake/demo trades, zero hardcoded
 *   trader persona, and strict `SHARED_LIB` / `STYLES_LIB` compliance:
 *     - Hydrates `trades`, `TraderProfileSettings`, and `dailyNotes` from
 *       IndexedDB (`stock_pulse_journal_v1`) on mount and surfaces an explicit
 *       warning banner whenever memory-fallback storage is active.
 *     - Renders sticky `PageBar` with `+ Log Trade`, `Import CSV`,
 *       `Backup JSON`, and `Settings` actions, plus editable trader summary
 *       strip and 8-metric institutional KPI ribbon (`tabular-nums`).
 *     - Switches smoothly across 6 `CapsuleSegmented` workspace tabs:
 *         1) `OVERVIEW`   — KPIs, 4 Recharts charts, Discipline Alerts,
 *                           Top Strategies, and clean empty-state CTA.
 *         2) `CALENDAR`   — IST Monthly P&L Calendar + day drill-down +
 *                           editable Daily Review Note.
 *         3) `TRADES`     — Filterable/sortable ledger + bulk 2-step delete.
 *         4) `ANALYTICS`  — 68-Strategy performance table, Symbol breakdown,
 *                           Weekday & 09:00–15:30 IST Hour heatmaps,
 *                           Discipline Score 5-pillar breakdown, and
 *                           Sharpe/Sortino/Calmar/MAE/MFE metrics.
 *         5) `CALCULATOR` — Live Indian statutory Charges Calculator +
 *                           R:R Position Sizer (Spot Equity & Options CE/PE).
 *         6) `SETTINGS`   — Trader profile & risk rules, Pre-Trade Checklist
 *                           editor, CSV Import/Export, JSON Backup/Restore,
 *                           read-only legacy localStorage notice, and 2-step
 *                           Clear All Trades confirmation.
 *     - Mounts `TRADE_FORM_MODAL` and `IMPORT_PREVIEW_MODAL` cleanly at shell
 *       root (zero inline CSV parser inside Settings).
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  UI primitives & formatters from `../SHARED_LIB`; pure engines
 *              & modals from `./JOURNAL_TYPES`, `./INDIA_CHARGES_CALC`,
 *              `./JOURNAL_DB`, `./JOURNAL_ANALYTICS`, `./DISCIPLINE_ENGINE`,
 *              `./PROFILE_CHARTS`, `./PNL_CALENDAR`, `./TRADE_FORM_MODAL`,
 *              `./TRADE_LOG_TABLE`, and `./IMPORT_PREVIEW_MODAL`.
 *   - Exports: `ProfileTabId`, `ProfilePageProps`, `PROFILE_PAGE`.
 *   - State:   IndexedDB-synced `trades`, `settings`, `dailyNotesByDate`,
 *              `storageStatus`, `activeTab`, `filter`, modal states,
 *              standalone calculator drafts, settings draft, and status toast.
 *
 * Connected Modules:
 *   - Upstream:   `src/SHARED_LIB`, `PROFILE_PAGE/*` (01–10).
 *   - Downstream: `src/PROFILE_PAGE/index.ts` (13/13) and app router.
 * ============================================================================
 */

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  AddCircleIcon,
  AlertTriangleIcon,
  Button,
  CapsuleSegmented,
  CheckMarkIcon,
  CloseIcon,
  fmtInr,
  fmtNum,
  fmtPct,
  fmtPrice,
  fmtR,
  formatDurationMs,
  GearIcon,
  InfoCircleIcon,
  PageBar,
  RefreshIcon,
  StockLogoBadge,
  TrendDownIcon,
  TrendUpIcon,
  type CapsuleSegmentedOption,
} from "../SHARED_LIB";
import {
  buildDisciplineAlerts,
  computeDisciplineScore,
  detectOvertradingDays,
  detectRevengeTrades,
} from "./DISCIPLINE_ENGINE";
import { IMPORT_PREVIEW_MODAL } from "./IMPORT_PREVIEW_MODAL";
import {
  calculatePositionSize,
  calculateTradeCharges,
  INDIA_CHARGE_RATES_EFFECTIVE_DATE,
} from "./INDIA_CHARGES_CALC";
import {
  buildDailyPnlMap,
  buildDailyPnlSeries,
  buildEquityCurve,
  buildHourHeatmap,
  buildMonthlyPnlSeries,
  buildRMultipleHistogram,
  buildStrategyPerformance,
  buildSymbolBreakdown,
  buildWeekdayBreakdown,
  computeJournalKpis,
  filterJournalTrades,
} from "./JOURNAL_ANALYTICS";
import {
  clearAllTrades,
  deleteTrade,
  deleteTradesBulk,
  exportTradesCsv,
  exportTradesJson,
  getJournalStorageStatus,
  getLegacyLocalStorageCount,
  importTradesJson,
  listDailyNotes,
  listTrades,
  loadProfileSettings,
  saveProfileSettings,
  upsertTrade,
  type BulkUpsertResult,
  type JournalStorageStatus,
} from "./JOURNAL_DB";
import {
  createDefaultJournalFilterState,
  createDefaultTraderProfileSettings,
  INSTRUMENT_TYPE_OPTIONS,
  TRADE_SIDES,
  TRADING_STYLES,
  type ChecklistItem,
  type DailyJournalNote,
  type InstrumentType,
  type JournalFilterState,
  type JournalTradeRecord,
  type TraderProfileSettings,
  type TradeSide,
  type TradingStyle,
} from "./JOURNAL_TYPES";
import { PNL_CALENDAR } from "./PNL_CALENDAR";
import { PROFILE_CHARTS } from "./PROFILE_CHARTS";
import { TRADE_FORM_MODAL } from "./TRADE_FORM_MODAL";
import { TRADE_LOG_TABLE } from "./TRADE_LOG_TABLE";

export type ProfileTabId =
  | "OVERVIEW"
  | "CALENDAR"
  | "TRADES"
  | "ANALYTICS"
  | "CALCULATOR"
  | "SETTINGS";

export interface ProfilePageProps {
  readonly initialTab?: ProfileTabId;
  readonly onOpenOnChart?: (trade: JournalTradeRecord) => void;
  readonly className?: string;
}

interface StatusBannerState {
  readonly tone: "info" | "ok" | "warn" | "critical";
  readonly message: string;
}

interface ChargesCalcDraft {
  readonly instrumentType: InstrumentType;
  readonly side: TradeSide;
  readonly entryPrice: string;
  readonly exitPrice: string;
  readonly qty: string;
  readonly brokeragePerOrderInr: string;
}

interface PositionSizerDraft {
  readonly instrumentType: InstrumentType;
  readonly side: TradeSide;
  readonly capitalInr: string;
  readonly riskPct: string;
  readonly entryPrice: string;
  readonly stopLoss: string;
  readonly target: string;
  readonly lotSize: string;
  readonly brokeragePerOrderInr: string;
}

interface SettingsFormDraft {
  readonly displayName: string;
  readonly tradingStyle: TradingStyle;
  readonly startingCapitalInr: string;
  readonly maxDailyLossInr: string;
  readonly maxTradesPerDay: string;
  readonly defaultRiskPct: string;
  readonly brokeragePerOrderInr: string;
  readonly defaultChecklistItems: readonly ChecklistItem[];
}

const TAB_OPTIONS: readonly CapsuleSegmentedOption<ProfileTabId>[] =
  Object.freeze([
    { value: "OVERVIEW", label: "Overview" },
    { value: "CALENDAR", label: "Calendar" },
    { value: "TRADES", label: "Trades" },
    { value: "ANALYTICS", label: "Analytics" },
    { value: "CALCULATOR", label: "Calculator" },
    { value: "SETTINGS", label: "Settings" },
  ]);

function parseNonNegativeOrFallback(raw: string, fallback: number): number {
  const n = Number(raw.trim());
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function parseOptionalFinite(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : undefined;
}

function settingsToDraft(settings: TraderProfileSettings): SettingsFormDraft {
  return {
    displayName: settings.displayName,
    tradingStyle: settings.tradingStyle,
    startingCapitalInr: String(settings.startingCapitalInr),
    maxDailyLossInr: String(settings.maxDailyLossInr),
    maxTradesPerDay: String(settings.maxTradesPerDay),
    defaultRiskPct: String(settings.defaultRiskPct),
    brokeragePerOrderInr: String(settings.brokeragePerOrderInr),
    defaultChecklistItems: settings.defaultChecklistItems.map((item) => ({
      ...item,
    })),
  };
}

function formatTradingStyleLabel(style: TradingStyle): string {
  const found = TRADING_STYLES.find((item) => item.value === style);
  return found ? found.label : style;
}

function triggerBrowserDownload(
  content: string,
  fileName: string,
  mimeType: string,
): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1_000);
}

function formatDateStamp(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}
/**
 * Master client-side Profile & Trading Journal page shell.
 */
export const PROFILE_PAGE = memo(function PROFILE_PAGE({
  initialTab = "OVERVIEW",
  onOpenOnChart,
  className = "",
}: ProfilePageProps) {
  const [activeTab, setActiveTab] = useState<ProfileTabId>(initialTab);
  const [isHydrating, setIsHydrating] = useState<boolean>(true);
  const [trades, setTrades] = useState<readonly JournalTradeRecord[]>([]);
  const [settings, setSettings] = useState<TraderProfileSettings>(() =>
    createDefaultTraderProfileSettings(),
  );
  const [dailyNotesByDate, setDailyNotesByDate] = useState<
    Readonly<Record<string, DailyJournalNote>>
  >({});
  const [storageStatus, setStorageStatus] = useState<JournalStorageStatus>(() =>
    getJournalStorageStatus(),
  );
  const [legacyCount] = useState<number>(() => getLegacyLocalStorageCount());

  const [filter, setFilter] = useState<JournalFilterState>(() =>
    createDefaultJournalFilterState(),
  );
  const [banner, setBanner] = useState<StatusBannerState | null>(null);
  const [isSavingSettings, setIsSavingSettings] = useState<boolean>(false);

  // Trade Form Modal state
  const [tradeModalOpen, setTradeModalOpen] = useState<boolean>(false);
  const [editingTrade, setEditingTrade] = useState<JournalTradeRecord | null>(
    null,
  );
  const [prefillDateKey, setPrefillDateKey] = useState<string | null>(null);

  // CSV Import Preview Modal state
  const [csvPreviewOpen, setCsvPreviewOpen] = useState<boolean>(false);
  const [csvFileName, setCsvFileName] = useState<string>("");
  const [csvText, setCsvText] = useState<string>("");

  // Settings Form & Danger Zone state
  const [settingsDraft, setSettingsDraft] = useState<SettingsFormDraft>(() =>
    settingsToDraft(createDefaultTraderProfileSettings()),
  );
  const [newChecklistLabel, setNewChecklistLabel] = useState<string>("");
  const [newChecklistRequired, setNewChecklistRequired] =
    useState<boolean>(true);
  const [confirmClearAll, setConfirmClearAll] = useState<boolean>(false);

  // Standalone Calculators state
  const [chargesDraft, setChargesDraft] = useState<ChargesCalcDraft>({
    instrumentType: "OPTION_CE",
    side: "LONG",
    entryPrice: "120",
    exitPrice: "155",
    qty: "75",
    brokeragePerOrderInr: "20",
  });
  const [sizerDraft, setSizerDraft] = useState<PositionSizerDraft>({
    instrumentType: "EQUITY_INTRADAY",
    side: "LONG",
    capitalInr: "100000",
    riskPct: "1",
    entryPrice: "500",
    stopLoss: "490",
    target: "525",
    lotSize: "1",
    brokeragePerOrderInr: "20",
  });

  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const hydrateFromDb = useCallback(async () => {
    setIsHydrating(true);
    try {
      const [loadedTrades, loadedSettings, loadedNotes] = await Promise.all([
        listTrades(),
        loadProfileSettings(),
        listDailyNotes(),
      ]);

      const notesMap: Record<string, DailyJournalNote> = {};
      for (const note of loadedNotes) {
        notesMap[note.dateKey] = note;
      }

      setTrades(loadedTrades);
      setSettings(loadedSettings);
      setSettingsDraft(settingsToDraft(loadedSettings));
      setDailyNotesByDate(notesMap);
      setStorageStatus(getJournalStorageStatus());

      setChargesDraft((prev) => ({
        ...prev,
        brokeragePerOrderInr: String(loadedSettings.brokeragePerOrderInr),
      }));
      setSizerDraft((prev) => ({
        ...prev,
        capitalInr: String(loadedSettings.startingCapitalInr),
        riskPct: String(loadedSettings.defaultRiskPct),
        brokeragePerOrderInr: String(loadedSettings.brokeragePerOrderInr),
      }));
    } catch (error) {
      setBanner({
        tone: "critical",
        message:
          error instanceof Error
            ? error.message
            : "Failed to load local trading journal.",
      });
    } finally {
      setIsHydrating(false);
    }
  }, []);

  useEffect(() => {
    void hydrateFromDb();
  }, [hydrateFromDb]);

  // Derived analytics & discipline computations
  const filteredTrades = useMemo(
    () => filterJournalTrades(trades, filter),
    [trades, filter],
  );

  const kpis = useMemo(
    () => computeJournalKpis(filteredTrades, settings.startingCapitalInr),
    [filteredTrades, settings.startingCapitalInr],
  );

  const equityCurve = useMemo(
    () => buildEquityCurve(filteredTrades, settings.startingCapitalInr),
    [filteredTrades, settings.startingCapitalInr],
  );

  const dailyMap = useMemo(
    () => buildDailyPnlMap(filteredTrades),
    [filteredTrades],
  );

  const allTradesDailyMap = useMemo(() => buildDailyPnlMap(trades), [trades]);

  const dailyPnlSeries = useMemo(
    () => buildDailyPnlSeries(dailyMap),
    [dailyMap],
  );

  const monthlyPnlSeries = useMemo(
    () => buildMonthlyPnlSeries(dailyMap),
    [dailyMap],
  );

  const rHistogram = useMemo(
    () => buildRMultipleHistogram(filteredTrades),
    [filteredTrades],
  );

  const weekdayBreakdown = useMemo(
    () => buildWeekdayBreakdown(filteredTrades),
    [filteredTrades],
  );

  const hourHeatmap = useMemo(
    () => buildHourHeatmap(filteredTrades),
    [filteredTrades],
  );

  const strategyPerformance = useMemo(
    () => buildStrategyPerformance(filteredTrades),
    [filteredTrades],
  );

  const symbolBreakdown = useMemo(
    () => buildSymbolBreakdown(filteredTrades),
    [filteredTrades],
  );

  const revengeFlags = useMemo(
    () => detectRevengeTrades(filteredTrades),
    [filteredTrades],
  );

  const overtradingDays = useMemo(
    () => detectOvertradingDays(dailyMap, settings.maxTradesPerDay),
    [dailyMap, settings.maxTradesPerDay],
  );

  const disciplineScore = useMemo(
    () => computeDisciplineScore(filteredTrades, dailyMap, settings),
    [filteredTrades, dailyMap, settings],
  );

  const disciplineAlerts = useMemo(
    () => buildDisciplineAlerts(filteredTrades, dailyMap, settings),
    [filteredTrades, dailyMap, settings],
  );

  // Standalone calculator derived results
  const standaloneChargesResult = useMemo(
    () =>
      calculateTradeCharges({
        instrumentType: chargesDraft.instrumentType,
        side: chargesDraft.side,
        entryPrice: parseNonNegativeOrFallback(chargesDraft.entryPrice, 0),
        exitPrice: parseOptionalFinite(chargesDraft.exitPrice),
        qty: parseNonNegativeOrFallback(chargesDraft.qty, 0),
        brokeragePerOrderInr: parseNonNegativeOrFallback(
          chargesDraft.brokeragePerOrderInr,
          settings.brokeragePerOrderInr,
        ),
      }),
    [chargesDraft, settings.brokeragePerOrderInr],
  );

  const standaloneSizerResult = useMemo(() => {
    const targetVal = parseOptionalFinite(sizerDraft.target);
    const lotVal = parseOptionalFinite(sizerDraft.lotSize);
    return calculatePositionSize({
      capitalInr: parseNonNegativeOrFallback(sizerDraft.capitalInr, 0),
      riskPct: parseNonNegativeOrFallback(sizerDraft.riskPct, 0),
      entryPrice: parseNonNegativeOrFallback(sizerDraft.entryPrice, 0),
      stopLoss: parseNonNegativeOrFallback(sizerDraft.stopLoss, 0),
      ...(targetVal !== undefined ? { target: targetVal } : {}),
      instrumentType: sizerDraft.instrumentType,
      side: sizerDraft.side,
      ...(lotVal !== undefined && lotVal >= 1 ? { lotSize: Math.floor(lotVal) } : {}),
      brokeragePerOrderInr: parseNonNegativeOrFallback(
        sizerDraft.brokeragePerOrderInr,
        settings.brokeragePerOrderInr,
      ),
    });
  }, [sizerDraft, settings.brokeragePerOrderInr]);

  // Trade CRUD handlers
  const openAddTrade = useCallback((dateKey?: string) => {
    setEditingTrade(null);
    setPrefillDateKey(dateKey ?? null);
    setTradeModalOpen(true);
  }, []);

  const openEditTrade = useCallback((trade: JournalTradeRecord) => {
    setEditingTrade(trade);
    setPrefillDateKey(null);
    setTradeModalOpen(true);
  }, []);

  const handleSaveTrade = useCallback(async (record: JournalTradeRecord) => {
    try {
      await upsertTrade(record);
      const refreshed = await listTrades();
      setTrades(refreshed);
      setStorageStatus(getJournalStorageStatus());
      setBanner({
        tone: "ok",
        message: `Saved ${record.symbol} (${record.side}, Qty ${record.qty}).`,
      });
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "Failed to save trade.";
      setBanner({ tone: "critical", message: msg });
      throw error;
    }
  }, []);

  const handleDeleteTrade = useCallback(async (tradeId: string) => {
    try {
      await deleteTrade(tradeId);
      const refreshed = await listTrades();
      setTrades(refreshed);
      setBanner({ tone: "info", message: "Trade deleted from local journal." });
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "Failed to delete trade.";
      setBanner({ tone: "critical", message: msg });
      throw error;
    }
  }, []);

  const handleDeleteSelectedTrades = useCallback(
    async (tradeIds: readonly string[]) => {
      try {
        const removedCount = await deleteTradesBulk(tradeIds);
        const refreshed = await listTrades();
        setTrades(refreshed);
        setBanner({
          tone: "info",
          message: `Deleted ${removedCount} selected trade${removedCount === 1 ? "" : "s"}.`,
        });
      } catch (error) {
        const msg =
          error instanceof Error
            ? error.message
            : "Failed to delete selected trades.";
        setBanner({ tone: "critical", message: msg });
        throw error;
      }
    },
    [],
  );

  const handleDailyNoteSaved = useCallback((note: DailyJournalNote) => {
    setDailyNotesByDate((prev) => ({
      ...prev,
      [note.dateKey]: note,
    }));
  }, []);

  // Import / Export handlers
  const triggerCsvPicker = useCallback(() => {
    csvInputRef.current?.click();
  }, []);

  const triggerJsonPicker = useCallback(() => {
    jsonInputRef.current?.click();
  }, []);

  const handleCsvFileSelected = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      try {
        const text = await file.text();
        setCsvFileName(file.name);
        setCsvText(text);
        setCsvPreviewOpen(true);
      } catch (error) {
        setBanner({
          tone: "critical",
          message:
            error instanceof Error
              ? error.message
              : "Could not read selected CSV file.",
        });
      }
    },
    [],
  );

  const handleCsvImported = useCallback(async (result: BulkUpsertResult) => {
    try {
      const refreshed = await listTrades();
      setTrades(refreshed);
      setStorageStatus(getJournalStorageStatus());
      setBanner({
        tone: "ok",
        message: `CSV import complete: ${result.inserted} inserted, ${result.updated} updated, ${result.skippedDuplicates} duplicate(s) skipped.`,
      });
    } catch {
      setBanner({
        tone: "warn",
        message: `Trades imported (${result.inserted} inserted), but refreshing the view failed — reload journal.`,
      });
    }
  }, []);

  const handleBackupJson = useCallback(async () => {
    try {
      const json = await exportTradesJson();
      triggerBrowserDownload(
        json,
        `stock-pulse-journal-${formatDateStamp()}.json`,
        "application/json;charset=utf-8",
      );
      setBanner({
        tone: "ok",
        message: "Exported full journal backup (settings, trades & daily notes).",
      });
    } catch (error) {
      setBanner({
        tone: "critical",
        message:
          error instanceof Error
            ? error.message
            : "Failed to generate JSON backup.",
      });
    }
  }, []);

  const handleExportCsv = useCallback(async () => {
    try {
      const csv = await exportTradesCsv(trades);
      triggerBrowserDownload(
        csv,
        `stock-pulse-trades-${formatDateStamp()}.csv`,
        "text/csv;charset=utf-8",
      );
      setBanner({
        tone: "ok",
        message: `Exported ${trades.length} trade(s) to CSV.`,
      });
    } catch (error) {
      setBanner({
        tone: "critical",
        message:
          error instanceof Error ? error.message : "Failed to export CSV.",
      });
    }
  }, [trades]);

  const handleJsonRestoreSelected = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      try {
        const raw = await file.text();
        const res = await importTradesJson(raw);
        await hydrateFromDb();
        const warnSuffix =
          res.warnings.length > 0 ? ` (${res.warnings.join(" ")})` : "";
        setBanner({
          tone: "ok",
          message: `Restored JSON backup: ${res.tradesInserted} new trades, ${res.tradesUpdated} updated, ${res.notesImported} daily notes.${warnSuffix}`,
        });
      } catch (error) {
        setBanner({
          tone: "critical",
          message:
            error instanceof Error
              ? error.message
              : "Failed to restore JSON backup.",
        });
      }
    },
    [hydrateFromDb],
  );

  // Settings handlers
  const handleSaveSettings = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (isSavingSettings) return;

      const parseStrict = (raw: string): number | null => {
        const cleaned = raw.replace(/[₹,\s]/g, "").trim();
        if (!cleaned) return null;
        const num = Number(cleaned);
        return Number.isFinite(num) ? num : null;
      };

      const capital = parseStrict(settingsDraft.startingCapitalInr);
      const maxLoss = parseStrict(settingsDraft.maxDailyLossInr);
      const maxTrades = parseStrict(settingsDraft.maxTradesPerDay);
      const riskPct = parseStrict(settingsDraft.defaultRiskPct);
      const brokerage = parseStrict(settingsDraft.brokeragePerOrderInr);

      const validationIssues: string[] = [];
      if (capital === null || capital <= 0) {
        validationIssues.push("Starting capital must be greater than zero.");
      }
      if (maxLoss === null || maxLoss < 0) {
        validationIssues.push("Max daily loss must be 0 or greater.");
      }
      if (maxTrades === null || maxTrades < 1) {
        validationIssues.push("Max trades per day must be at least 1.");
      }
      if (riskPct === null || riskPct <= 0 || riskPct > 100) {
        validationIssues.push("Default risk % must be between 0 and 100.");
      }
      if (brokerage === null || brokerage < 0) {
        validationIssues.push("Brokerage per order must be 0 or greater.");
      }

      if (validationIssues.length > 0) {
        setBanner({ tone: "critical", message: validationIssues.join(" ") });
        return;
      }

      const next: TraderProfileSettings = {
        displayName: settingsDraft.displayName.trim(),
        tradingStyle: settingsDraft.tradingStyle,
        startingCapitalInr: capital!,
        maxDailyLossInr: maxLoss!,
        maxTradesPerDay: Math.floor(maxTrades!),
        defaultRiskPct: riskPct!,
        brokeragePerOrderInr: brokerage!,
        defaultChecklistItems: settingsDraft.defaultChecklistItems,
        updatedAtMs: Date.now(),
      };

      setIsSavingSettings(true);
      try {
        const saved = await saveProfileSettings(next);
        setSettings(saved);
        setSettingsDraft(settingsToDraft(saved));
        setChargesDraft((prev) => ({
          ...prev,
          brokeragePerOrderInr: String(saved.brokeragePerOrderInr),
        }));
        setSizerDraft((prev) => ({
          ...prev,
          capitalInr: String(saved.startingCapitalInr),
          riskPct: String(saved.defaultRiskPct),
          brokeragePerOrderInr: String(saved.brokeragePerOrderInr),
        }));
        setStorageStatus(getJournalStorageStatus());
        setBanner({
          tone: "ok",
          message: "Trader profile & risk rules saved locally.",
        });
      } catch (error) {
        setBanner({
          tone: "critical",
          message:
            error instanceof Error
              ? error.message
              : "Failed to save profile settings.",
        });
      } finally {
        setIsSavingSettings(false);
      }
    },
    [settingsDraft, isSavingSettings],
  );

  const handleAddChecklistItem = useCallback(() => {
    const label = newChecklistLabel.trim();
    if (!label) return;
    const item: ChecklistItem = {
      id: `chk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      label,
      required: newChecklistRequired,
    };
    setSettingsDraft((prev) => ({
      ...prev,
      defaultChecklistItems: [...prev.defaultChecklistItems, item],
    }));
    setNewChecklistLabel("");
  }, [newChecklistLabel, newChecklistRequired]);

  const handleRemoveChecklistItem = useCallback((id: string) => {
    setSettingsDraft((prev) => ({
      ...prev,
      defaultChecklistItems: prev.defaultChecklistItems.filter(
        (item) => item.id !== id,
      ),
    }));
  }, []);

  const handleToggleChecklistRequired = useCallback((id: string) => {
    setSettingsDraft((prev) => ({
      ...prev,
      defaultChecklistItems: prev.defaultChecklistItems.map((item) =>
        item.id === id ? { ...item, required: !item.required } : item,
      ),
    }));
  }, []);

  const handleConfirmClearAllTrades = useCallback(async () => {
    try {
      await clearAllTrades();
      setTrades([]);
      setTradeModalOpen(false);
      setEditingTrade(null);
      setPrefillDateKey(null);
      setFilter(createDefaultJournalFilterState());
      setConfirmClearAll(false);
      setBanner({
        tone: "warn",
        message:
          "All trades cleared from IndexedDB. Profile settings and daily notes were kept.",
      });
    } catch (error) {
      setBanner({
        tone: "critical",
        message:
          error instanceof Error
            ? error.message
            : "Failed to clear trades from IndexedDB.",
      });
    }
  }, []);

  const traderDisplayTitle =
    settings.displayName.trim().length > 0
      ? settings.displayName.trim()
      : "Trader Profile (Name Not Set)";
  return (
    <div className={`sp-profile-page ${className}`.trim()}>
      {/* Hidden File Inputs for CSV Import & JSON Backup Restore */}
      <input
        ref={csvInputRef}
        type="file"
        accept=".csv,text/csv"
        aria-hidden="true"
        tabIndex={-1}
        className="sp-profile-sr-file"
        onChange={handleCsvFileSelected}
      />
      <input
        ref={jsonInputRef}
        type="file"
        accept=".json,application/json"
        aria-hidden="true"
        tabIndex={-1}
        className="sp-profile-sr-file"
        onChange={handleJsonRestoreSelected}
      />

      {/* Sticky Workspace PageBar */}
      <PageBar
        current="Profile & Journal"
        compactTitle="Journal"
        subtitle="100% Local IndexedDB"
        infoKey="Stock Journal"
        showThemeToggle={true}
      >
        <Button
          size="SM"
          intent="primary"
          leadingIcon={<AddCircleIcon size={14} />}
          onClick={() => openAddTrade()}
        >
          Log Trade
        </Button>
        <Button size="SM" intent="secondary" onClick={triggerCsvPicker}>
          Import CSV
        </Button>
        <Button size="SM" intent="secondary" onClick={handleBackupJson}>
          Backup JSON
        </Button>
        <Button
          size="SM"
          intent="tertiary"
          active={activeTab === "SETTINGS"}
          leadingIcon={<GearIcon size={14} />}
          onClick={() => setActiveTab("SETTINGS")}
        >
          Settings
        </Button>
      </PageBar>

      <div className="sp-profile-container">
        {/* IndexedDB Fallback Warning */}
        {storageStatus.warningMessage ? (
          <div
            className="sp-profile-alert sp-profile-alert--warn"
            role="alert"
          >
            <AlertTriangleIcon size={16} />
            <span>{storageStatus.warningMessage}</span>
          </div>
        ) : null}

        {/* Action Feedback Banner */}
        {banner ? (
          <div
            className={`sp-profile-alert sp-profile-alert--${banner.tone}`}
            role="status"
          >
            <span>{banner.message}</span>
            <Button
              size="XS"
              intent="tertiary"
              iconOnly={true}
              aria-label="Dismiss notification"
              onClick={() => setBanner(null)}
              leadingIcon={<CloseIcon size={13} />}
            />
          </div>
        ) : null}

        {/* Trader Profile Summary Header */}
        <section
          aria-label="Trader profile summary"
          className="sp-profile-card sp-profile-hero"
        >
          <div className="sp-profile-hero-left">
            <div className="sp-profile-avatar" aria-hidden="true">
              {settings.displayName.trim()
                ? settings.displayName
                    .trim()
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((w) => w.charAt(0).toUpperCase())
                    .join("")
                : "TR"}
            </div>
            <div>
              <h1 className="sp-profile-hero-name">{traderDisplayTitle}</h1>
              <div className="sp-profile-hero-meta">
                <span className="sp-profile-chip-mini">
                  {formatTradingStyleLabel(settings.tradingStyle)}
                </span>
                <span className="sp-profile-num">
                  Capital: {fmtInr(settings.startingCapitalInr)}
                </span>
                <span className="sp-profile-num">
                  Max Daily Loss: {fmtInr(settings.maxDailyLossInr)}
                </span>
                <span className="sp-profile-num">
                  Cap: {settings.maxTradesPerDay} trades/day
                </span>
                <span className="sp-profile-num">
                  Brokerage: ₹{settings.brokeragePerOrderInr}/order
                </span>
              </div>
            </div>
          </div>

          <div className="sp-profile-hero-right">
            <Button
              size="XS"
              intent="secondary"
              leadingIcon={<GearIcon size={12} />}
              onClick={() => setActiveTab("SETTINGS")}
            >
              {settings.displayName.trim() ? "Edit Profile" : "Set Profile"}
            </Button>
            <Button
              size="XS"
              intent="tertiary"
              iconOnly={true}
              aria-label="Reload journal from IndexedDB"
              onClick={() => void hydrateFromDb()}
              leadingIcon={<RefreshIcon size={13} />}
            />
          </div>
        </section>

        {/* Primary Workspace Navigation Tabs */}
        <div className="sp-profile-tabs-row">
          <CapsuleSegmented
            options={TAB_OPTIONS}
            value={activeTab}
            onChange={setActiveTab}
            size="S"
            role="radiogroup"
            scrollable={true}
            ariaLabel="Profile and trading journal sections"
          />
        </div>

        {/* Institutional KPI Strip */}
        {activeTab === "OVERVIEW" ||
        activeTab === "TRADES" ||
        activeTab === "ANALYTICS" ? (
          <section
            aria-label="Key trading performance metrics"
            className="sp-profile-kpi-grid"
          >
            <article className="sp-profile-kpi-card">
              <span className="sp-profile-kpi-label">Net P&amp;L</span>
              <strong
                className={`sp-profile-kpi-val sp-profile-num ${
                  kpis.netPnl > 0
                    ? "sp-profile-pos"
                    : kpis.netPnl < 0
                      ? "sp-profile-neg"
                      : ""
                }`}
              >
                {fmtInr(kpis.netPnl)}
              </strong>
              <span className="sp-profile-kpi-sub sp-profile-num">
                Gross {fmtInr(kpis.grossPnl)}
              </span>
            </article>

            <article className="sp-profile-kpi-card">
              <span className="sp-profile-kpi-label">Win Rate</span>
              <strong className="sp-profile-kpi-val sp-profile-num">
                {kpis.winRatePct !== null ? fmtPct(kpis.winRatePct, { sign: "never" }) : "—"}
              </strong>
              <span className="sp-profile-kpi-sub sp-profile-num">
                {kpis.winCount}W · {kpis.lossCount}L · {kpis.breakevenCount}BE
              </span>
            </article>

            <article className="sp-profile-kpi-card">
              <span className="sp-profile-kpi-label">Profit Factor</span>
              <strong className="sp-profile-kpi-val sp-profile-num">
                {kpis.profitFactor !== null
                  ? fmtNum(kpis.profitFactor, { decimals: 2 })
                  : "—"}
              </strong>
              <span className="sp-profile-kpi-sub sp-profile-num">
                Expectancy{" "}
                {kpis.expectancyInr !== null
                  ? fmtInr(kpis.expectancyInr)
                  : "—"}
              </span>
            </article>

            <article className="sp-profile-kpi-card">
              <span className="sp-profile-kpi-label">Avg R-Multiple</span>
              <strong className="sp-profile-kpi-val sp-profile-num">
                {kpis.avgR !== null ? fmtR(kpis.avgR) : "—"}
              </strong>
              <span className="sp-profile-kpi-sub sp-profile-num">
                Streak{" "}
                {kpis.currentStreak > 0
                  ? `+${kpis.currentStreak}W`
                  : kpis.currentStreak < 0
                    ? `${kpis.currentStreak}L`
                    : "0"}
              </span>
            </article>

            <article className="sp-profile-kpi-card">
              <span className="sp-profile-kpi-label">Max Drawdown</span>
              <strong className="sp-profile-kpi-val sp-profile-num sp-profile-neg">
                {kpis.maxDrawdownInr > 0
                  ? fmtInr(-kpis.maxDrawdownInr)
                  : fmtInr(0)}
              </strong>
              <span className="sp-profile-kpi-sub sp-profile-num">
                {kpis.maxDrawdownPct !== null
                  ? fmtPct(-kpis.maxDrawdownPct, { sign: "auto" })
                  : "—"}
              </span>
            </article>

            <article className="sp-profile-kpi-card">
              <span className="sp-profile-kpi-label">Discipline Score</span>
              <strong className="sp-profile-kpi-val sp-profile-num">
                {disciplineScore.overallScore !== null
                  ? `${disciplineScore.overallScore}/100`
                  : "—"}
              </strong>
              <span className="sp-profile-kpi-sub sp-profile-num">
                {disciplineScore.gradeLabel
                  ? `Grade ${disciplineScore.gradeLabel}`
                  : "No trades yet"}
              </span>
            </article>

            <article className="sp-profile-kpi-card">
              <span className="sp-profile-kpi-label">Statutory Charges</span>
              <strong className="sp-profile-kpi-val sp-profile-num">
                {fmtInr(kpis.totalCharges)}
              </strong>
              <span className="sp-profile-kpi-sub sp-profile-num">
                Retention{" "}
                {kpis.profitRetentionPct !== null
                  ? fmtPct(kpis.profitRetentionPct, { sign: "never" })
                  : "—"}
              </span>
            </article>

            <article className="sp-profile-kpi-card">
              <span className="sp-profile-kpi-label">Closed Trades</span>
              <strong className="sp-profile-kpi-val sp-profile-num">
                {kpis.tradeCount}
              </strong>
              <span className="sp-profile-kpi-sub sp-profile-num">
                Avg Hold{" "}
                {kpis.avgHoldingMs !== null
                  ? formatDurationMs(kpis.avgHoldingMs)
                  : "—"}
              </span>
            </article>
          </section>
        ) : null}

        {/* Loading Notice */}
        {isHydrating ? (
          <div className="sp-profile-card sp-profile-empty-state" role="status">
            <p className="sp-profile-muted-copy">
              Loading local trading journal from IndexedDB…
            </p>
          </div>
        ) : null}

        {/* TAB 1: OVERVIEW */}
        {!isHydrating && activeTab === "OVERVIEW" ? (
          <div className="sp-profile-tab-stack">
            {trades.length === 0 ? (
              <section className="sp-profile-card sp-profile-empty-state">
                <h2>Start Your Institutional Trading Journal</h2>
                <p className="sp-profile-muted-copy">
                  Zero sample data is preloaded. Record a real Equity or Option
                  (CE/PE) execution or import your broker CSV tradebook to
                  unlock equity curves, statutory charge audits, and discipline
                  tracking.
                </p>
                <div className="sp-profile-empty-actions">
                  <Button
                    size="M"
                    intent="primary"
                    leadingIcon={<AddCircleIcon size={16} />}
                    onClick={() => openAddTrade()}
                  >
                    Add Trade
                  </Button>
                  <Button
                    size="M"
                    intent="secondary"
                    onClick={triggerCsvPicker}
                  >
                    Import CSV
                  </Button>
                </div>
              </section>
            ) : null}

            <PROFILE_CHARTS
              equityCurve={equityCurve}
              dailyPnlSeries={dailyPnlSeries}
              monthlyPnlSeries={monthlyPnlSeries}
              rHistogram={rHistogram}
              startingCapitalInr={settings.startingCapitalInr}
            />

            <div className="sp-profile-two-col">
              {/* Discipline Alerts */}
              <section className="sp-profile-card">
                <header className="sp-profile-card-head">
                  <div>
                    <h3 className="sp-profile-card-title">Discipline Guard</h3>
                    <p className="sp-profile-card-sub">
                      Observational behavioral telemetry (non-advisory)
                    </p>
                  </div>
                  <span className="sp-profile-chip-mini sp-profile-num">
                    {disciplineScore.overallScore !== null
                      ? `${disciplineScore.overallScore}/100`
                      : "—"}
                  </span>
                </header>

                {disciplineAlerts.length === 0 ? (
                  <p className="sp-profile-muted-copy">
                    Log trades to evaluate stop-loss adherence, checklist
                    completion, revenge sequences, and daily trade caps.
                  </p>
                ) : (
                  <ul className="sp-profile-alert-list">
                    {disciplineAlerts.map((alert) => (
                      <li
                        key={alert.id}
                        className={`sp-profile-alert sp-profile-alert--${alert.severity}`}
                      >
                        <AlertTriangleIcon size={15} />
                        <div>
                          <strong>{alert.title}</strong>
                          <p className="sp-profile-alert-msg">
                            {alert.message}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Top Strategies */}
              <section className="sp-profile-card">
                <header className="sp-profile-card-head">
                  <div>
                    <h3 className="sp-profile-card-title">Top Strategies</h3>
                    <p className="sp-profile-card-sub">
                      Linked to 68-strategy Stock Pulse catalog
                    </p>
                  </div>
                  <Button
                    size="XS"
                    intent="tertiary"
                    onClick={() => setActiveTab("ANALYTICS")}
                  >
                    View All
                  </Button>
                </header>

                {strategyPerformance.length === 0 ? (
                  <p className="sp-profile-muted-copy">
                    Tag closed trades with a strategy to compare win rate,
                    average R, and net P&amp;L.
                  </p>
                ) : (
                  <div className="sp-profile-table-wrap">
                    <table className="sp-profile-table sp-profile-table--compact">
                      <thead>
                        <tr>
                          <th>Strategy</th>
                          <th className="sp-profile-align-right">Trades</th>
                          <th className="sp-profile-align-right">Win %</th>
                          <th className="sp-profile-align-right">Avg R</th>
                          <th className="sp-profile-align-right">Net P&amp;L</th>
                        </tr>
                      </thead>
                      <tbody>
                        {strategyPerformance.slice(0, 6).map((row) => (
                          <tr key={row.strategyId}>
                            <td>
                              <div className="sp-profile-trade-sym">
                                {row.name}
                              </div>
                              <div className="sp-profile-sub-cell">
                                {row.category} · {row.group}
                              </div>
                            </td>
                            <td className="sp-profile-align-right sp-profile-num">
                              {row.trades}
                            </td>
                            <td className="sp-profile-align-right sp-profile-num">
                              {row.winRatePct !== null
                                ? fmtPct(row.winRatePct, { sign: "never" })
                                : "—"}
                            </td>
                            <td className="sp-profile-align-right sp-profile-num">
                              {row.avgR !== null ? fmtR(row.avgR) : "—"}
                            </td>
                            <td
                              className={`sp-profile-align-right sp-profile-num ${
                                row.netPnl > 0
                                  ? "sp-profile-pos"
                                  : row.netPnl < 0
                                    ? "sp-profile-neg"
                                    : ""
                              }`}
                            >
                              {fmtInr(row.netPnl)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          </div>
        ) : null}

        {/* TAB 2: CALENDAR */}
        {!isHydrating && activeTab === "CALENDAR" ? (
          <PNL_CALENDAR
            trades={trades}
            dailyMap={allTradesDailyMap}
            dailyNotesByDate={dailyNotesByDate}
            settings={settings}
            onAddTradeForDate={(dateKey) => openAddTrade(dateKey)}
            onEditTrade={openEditTrade}
            onDailyNoteSaved={handleDailyNoteSaved}
          />
        ) : null}

        {/* TAB 3: TRADES */}
        {!isHydrating && activeTab === "TRADES" ? (
          <TRADE_LOG_TABLE
            trades={filteredTrades}
            totalTradeCount={trades.length}
            filter={filter}
            onFilterChange={setFilter}
            settings={settings}
            revengeFlags={revengeFlags}
            overtradingDays={overtradingDays}
            onEditTrade={openEditTrade}
            onDeleteTrade={handleDeleteTrade}
            onDeleteSelectedTrades={handleDeleteSelectedTrades}
            onAddTrade={() => openAddTrade()}
            onImportCsv={triggerCsvPicker}
            {...(onOpenOnChart ? { onOpenOnChart } : {})}
          />
        ) : null}

        {/* TAB 4: ANALYTICS */}
        {!isHydrating && activeTab === "ANALYTICS" ? (
          <div className="sp-profile-tab-stack">
            {/* Risk-Adjusted & Execution Diagnostics */}
            <section className="sp-profile-card">
              <h3 className="sp-profile-card-title">
                Risk-Adjusted &amp; Execution Telemetry
              </h3>
              <div className="sp-profile-stat-matrix">
                <div className="sp-profile-stat-cell">
                  <span>Sharpe (252d)</span>
                  <strong className="sp-profile-num">
                    {kpis.sharpe252 !== null ? fmtNum(kpis.sharpe252) : "—"}
                  </strong>
                </div>
                <div className="sp-profile-stat-cell">
                  <span>Sortino (252d)</span>
                  <strong className="sp-profile-num">
                    {kpis.sortino252 !== null ? fmtNum(kpis.sortino252) : "—"}
                  </strong>
                </div>
                <div className="sp-profile-stat-cell">
                  <span>Calmar Ratio</span>
                  <strong className="sp-profile-num">
                    {kpis.calmar !== null ? fmtNum(kpis.calmar) : "—"}
                  </strong>
                </div>
                <div className="sp-profile-stat-cell">
                  <span>Avg Win / Loss</span>
                  <strong className="sp-profile-num">
                    {kpis.avgWinInr !== null ? fmtInr(kpis.avgWinInr) : "—"} /{" "}
                    {kpis.avgLossInr !== null ? fmtInr(kpis.avgLossInr) : "—"}
                  </strong>
                </div>
                <div className="sp-profile-stat-cell">
                  <span>Best / Worst Trade</span>
                  <strong className="sp-profile-num">
                    {kpis.largestWin !== null ? fmtInr(kpis.largestWin) : "—"}{" "}
                    /{" "}
                    {kpis.largestLoss !== null ? fmtInr(kpis.largestLoss) : "—"}
                  </strong>
                </div>
                <div className="sp-profile-stat-cell">
                  <span>Best / Worst Streak</span>
                  <strong className="sp-profile-num">
                    +{kpis.bestWinStreak}W / -{kpis.worstLossStreak}L
                  </strong>
                </div>
                <div className="sp-profile-stat-cell">
                  <span>Avg MAE / MFE</span>
                  <strong className="sp-profile-num">
                    {kpis.avgMae !== null ? fmtNum(kpis.avgMae) : "—"} /{" "}
                    {kpis.avgMfe !== null ? fmtNum(kpis.avgMfe) : "—"}
                  </strong>
                </div>
                <div className="sp-profile-stat-cell">
                  <span>SL Defined %</span>
                  <strong className="sp-profile-num">
                    {disciplineScore.slDefinedPct !== null
                      ? fmtPct(disciplineScore.slDefinedPct, { sign: "never" })
                      : "—"}
                  </strong>
                </div>
                <div className="sp-profile-stat-cell">
                  <span>Checklist Avg %</span>
                  <strong className="sp-profile-num">
                    {disciplineScore.checklistCompletionPct !== null
                      ? fmtPct(disciplineScore.checklistCompletionPct, { sign: "never" })
                      : "—"}
                  </strong>
                </div>
                <div className="sp-profile-stat-cell">
                  <span>Daily Loss Cap Kept</span>
                  <strong className="sp-profile-num">
                    {disciplineScore.maxDailyLossRespectedPct !== null
                      ? fmtPct(disciplineScore.maxDailyLossRespectedPct, { sign: "never" })
                      : "—"}
                  </strong>
                </div>
                <div className="sp-profile-stat-cell">
                  <span>Revenge / Overtrade</span>
                  <strong className="sp-profile-num">
                    {disciplineScore.revengeTradeCount}t /{" "}
                    {disciplineScore.overtradingDayCount}d
                  </strong>
                </div>
                <div className="sp-profile-stat-cell">
                  <span>Graded Trades %</span>
                  <strong className="sp-profile-num">
                    {disciplineScore.gradeCompletenessPct !== null
                      ? fmtPct(disciplineScore.gradeCompletenessPct, { sign: "never" })
                      : "—"}
                  </strong>
                </div>
              </div>
            </section>

            {/* Weekday & IST Hour Heatmaps */}
            <div className="sp-profile-two-col">
              <section className="sp-profile-card">
                <h3 className="sp-profile-card-title">Weekday Breakdown</h3>
                <p className="sp-profile-card-sub">
                  Net P&amp;L and win rate by IST session day
                </p>
                <div className="sp-profile-heatmap-grid">
                  {weekdayBreakdown.map((row) => (
                    <div
                      key={row.weekdayIndex}
                      className={`sp-profile-heat-tile ${
                        row.trades === 0
                          ? ""
                          : row.netPnl > 0
                            ? "is-pos"
                            : row.netPnl < 0
                              ? "is-neg"
                              : ""
                      }`}
                    >
                      <span className="sp-profile-heat-label">{row.label}</span>
                      <strong className="sp-profile-num">
                        {fmtInr(row.netPnl)}
                      </strong>
                      <span className="sp-profile-sub-cell sp-profile-num">
                        {row.trades}t ·{" "}
                        {row.winRatePct !== null
                          ? fmtPct(row.winRatePct, { sign: "never" })
                          : "—"}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              <section className="sp-profile-card">
                <h3 className="sp-profile-card-title">
                  IST Session Hour Heatmap (09:00–15:30)
                </h3>
                <p className="sp-profile-card-sub">
                  Performance bucketed by trade entry time (IST)
                </p>
                <div className="sp-profile-heatmap-grid">
                  {hourHeatmap.map((slot) => (
                    <div
                      key={slot.slotKey}
                      className={`sp-profile-heat-tile ${
                        slot.trades === 0
                          ? ""
                          : slot.netPnl > 0
                            ? "is-pos"
                            : slot.netPnl < 0
                              ? "is-neg"
                              : ""
                      }`}
                    >
                      <span className="sp-profile-heat-label sp-profile-num">
                        {slot.label}
                      </span>
                      <strong className="sp-profile-num">
                        {fmtInr(slot.netPnl)}
                      </strong>
                      <span className="sp-profile-sub-cell sp-profile-num">
                        {slot.trades}t ·{" "}
                        {slot.winRatePct !== null
                          ? fmtPct(slot.winRatePct, { sign: "never" })
                          : "—"}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            </div>

            {/* Strategy 68-Catalog Scorecard */}
            <section className="sp-profile-card">
              <h3 className="sp-profile-card-title">
                Strategy Performance Scorecard
              </h3>
              <p className="sp-profile-card-sub">
                Aggregated across all tagged Intraday, Swing, and Custom setups
              </p>
              {strategyPerformance.length === 0 ? (
                <p className="sp-profile-muted-copy">
                  No closed trades in the current filter window.
                </p>
              ) : (
                <div className="sp-profile-table-wrap">
                  <table className="sp-profile-table">
                    <thead>
                      <tr>
                        <th>Strategy</th>
                        <th>Category / Group</th>
                        <th className="sp-profile-align-right">Trades</th>
                        <th className="sp-profile-align-right">Win %</th>
                        <th className="sp-profile-align-right">Avg R</th>
                        <th className="sp-profile-align-right">PF</th>
                        <th className="sp-profile-align-right">Expectancy</th>
                        <th className="sp-profile-align-right">Charges</th>
                        <th className="sp-profile-align-right">Net P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody>
                      {strategyPerformance.map((row) => (
                        <tr key={row.strategyId}>
                          <td className="sp-profile-trade-sym">{row.name}</td>
                          <td>
                            <span className="sp-profile-chip-mini">
                              {row.category}
                            </span>{" "}
                            <span className="sp-profile-sub-cell">
                              {row.group}
                            </span>
                          </td>
                          <td className="sp-profile-align-right sp-profile-num">
                            {row.trades}
                          </td>
                          <td className="sp-profile-align-right sp-profile-num">
                            {row.winRatePct !== null
                              ? fmtPct(row.winRatePct, { sign: "never" })
                              : "—"}
                          </td>
                          <td className="sp-profile-align-right sp-profile-num">
                            {row.avgR !== null ? fmtR(row.avgR) : "—"}
                          </td>
                          <td className="sp-profile-align-right sp-profile-num">
                            {row.profitFactor !== null
                              ? fmtNum(row.profitFactor)
                              : "—"}
                          </td>
                          <td className="sp-profile-align-right sp-profile-num">
                            {row.expectancyInr !== null
                              ? fmtInr(row.expectancyInr)
                              : "—"}
                          </td>
                          <td className="sp-profile-align-right sp-profile-num">
                            {fmtInr(row.charges)}
                          </td>
                          <td
                            className={`sp-profile-align-right sp-profile-num ${
                              row.netPnl > 0
                                ? "sp-profile-pos"
                                : row.netPnl < 0
                                  ? "sp-profile-neg"
                                  : ""
                            }`}
                          >
                            {fmtInr(row.netPnl)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Symbol Breakdown Table */}
            <section className="sp-profile-card">
              <h3 className="sp-profile-card-title">Symbol Breakdown</h3>
              {symbolBreakdown.length === 0 ? (
                <p className="sp-profile-muted-copy">
                  No closed trades to rank by symbol.
                </p>
              ) : (
                <div className="sp-profile-table-wrap">
                  <table className="sp-profile-table">
                    <thead>
                      <tr>
                        <th>Symbol</th>
                        <th className="sp-profile-align-right">Trades</th>
                        <th className="sp-profile-align-right">W / L</th>
                        <th className="sp-profile-align-right">Win %</th>
                        <th className="sp-profile-align-right">Avg R</th>
                        <th className="sp-profile-align-right">Charges</th>
                        <th className="sp-profile-align-right">Net P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody>
                      {symbolBreakdown.map((row) => (
                        <tr key={row.symbol}>
                          <td>
                            <div className="sp-profile-sym-cell">
                              <StockLogoBadge
                                symbol={row.symbol}
                                size="xs"
                                decorative={true}
                              />
                              <span className="sp-profile-trade-sym">
                                {row.symbol}
                              </span>
                            </div>
                          </td>
                          <td className="sp-profile-align-right sp-profile-num">
                            {row.trades}
                          </td>
                          <td className="sp-profile-align-right sp-profile-num">
                            {row.wins} / {row.losses}
                          </td>
                          <td className="sp-profile-align-right sp-profile-num">
                            {row.winRatePct !== null
                              ? fmtPct(row.winRatePct, { sign: "never" })
                              : "—"}
                          </td>
                          <td className="sp-profile-align-right sp-profile-num">
                            {row.avgR !== null ? fmtR(row.avgR) : "—"}
                          </td>
                          <td className="sp-profile-align-right sp-profile-num">
                            {fmtInr(row.charges)}
                          </td>
                          <td
                            className={`sp-profile-align-right sp-profile-num ${
                              row.netPnl > 0
                                ? "sp-profile-pos"
                                : row.netPnl < 0
                                  ? "sp-profile-neg"
                                  : ""
                            }`}
                          >
                            {fmtInr(row.netPnl)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        ) : null}

        {/* TAB 5: CALCULATOR */}
        {!isHydrating && activeTab === "CALCULATOR" ? (
          <div className="sp-profile-two-col">
            {/* Standalone India Charges Calculator */}
            <section className="sp-profile-card">
              <header className="sp-profile-card-head">
                <div>
                  <h3 className="sp-profile-card-title">
                    India NSE/BSE Charges Calculator
                  </h3>
                  <p className="sp-profile-card-sub">
                    Rates effective {INDIA_CHARGE_RATES_EFFECTIVE_DATE} · Equity
                    &amp; Options CE/PE
                  </p>
                </div>
              </header>

              <div className="sp-profile-form-grid sp-profile-form-grid--2">
                <label className="sp-profile-field">
                  <span>Instrument</span>
                  <select
                    className="sp-profile-input"
                    value={chargesDraft.instrumentType}
                    onChange={(e) =>
                      setChargesDraft((prev) => ({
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
                  <span>Side</span>
                  <select
                    className="sp-profile-input"
                    value={chargesDraft.side}
                    onChange={(e) =>
                      setChargesDraft((prev) => ({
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
                  <span>Entry Price (₹)</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="sp-profile-input sp-profile-num"
                    value={chargesDraft.entryPrice}
                    onChange={(e) =>
                      setChargesDraft((prev) => ({
                        ...prev,
                        entryPrice: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="sp-profile-field">
                  <span>Exit Price (₹)</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="sp-profile-input sp-profile-num"
                    value={chargesDraft.exitPrice}
                    onChange={(e) =>
                      setChargesDraft((prev) => ({
                        ...prev,
                        exitPrice: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="sp-profile-field">
                  <span>Quantity</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="sp-profile-input sp-profile-num"
                    value={chargesDraft.qty}
                    onChange={(e) =>
                      setChargesDraft((prev) => ({
                        ...prev,
                        qty: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="sp-profile-field">
                  <span>Brokerage / Order (₹)</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="sp-profile-input sp-profile-num"
                    value={chargesDraft.brokeragePerOrderInr}
                    onChange={(e) =>
                      setChargesDraft((prev) => ({
                        ...prev,
                        brokeragePerOrderInr: e.target.value,
                      }))
                    }
                  />
                </label>
              </div>

              <dl className="sp-profile-kv-list sp-profile-calc-results">
                <div>
                  <dt>Total Turnover</dt>
                  <dd className="sp-profile-num">
                    {fmtInr(standaloneChargesResult.totalTurnover)}
                  </dd>
                </div>
                <div>
                  <dt>Brokerage</dt>
                  <dd className="sp-profile-num">
                    {fmtInr(standaloneChargesResult.brokerage)}
                  </dd>
                </div>
                <div>
                  <dt>STT</dt>
                  <dd className="sp-profile-num">
                    {fmtInr(standaloneChargesResult.stt)}
                  </dd>
                </div>
                <div>
                  <dt>Exchange Txn</dt>
                  <dd className="sp-profile-num">
                    {fmtInr(standaloneChargesResult.exchangeTxn)}
                  </dd>
                </div>
                <div>
                  <dt>SEBI Fee</dt>
                  <dd className="sp-profile-num">
                    {fmtInr(standaloneChargesResult.sebiFee)}
                  </dd>
                </div>
                <div>
                  <dt>Stamp Duty</dt>
                  <dd className="sp-profile-num">
                    {fmtInr(standaloneChargesResult.stampDuty)}
                  </dd>
                </div>
                <div>
                  <dt>GST (18%)</dt>
                  <dd className="sp-profile-num">
                    {fmtInr(standaloneChargesResult.gst)}
                  </dd>
                </div>
                <div>
                  <dt>Total Charges</dt>
                  <dd className="sp-profile-num">
                    <strong>
                      {fmtInr(standaloneChargesResult.totalCharges)}
                    </strong>
                  </dd>
                </div>
                <div>
                  <dt>Points to Breakeven</dt>
                  <dd className="sp-profile-num">
                    {fmtPrice(standaloneChargesResult.breakevenPoints, {
                      decimals: 2,
                    })}
                  </dd>
                </div>
                <div>
                  <dt>Gross P&amp;L</dt>
                  <dd className="sp-profile-num">
                    {fmtInr(standaloneChargesResult.grossPnl)}
                  </dd>
                </div>
                <div>
                  <dt>Net P&amp;L</dt>
                  <dd
                    className={`sp-profile-num ${
                      standaloneChargesResult.netPnl > 0
                        ? "sp-profile-pos"
                        : standaloneChargesResult.netPnl < 0
                          ? "sp-profile-neg"
                          : ""
                    }`}
                  >
                    <strong>
                      {standaloneChargesResult.netPnl >= 0 ? (
                        <TrendUpIcon size={13} />
                      ) : (
                        <TrendDownIcon size={13} />
                      )}{" "}
                      {fmtInr(standaloneChargesResult.netPnl)}
                    </strong>
                  </dd>
                </div>
              </dl>
            </section>

            {/* Standalone R:R Position Sizer */}
            <section className="sp-profile-card">
              <header className="sp-profile-card-head">
                <div>
                  <h3 className="sp-profile-card-title">
                    Risk &amp; Position Sizer
                  </h3>
                  <p className="sp-profile-card-sub">
                    Fixed-fractional risk sizing with optional lot snapping
                  </p>
                </div>
              </header>

              <div className="sp-profile-form-grid sp-profile-form-grid--2">
                <label className="sp-profile-field">
                  <span>Instrument</span>
                  <select
                    className="sp-profile-input"
                    value={sizerDraft.instrumentType}
                    onChange={(e) =>
                      setSizerDraft((prev) => ({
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
                  <span>Side</span>
                  <select
                    className="sp-profile-input"
                    value={sizerDraft.side}
                    onChange={(e) =>
                      setSizerDraft((prev) => ({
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
                  <span>Account Capital (₹)</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="sp-profile-input sp-profile-num"
                    value={sizerDraft.capitalInr}
                    onChange={(e) =>
                      setSizerDraft((prev) => ({
                        ...prev,
                        capitalInr: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="sp-profile-field">
                  <span>Risk per Trade (%)</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="100"
                    className="sp-profile-input sp-profile-num"
                    value={sizerDraft.riskPct}
                    onChange={(e) =>
                      setSizerDraft((prev) => ({
                        ...prev,
                        riskPct: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="sp-profile-field">
                  <span>Entry Price (₹)</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="sp-profile-input sp-profile-num"
                    value={sizerDraft.entryPrice}
                    onChange={(e) =>
                      setSizerDraft((prev) => ({
                        ...prev,
                        entryPrice: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="sp-profile-field">
                  <span>Stop Loss (₹)</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="sp-profile-input sp-profile-num"
                    value={sizerDraft.stopLoss}
                    onChange={(e) =>
                      setSizerDraft((prev) => ({
                        ...prev,
                        stopLoss: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="sp-profile-field">
                  <span>Target (₹, Optional)</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="sp-profile-input sp-profile-num"
                    value={sizerDraft.target}
                    onChange={(e) =>
                      setSizerDraft((prev) => ({
                        ...prev,
                        target: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="sp-profile-field">
                  <span>Lot Size Snap (1 = Equity)</span>
                  <input
                    type="number"
                    step="1"
                    min="1"
                    className="sp-profile-input sp-profile-num"
                    value={sizerDraft.lotSize}
                    onChange={(e) =>
                      setSizerDraft((prev) => ({
                        ...prev,
                        lotSize: e.target.value,
                      }))
                    }
                  />
                </label>
              </div>

              {!standaloneSizerResult.isValid &&
              standaloneSizerResult.validationError ? (
                <div
                  className="sp-profile-alert sp-profile-alert--warn"
                  role="status"
                >
                  <AlertTriangleIcon size={15} />
                  <span>{standaloneSizerResult.validationError}</span>
                </div>
              ) : (
                <dl className="sp-profile-kv-list sp-profile-calc-results">
                  <div>
                    <dt>Recommended Qty</dt>
                    <dd className="sp-profile-num">
                      <strong>
                        {fmtNum(standaloneSizerResult.recommendedQty)}
                      </strong>
                    </dd>
                  </div>
                  <div>
                    <dt>Risk Budget</dt>
                    <dd className="sp-profile-num">
                      {fmtInr(standaloneSizerResult.riskAmountInr)}
                    </dd>
                  </div>
                  <div>
                    <dt>Per-Unit Risk</dt>
                    <dd className="sp-profile-num">
                      {fmtPrice(standaloneSizerResult.perShareRisk, {
                        decimals: 2,
                      })}{" "}
                      pts
                    </dd>
                  </div>
                  <div>
                    <dt>Notional Capital</dt>
                    <dd className="sp-profile-num">
                      {fmtInr(standaloneSizerResult.capitalRequiredInr)}
                    </dd>
                  </div>
                  <div>
                    <dt>Target R:R</dt>
                    <dd className="sp-profile-num">
                      {standaloneSizerResult.rMultipleTarget !== null
                        ? fmtR(standaloneSizerResult.rMultipleTarget)
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>Breakeven Win Rate</dt>
                    <dd className="sp-profile-num">
                      {standaloneSizerResult.breakevenWinRatePct !== null
                        ? fmtPct(standaloneSizerResult.breakevenWinRatePct, { sign: "never" })
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>Est. Round-Trip Charges</dt>
                    <dd className="sp-profile-num">
                      {fmtInr(
                        standaloneSizerResult.estimatedCharges.totalCharges,
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Est. Net Target Reward</dt>
                    <dd className="sp-profile-num sp-profile-pos">
                      {standaloneSizerResult.netRewardInr !== null
                        ? fmtInr(standaloneSizerResult.netRewardInr)
                        : "—"}
                    </dd>
                  </div>
                </dl>
              )}
            </section>
          </div>
        ) : null}

        {/* TAB 6: SETTINGS */}
        {!isHydrating && activeTab === "SETTINGS" ? (
          <div className="sp-profile-tab-stack">
            <form className="sp-profile-card" onSubmit={handleSaveSettings}>
              <header className="sp-profile-card-head">
                <div>
                  <h3 className="sp-profile-card-title">
                    Trader Profile &amp; Daily Risk Rules
                  </h3>
                  <p className="sp-profile-card-sub">
                    Stored locally in IndexedDB — never uploaded to any server
                  </p>
                </div>
                <Button
                  type="submit"
                  size="SM"
                  intent="primary"
                  loading={isSavingSettings}
                  disabled={isSavingSettings}
                  loadingText="Saving..."
                  leadingIcon={<CheckMarkIcon size={14} />}
                >
                  Save Profile
                </Button>
              </header>

              <div className="sp-profile-form-grid sp-profile-form-grid--3">
                <label className="sp-profile-field">
                  <span>Display Name</span>
                  <input
                    type="text"
                    className="sp-profile-input"
                    placeholder="Enter your trader name"
                    value={settingsDraft.displayName}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({
                        ...prev,
                        displayName: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="sp-profile-field">
                  <span>Primary Trading Style</span>
                  <select
                    className="sp-profile-input"
                    value={settingsDraft.tradingStyle}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({
                        ...prev,
                        tradingStyle: e.target.value as TradingStyle,
                      }))
                    }
                  >
                    {TRADING_STYLES.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="sp-profile-field">
                  <span>Starting Capital (₹)</span>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    className="sp-profile-input sp-profile-num"
                    value={settingsDraft.startingCapitalInr}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({
                        ...prev,
                        startingCapitalInr: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="sp-profile-field">
                  <span>Max Daily Loss Cap (₹)</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="sp-profile-input sp-profile-num"
                    value={settingsDraft.maxDailyLossInr}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({
                        ...prev,
                        maxDailyLossInr: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="sp-profile-field">
                  <span>Max Trades / Day</span>
                  <input
                    type="number"
                    step="1"
                    min="1"
                    className="sp-profile-input sp-profile-num"
                    value={settingsDraft.maxTradesPerDay}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({
                        ...prev,
                        maxTradesPerDay: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="sp-profile-field">
                  <span>Default Risk / Trade (%)</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    max="100"
                    className="sp-profile-input sp-profile-num"
                    value={settingsDraft.defaultRiskPct}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({
                        ...prev,
                        defaultRiskPct: e.target.value,
                      }))
                    }
                  />
                </label>

                <label className="sp-profile-field">
                  <span>Flat Brokerage / Order (₹)</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="sp-profile-input sp-profile-num"
                    value={settingsDraft.brokeragePerOrderInr}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({
                        ...prev,
                        brokeragePerOrderInr: e.target.value,
                      }))
                    }
                  />
                </label>
              </div>

              {/* Pre-Trade Checklist Editor */}
              <div className="sp-profile-settings-divider" />
              <h4 className="sp-profile-section-label">
                Pre-Trade Rule Checklist (
                {settingsDraft.defaultChecklistItems.length} rules)
              </h4>

              <ul className="sp-profile-checklist-editor">
                {settingsDraft.defaultChecklistItems.map((item) => (
                  <li key={item.id} className="sp-profile-checklist-editor-row">
                    <span>{item.label}</span>
                    <div className="sp-profile-row-actions">
                      <Button
                        size="XS"
                        intent={item.required ? "primary" : "secondary"}
                        onClick={() => handleToggleChecklistRequired(item.id)}
                      >
                        {item.required ? "Required" : "Optional"}
                      </Button>
                      <Button
                        size="XS"
                        intent="tertiary"
                        iconOnly={true}
                        aria-label={`Remove rule: ${item.label}`}
                        onClick={() => handleRemoveChecklistItem(item.id)}
                        leadingIcon={<CloseIcon size={13} />}
                      />
                    </div>
                  </li>
                ))}
              </ul>

              <div className="sp-profile-checklist-add">
                <input
                  type="text"
                  className="sp-profile-input"
                  placeholder="Add a pre-trade rule (e.g. Avoid first 5 minutes open noise)..."
                  value={newChecklistLabel}
                  onChange={(e) => setNewChecklistLabel(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddChecklistItem();
                    }
                  }}
                />
                <label className="sp-profile-check-inline">
                  <input
                    type="checkbox"
                    checked={newChecklistRequired}
                    onChange={(e) => setNewChecklistRequired(e.target.checked)}
                  />
                  <span>Required</span>
                </label>
                <Button
                  size="SM"
                  intent="secondary"
                  disabled={newChecklistLabel.trim().length === 0}
                  onClick={handleAddChecklistItem}
                >
                  Add Rule
                </Button>
              </div>
            </form>

            {/* Data Portability & Backup */}
            <section className="sp-profile-card">
              <h3 className="sp-profile-card-title">
                Data Portability &amp; Local Backup
              </h3>
              <p className="sp-profile-card-sub">
                CSV import opens the preview &amp; column-mapper modal before
                saving. JSON backups include settings, trades, and daily notes.
              </p>

              <div className="sp-profile-action-cluster">
                <Button size="SM" intent="primary" onClick={triggerCsvPicker}>
                  Import Broker CSV
                </Button>
                <Button
                  size="SM"
                  intent="secondary"
                  disabled={trades.length === 0}
                  onClick={handleExportCsv}
                >
                  Export Trades CSV
                </Button>
                <Button size="SM" intent="secondary" onClick={handleBackupJson}>
                  Backup Full JSON
                </Button>
                <Button
                  size="SM"
                  intent="secondary"
                  onClick={triggerJsonPicker}
                >
                  Restore JSON Backup
                </Button>
              </div>

              {legacyCount > 0 ? (
                <div
                  className="sp-profile-alert sp-profile-alert--info"
                  role="status"
                >
                  <InfoCircleIcon size={15} />
                  <span>
                    Detected {legacyCount} read-only record(s) in legacy browser{" "}
                    <code>localStorage</code>. Existing legacy keys are left
                    untouched.
                  </span>
                </div>
              ) : null}
            </section>

            {/* Danger Zone: 2-Step Inline Clear Trades */}
            <section className="sp-profile-card sp-profile-danger-card">
              <div className="sp-profile-card-head">
                <div>
                  <h3 className="sp-profile-card-title">Danger Zone</h3>
                  <p className="sp-profile-card-sub">
                    Permanently remove all {trades.length} trade(s) from local
                    IndexedDB. Export a JSON backup first.
                  </p>
                </div>

                <div className="sp-profile-row-actions">
                  {confirmClearAll ? (
                    <>
                      <Button
                        size="SM"
                        intent="critical"
                        lockWhilePending={true}
                        loadingText="Clearing..."
                        onClick={handleConfirmClearAllTrades}
                      >
                        Confirm Clear All ({trades.length})
                      </Button>
                      <Button
                        size="SM"
                        intent="secondary"
                        onClick={() => setConfirmClearAll(false)}
                      >
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="SM"
                      intent="critical"
                      disabled={trades.length === 0}
                      onClick={() => setConfirmClearAll(true)}
                    >
                      Clear All Trades
                    </Button>
                  )}
                </div>
              </div>
            </section>
          </div>
        ) : null}
      </div>

      {/* Add / Edit Trade Modal */}
      <TRADE_FORM_MODAL
        open={tradeModalOpen}
        initialTrade={editingTrade}
        initialDateKey={prefillDateKey}
        settings={settings}
        onClose={() => {
          setTradeModalOpen(false);
          setEditingTrade(null);
          setPrefillDateKey(null);
        }}
        onSave={handleSaveTrade}
      />

      {/* Broker CSV Import Preview Modal */}
      <IMPORT_PREVIEW_MODAL
        open={csvPreviewOpen}
        fileName={csvFileName}
        csvText={csvText}
        existingTrades={trades}
        brokeragePerOrderInr={settings.brokeragePerOrderInr}
        onClose={() => setCsvPreviewOpen(false)}
        onImported={handleCsvImported}
      />
    </div>
  );
});
