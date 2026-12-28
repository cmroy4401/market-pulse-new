// src/HEADER_SHELL/ALERT_NOTIFICATION_CENTER.tsx
/**
 * ============================================================================
 * FILE: src/HEADER_SHELL/ALERT_NOTIFICATION_CENTER.tsx — STEP 04 (FILE 17/20)
 * DIAGNOSTIC & MARKET ALERT BELL WITH ACCESSIBLE POPOVER (SHARED_LIB HOOKS)
 * ============================================================================
 *
 * Single Responsibility:
 *   Render the header alert bell button, `tabular-nums` unread badge, and
 *   accessible popover/drawer using `SHARED_LIB` hooks (`useDialog`,
 *   `useOutsideDismiss`, `Button`, icons, `formatRelativeTime`), `DATA_HUB`
 *   selectors, `ALERT_RULES.ts`, and `ALERT_STORE.ts`:
 *     - Filters alerts by `"all" | "unread" | "system"` without duplicating
 *       `SHARED_LIB` icon components.
 *     - Syncs IST day rollover on mount/tick and supports single dismiss,
 *       mark-all-read, restore-dismissed, and guarded reconnect triggers.
 *     - Closes cleanly on Escape or outside click via `useDialog` and
 *       `useOutsideDismiss`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `dataHubCoordinator`, `useConnectionStatus`,
 *              `useMarketAvailability`, `useMarketStore` from `../DATA_HUB`;
 *              `AlertTriangleIcon`, `Button`, `CheckMarkIcon`, `CloseIcon`,
 *              `formatRelativeTime`, `getMarketSessionSnapshot`,
 *              `RefreshIcon`, `useDialog`, `useOutsideDismiss` from
 *              `../SHARED_LIB`; `deriveShellAlerts`, `ShellAlert` from
 *              `./ALERT_RULES`; `useAlertStore` from `./ALERT_STORE`.
 *   - Exports: `ALERT_NOTIFICATION_CENTER` (named),
 *              `AlertNotificationCenterProps`.
 *   - State:   Local `isOpen` (`useState`), `filter` (`useState`),
 *              `isReconnecting` (`useState`), and ref-guarded reconnect timer.
 *
 * Connected Modules:
 *   - Consumed by: `APP_HEADER.tsx` (6/20) and `index.ts` (20/20).
 *   - Paired with: `HEADER_SHELL.css` (1/20), `ALERT_RULES.ts` (15/20),
 *                  and `ALERT_STORE.ts` (16/20).
 * ============================================================================
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  dataHubCoordinator,
  useConnectionStatus,
  useMarketAvailability,
  useMarketStore,
} from "../DATA_HUB";
import {
  AlertTriangleIcon,
  Button,
  CheckMarkIcon,
  CloseIcon,
  formatRelativeTime,
  getMarketSessionSnapshot,
  RefreshIcon,
  useDialog,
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
  const quotes = useMarketStore((state) => state.quotes);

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

  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    syncDayRollover(Date.now());
    return () => {
      mountedRef.current = false;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };
  }, [syncDayRollover]);

  const closePopover = useCallback(() => {
    setIsOpen(false);
  }, []);

  useDialog({
    open: isOpen,
    onClose: closePopover,
    returnFocusTo: triggerRef,
  });

  useOutsideDismiss({
    open: isOpen,
    refs: [containerRef],
    onDismiss: closePopover,
  });

  const sessionSnapshot = getMarketSessionSnapshot(new Date());
  const allAlerts = useMemo(
    () =>
      deriveShellAlerts({
        nowMs: Date.now(),
        sessionPhase: sessionSnapshot.phase,
        connection,
        availabilityBanner: availability.banner,
        quotes,
      }),
    [availability.banner, connection, quotes, sessionSnapshot.phase],
  );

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
      void dataHubCoordinator.reconnectDataHub();
    } finally {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      reconnectTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) {
          setIsReconnecting(false);
        }
      }, 1500);
    }
  }, [isReconnecting]);

  const handleMarkAllRead = useCallback(() => {
    syncDayRollover(Date.now());
    markAllRead(visibleAlerts.map((a) => a.id));
  }, [markAllRead, syncDayRollover, visibleAlerts]);

  const renderAlertRow = (alert: ShellAlert) => {
    const isRead = Object.prototype.hasOwnProperty.call(readIds, alert.id);
    return (
      <div
        key={alert.id}
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 6,
          padding: "10px 12px",
          borderBottom: "1px solid var(--hairline)",
          background: isRead ? "transparent" : "var(--surface-card)",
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
              size="xs"
              variant="secondary"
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
    <div
      ref={containerRef}
      className={`sp-bell ${className}`.trim()}
    >
      <Button
        ref={triggerRef}
        size="sm"
        variant="secondary"
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-label={`Alerts${unreadCount > 0 ? `, ${unreadCount} unread` : ""}`}
        onClick={() => {
          syncDayRollover(Date.now());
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
                size="xs"
                variant="secondary"
                disabled={unreadCount === 0}
                onClick={handleMarkAllRead}
              >
                <CheckMarkIcon size={12} />
                <span>Read all</span>
              </Button>
              <button
                type="button"
                aria-label="Close alerts popover"
                onClick={closePopover}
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
                size="xs"
                variant={filter === key ? "primary" : "secondary"}
                onClick={() => setFilter(key)}
              >
                {key === "all" ? "All" : key === "unread" ? "Unread" : "System"}
              </Button>
            ))}

            {Object.keys(dismissedIds).length > 0 ? (
              <Button
                size="xs"
                variant="secondary"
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
