// src/SHARED_LIB/HOOKS/USE_FIT_HEIGHT.ts

import { useEffect, useLayoutEffect, type RefObject } from 'react';

/**
 * ============================================================================
 * SCROLL CONTAINER FIT-HEIGHT MEASUREMENT HOOK
 * ============================================================================
 * Single Responsibility: Measures exact remaining viewport height inside a
 * host scroll container (`.dashboard-body` or `main.sp-scroll`) and writes a
 * CSS custom property (default `--ui-page-fit-h`) using single-rAF coalescing
 * and integer diffing to prevent layout thrashing.
 * ============================================================================
 */

export interface FitHeightOptions {
  /** Ancestor scroll container selector. Default: '.dashboard-body, main.sp-scroll'. */
  readonly containerSelector?: string;
  /** CSS custom property written on the target node. Default: '--ui-page-fit-h'. */
  readonly cssVar?: string;
  /** Optional bottom margin / safe-area deduction in pixels. Default: 0. */
  readonly offsetPx?: number;
  /** Optional minimum height floor in pixels when container is visible. Default: 0. */
  readonly minHeightPx?: number;
}

const DEFAULT_CONTAINER_SELECTOR = '.dashboard-body, main.sp-scroll';
const DEFAULT_CSS_VAR = '--ui-page-fit-h';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * Sizes a page container to the exact remaining visible height of its scroll host.
 * - Measures synchronously before first paint (prevents initial height jump).
 * - Observes both scroll host and parent wrapper via rAF-coalesced ResizeObserver.
 * - Skips DOM writes whenever the rounded integer height is unchanged.
 */
export function useFitScrollerHeight(
  page: RefObject<HTMLElement | null>,
  enabled: boolean,
  options?: FitHeightOptions
): void {
  const containerSelector =
    options?.containerSelector ?? DEFAULT_CONTAINER_SELECTOR;
  const cssVar = options?.cssVar ?? DEFAULT_CSS_VAR;
  const offsetPx = options?.offsetPx ?? 0;
  const minHeightPx = options?.minHeightPx ?? 0;

  useIsomorphicLayoutEffect(() => {
    const node = page.current;
    if (!node) return undefined;

    const scroller = node.closest<HTMLElement>(containerSelector);
    if (!enabled || !scroller) {
      node.style.removeProperty(cssVar);
      return undefined;
    }

    const safeOffset = Number.isFinite(offsetPx) ? offsetPx : 0;
    const safeMin =
      Number.isFinite(minHeightPx) && minHeightPx > 0
        ? Math.floor(minHeightPx)
        : 0;

    let lastAppliedPx = -1;
    let rafId = 0;

    const measure = (): void => {
      const nodeRect = node.getBoundingClientRect();
      const scrollerRect = scroller.getBoundingClientRect();
      const above = nodeRect.top - scrollerRect.top + scroller.scrollTop;
      const rawFit = Math.floor(scroller.clientHeight - above - safeOffset);
      const fit = safeMin > 0 ? Math.max(safeMin, rawFit) : rawFit;

      if (fit > 0 && fit !== lastAppliedPx) {
        lastAppliedPx = fit;
        node.style.setProperty(cssVar, `${fit}px`);
      }
    };

    const scheduleMeasure = (): void => {
      if (rafId !== 0) return;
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
    observer?.observe(scroller);

    const parent = node.parentElement;
    if (parent && parent !== scroller) {
      observer?.observe(parent);
    }

    window.addEventListener('resize', scheduleMeasure, { passive: true });

    const vv = window.visualViewport;
    vv?.addEventListener('resize', scheduleMeasure, { passive: true });

    return () => {
      if (rafId !== 0 && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      observer?.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
      vv?.removeEventListener('resize', scheduleMeasure);
      node.style.removeProperty(cssVar);
    };
  }, [page, enabled, containerSelector, cssVar, offsetPx, minHeightPx]);
}

export const useFitHeight = useFitScrollerHeight;