// src/PROFILE_PAGE/TRADE_LOG_TABLE.tsx
/**
 * ============================================================================
 * FILE: src/PROFILE_PAGE/TRADE_LOG_TABLE.tsx — STEP 05 (FILE 09/13)
 * FILTERABLE, SORTABLE TRADE LOG TABLE & MOBILE CARDS WITH BULK 2-STEP DELETE
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the Trading Journal execution ledger with zero fake data, strict
 *   WCAG AA semantics, and responsive desktop/mobile layouts:
 *     - Search input + filter controls (Date Range, Instrument, Outcome,
 *       Grade, Status, and 68-Strategy Catalog) synced to `JournalFilterState`.
 *     - 9 sortable columns (Date, Symbol, Type, Side, Qty, Net P&L, R, Grade,
 *       Discipline) with `font-variant-numeric: tabular-nums` alignment.
 *     - Row selection checkboxes + header Select-All (with indeterminate
 *       state) + selection count bar with 2-step inline `Delete Selected (N)`
 *       confirmation (zero `window.confirm`).
 *     - Expandable row details displaying full Indian statutory charges
 *       breakdown, checklist completion, Before/After emotions, mistakes,
 *       revenge/overtrading diagnostics, notes, and lesson learned.
 *     - Single-row Edit + 2-step inline Delete confirmation, plus an optional
 *       `Open Chart` button rendered ONLY when `onOpenOnChart` is provided
 *       (placeholder-free, wired later in STEP 09 `CHART_PAGE`).
 *     - Switches cleanly between dense desktop table and stacked mobile cards
 *       via `useIsMobile()`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `AddCircleIcon`, `AlertTriangleIcon`, `Button`, `ChartBarIcon`,
 *              `CheckMarkIcon`, `ChevronDownIcon`, `ChevronUpIcon`,
 *              `CloseIcon`, `FilterIcon`, `fmtInr`, `fmtNum`, `fmtPrice`,
 *              `fmtR`, `formatDurationMs`, `formatISTClock`, `formatISTDate`,
 *              `ResetIcon`, `SearchIcon`, `StockLogoBadge`, `toIstDateKey`,
 *              `useIsMobile` from `../SHARED_LIB`; `evaluateChecklistStatus`,
 *              `OvertradingDayFlag`, `RevengeTradeFlag` from
 *              `./DISCIPLINE_ENGINE`; contracts & catalogs from
 *              `./JOURNAL_TYPES`.
 *   - Exports: `TradeSortColumn`, `TradeSortDirection`, `TradeLogTableProps`,
 *              `TRADE_LOG_TABLE`.
 *   - State:   Local `sortCol`, `sortDir`, `expandedIds`, `selectedIds`,
 *              `confirmDeleteId`, `confirmBulkDelete`, and `showFilters`.
 *
 * Connected Modules:
 *   - Upstream:   `src/SHARED_LIB`, `JOURNAL_TYPES.ts` (01/13),
 *                 `DISCIPLINE_ENGINE.ts` (05/13).
 *   - Downstream: `PROFILE_PAGE.tsx` (11/13) and `index.ts` (13/13).
 * ============================================================================
 */

import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AddCircleIcon,
  AlertTriangleIcon,
  Button,
  ChartBarIcon,
  CheckMarkIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  FilterIcon,
  fmtInr,
  fmtNum,
  fmtPrice,
  fmtR,
  formatDurationMs,
  formatISTClock,
  formatISTDate,
  ResetIcon,
  SearchIcon,
  StockLogoBadge,
  toIstDateKey,
  useIsMobile,
} from "../SHARED_LIB";
import {
  evaluateChecklistStatus,
  type OvertradingDayFlag,
  type RevengeTradeFlag,
} from "./DISCIPLINE_ENGINE";
import {
  createDefaultJournalFilterState,
  DATE_RANGE_OPTIONS,
  formatInstrumentLabel,
  formatTagLabel,
  INSTRUMENT_TYPE_OPTIONS,
  JOURNAL_STRATEGY_CATALOG,
  OUTCOME_FILTER_OPTIONS,
  resolveTradeSetupLabel,
  TRADE_GRADES,
  TRADE_STATUSES,
  type InstrumentType,
  type JournalDateRange,
  type JournalFilterState,
  type JournalOutcomeFilter,
  type JournalTradeRecord,
  type TradeGrade,
  type TraderProfileSettings,
  type TradeStatus,
} from "./JOURNAL_TYPES";

export type TradeSortColumn =
  | "date"
  | "symbol"
  | "instrumentType"
  | "side"
  | "qty"
  | "netPnl"
  | "rMultiple"
  | "grade"
  | "discipline";

export type TradeSortDirection = "asc" | "desc";

export interface TradeLogTableProps {
  readonly trades: readonly JournalTradeRecord[];
  readonly totalTradeCount: number;
  readonly filter: JournalFilterState;
  readonly onFilterChange: (next: JournalFilterState) => void;
  readonly settings: TraderProfileSettings;
  readonly revengeFlags: readonly RevengeTradeFlag[];
  readonly overtradingDays: readonly OvertradingDayFlag[];
  readonly onEditTrade: (trade: JournalTradeRecord) => void;
  readonly onDeleteTrade: (tradeId: string) => void | Promise<void>;
  readonly onDeleteSelectedTrades: (
    tradeIds: readonly string[],
  ) => void | Promise<void>;
  readonly onAddTrade?: () => void;
  readonly onImportCsv?: () => void;
  readonly onOpenOnChart?: (trade: JournalTradeRecord) => void;
  readonly className?: string;
}

interface EnrichedTradeRow {
  readonly trade: JournalTradeRecord;
  readonly dateKey: string;
  readonly setupLabel: string;
  readonly revengeFlag: RevengeTradeFlag | null;
  readonly overtradingFlag: OvertradingDayFlag | null;
  readonly disciplineSeverity: number;
}

const GRADE_RANK: Readonly<Record<TradeGrade, number>> = Object.freeze({
  A: 4,
  B: 3,
  C: 2,
  D: 1,
});

function hasActiveFilters(filter: JournalFilterState): boolean {
  return (
    filter.dateRange !== "ALL" ||
    filter.instrumentType !== "ALL" ||
    filter.strategyId !== "ALL" ||
    filter.grade !== "ALL" ||
    filter.status !== "ALL" ||
    filter.outcome !== "ALL" ||
    filter.searchQuery.trim().length > 0
  );
}

function resolveTradeAnchorMs(trade: JournalTradeRecord): number {
  return typeof trade.exitTimeMs === "number" &&
    Number.isFinite(trade.exitTimeMs) &&
    trade.exitTimeMs >= trade.entryTimeMs
    ? trade.exitTimeMs
    : trade.entryTimeMs;
}

function compareOptionalNum(
  a: number | undefined,
  b: number | undefined,
  dir: TradeSortDirection,
): number {
  const aValid = typeof a === "number" && Number.isFinite(a);
  const bValid = typeof b === "number" && Number.isFinite(b);
  if (!aValid && !bValid) return 0;
  if (!aValid) return 1;
  if (!bValid) return -1;
  return dir === "asc" ? a - b : b - a;
}

function compareRows(
  a: EnrichedTradeRow,
  b: EnrichedTradeRow,
  col: TradeSortColumn,
  dir: TradeSortDirection,
): number {
  const mult = dir === "asc" ? 1 : -1;
  switch (col) {
    case "date":
      return (a.trade.entryTimeMs - b.trade.entryTimeMs) * mult;
    case "symbol":
      return a.trade.symbol.localeCompare(b.trade.symbol) * mult;
    case "instrumentType":
      return a.trade.instrumentType.localeCompare(b.trade.instrumentType) * mult;
    case "side":
      return a.trade.side.localeCompare(b.trade.side) * mult;
    case "qty":
      return (a.trade.qty - b.trade.qty) * mult;
    case "netPnl":
      return compareOptionalNum(a.trade.netPnl, b.trade.netPnl, dir);
    case "rMultiple":
      return compareOptionalNum(a.trade.rMultiple, b.trade.rMultiple, dir);
    case "grade": {
      const rankA = a.trade.grade ? GRADE_RANK[a.trade.grade] : 0;
      const rankB = b.trade.grade ? GRADE_RANK[b.trade.grade] : 0;
      return (rankA - rankB) * mult;
    }
    case "discipline":
      return (a.disciplineSeverity - b.disciplineSeverity) * mult;
  }
}

interface ExpandedDetailsProps {
  readonly row: EnrichedTradeRow;
  readonly settings: TraderProfileSettings;
}

const TradeExpandedDetails = memo(function TradeExpandedDetails({
  row,
  settings,
}: ExpandedDetailsProps) {
  const { trade, revengeFlag, overtradingFlag } = row;
  const checklistEval = evaluateChecklistStatus(
    trade.checklistPassedIds,
    settings.defaultChecklistItems,
  );
  const holdingMs =
    typeof trade.exitTimeMs === "number" &&
    Number.isFinite(trade.exitTimeMs) &&
    trade.exitTimeMs >= trade.entryTimeMs
      ? trade.exitTimeMs - trade.entryTimeMs
      : null;

  return (
    <div className="sp-profile-trade-details">
      {/* Execution Prices & Risk Parameters */}
      <div className="sp-profile-detail-grid">
        <div className="sp-profile-detail-block">
          <h5 className="sp-profile-section-label">Execution &amp; Risk</h5>
          <dl className="sp-profile-kv-list">
            <div>
              <dt>Entry</dt>
              <dd className="sp-profile-num">
                {fmtPrice(trade.entryPrice)} · {formatISTDate(trade.entryTimeMs)}{" "}
                {formatISTClock(trade.entryTimeMs)}
              </dd>
            </div>
            <div>
              <dt>Exit</dt>
              <dd className="sp-profile-num">
                {trade.exitPrice !== undefined
                  ? fmtPrice(trade.exitPrice)
                  : "Open"}
                {trade.exitTimeMs !== undefined
                  ? ` · ${formatISTDate(trade.exitTimeMs)} ${formatISTClock(trade.exitTimeMs)}`
                  : ""}
              </dd>
            </div>
            <div>
              <dt>Stop Loss / Target</dt>
              <dd className="sp-profile-num">
                {trade.stopLoss !== undefined ? fmtPrice(trade.stopLoss) : "—"}{" "}
                / {trade.target !== undefined ? fmtPrice(trade.target) : "—"}
              </dd>
            </div>
            <div>
              <dt>Holding Duration</dt>
              <dd className="sp-profile-num">
                {holdingMs !== null ? formatDurationMs(holdingMs) : "—"}
              </dd>
            </div>
            {trade.optionStrike !== undefined || trade.optionExpiry ? (
              <div>
                <dt>Option Contract</dt>
                <dd className="sp-profile-num">
                  {trade.optionStrike ?? "—"} {trade.optionExpiry ?? ""}
                </dd>
              </div>
            ) : null}
            {trade.mae !== undefined || trade.mfe !== undefined ? (
              <div>
                <dt>MAE / MFE</dt>
                <dd className="sp-profile-num">
                  {trade.mae !== undefined ? fmtNum(trade.mae) : "—"} /{" "}
                  {trade.mfe !== undefined ? fmtNum(trade.mfe) : "—"}
                </dd>
              </div>
            ) : null}
          </dl>
        </div>

        {/* Indian Statutory Charges Breakdown */}
        <div className="sp-profile-detail-block">
          <h5 className="sp-profile-section-label">Statutory Charges (INR)</h5>
          <dl className="sp-profile-kv-list">
            <div>
              <dt>Gross P&amp;L</dt>
              <dd className="sp-profile-num">
                {trade.grossPnl !== undefined ? fmtInr(trade.grossPnl) : "—"}
              </dd>
            </div>
            <div>
              <dt>Brokerage</dt>
              <dd className="sp-profile-num">
                {fmtInr(trade.charges.brokerage)}
              </dd>
            </div>
            <div>
              <dt>STT</dt>
              <dd className="sp-profile-num">{fmtInr(trade.charges.stt)}</dd>
            </div>
            <div>
              <dt>Exchange Txn / SEBI</dt>
              <dd className="sp-profile-num">
                {fmtInr(trade.charges.exchangeTxn)} /{" "}
                {fmtInr(trade.charges.sebiFee)}
              </dd>
            </div>
            <div>
              <dt>Stamp Duty / GST (18%)</dt>
              <dd className="sp-profile-num">
                {fmtInr(trade.charges.stampDuty)} / {fmtInr(trade.charges.gst)}
              </dd>
            </div>
            <div>
              <dt>Total Charges</dt>
              <dd className="sp-profile-num">
                <strong>{fmtInr(trade.charges.totalCharges)}</strong>
              </dd>
            </div>
          </dl>
        </div>

        {/* Psychology, Checklist & Discipline Flags */}
        <div className="sp-profile-detail-block">
          <h5 className="sp-profile-section-label">
            Discipline &amp; Psychology
          </h5>
          <div className="sp-profile-detail-meta">
            <span>
              Checklist:{" "}
              <strong className="sp-profile-num">
                {checklistEval.totalItems > 0
                  ? `${checklistEval.passedCount}/${checklistEval.totalItems} (${checklistEval.completionPct ?? 0}%)`
                  : "Not configured"}
              </strong>
            </span>

            {revengeFlag ? (
              <span className="sp-profile-badge sp-profile-badge--critical">
                <AlertTriangleIcon size={12} /> Revenge Flag
                {revengeFlag.minutesAfterLoss !== null
                  ? ` (${revengeFlag.minutesAfterLoss}m after loss)`
                  : ""}
              </span>
            ) : null}

            {overtradingFlag ? (
              <span className="sp-profile-badge sp-profile-badge--warn">
                <AlertTriangleIcon size={12} /> Overtrading Day (
                {overtradingFlag.tradeCount} trades)
              </span>
            ) : null}
          </div>

          {trade.emotionsBefore.length > 0 ? (
            <div className="sp-profile-tag-group">
              <span className="sp-profile-muted-copy">Before:</span>
              {trade.emotionsBefore.map((tag) => (
                <span key={`eb-${tag}`} className="sp-profile-chip-mini">
                  {formatTagLabel(tag)}
                </span>
              ))}
            </div>
          ) : null}

          {trade.emotionsAfter.length > 0 ? (
            <div className="sp-profile-tag-group">
              <span className="sp-profile-muted-copy">After:</span>
              {trade.emotionsAfter.map((tag) => (
                <span key={`ea-${tag}`} className="sp-profile-chip-mini">
                  {formatTagLabel(tag)}
                </span>
              ))}
            </div>
          ) : null}

          {trade.mistakes.length > 0 ? (
            <div className="sp-profile-tag-group">
              <span className="sp-profile-muted-copy">Mistakes:</span>
              {trade.mistakes.map((tag) => (
                <span
                  key={`mk-${tag}`}
                  className="sp-profile-badge sp-profile-badge--warn"
                >
                  {formatTagLabel(tag)}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {/* Notes & Lesson Learned */}
      {trade.notes || trade.lessonLearned ? (
        <div className="sp-profile-detail-notes">
          {trade.notes ? (
            <div>
              <span className="sp-profile-section-label">Execution Notes</span>
              <p className="sp-profile-note-text">{trade.notes}</p>
            </div>
          ) : null}
          {trade.lessonLearned ? (
            <div>
              <span className="sp-profile-section-label">Lesson Learned</span>
              <p className="sp-profile-note-text">{trade.lessonLearned}</p>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
/**
 * Filterable, sortable trade ledger supporting desktop tabular view and
 * mobile card view, expandable trade diagnostics, bulk selection with 2-step
 * delete confirmation, and optional chart handoff.
 */
export const TRADE_LOG_TABLE = memo(function TRADE_LOG_TABLE({
  trades,
  totalTradeCount,
  filter,
  onFilterChange,
  settings,
  revengeFlags,
  overtradingDays,
  onEditTrade,
  onDeleteTrade,
  onDeleteSelectedTrades,
  onAddTrade,
  onImportCsv,
  onOpenOnChart,
  className = "",
}: TradeLogTableProps) {
  const isMobile = useIsMobile();

  const [sortState, setSortState] = useState<{
    readonly col: TradeSortColumn;
    readonly dir: TradeSortDirection;
  }>({ col: "date", dir: "desc" });
  const sortCol = sortState.col;
  const sortDir = sortState.dir;
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState<boolean>(false);
  const [showFilters, setShowFilters] = useState<boolean>(true);
  const [actionError, setActionError] = useState<string | null>(null);

  const selectAllRef = useRef<HTMLInputElement | null>(null);

  const revengeById = useMemo(() => {
    const map = new Map<string, RevengeTradeFlag>();
    for (const flag of revengeFlags) map.set(flag.tradeId, flag);
    return map;
  }, [revengeFlags]);

  const overtradingByDate = useMemo(() => {
    const map = new Map<string, OvertradingDayFlag>();
    for (const day of overtradingDays) map.set(day.dateKey, day);
    return map;
  }, [overtradingDays]);

  const sortedRows = useMemo<readonly EnrichedTradeRow[]>(() => {
    const enriched: EnrichedTradeRow[] = trades.map((trade) => {
      const dateKey = String(toIstDateKey(new Date(resolveTradeAnchorMs(trade))));
      const revengeFlag = revengeById.get(trade.id) ?? null;
      const overtradingFlag = overtradingByDate.get(dateKey) ?? null;
      const disciplineSeverity =
        (revengeFlag ? 2 : 0) + (overtradingFlag ? 1 : 0);

      return {
        trade,
        dateKey,
        setupLabel: resolveTradeSetupLabel(
          trade.strategyId,
          trade.customSetupTag,
        ),
        revengeFlag,
        overtradingFlag,
        disciplineSeverity,
      };
    });

    enriched.sort((a, b) => compareRows(a, b, sortCol, sortDir));
    return enriched;
  }, [trades, revengeById, overtradingByDate, sortCol, sortDir]);

  // Prune selections and expanded rows whenever visible trade list changes
  useEffect(() => {
    const visibleIds = new Set(trades.map((t) => t.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (visibleIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
    setExpandedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (visibleIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
    setConfirmDeleteId((prev) => (prev && !visibleIds.has(prev) ? null : prev));
  }, [trades]);

  const visibleCount = sortedRows.length;
  const selectedCount = selectedIds.size;
  const allSelected = visibleCount > 0 && selectedCount === visibleCount;
  const partiallySelected = selectedCount > 0 && selectedCount < visibleCount;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = partiallySelected;
    }
  }, [partiallySelected, isMobile, visibleCount]);

  useEffect(() => {
    if (selectedCount === 0) setConfirmBulkDelete(false);
  }, [selectedCount]);

  const handleSort = useCallback((col: TradeSortColumn) => {
    setSortState((prev) => {
      if (prev.col === col) {
        return { col, dir: prev.dir === "asc" ? "desc" : "asc" };
      }
      return {
        col,
        dir: col === "symbol" || col === "instrumentType" ? "asc" : "desc",
      };
    });
  }, []);

  const toggleExpand = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectRow = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(sortedRows.map((row) => row.trade.id)));
    }
  }, [allSelected, sortedRows]);

  const handleConfirmSingleDelete = useCallback(
    async (tradeId: string) => {
      setActionError(null);
      try {
        await onDeleteTrade(tradeId);
        setConfirmDeleteId(null);
      } catch (error) {
        setActionError(
          error instanceof Error ? error.message : "Failed to delete trade.",
        );
      }
    },
    [onDeleteTrade],
  );

  const handleConfirmBulkDelete = useCallback(async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setActionError(null);
    try {
      await onDeleteSelectedTrades(ids);
      setSelectedIds(new Set());
      setConfirmBulkDelete(false);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Failed to delete selected trades.",
      );
    }
  }, [selectedIds, onDeleteSelectedTrades]);

  const resetFilters = useCallback(() => {
    onFilterChange(createDefaultJournalFilterState());
  }, [onFilterChange]);

  const updateFilter = useCallback(
    <K extends keyof JournalFilterState>(
      key: K,
      value: JournalFilterState[K],
    ) => {
      onFilterChange({ ...filter, [key]: value });
    },
    [filter, onFilterChange],
  );

  const filtersActive = hasActiveFilters(filter);

  const renderSortIndicator = (col: TradeSortColumn) => {
    if (sortCol !== col) return null;
    return sortDir === "asc" ? (
      <ChevronUpIcon size={12} />
    ) : (
      <ChevronDownIcon size={12} />
    );
  };

  const renderRowActions = (trade: JournalTradeRecord) => {
    const isConfirming = confirmDeleteId === trade.id;
    return (
      <div className="sp-profile-row-actions">
        {onOpenOnChart ? (
          <Button
            size="XS"
            intent="tertiary"
            leadingIcon={<ChartBarIcon size={12} />}
            onClick={() => onOpenOnChart(trade)}
          >
            Open Chart
          </Button>
        ) : null}

        <Button
          size="XS"
          intent="secondary"
          onClick={() => onEditTrade(trade)}
        >
          Edit
        </Button>

        {isConfirming ? (
          <>
            <Button
              size="XS"
              intent="critical"
              lockWhilePending={true}
              loadingText="Deleting..."
              onClick={() => handleConfirmSingleDelete(trade.id)}
            >
              Confirm
            </Button>
            <Button
              size="XS"
              intent="tertiary"
              onClick={() => setConfirmDeleteId(null)}
            >
              Cancel
            </Button>
          </>
        ) : (
          <Button
            size="XS"
            intent="tertiary"
            onClick={() => setConfirmDeleteId(trade.id)}
          >
            Delete
          </Button>
        )}
      </div>
    );
  };

  const renderDisciplineBadges = (row: EnrichedTradeRow) => {
    if (!row.revengeFlag && !row.overtradingFlag) {
      return (
        <span className="sp-profile-badge sp-profile-badge--ok">
          <CheckMarkIcon size={11} /> Clean
        </span>
      );
    }
    return (
      <div className="sp-profile-badge-stack">
        {row.revengeFlag ? (
          <span className="sp-profile-badge sp-profile-badge--critical">
            <AlertTriangleIcon size={11} /> Revenge
          </span>
        ) : null}
        {row.overtradingFlag ? (
          <span className="sp-profile-badge sp-profile-badge--warn">
            <AlertTriangleIcon size={11} /> Overtrade
          </span>
        ) : null}
      </div>
    );
  };

  return (
    <section
      aria-label="Trade log table"
      className={`sp-profile-card sp-profile-table-section ${className}`.trim()}
    >
      {/* Search & Filter Toggle Toolbar */}
      <div className="sp-profile-table-toolbar">
        <div className="sp-profile-search-box">
          <SearchIcon size={14} />
          <input
            type="search"
            aria-label="Search trades by symbol, strategy, or notes"
            className="sp-profile-input sp-profile-input--with-icon"
            placeholder="Search symbol, setup, notes..."
            value={filter.searchQuery}
            onChange={(e) => updateFilter("searchQuery", e.target.value)}
          />
          {filter.searchQuery ? (
            <button
              type="button"
              className="sp-profile-clear-input"
              aria-label="Clear search query"
              onClick={() => updateFilter("searchQuery", "")}
            >
              <CloseIcon size={13} />
            </button>
          ) : null}
        </div>

        <div className="sp-profile-toolbar-right">
          <span className="sp-profile-muted-copy sp-profile-num">
            {visibleCount} of {totalTradeCount} trade
            {totalTradeCount === 1 ? "" : "s"}
          </span>

          <Button
            size="XS"
            intent="secondary"
            active={showFilters}
            leadingIcon={<FilterIcon size={12} />}
            onClick={() => setShowFilters((prev) => !prev)}
          >
            Filters
          </Button>

          {filtersActive ? (
            <Button
              size="XS"
              intent="tertiary"
              leadingIcon={<ResetIcon size={12} />}
              onClick={resetFilters}
            >
              Reset
            </Button>
          ) : null}
        </div>
      </div>

      {/* Collapsible Filter Controls */}
      {showFilters ? (
        <div className="sp-profile-filter-bar">
          {/* Date Range Pills */}
          <div className="sp-profile-pill-group" role="group" aria-label="Date range filter">
            {DATE_RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={filter.dateRange === opt.value}
                className={`sp-profile-chip ${
                  filter.dateRange === opt.value ? "is-active" : ""
                }`}
                onClick={() =>
                  updateFilter("dateRange", opt.value as JournalDateRange)
                }
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Outcome Pills */}
          <div className="sp-profile-pill-group" role="group" aria-label="Outcome filter">
            {OUTCOME_FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={filter.outcome === opt.value}
                className={`sp-profile-chip ${
                  filter.outcome === opt.value ? "is-active" : ""
                }`}
                onClick={() =>
                  updateFilter("outcome", opt.value as JournalOutcomeFilter)
                }
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Dropdown Filters: Instrument, Grade, Status, Strategy */}
          <div className="sp-profile-filter-selects">
            <select
              aria-label="Filter by instrument type"
              className="sp-profile-input sp-profile-input--compact"
              value={filter.instrumentType}
              onChange={(e) =>
                updateFilter(
                  "instrumentType",
                  e.target.value as InstrumentType | "ALL",
                )
              }
            >
              <option value="ALL">All Instruments</option>
              {INSTRUMENT_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by execution grade"
              className="sp-profile-input sp-profile-input--compact"
              value={filter.grade}
              onChange={(e) =>
                updateFilter("grade", e.target.value as TradeGrade | "ALL")
              }
            >
              <option value="ALL">All Grades</option>
              {TRADE_GRADES.map((g) => (
                <option key={g} value={g}>
                  Grade {g}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by status"
              className="sp-profile-input sp-profile-input--compact"
              value={filter.status}
              onChange={(e) =>
                updateFilter("status", e.target.value as TradeStatus | "ALL")
              }
            >
              <option value="ALL">All Statuses</option>
              {TRADE_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by strategy"
              className="sp-profile-input sp-profile-input--compact"
              value={filter.strategyId}
              onChange={(e) => updateFilter("strategyId", e.target.value)}
            >
              <option value="ALL">All Strategies</option>
              {JOURNAL_STRATEGY_CATALOG.map((meta) => (
                <option key={meta.id} value={meta.id}>
                  {meta.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      ) : null}

      {/* Bulk Selection Bar (Visible when >= 1 row selected) */}
      {selectedCount > 0 ? (
        <div className="sp-profile-bulk-bar" role="status" aria-live="polite">
          <span className="sp-profile-num">
            <strong>{selectedCount}</strong> trade
            {selectedCount === 1 ? "" : "s"} selected
          </span>
          <div className="sp-profile-bulk-actions">
            <Button
              size="XS"
              intent="tertiary"
              onClick={() => setSelectedIds(new Set())}
            >
              Clear Selection
            </Button>

            {confirmBulkDelete ? (
              <>
                <Button
                  size="XS"
                  intent="critical"
                  lockWhilePending={true}
                  loadingText="Deleting..."
                  onClick={handleConfirmBulkDelete}
                >
                  Confirm Delete ({selectedCount})
                </Button>
                <Button
                  size="XS"
                  intent="secondary"
                  onClick={() => setConfirmBulkDelete(false)}
                >
                  Cancel
                </Button>
              </>
            ) : (
              <Button
                size="XS"
                intent="critical"
                onClick={() => setConfirmBulkDelete(true)}
              >
                Delete Selected ({selectedCount})
              </Button>
            )}
          </div>
        </div>
      ) : null}

      {/* Empty States */}
      {totalTradeCount === 0 ? (
        <div className="sp-profile-empty-state">
          <h4>Your trading journal is empty</h4>
          <p className="sp-profile-muted-copy">
            Log your first real Equity or Options trade, or import a broker CSV
            tradebook. Everything stays 100% local in IndexedDB.
          </p>
          <div className="sp-profile-empty-actions">
            {onAddTrade ? (
              <Button
                size="SM"
                intent="primary"
                leadingIcon={<AddCircleIcon size={14} />}
                onClick={onAddTrade}
              >
                Add Trade
              </Button>
            ) : null}
            {onImportCsv ? (
              <Button size="SM" intent="secondary" onClick={onImportCsv}>
                Import CSV
              </Button>
            ) : null}
          </div>
        </div>
      ) : visibleCount === 0 ? (
        <div className="sp-profile-empty-state">
          <h4>No trades match active filters</h4>
          <p className="sp-profile-muted-copy">
            Adjust your date range, symbol search, or grade/strategy filters.
          </p>
          <Button size="SM" intent="secondary" onClick={resetFilters}>
            Reset Filters
          </Button>
        </div>
      ) : isMobile ? (
        /* Mobile Stacked Card Layout */
        <div className="sp-profile-mobile-list">
          <div className="sp-profile-mobile-select-all">
            <label className="sp-profile-check-inline">
              <input
                ref={selectAllRef}
                type="checkbox"
                checked={allSelected}
                onChange={toggleSelectAll}
              />
              <span>Select all visible ({visibleCount})</span>
            </label>
          </div>

          {sortedRows.map((row) => {
            const { trade } = row;
            const isExpanded = expandedIds.has(trade.id);
            const isSelected = selectedIds.has(trade.id);
            const pnl = trade.netPnl;

            return (
              <article
                key={trade.id}
                className={`sp-profile-mobile-card ${
                  isSelected ? "is-selected" : ""
                }`}
              >
                <div className="sp-profile-mobile-card-top">
                  <label className="sp-profile-check-inline">
                    <input
                      type="checkbox"
                      aria-label={`Select ${trade.symbol} trade`}
                      checked={isSelected}
                      onChange={() => toggleSelectRow(trade.id)}
                    />
                    <StockLogoBadge
                      symbol={trade.symbol}
                      size="xs"
                      decorative={true}
                    />
                    <span className="sp-profile-trade-sym">{trade.symbol}</span>
                  </label>

                  <span
                    className={`sp-profile-num sp-profile-mobile-pnl ${
                      pnl === undefined
                        ? ""
                        : pnl > 0
                          ? "sp-profile-pos"
                          : pnl < 0
                            ? "sp-profile-neg"
                            : ""
                    }`}
                  >
                    {trade.status === "CLOSED" && pnl !== undefined
                      ? fmtInr(pnl)
                      : trade.status}
                  </span>
                </div>

                <div className="sp-profile-mobile-meta">
                  <span className="sp-profile-num">
                    {formatISTDate(trade.entryTimeMs)}{" "}
                    {formatISTClock(trade.entryTimeMs)}
                  </span>
                  <span>{formatInstrumentLabel(trade.instrumentType)}</span>
                  <span className="sp-profile-chip-mini">{trade.side}</span>
                  <span className="sp-profile-num">Qty {fmtNum(trade.qty)}</span>
                  {trade.rMultiple !== undefined ? (
                    <span className="sp-profile-num">
                      {fmtR(trade.rMultiple)}
                    </span>
                  ) : null}
                  {trade.grade ? (
                    <span className="sp-profile-chip-mini">
                      Grade {trade.grade}
                    </span>
                  ) : null}
                </div>

                <div className="sp-profile-mobile-sub">
                  <span className="sp-profile-muted-copy">
                    {row.setupLabel}
                  </span>
                  {renderDisciplineBadges(row)}
                </div>

                <div className="sp-profile-mobile-footer">
                  <Button
                    size="XS"
                    intent="tertiary"
                    aria-expanded={isExpanded}
                    leadingIcon={
                      isExpanded ? (
                        <ChevronUpIcon size={12} />
                      ) : (
                        <ChevronDownIcon size={12} />
                      )
                    }
                    onClick={() => toggleExpand(trade.id)}
                  >
                    {isExpanded ? "Hide Details" : "Details"}
                  </Button>
                  {renderRowActions(trade)}
                </div>

                {isExpanded ? (
                  <TradeExpandedDetails row={row} settings={settings} />
                ) : null}
              </article>
            );
          })}
        </div>
      ) : (
        /* Desktop Dense Tabular Table */
        <>
        {actionError ? (
          <div className="sp-profile-alert sp-profile-alert--critical" role="alert">
            <span>{actionError}</span>
          </div>
        ) : null}
        <div className="sp-profile-table-wrap">
          <table className="sp-profile-table">
            <thead>
              <tr>
                <th className="sp-profile-col-check">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    aria-label="Select all visible trades"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                  />
                </th>
                <th className="sp-profile-col-expand" aria-label="Expand row" />
                <th
                  aria-sort={
                    sortCol === "date"
                      ? sortDir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                >
                  <button
                    type="button"
                    className="sp-profile-sort-btn"
                    onClick={() => handleSort("date")}
                  >
                    Date (IST) {renderSortIndicator("date")}
                  </button>
                </th>
                <th
                  aria-sort={
                    sortCol === "symbol"
                      ? sortDir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                >
                  <button
                    type="button"
                    className="sp-profile-sort-btn"
                    onClick={() => handleSort("symbol")}
                  >
                    Symbol {renderSortIndicator("symbol")}
                  </button>
                </th>
                <th
                  aria-sort={
                    sortCol === "instrumentType"
                      ? sortDir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                >
                  <button
                    type="button"
                    className="sp-profile-sort-btn"
                    onClick={() => handleSort("instrumentType")}
                  >
                    Type {renderSortIndicator("instrumentType")}
                  </button>
                </th>
                <th
                  aria-sort={
                    sortCol === "side"
                      ? sortDir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                >
                  <button
                    type="button"
                    className="sp-profile-sort-btn"
                    onClick={() => handleSort("side")}
                  >
                    Side {renderSortIndicator("side")}
                  </button>
                </th>
                <th
                  className="sp-profile-align-right"
                  aria-sort={
                    sortCol === "qty"
                      ? sortDir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                >
                  <button
                    type="button"
                    className="sp-profile-sort-btn sp-profile-sort-btn--right"
                    onClick={() => handleSort("qty")}
                  >
                    Qty {renderSortIndicator("qty")}
                  </button>
                </th>
                <th
                  className="sp-profile-align-right"
                  aria-sort={
                    sortCol === "netPnl"
                      ? sortDir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                >
                  <button
                    type="button"
                    className="sp-profile-sort-btn sp-profile-sort-btn--right"
                    onClick={() => handleSort("netPnl")}
                  >
                    Net P&amp;L {renderSortIndicator("netPnl")}
                  </button>
                </th>
                <th
                  className="sp-profile-align-right"
                  aria-sort={
                    sortCol === "rMultiple"
                      ? sortDir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                >
                  <button
                    type="button"
                    className="sp-profile-sort-btn sp-profile-sort-btn--right"
                    onClick={() => handleSort("rMultiple")}
                  >
                    R {renderSortIndicator("rMultiple")}
                  </button>
                </th>
                <th
                  aria-sort={
                    sortCol === "grade"
                      ? sortDir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                >
                  <button
                    type="button"
                    className="sp-profile-sort-btn"
                    onClick={() => handleSort("grade")}
                  >
                    Grade {renderSortIndicator("grade")}
                  </button>
                </th>
                <th
                  aria-sort={
                    sortCol === "discipline"
                      ? sortDir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                >
                  <button
                    type="button"
                    className="sp-profile-sort-btn"
                    onClick={() => handleSort("discipline")}
                  >
                    Discipline {renderSortIndicator("discipline")}
                  </button>
                </th>
                <th className="sp-profile-align-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {sortedRows.map((row) => {
                const { trade } = row;
                const isExpanded = expandedIds.has(trade.id);
                const isSelected = selectedIds.has(trade.id);
                const pnl = trade.netPnl;

                return (
                  <Fragment key={trade.id}>
                    <tr className={isSelected ? "is-selected" : undefined}>
                      <td className="sp-profile-col-check">
                        <input
                          type="checkbox"
                          aria-label={`Select ${trade.symbol} trade`}
                          checked={isSelected}
                          onChange={() => toggleSelectRow(trade.id)}
                        />
                      </td>
                      <td className="sp-profile-col-expand">
                        <Button
                          size="XS"
                          intent="tertiary"
                          iconOnly={true}
                          aria-expanded={isExpanded}
                          aria-label={
                            isExpanded
                              ? `Collapse ${trade.symbol} details`
                              : `Expand ${trade.symbol} details`
                          }
                          onClick={() => toggleExpand(trade.id)}
                          leadingIcon={
                            isExpanded ? (
                              <ChevronUpIcon size={13} />
                            ) : (
                              <ChevronDownIcon size={13} />
                            )
                          }
                        />
                      </td>
                      <td className="sp-profile-num">
                        <div>{formatISTDate(trade.entryTimeMs)}</div>
                        <div className="sp-profile-sub-cell">
                          {formatISTClock(trade.entryTimeMs)}
                        </div>
                      </td>
                      <td>
                        <div className="sp-profile-sym-cell">
                          <StockLogoBadge
                            symbol={trade.symbol}
                            size="xs"
                            decorative={true}
                          />
                          <div>
                            <div className="sp-profile-trade-sym">
                              {trade.symbol}
                            </div>
                            <div className="sp-profile-sub-cell">
                              {row.setupLabel}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>{formatInstrumentLabel(trade.instrumentType)}</td>
                      <td>
                        <span
                          className={`sp-profile-chip-mini ${
                            trade.side === "LONG"
                              ? "sp-profile-pos"
                              : "sp-profile-neg"
                          }`}
                        >
                          {trade.side}
                        </span>
                      </td>
                      <td className="sp-profile-align-right sp-profile-num">
                        {fmtNum(trade.qty)}
                      </td>
                      <td
                        className={`sp-profile-align-right sp-profile-num ${
                          trade.status !== "CLOSED" || pnl === undefined
                            ? ""
                            : pnl > 0
                              ? "sp-profile-pos"
                              : pnl < 0
                                ? "sp-profile-neg"
                                : ""
                        }`}
                      >
                        {trade.status === "CLOSED" && pnl !== undefined
                          ? fmtInr(pnl)
                          : trade.status}
                      </td>
                      <td className="sp-profile-align-right sp-profile-num">
                        {trade.rMultiple !== undefined
                          ? fmtR(trade.rMultiple)
                          : "—"}
                      </td>
                      <td>
                        {trade.grade ? (
                          <span className="sp-profile-chip-mini">
                            {trade.grade}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>{renderDisciplineBadges(row)}</td>
                      <td className="sp-profile-align-right">
                        {renderRowActions(trade)}
                      </td>
                    </tr>

                    {isExpanded ? (
                      <tr className="sp-profile-expanded-row">
                        <td colSpan={12}>
                          <TradeExpandedDetails
                            row={row}
                            settings={settings}
                          />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}
    </section>
  );
});
