// src/HEADER_SHELL/ALERT_NOTIFICATION_CENTER.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/ALERT_NOTIFICATION_CENTER.tsx — STEP 04 (FILE 17/20)
 * DIAGNOSTIC & MARKET ALERT BELL WITH ACCESSIBLE POPOVER (SHARED_LIB HOOKS)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the header alert bell button, `tabular-nums` unread badge, and
 *   accessible popover/drawer using verified `SHARED_LIB` and `DATA_HUB` APIs:
 *     - Reads `useMarketAvailability()` directly (`MarketAvailabilityBanner | null`).
 *     - Calls `dataHubCoordinator.reconnect()` (not nonexistent `.reconnectDataHub`).
 *     - Wires `useOutsideDismiss(isOpen, popoverRef, closePopover, ...)` with
 *       positional arguments + Escape focus return to `triggerRef`.
 *     - Samples `marketStore.getState().quotes` on a lightweight cadence
 *       (and whenever opened/connection changes) to avoid whole-header tick storms.
 *     - Uses uppercase `Button` sizes (`"XS"` / `"SM"`), `intent`, and `iconOnly`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `dataHubCoordinator`, `marketStore`, `useConnectionStatus`,
 *              `useMarketAvailability` from `../DATA_HUB`; `SHARED_LIB` icons,
 *              `Button`, `formatRelativeTime`, `getMarketSessionSnapshot`,
 *              `useOutsideDismiss`; `ALERT_RULES`, `ALERT_STORE`.
 *   - Exports: `ALERT_NOTIFICATION_CENTER` (named),
 *              `AlertNotificationCenterProps`.
 *   - State:   Local `isOpen`, `filter`, `isReconnecting`, and periodic `sampleMs`.
 *
 * Connected Modules:
 *   - Consumed by: `APP_HEADER.tsx` (6/20) and `index.ts` (20/20).
 *   - Paired with: `HEADER_SHELL.css` (1/20), `ALERT_RULES.ts` (15/20),
 *                  and `ALERT_STORE.ts` (16/20).
 * ============================================================================
 */

import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  dataHubCoordinator,
  marketStore,
  useConnectionStatus,
  useMarketAvailability,
} from "../DATA_HUB";
import {
  AlertTriangleIcon,
  Button,
  CheckMarkIcon,
  CloseIcon,
  formatRelativeTime,
  getMarketSessionSnapshot,
  RefreshIcon,
  useOutsideDismiss,
} from "../SHARED_LIB";
import { deriveShellAlerts, type ShellAlert } from "./ALERT_RULES";
import { useAlertStore } from "./ALERT_STORE";

export interface AlertNotificationCenterProps {
  readonly className?: string;
}

type AlertFilterKey = "all" | "unread" | "system";

/**
 * Header alert bell with unread count badge and filterable diagnostic popover.
 */
export function ALERT_NOTIFICATION_CENTER({
  className = "",
}: AlertNotificationCenterProps) {
  const connection = useConnectionStatus();
  const availability = useMarketAvailability();

  const readIds = useAlertStore((s) => s.readIds);
  const dismissedIds = useAlertStore((s) => s.dismissedIds);
  const syncDayRollover = useAlertStore((s) => s.syncDayRollover);
  const markRead = useAlertStore((s) => s.markRead);
  const dismiss = useAlertStore((s) => s.dismiss);
  const markAllRead = useAlertStore((s) => s.markAllRead);
  const clearDismissed = useAlertStore((s) => s.clearDismissed);

  const [isOpen, setIsOpen] = useState(false);
  const [filter, setFilter] = useState<AlertFilterKey>("all");
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [sampleMs, setSampleMs] = useState<number>(() => Date.now());

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    syncDayRollover(Date.now());
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      syncDayRollover(now);
      setSampleMs(now);
    }, 15_000);
    return () => {
      mountedRef.current = false;
      window.clearInterval(timer);
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };
  }, [syncDayRollover]);

  const closePopover = useCallback((reason?: string) => {
    setIsOpen(false);
    if (reason === "escape") {
      window.requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }, []);

  useOutsideDismiss(isOpen, popoverRef, closePopover, {
    triggers: [triggerRef],
    dismissOnEscape: true,
  });

  const allAlerts = useMemo(() => {
    const snapshot = getMarketSessionSnapshot(new Date(sampleMs));
    const quotes = marketStore.getState().quotes;
    return deriveShellAlerts({
      nowMs: sampleMs,
      sessionPhase: snapshot.phase,
      connection,
      availabilityBanner: availability,
      quotes,
    });
  }, [availability, connection, sampleMs]);

  const visibleAlerts = useMemo(
    () =>
      allAlerts.filter(
        (item) => !Object.prototype.hasOwnProperty.call(dismissedIds, item.id),
      ),
    [allAlerts, dismissedIds],
  );

  const unreadCount = useMemo(
    () =>
      visibleAlerts.filter(
        (item) => !Object.prototype.hasOwnProperty.call(readIds, item.id),
      ).length,
    [readIds, visibleAlerts],
  );

  const filteredAlerts = useMemo(() => {
    if (filter === "system") {
      return visibleAlerts.filter((a) => a.category === "system");
    }
    if (filter === "unread") {
      return visibleAlerts.filter(
        (a) => !Object.prototype.hasOwnProperty.call(readIds, a.id),
      );
    }
    return visibleAlerts;
  }, [filter, readIds, visibleAlerts]);

  const handleReconnect = useCallback(() => {
    if (isReconnecting) return;
    setIsReconnecting(true);
    try {
      dataHubCoordinator.reconnect();
    } catch {
      // Keep UI resilient if coordinator is inactive.
    } finally {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      reconnectTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) {
          setIsReconnecting(false);
          setSampleMs(Date.now());
        }
      }, 1500);
    }
  }, [isReconnecting]);

  const handleMarkAllRead = useCallback(() => {
    const now = Date.now();
    syncDayRollover(now);
    markAllRead(
      visibleAlerts.map((a) => a.id),
      now,
    );
  }, [markAllRead, syncDayRollover, visibleAlerts]);

  const handleRowKeyDown = (e: KeyboardEvent<HTMLDivElement>, alertId: string) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      markRead(alertId);
    }
  };

  const renderAlertRow = (alert: ShellAlert) => {
    const isRead = Object.prototype.hasOwnProperty.call(readIds, alert.id);
    return (
      <div
        key={alert.id}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => handleRowKeyDown(e, alert.id)}
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 6,
          padding: "10px 12px",
          borderBottom: "1px solid var(--hairline)",
          background: isRead ? "transparent" : "var(--surface-card)",
          cursor: "pointer",
        }}
        onClick={() => markRead(alert.id)}
      >
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
            <AlertTriangleIcon size={14} />
            <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text)" }}>
              {alert.title}
            </span>
          </div>
          <button
            type="button"
            aria-label={`Dismiss ${alert.title}`}
            onClick={(e) => {
              e.stopPropagation();
              dismiss(alert.id);
            }}
            style={{
              border: 0,
              background: "transparent",
              color: "var(--text-muted)",
              cursor: "pointer",
              padding: 2,
            }}
          >
            <CloseIcon size={13} />
          </button>
        </div>

        <p
          style={{
            margin: 0,
            fontSize: 12,
            color: "var(--text-muted)",
            lineHeight: 1.35,
          }}
        >
          {alert.message}
        </p>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            fontSize: 11,
          }}
        >
          <span className="sp-num sp-delta--flat">
            {formatRelativeTime(alert.timestampMs)}
          </span>
          {alert.retryable ? (
            <Button
              size="XS"
              intent="secondary"
              disabled={isReconnecting}
              onClick={(e) => {
                e.stopPropagation();
                handleReconnect();
              }}
            >
              <RefreshIcon size={12} />
              <span>{isReconnecting ? "Syncing" : "Reconnect"}</span>
            </Button>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <div className={`sp-bell ${className}`.trim()}>
      <Button
        ref={triggerRef}
        size="SM"
        intent="secondary"
        iconOnly
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-label={`Alerts${unreadCount > 0 ? `, ${unreadCount} unread` : ""}`}
        onClick={() => {
          const now = Date.now();
          syncDayRollover(now);
          setSampleMs(now);
          setIsOpen((prev) => !prev);
        }}
      >
        <AlertTriangleIcon size={15} />
      </Button>

      {unreadCount > 0 ? (
        <span className="sp-bell__badge sp-num" aria-hidden="true">
          {unreadCount > 99 ? "99+" : unreadCount}
        </span>
      ) : null}

      {isOpen ? (
        <div
          ref={popoverRef}
          role="dialog"
          aria-label="Market and system alerts"
          className="sp-bell__popover"
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              padding: "10px 12px",
              borderBottom: "1px solid var(--line)",
              background: "var(--surface-raised)",
            }}
          >
            <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text)" }}>
              Alerts ({visibleAlerts.length})
            </span>

            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Button
                size="XS"
                intent="secondary"
                disabled={unreadCount === 0}
                onClick={handleMarkAllRead}
              >
                <CheckMarkIcon size={12} />
                <span>Read all</span>
              </Button>
              <button
                type="button"
                aria-label="Close alerts popover"
                onClick={() => closePopover()}
                style={{
                  border: 0,
                  background: "transparent",
                  color: "var(--text-muted)",
                  cursor: "pointer",
                  padding: 2,
                }}
              >
                <CloseIcon size={14} />
              </button>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: "8px 12px",
              borderBottom: "1px solid var(--hairline)",
              background: "var(--surface)",
            }}
          >
            {(["all", "unread", "system"] as const).map((key) => (
              <Button
                key={key}
                size="XS"
                intent={filter === key ? "primary" : "secondary"}
                onClick={() => setFilter(key)}
              >
                {key === "all" ? "All" : key === "unread" ? "Unread" : "System"}
              </Button>
            ))}

            {Object.keys(dismissedIds).length > 0 ? (
              <Button
                size="XS"
                intent="secondary"
                onClick={() => clearDismissed(Date.now())}
              >
                Restore ({Object.keys(dismissedIds).length})
              </Button>
            ) : null}
          </div>

          <div style={{ overflowY: "auto", flex: 1 }}>
            {filteredAlerts.length === 0 ? (
              <div
                style={{
                  padding: 20,
                  textAlign: "center",
                  fontSize: 12,
                  color: "var(--text-muted)",
                }}
              >
                No alerts in this view.
              </div>
            ) : (
              filteredAlerts.map(renderAlertRow)
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
