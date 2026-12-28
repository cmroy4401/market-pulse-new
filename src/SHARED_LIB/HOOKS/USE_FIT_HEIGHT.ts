// src/SHARED_LIB/HOOKS/USE_FIT_HEIGHT.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/HOOKS/USE_FIT_HEIGHT.ts — STEP 02 (FILE 20/37)
 * SCROLL-CONTAINER & VIEWPORT FIT-HEIGHT GEOMETRY MEASUREMENT HOOK
 * ============================================================================
 *
 * Single Responsibility:
 *   Measures the exact remaining visible height of a page/panel inside its
 *   host scroll container (`.dashboard-body`, `main.sp-scroll`, an explicit
 *   `scrollerRef`, or optional `visualViewport` fallback) and synchronizes a
 *   CSS custom property (default `--ui-page-fit-h`) plus optional numeric
 *   callback (`onHeightChange`) with zero layout thrashing:
 *     - Exact inner-box math deducting `scroller.clientTop` and computed
 *       `paddingBottom` to prevent spurious 8–24px outer double scrollbars.
 *     - Hidden-tab / disconnected-node bailout (`clientHeight <= 0` or
 *       `!isConnected`) so `minHeightPx` is never forced onto hidden tabs.
 *     - Pre-paint `useIsomorphicLayoutEffect` initial measurement + single-rAF
 *       coalescing + integer pixel diffing (`lastAppliedPx`) + `min`/`max`
 *       clamping.
 *     - Multi-target `ResizeObserver` tracking the scroller, parent wrapper,
 *       and preceding sibling banner/toolbar, plus `window` `resize` &
 *       `orientationchange`, `visualViewport` `resize` & `scroll` (mobile
 *       virtual keyboards / address bars), and `document.fonts.ready`.
 *     - Ref-stabilized `onHeightChange` callback so high-frequency live-tick
 *       parent re-renders never tear down or reconnect `ResizeObserver`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `react` (`useEffect`, `useLayoutEffect`, `useRef`, `RefObject`)
 *              and browser DOM / `ResizeObserver` / `visualViewport` APIs.
 *   - Exports: Constants (`DEFAULT_FIT_CONTAINER_SELECTOR`,
 *              `DEFAULT_FIT_CSS_VAR`), types (`ComputeFitHeightOptions`,
 *              `FitHeightOptions`), pure geometry helper (`computeFitHeightPx`),
 *              and hooks (`useFitScrollerHeight`, `useFitHeight`).
 *   - State:   Zero module-level mutable state; strictly effect-local rAF,
 *              observer, and last-applied integer cache with full teardown.
 *
 * Connected Modules:
 *   - Imports: `react` only (zero internal dependencies).
 *   - Used by: `HOOKS/index.ts`, `CHROME_UI/`, `HEADER_SHELL/`, `AI_AGENTS/`,
 *              `INTRADAY_BOOSTER/`, `STOCKS_TAB/`, `CHART_PAGE/`, and
 *              `src/SHARED_LIB/index.ts`.
 * ============================================================================
 */

import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/** Default ancestor scroll host selector used across Stock Pulse layouts. */
export const DEFAULT_FIT_CONTAINER_SELECTOR = '.dashboard-body, main.sp-scroll';

/** Default CSS custom property written on the measured target node. */
export const DEFAULT_FIT_CSS_VAR = '--ui-page-fit-h';

export interface ComputeFitHeightOptions {
  /** Explicit scroll host element (if `null`, viewport fallback is used when enabled). */
  readonly scroller?: HTMLElement | null;
  /** Optional bottom margin / safe-area deduction in pixels. Default: `0`. */
  readonly offsetPx?: number;
  /** Optional minimum height floor in pixels when container is visible. Default: `0`. */
  readonly minHeightPx?: number;
  /** Optional maximum height ceiling in pixels. Default: `0` (unbounded). */
  readonly maxHeightPx?: number;
  /** Subtract computed `paddingBottom` of the scroll host to prevent double scrollbars. Default: `true`. */
  readonly respectPaddingBottom?: boolean;
  /** Fall back to `visualViewport.height` / `window.innerHeight` when no scroller is present. Default: `false`. */
  readonly fallbackToViewport?: boolean;
}

export interface FitHeightOptions {
  /** Ancestor scroll container selector. Default: `'.dashboard-body, main.sp-scroll'`. */
  readonly containerSelector?: string;
  /** Explicit scroll container ref (takes precedence over `containerSelector`). */
  readonly scrollerRef?: RefObject<HTMLElement | null>;
  /** CSS custom property written on the target node (must start with `'--'`). Default: `'--ui-page-fit-h'`. */
  readonly cssVar?: string;
  /** Optional bottom margin / safe-area deduction in pixels. Default: `0`. */
  readonly offsetPx?: number;
  /** Optional minimum height floor in pixels when container is visible. Default: `0`. */
  readonly minHeightPx?: number;
  /** Optional maximum height ceiling in pixels. Default: `0` (unbounded). */
  readonly maxHeightPx?: number;
  /** Subtract computed `paddingBottom` of the scroll host. Default: `true`. */
  readonly respectPaddingBottom?: boolean;
  /** Fall back to viewport height when no scroll host matches. Default: `false`. */
  readonly fallbackToViewport?: boolean;
  /** Optional imperative callback fired only when the rounded integer height changes. */
  readonly onHeightChange?: (heightPx: number) => void;
}

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function sanitizeCssVar(rawVar: string | undefined): string {
  const trimmed = typeof rawVar === 'string' ? rawVar.trim() : '';
  return trimmed.startsWith('--') && trimmed.length > 2
    ? trimmed
    : DEFAULT_FIT_CSS_VAR;
}

function parseComputedPx(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function resolveScrollHost(
  node: HTMLElement,
  selector: string,
  scrollerRef?: RefObject<HTMLElement | null>
): HTMLElement | null {
  const explicit = scrollerRef?.current ?? null;
  if (explicit) return explicit;
  if (!selector) return null;

  try {
    return node.closest<HTMLElement>(selector);
  } catch {
    return null;
  }
}

/**
 * Pure geometry calculator returning the exact integer remaining height (in px)
 * available to `node` inside its scroll host or visual viewport.
 * Returns `0` whenever the node or host is disconnected or hidden (`display: none`).
 */
export function computeFitHeightPx(
  node: HTMLElement | null,
  options: ComputeFitHeightOptions = {}
): number {
  if (!node || !node.isConnected || typeof window === 'undefined') {
    return 0;
  }

  const {
    scroller = null,
    offsetPx = 0,
    minHeightPx = 0,
    maxHeightPx = 0,
    respectPaddingBottom = true,
    fallbackToViewport = false,
  } = options;

  const safeOffset = Number.isFinite(offsetPx) ? offsetPx : 0;
  const safeMin =
    Number.isFinite(minHeightPx) && minHeightPx > 0
      ? Math.floor(minHeightPx)
      : 0;
  const safeMax =
    Number.isFinite(maxHeightPx) && maxHeightPx > 0
      ? Math.floor(maxHeightPx)
      : 0;

  let rawFit = 0;

  if (scroller) {
    if (!scroller.isConnected || scroller.clientHeight <= 0) {
      return 0;
    }

    const nodeRect = node.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    const paddingBottom = respectPaddingBottom
      ? parseComputedPx(window.getComputedStyle(scroller).paddingBottom)
      : 0;
    const above =
      nodeRect.top - scrollerRect.top - scroller.clientTop + scroller.scrollTop;

    rawFit = Math.floor(
      scroller.clientHeight - paddingBottom - above - safeOffset
    );
  } else if (fallbackToViewport) {
    const viewportHeight =
      window.visualViewport?.height ?? window.innerHeight;
    if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) {
      return 0;
    }
    const nodeRect = node.getBoundingClientRect();
    rawFit = Math.floor(viewportHeight - nodeRect.top - safeOffset);
  } else {
    return 0;
  }

  let fit = safeMin > 0 ? Math.max(safeMin, rawFit) : rawFit;
  if (safeMax > 0) {
    fit = Math.min(safeMax, fit);
  }

  return fit > 0 ? fit : 0;
}
/**
 * Sizes a page or panel container to the exact remaining visible height of its
 * scroll host (or visual viewport when `fallbackToViewport` is enabled).
 * - Measures synchronously before first paint (prevents initial height jump).
 * - Coalesces `ResizeObserver`, `visualViewport`, orientation, and font-load
 *   shifts into a single `requestAnimationFrame`.
 * - Skips DOM writes and callback invocations whenever the integer height is
 *   unchanged.
 */
export function useFitScrollerHeight(
  page: RefObject<HTMLElement | null>,
  enabled: boolean,
  options?: FitHeightOptions
): void {
  const containerSelector =
    options?.containerSelector ?? DEFAULT_FIT_CONTAINER_SELECTOR;
  const scrollerRef = options?.scrollerRef;
  const cssVar = sanitizeCssVar(options?.cssVar);
  const offsetPx = options?.offsetPx ?? 0;
  const minHeightPx = options?.minHeightPx ?? 0;
  const maxHeightPx = options?.maxHeightPx ?? 0;
  const respectPaddingBottom = options?.respectPaddingBottom ?? true;
  const fallbackToViewport = options?.fallbackToViewport ?? false;

  const onHeightChangeRef = useRef(options?.onHeightChange);
  onHeightChangeRef.current = options?.onHeightChange;

  useIsomorphicLayoutEffect(() => {
    const node = page.current;
    if (!node) return undefined;

    const scroller = resolveScrollHost(node, containerSelector, scrollerRef);
    if (!enabled || (!scroller && !fallbackToViewport)) {
      node.style.removeProperty(cssVar);
      return undefined;
    }

    let lastAppliedPx = -1;
    let rafId = 0;
    let cancelled = false;

    const measure = (): void => {
      if (cancelled || !node.isConnected) return;

      const fit = computeFitHeightPx(node, {
        scroller,
        offsetPx,
        minHeightPx,
        maxHeightPx,
        respectPaddingBottom,
        fallbackToViewport,
      });

      if (fit > 0 && fit !== lastAppliedPx) {
        lastAppliedPx = fit;
        node.style.setProperty(cssVar, `${fit}px`);
        onHeightChangeRef.current?.(fit);
      } else if (fit <= 0 && lastAppliedPx !== 0) {
        lastAppliedPx = 0;
        node.style.removeProperty(cssVar);
      }
    };

    const scheduleMeasure = (): void => {
      if (cancelled || rafId !== 0) return;
      if (typeof requestAnimationFrame !== 'function') {
        measure();
        return;
      }
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        measure();
      });
    };

    // Immediate pre-paint measurement to prevent first-frame jump
    measure();

    const observer =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(scheduleMeasure)
        : null;

    if (observer) {
      const targets = new Set<Element>();
      if (scroller) targets.add(scroller);
      if (node.parentElement) targets.add(node.parentElement);
      if (node.previousElementSibling) targets.add(node.previousElementSibling);

      for (const target of targets) {
        observer.observe(target);
      }
    }

    window.addEventListener('resize', scheduleMeasure, { passive: true });
    window.addEventListener('orientationchange', scheduleMeasure, {
      passive: true,
    });

    const vv = window.visualViewport;
    vv?.addEventListener('resize', scheduleMeasure, { passive: true });
    vv?.addEventListener('scroll', scheduleMeasure, { passive: true });

    const fontsReady =
      typeof document !== 'undefined' ? document.fonts?.ready : undefined;
    if (fontsReady && typeof fontsReady.then === 'function') {
      void fontsReady.then(() => {
        if (!cancelled) {
          scheduleMeasure();
        }
      });
    }

    return () => {
      cancelled = true;
      if (rafId !== 0 && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      observer?.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
      window.removeEventListener('orientationchange', scheduleMeasure);
      vv?.removeEventListener('resize', scheduleMeasure);
      vv?.removeEventListener('scroll', scheduleMeasure);
      node.style.removeProperty(cssVar);
    };
  }, [
    page,
    enabled,
    containerSelector,
    scrollerRef,
    cssVar,
    offsetPx,
    minHeightPx,
    maxHeightPx,
    respectPaddingBottom,
    fallbackToViewport,
  ]);
}

/** Semantic alias for `useFitScrollerHeight`. */
export const useFitHeight = useFitScrollerHeight;
