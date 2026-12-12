// src/SHARED_LIB/HOOKS/USE_FIT_HEIGHT.ts

import { useEffect, useLayoutEffect, type RefObject } from 'react';

/**
 * ============================================================================
 * SCROLL CONTAINER FIT-HEIGHT MEASUREMENT HOOK
 * Single Responsibility: Measures available viewport height inside a parent
 * scroll container and writes a CSS custom property (default `--ui-page-fit-h`)
 * with rAF coalescing and integer diffing to prevent layout thrashing.
 * ============================================================================
 */

export interface FitHeightOptions {
  /** Ancestor scroll container selector. Default: '.dashboard-body'. */
  readonly containerSelector?: string;
  /** CSS custom property written on the target node. Default: '--ui-page-fit-h'. */
  readonly cssVar?: string;
}

const DEFAULT_CONTAINER_SELECTOR = '.dashboard-body';
const DEFAULT_CSS_VAR = '--ui-page-fit-h';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * Sizes a page container to the exact remaining visible height of its scroll host.
 * - Measures synchronously once before first paint (prevents layout jump).
 * - Coalesces subsequent ResizeObserver, window, and visualViewport resizes into
 *   a single requestAnimationFrame and skips DOM writes when height is unchanged.
 */
export function useFitScrollerHeight(
  page: RefObject<HTMLElement | null>,
  enabled: boolean,
  options?: FitHeightOptions
): void {
  const containerSelector =
    options?.containerSelector ?? DEFAULT_CONTAINER_SELECTOR;
  const cssVar = options?.cssVar ?? DEFAULT_CSS_VAR;

  useIsomorphicLayoutEffect(() => {
    const node = page.current;
    if (!node) return undefined;

    const scroller = node.closest<HTMLElement>(containerSelector);
    if (!enabled || !scroller) {
      node.style.removeProperty(cssVar);
      return undefined;
    }

    let lastAppliedPx = -1;
    let rafId = 0;

    const measure = (): void => {
      const nodeRect = node.getBoundingClientRect();
      const scrollerRect = scroller.getBoundingClientRect();
      const above = nodeRect.top - scrollerRect.top + scroller.scrollTop;
      const fit = Math.floor(scroller.clientHeight - above);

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
  }, [page, enabled, containerSelector, cssVar]);
}

export const useFitHeight = useFitScrollerHeight;