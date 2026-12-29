// src/INTRADAY_BOOSTER/INTRADAY_BOOSTER.tsx
/**
 * ============================================================================
 * FILE: src/INTRADAY_BOOSTER/INTRADAY_BOOSTER.tsx — STEP 07 (FILE 18/20)
 * ROOT INTRADAY BOOSTER PAGE COMPONENT
 * ============================================================================
 *
 * Single Responsibility:
 *   Assemble the complete `Intraday Booster` workspace:
 *     - `PageBar` (`infoKey="Intraday Booster"`) with live feed subtitle.
 *     - Honest availability / stale-feed / storage-fallback / failed-scan
 *       status banners (never hides degraded state).
 *     - Responsive switch between `BOOSTER_DESKTOP` and `BOOSTER_MOBILE`
 *       via `useMediaQuery`.
 *     - Accessible `INSPECTOR_MODAL` wired to live setup state and trail
 *       controls + optional `onOpenChart` (`CHART_PAGE`), `onLogToJournal`
 *       (`PROFILE_PAGE`), and `onInspectAi` (future `AI_AGENTS`) callbacks.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `PageBar`, `useIsMobile` from `../SHARED_LIB`;
 *              `useIntradayBooster` from `./BOOSTER_CONTROLLER`.
 *   - Exports: `INTRADAY_BOOSTER`, default export.
 *   - State:   Selected `inspectedSetupId` (kept synced with live desk cards).
 *
 * Connected Modules:
 *   - Upstream:   `../SHARED_LIB`, `BOOSTER_CONTROLLER.ts`,
 *                 `BOOSTER_DESKTOP.tsx`, `BOOSTER_MOBILE.tsx`,
 *                 `INSPECTOR_MODAL.tsx`, `BOOSTER_TYPES.ts`.
 *   - Downstream: `index.ts`, `src/App.tsx` (at cutover).
 * ============================================================================
 */

import React, { useMemo, useState } from "react";
import { PageBar, useIsMobile } from "../SHARED_LIB";
import { useIntradayBooster } from "./BOOSTER_CONTROLLER";
import { BOOSTER_DESKTOP } from "./BOOSTER_DESKTOP";
import { BOOSTER_MOBILE } from "./BOOSTER_MOBILE";
import type { IntradayBoosterProps } from "./BOOSTER_TYPES";
import { INSPECTOR_MODAL } from "./INSPECTOR_MODAL";

export const INTRADAY_BOOSTER: React.FC<IntradayBoosterProps> = ({
  capitalInr,
  riskPerTradePct,
  onOpenChart,
  onLogToJournal,
  onInspectAi,
}) => {
  const isMobile = useIsMobile();
  const desk = useIntradayBooster({ capitalInr, riskPerTradePct });
  const [inspectedId, setInspectedId] = useState<string | null>(null);

  const inspectedSetup = useMemo(() => {
    if (!inspectedId) return null;
    return desk.buckets.allSetups.find((s) => s.id === inspectedId) ?? null;
  }, [desk.buckets.allSetups, inspectedId]);

  const subtitle = `${desk.quotedCount}/${desk.totalTracked} quoted · ${desk.buckets.allSetups.length} setups`;

  return (
    <main className="sp-booster-page" aria-label="Intraday Booster workspace">
      <PageBar
        current="Intraday Booster"
        compactTitle="Booster"
        infoKey="Intraday Booster"
        subtitle={subtitle}
      />

      {desk.availability && (
        <div className="sp-booster-banner is-warn" role="status">
          {desk.availability.message}
        </div>
      )}

      {!desk.availability && desk.isFeedStale && (
        <div className="sp-booster-banner is-warn" role="status">
          Live feed looks stale — showing latest received quotes and cached
          candles.
        </div>
      )}

      {desk.storageFallbackActive && (
        <div className="sp-booster-banner is-muted" role="status">
          Browser storage unavailable — trailing stops and cooldown counters
          are kept in memory for this tab only.
        </div>
      )}

      {desk.scan.failedSymbols.length > 0 && (
        <div className="sp-booster-banner is-muted" role="status">
          Skipped {desk.scan.failedSymbols.length} symbol(s) with unavailable
          candle history: {desk.scan.failedSymbols.slice(0, 6).join(", ")}
          {desk.scan.failedSymbols.length > 6 ? "…" : ""}
        </div>
      )}

      <div className="sp-booster-body">
        {isMobile ? (
          <BOOSTER_MOBILE
            desk={desk}
            onInspect={(s) => setInspectedId(s.id)}
            onOpenChart={onOpenChart}
            onLogToJournal={onLogToJournal}
            onInspectAi={onInspectAi}
          />
        ) : (
          <BOOSTER_DESKTOP
            desk={desk}
            onInspect={(s) => setInspectedId(s.id)}
            onOpenChart={onOpenChart}
            onLogToJournal={onLogToJournal}
            onInspectAi={onInspectAi}
          />
        )}
      </div>

      <INSPECTOR_MODAL
        setup={inspectedSetup}
        onClose={() => setInspectedId(null)}
        onOpenChart={onOpenChart}
        onLogToJournal={onLogToJournal}
        onInspectAi={onInspectAi}
        onMarkAttemptClosed={desk.recordAttemptClosed}
        onResetTrail={desk.resetSymbolTrail}
      />
    </main>
  );
};

export default INTRADAY_BOOSTER;
