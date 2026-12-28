// src/PROFILE_PAGE/IMPORT_PREVIEW_MODAL.tsx
/**
 * ============================================================================
 * FILE: src/PROFILE_PAGE/IMPORT_PREVIEW_MODAL.tsx — STEP 05 (FILE 10/13)
 * ACCESSIBLE BROKER CSV IMPORT PREVIEW, COLUMN MAPPER & DEDUPE COMMIT MODAL
 * ============================================================================
 *
 * Single Responsibility:
 *   Provide a clean, accessible preview-and-confirm workflow after the user
 *   picks a broker CSV tradebook file, keeping `PROFILE_PAGE.tsx` free of
 *   inline CSV parsing UI:
 *     - Renders editable column-mapping dropdowns for all 7 `CsvColumnField`
 *       slots (`Date`, `Symbol`, `Side`, `Qty`, `Price`, `Charges`,
 *       `OrderType`) pre-populated by `parseBrokerCsv()` auto-detection.
 *     - Displays deterministic duplicate-skip counts, skipped Futures counts,
 *       parser warnings, and unmatched open-position summaries BEFORE writing
 *       anything to IndexedDB.
 *     - Provides row checkboxes + header Select-All (with indeterminate state)
 *       across non-duplicate rows so the user chooses exact trades to commit.
 *     - Commits selected trades idempotently via `upsertTradesBulk()` and
 *       notifies parent via `onImported(result)`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `AlertTriangleIcon`, `Button`, `CheckMarkIcon`, `CloseIcon`,
 *              `fmtInr`, `fmtNum`, `fmtPrice`, `formatISTClock`,
 *              `formatISTDate`, `InfoCircleIcon`, `ResetIcon`,
 *              `StockLogoBadge`, `useDialog`, `useOutsideDismiss` from
 *              `../SHARED_LIB`; `parseBrokerCsv`, `upsertTradesBulk`, and CSV
 *              types from `./JOURNAL_DB`; `formatInstrumentLabel` &
 *              `JournalTradeRecord` from `./JOURNAL_TYPES`.
 *   - Exports: `ImportPreviewModalProps`, `IMPORT_PREVIEW_MODAL`.
 *   - State:   Local `columnMapOverride`, `selectedIds`, `commitError`, and
 *              modal/select-all DOM refs.
 *
 * Connected Modules:
 *   - Upstream:   `src/SHARED_LIB`, `JOURNAL_TYPES.ts` (01/13),
 *                 `JOURNAL_DB.ts` (03/13).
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
} from "react";
import {
  AlertTriangleIcon,
  Button,
  CheckMarkIcon,
  CloseIcon,
  fmtInr,
  fmtNum,
  fmtPrice,
  formatISTClock,
  formatISTDate,
  InfoCircleIcon,
  ResetIcon,
  StockLogoBadge,
  useDialog,
  useOutsideDismiss,
} from "../SHARED_LIB";
import {
  parseBrokerCsv,
  upsertTradesBulk,
  type BulkUpsertResult,
  type CsvColumnField,
  type CsvColumnMapping,
  type CsvParsedTradeRow,
} from "./JOURNAL_DB";
import {
  formatInstrumentLabel,
  type JournalTradeRecord,
} from "./JOURNAL_TYPES";

export interface ImportPreviewModalProps {
  readonly open: boolean;
  readonly fileName: string;
  readonly csvText: string;
  readonly existingTrades: readonly JournalTradeRecord[];
  readonly brokeragePerOrderInr: number;
  readonly onClose: () => void;
  readonly onImported: (result: BulkUpsertResult) => void | Promise<void>;
}

interface MappingFieldMeta {
  readonly field: CsvColumnField;
  readonly label: string;
  readonly required: boolean;
}

const MAPPING_FIELDS: readonly MappingFieldMeta[] = Object.freeze([
  { field: "date", label: "Date / Time", required: false },
  { field: "symbol", label: "Symbol", required: true },
  { field: "side", label: "Side (Buy / Sell)", required: false },
  { field: "qty", label: "Quantity", required: true },
  { field: "price", label: "Price", required: true },
  { field: "charges", label: "Charges (Opt)", required: false },
  { field: "orderType", label: "Order / Type (Opt)", required: false },
]);

function rowSelectionKey(row: CsvParsedTradeRow, index: number): string {
  return row.trade.importHash
    ? `${row.trade.importHash}:${index}`
    : `${row.trade.id}:${index}`;
}
/**
 * Accessible CSV import preview modal with live column re-mapping, duplicate
 * skip detection, unmatched open-leg summary, and bulk IndexedDB commit.
 */
export const IMPORT_PREVIEW_MODAL = memo(function IMPORT_PREVIEW_MODAL({
  open,
  fileName,
  csvText,
  existingTrades,
  brokeragePerOrderInr,
  onClose,
  onImported,
}: ImportPreviewModalProps) {
  const [columnMapOverride, setColumnMapOverride] = useState<
    Partial<CsvColumnMapping>
  >({});
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [commitError, setCommitError] = useState<string | null>(null);

  const modalRef = useRef<HTMLDivElement | null>(null);
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  // Reset overrides & errors whenever a new CSV file is opened
  useEffect(() => {
    if (!open) return;
    setColumnMapOverride({});
    setCommitError(null);
  }, [open, csvText]);

  useDialog(open, onClose, {
    ref: modalRef,
    lockScroll: true,
    closeOnEscape: true,
  });

  useOutsideDismiss(open, modalRef, () => {
    onClose();
  });

  const parseResult = useMemo(() => {
    if (!open || !csvText.trim()) {
      return null;
    }
    return parseBrokerCsv(
      csvText,
      columnMapOverride,
      existingTrades,
      brokeragePerOrderInr,
    );
  }, [open, csvText, columnMapOverride, existingTrades, brokeragePerOrderInr]);

  const selectableKeys = useMemo(() => {
    if (!parseResult) return [] as string[];
    const keys: string[] = [];
    parseResult.rows.forEach((row, idx) => {
      if (!row.isDuplicate) {
        keys.push(rowSelectionKey(row, idx));
      }
    });
    return keys;
  }, [parseResult]);

  // Auto-select all non-duplicate rows whenever parsed output updates
  useEffect(() => {
    setSelectedKeys(new Set(selectableKeys));
  }, [selectableKeys]);

  const selectableCount = selectableKeys.length;
  const selectedCount = selectedKeys.size;
  const allSelectableChecked =
    selectableCount > 0 && selectedCount === selectableCount;
  const partiallyChecked =
    selectedCount > 0 && selectedCount < selectableCount;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = partiallyChecked;
    }
  }, [partiallyChecked, open, selectableCount]);

  const handleMappingChange = useCallback(
    (field: CsvColumnField, columnHeader: string) => {
      setCommitError(null);
      setColumnMapOverride((prev) => ({
        ...prev,
        [field]: columnHeader,
      }));
    },
    [],
  );

  const handleResetAutoMap = useCallback(() => {
    setCommitError(null);
    setColumnMapOverride({});
  }, []);

  const handleToggleRow = useCallback((key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleToggleAll = useCallback(() => {
    if (allSelectableChecked) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(selectableKeys));
    }
  }, [allSelectableChecked, selectableKeys]);

  const selectedTrades = useMemo<readonly JournalTradeRecord[]>(() => {
    if (!parseResult) return [];
    const list: JournalTradeRecord[] = [];
    parseResult.rows.forEach((row, idx) => {
      if (row.isDuplicate) return;
      if (selectedKeys.has(rowSelectionKey(row, idx))) {
        list.push(row.trade);
      }
    });
    return list;
  }, [parseResult, selectedKeys]);

  const handleCommit = useCallback(async () => {
    if (selectedTrades.length === 0) return;
    setCommitError(null);
    let result;
    try {
      result = await upsertTradesBulk(selectedTrades);
    } catch (error) {
      setCommitError(
        error instanceof Error
          ? error.message
          : "Failed to save imported trades to IndexedDB.",
      );
      return;
    }
    try {
      await onImported(result);
      onClose();
    } catch (error) {
      setCommitError(
        error instanceof Error
          ? `Trades were saved, but refreshing the view failed: ${error.message}`
          : "Trades were saved, but refreshing the view failed. Reload the page.",
      );
    }
  }, [selectedTrades, onImported, onClose]);

  if (!open) return null;

  const headers = parseResult?.headers ?? [];
  const appliedMapping = parseResult?.appliedMapping;
  const rows = parseResult?.rows ?? [];
  const warnings = parseResult?.warnings ?? [];
  const unmatchedOpenPositions = parseResult?.unmatchedOpenPositions ?? [];
  const duplicateCount = parseResult?.duplicateCount ?? 0;
  const skippedFuturesCount = parseResult?.skippedFuturesCount ?? 0;

  return (
    <div className="sp-profile-modal-backdrop" role="presentation">
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sp-import-preview-title"
        className="sp-profile-modal sp-profile-modal--lg"
      >
        <header className="sp-profile-modal-header">
          <div>
            <h2 id="sp-import-preview-title" className="sp-profile-modal-title">
              CSV Import Preview
            </h2>
            <p className="sp-profile-card-sub">
              {fileName || "Uploaded tradebook"} · FIFO fill pairing &amp;
              deterministic duplicate guard
            </p>
          </div>
          <Button
            size="SM"
            intent="tertiary"
            iconOnly={true}
            aria-label="Close CSV import preview"
            onClick={onClose}
            leadingIcon={<CloseIcon size={16} />}
          />
        </header>

        <div className="sp-profile-modal-body">
          {commitError ? (
            <div
              className="sp-profile-alert sp-profile-alert--critical"
              role="alert"
            >
              <AlertTriangleIcon size={15} />
              <span>{commitError}</span>
            </div>
          ) : null}

          {/* Summary KPIs */}
          <div className="sp-profile-preview-strip">
            <div className="sp-profile-preview-metric">
              <span>Paired Trades</span>
              <strong className="sp-profile-num">{rows.length}</strong>
            </div>
            <div className="sp-profile-preview-metric">
              <span>Selected to Import</span>
              <strong className="sp-profile-num sp-profile-pos">
                {selectedCount}
              </strong>
            </div>
            <div className="sp-profile-preview-metric">
              <span>Duplicates Skipped</span>
              <strong className="sp-profile-num">{duplicateCount}</strong>
            </div>
            <div className="sp-profile-preview-metric">
              <span>Open / Unmatched</span>
              <strong className="sp-profile-num">
                {unmatchedOpenPositions.length}
              </strong>
            </div>
            {skippedFuturesCount > 0 ? (
              <div className="sp-profile-preview-metric">
                <span>Futures Skipped</span>
                <strong className="sp-profile-num">
                  {skippedFuturesCount}
                </strong>
              </div>
            ) : null}
          </div>

          {/* Column Mapping Dropdowns */}
          <section
            aria-label="CSV column mapping"
            className="sp-profile-fieldset"
          >
            <div className="sp-profile-field-row">
              <span className="sp-profile-section-label">
                Column Mapping ({headers.length} CSV columns detected)
              </span>
              {Object.keys(columnMapOverride).length > 0 ? (
                <Button
                  size="XS"
                  intent="tertiary"
                  leadingIcon={<ResetIcon size={12} />}
                  onClick={handleResetAutoMap}
                >
                  Reset Auto-Map
                </Button>
              ) : null}
            </div>

            <div className="sp-profile-form-grid sp-profile-form-grid--4">
              {MAPPING_FIELDS.map((item) => {
                const currentVal = appliedMapping
                  ? appliedMapping[item.field]
                  : "";
                return (
                  <label key={item.field} className="sp-profile-field">
                    <span>
                      {item.label}
                      {item.required ? " *" : ""}
                    </span>
                    <select
                      className="sp-profile-input sp-profile-input--compact"
                      value={currentVal}
                      onChange={(e) =>
                        handleMappingChange(item.field, e.target.value)
                      }
                    >
                      <option value="">— None —</option>
                      {headers.map((header, headerIdx) => (
                        <option key={`${item.field}-${headerIdx}-${header}`} value={header}>
                          {header}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              })}
            </div>
          </section>

          {/* Parser Warnings */}
          {warnings.length > 0 ? (
            <div
              className="sp-profile-alert sp-profile-alert--warn"
              role="status"
            >
              <AlertTriangleIcon size={15} />
              <ul className="sp-profile-error-list">
                {warnings.map((msg, idx) => (
                  <li key={`${idx}-${msg}`}>{msg}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* Unmatched Open Positions Summary */}
          {unmatchedOpenPositions.length > 0 ? (
            <section
              aria-label="Unmatched open positions"
              className="sp-profile-alert sp-profile-alert--info"
            >
              <InfoCircleIcon size={15} />
              <div className="sp-profile-unmatched-wrap">
                <strong>
                  Unmatched Open Legs ({unmatchedOpenPositions.length}) — not
                  auto-closed
                </strong>
                <ul className="sp-profile-unmatched-list">
                  {unmatchedOpenPositions.map((pos) => (
                    <li
                      key={`${pos.symbol}-${pos.instrumentType}-${pos.side}`}
                      className="sp-profile-num"
                    >
                      {pos.symbol} ({formatInstrumentLabel(pos.instrumentType)})
                      · {pos.side} · Remaining Qty {fmtNum(pos.remainingQty)} @{" "}
                      {fmtPrice(pos.avgPrice)} (since{" "}
                      {formatISTDate(pos.firstEntryTimeMs)}{" "}
                      {formatISTClock(pos.firstEntryTimeMs)})
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          ) : null}

          {/* Parsed Trades Preview Table */}
          {rows.length === 0 ? (
            <div className="sp-profile-empty-state">
              <h4>No closed trades parsed</h4>
              <p className="sp-profile-muted-copy">
                Verify the Symbol, Quantity, Price, and Side column mappings
                above, or check whether all executions remain open.
              </p>
            </div>
          ) : (
            <div className="sp-profile-table-wrap sp-profile-preview-table-wrap">
              <table className="sp-profile-table">
                <thead>
                  <tr>
                    <th className="sp-profile-col-check">
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        aria-label="Select all new parsed trades"
                        checked={allSelectableChecked}
                        disabled={selectableCount === 0}
                        onChange={handleToggleAll}
                      />
                    </th>
                    <th>CSV Rows</th>
                    <th>Entry (IST)</th>
                    <th>Symbol</th>
                    <th>Type</th>
                    <th>Side</th>
                    <th className="sp-profile-align-right">Qty</th>
                    <th className="sp-profile-align-right">Entry → Exit</th>
                    <th className="sp-profile-align-right">Charges</th>
                    <th className="sp-profile-align-right">Net P&amp;L</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, idx) => {
                    const key = rowSelectionKey(row, idx);
                    const { trade, isDuplicate, sourceRowNumbers } = row;
                    const checked = !isDuplicate && selectedKeys.has(key);
                    const hasNetPnl =
                      typeof trade.netPnl === "number" &&
                      Number.isFinite(trade.netPnl);
                    const pnl = hasNetPnl ? trade.netPnl : 0;

                    return (
                      <tr
                        key={key}
                        className={
                          isDuplicate
                            ? "is-duplicate"
                            : checked
                              ? "is-selected"
                              : undefined
                        }
                      >
                        <td className="sp-profile-col-check">
                          <input
                            type="checkbox"
                            aria-label={`Select row ${sourceRowNumbers.join("/")} (${trade.symbol})`}
                            checked={checked}
                            disabled={isDuplicate}
                            onChange={() => handleToggleRow(key)}
                          />
                        </td>
                        <td className="sp-profile-num sp-profile-muted-copy">
                          #{sourceRowNumbers.join("→")}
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
                            <span className="sp-profile-trade-sym">
                              {trade.symbol}
                            </span>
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
                        <td className="sp-profile-align-right sp-profile-num">
                          {fmtPrice(trade.entryPrice)} →{" "}
                          {trade.exitPrice !== undefined
                            ? fmtPrice(trade.exitPrice)
                            : "—"}
                        </td>
                        <td className="sp-profile-align-right sp-profile-num">
                          {fmtInr(trade.charges.totalCharges)}
                        </td>
                        <td
                          className={`sp-profile-align-right sp-profile-num ${
                            !hasNetPnl
                              ? ""
                              : pnl > 0
                                ? "sp-profile-pos"
                                : pnl < 0
                                  ? "sp-profile-neg"
                                  : ""
                          }`}
                        >
                          {hasNetPnl ? fmtInr(pnl) : "—"}
                        </td>
                        <td>
                          {isDuplicate ? (
                            <span className="sp-profile-badge sp-profile-badge--warn">
                              Duplicate
                            </span>
                          ) : (
                            <span className="sp-profile-badge sp-profile-badge--ok">
                              New
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <footer className="sp-profile-modal-footer">
            <Button size="SM" intent="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              size="SM"
              intent="primary"
              disabled={selectedTrades.length === 0}
              lockWhilePending={true}
              loadingText="Importing..."
              leadingIcon={<CheckMarkIcon size={14} />}
              onClick={handleCommit}
            >
              Import {selectedTrades.length} Trade
              {selectedTrades.length === 1 ? "" : "s"}
            </Button>
          </footer>
        </div>
      </div>
    </div>
  );
});
