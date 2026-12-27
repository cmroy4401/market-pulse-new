// src/SHARED_LIB/HOOKS/USE_OUTSIDE_DISMISS.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/HOOKS/USE_OUTSIDE_DISMISS.ts — STEP 02 (FILE 22/37)
 * POPOVER & ANCHORED PANEL OUTSIDE-DISMISS HOOK
 * ============================================================================
 *
 * Single Responsibility:
 *   Dismisses anchored popovers, dropdowns, tooltips, and context menus on
 *   outside pointer, click, context-menu, Escape, focus-out, window-blur, or
 *   ancestor-scroll interactions while preserving trigger toggles, portalled
 *   ARIA-owned sub-menus, Shadow DOM boundaries, nested modal dialogs, and
 *   browser scrollbar interactions:
 *     - Module-level LIFO dismissable-layer stack so nested popovers close
 *       strictly one layer at a time on Escape or outside interaction.
 *     - Deterministic `pointerdown` -> `click` / `pointercancel` gesture
 *       state machine preventing drag-inside-release-outside accidental
 *       closes, double-close races, and detached self-unmounting target
 *       false dismissals.
 *     - Full Shadow DOM `Event.composedPath()` + BFS traversal of portalled
 *       menus owned via `aria-controls` / `aria-owns`, reverse trigger
 *       matching, `ignoreRefs`, `try/catch` guarded `ignoreSelector`, and
 *       global `[data-outside-dismiss-ignore]` escape hatch.
 *     - Sibling `USE_DIALOG.ts` top-stack arbitration (`getActiveDialogDepth`,
 *       `getTopmostDialogElement`) + IME composition (`keyCode === 229`)
 *       protection + cancelable `onInteractOutside` / `onEscapeKeyDown` hooks.
 *     - Ref-stabilized callbacks and options so high-frequency live-tick
 *       parent re-renders never detach/re-attach document capture listeners.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `react` (`useEffect`, `useRef`, `RefObject`), sibling
 *              `USE_DIALOG.ts` (`getActiveDialogDepth`,
 *              `getTopmostDialogElement`), and browser DOM APIs.
 *   - Exports: Constant (`OUTSIDE_DISMISS_IGNORE_ATTR`), types
 *              (`OutsideDismissReason`, `DismissBoundaryCheckOptions`,
 *              `OutsideDismissOptions`), pure & stack helpers
 *              (`isInsideDismissBoundary`, `getActiveDismissLayerDepth`,
 *              `disposeDismissLayerStack`), and hook (`useOutsideDismiss`).
 *   - State:   Module-scoped LIFO `activeDismissStack` — 100% cleared by
 *              `disposeDismissLayerStack()`.
 *
 * Connected Modules:
 *   - Imports: `react`, `./USE_DIALOG`.
 *   - Used by: `HOOKS/index.ts`, `CHROME_UI/`, `HEADER_SHELL/`,
 *              `PROFILE_PAGE/`, `AI_AGENTS/`, `INTRADAY_BOOSTER/`,
 *              `STOCKS_TAB/`, `CHART_PAGE/`, and `src/SHARED_LIB/index.ts`.
 * ============================================================================
 */

import { useEffect, useRef, type RefObject } from 'react';
import { getActiveDialogDepth, getTopmostDialogElement } from './USE_DIALOG';

/**
 * Global HTML attribute escape hatch: any element (or ancestor) carrying this
 * attribute will never trigger outside-dismissal.
 */
export const OUTSIDE_DISMISS_IGNORE_ATTR = 'data-outside-dismiss-ignore';

export type OutsideDismissReason =
  | 'pointer'
  | 'click'
  | 'contextmenu'
  | 'escape'
  | 'focus-outside'
  | 'window-blur'
  | 'scroll';

export interface DismissBoundaryCheckOptions {
  /** External trigger refs that own their own click toggle (never closed early). */
  readonly triggers?: readonly RefObject<HTMLElement | null>[];
  /** Additional external element refs (e.g. portalled datepickers/toasts) treated as inside. */
  readonly ignoreRefs?: readonly RefObject<HTMLElement | null>[];
  /** Optional CSS selector for elements (e.g. toast layers) that should not dismiss. */
  readonly ignoreSelector?: string;
}

export interface OutsideDismissOptions extends DismissBoundaryCheckOptions {
  /** Also close when Escape is pressed (respecting nested modals & LIFO layers). Default: `false`. */
  readonly dismissOnEscape?: boolean;
  /** Also close when keyboard focus moves outside the ownership boundary. Default: `false`. */
  readonly dismissOnFocusOutside?: boolean;
  /** Also close on right-click (`contextmenu`) outside the ownership boundary. Default: `false`. */
  readonly dismissOnContextMenu?: boolean;
  /** Also close when the browser window blurs (e.g. clicking into a cross-origin iframe). Default: `false`. */
  readonly dismissOnWindowBlur?: boolean;
  /** Also close when an external scroll container scrolls. Default: `false`. */
  readonly dismissOnScroll?: boolean;
  /** Cancelable hook invoked before outside interaction closes the layer; call `event.preventDefault()` to cancel. */
  readonly onInteractOutside?: (
    event: Event,
    reason: OutsideDismissReason
  ) => void;
  /** Cancelable hook invoked before Escape closes the layer; call `event.preventDefault()` to cancel. */
  readonly onEscapeKeyDown?: (event: KeyboardEvent) => void;
}

const EMPTY_REFS: readonly RefObject<HTMLElement | null>[] = Object.freeze([]);
const IGNORE_ATTR_SELECTOR = `[${OUTSIDE_DISMISS_IGNORE_ATTR}]`;

const activeDismissStack: symbol[] = [];

function pushDismissLayer(token: symbol): void {
  activeDismissStack.push(token);
}

function removeDismissLayer(token: symbol): void {
  const idx = activeDismissStack.lastIndexOf(token);
  if (idx !== -1) {
    activeDismissStack.splice(idx, 1);
  }
}

function isTopmostDismissLayer(token: symbol): boolean {
  return (
    activeDismissStack.length > 0 &&
    activeDismissStack[activeDismissStack.length - 1] === token
  );
}

/**
 * Returns the number of currently active dismissable popover/menu layers.
 */
export function getActiveDismissLayerDepth(): number {
  return activeDismissStack.length;
}

/**
 * Emergency deterministic teardown for HMR or test suites: clears the LIFO
 * dismissable-layer stack.
 */
export function disposeDismissLayerStack(): void {
  activeDismissStack.length = 0;
}
function isScrollbarInteraction(event: PointerEvent | MouseEvent): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  const docEl = document.documentElement;
  if (!docEl) return false;

  const hasVerticalScrollbar = window.innerWidth > docEl.clientWidth;
  if (hasVerticalScrollbar && event.clientX >= docEl.clientWidth) {
    return true;
  }

  const hasHorizontalScrollbar = window.innerHeight > docEl.clientHeight;
  if (hasHorizontalScrollbar && event.clientY >= docEl.clientHeight) {
    return true;
  }

  return false;
}

function asElement(target: Node): Element | null {
  if (target instanceof Element) return target;
  return target.parentElement;
}

function safeClosest(el: Element | null, selector: string): Element | null {
  if (!el || !selector) return null;
  try {
    return el.closest(selector);
  } catch {
    return null;
  }
}

function isBlockedByActiveDialog(panel: HTMLElement | null): boolean {
  if (getActiveDialogDepth() <= 0 || !panel) return false;

  const topmostDialog = getTopmostDialogElement();
  if (topmostDialog) {
    return !topmostDialog.contains(panel);
  }

  return !panel.closest('[role="dialog"]');
}

/**
 * Pure ownership-tree evaluator returning `true` if `event` originated inside
 * `panel`, any registered trigger/ignore ref, `[data-outside-dismiss-ignore]`,
 * `ignoreSelector`, a same-widget settings trigger, an `aria-controls` /
 * `aria-owns` portalled descendant, or an active nested overlay.
 */
export function isInsideDismissBoundary(
  event: Event,
  panel: HTMLElement,
  options: DismissBoundaryCheckOptions = {}
): boolean {
  const {
    triggers = EMPTY_REFS,
    ignoreRefs = EMPTY_REFS,
    ignoreSelector,
  } = options;

  const target = event.target;
  if (!(target instanceof Node)) return true;

  const path =
    typeof event.composedPath === 'function' ? event.composedPath() : [];

  // 1. Inside panel boundary itself (including Shadow DOM composed path)
  if (panel.contains(target) || path.includes(panel)) {
    return true;
  }

  // 2. Inside any registered external trigger
  for (let i = 0; i < triggers.length; i += 1) {
    const triggerEl = triggers[i]?.current;
    if (triggerEl && (triggerEl.contains(target) || path.includes(triggerEl))) {
      return true;
    }
  }

  // 3. Inside any explicitly ignored ref
  for (let i = 0; i < ignoreRefs.length; i += 1) {
    const ignoredEl = ignoreRefs[i]?.current;
    if (ignoredEl && (ignoredEl.contains(target) || path.includes(ignoredEl))) {
      return true;
    }
  }

  const targetEl = asElement(target);

  // 4. Global `[data-outside-dismiss-ignore]` escape hatch or custom ignoreSelector
  if (safeClosest(targetEl, IGNORE_ATTR_SELECTOR)) {
    return true;
  }
  if (ignoreSelector && safeClosest(targetEl, ignoreSelector)) {
    return true;
  }

  // 5. Embedded widget settings trigger inside the same widget frame
  const frame = panel.closest('.tw-widget');
  if (
    frame &&
    targetEl &&
    targetEl.closest('[data-widget-settings-trigger]') &&
    frame === targetEl.closest('.tw-widget')
  ) {
    return true;
  }

  // 6. Any desktop/mobile trigger whose aria-controls references this panel's id
  if (targetEl && panel.id) {
    const controller = targetEl.closest('[aria-controls]');
    const controlledIds = controller?.getAttribute('aria-controls');
    if (controlledIds && controlledIds.split(/\s+/).includes(panel.id)) {
      return true;
    }
  }

  // 7. BFS traversal of portalled menus/listboxes owned via aria-controls / aria-owns
  if (typeof document !== 'undefined') {
    const roots: Element[] = [panel];
    const visited = new Set<Element>(roots);

    for (let r = 0; r < roots.length; r += 1) {
      const root = roots[r];
      if (!root) continue;
      const controls = root.querySelectorAll('[aria-controls], [aria-owns]');
      for (let c = 0; c < controls.length; c += 1) {
        const ctrl = controls[c];
        if (!ctrl) continue;
        const rawIds = `${ctrl.getAttribute('aria-controls') ?? ''} ${
          ctrl.getAttribute('aria-owns') ?? ''
        }`.trim();
        if (!rawIds) continue;

        const ids = rawIds.split(/\s+/);
        for (let k = 0; k < ids.length; k += 1) {
          const id = ids[k];
          if (!id) continue;
          const owned = document.getElementById(id);
          if (!owned || visited.has(owned)) continue;
          if (owned.contains(target) || path.includes(owned)) {
            return true;
          }
          visited.add(owned);
          roots.push(owned);
        }
      }
    }

    // 8. Nested active dialog/menu/listbox that currently owns focus
    const activeOverlay = document.activeElement?.closest(
      '[role="dialog"], [role="menu"], [role="listbox"]'
    );
    if (
      activeOverlay &&
      !panel.contains(activeOverlay) &&
      (activeOverlay.contains(target) || path.includes(activeOverlay))
    ) {
      return true;
    }
  }

  return false;
}
/**
 * Closes anchored panels/popovers when the user interacts outside the panel's
 * visual and ARIA ownership boundary, without swallowing trigger click toggles
 * or accidentally closing on drag-inside-release-outside gestures.
 */
export function useOutsideDismiss(
  open: boolean,
  boundary: RefObject<HTMLElement | null>,
  onClose: (reason: OutsideDismissReason) => void,
  options: OutsideDismissOptions = {}
): void {
  const {
    triggers = EMPTY_REFS,
    ignoreRefs = EMPTY_REFS,
    ignoreSelector,
    dismissOnEscape = false,
    dismissOnFocusOutside = false,
    dismissOnContextMenu = false,
    dismissOnWindowBlur = false,
    dismissOnScroll = false,
    onInteractOutside,
    onEscapeKeyDown,
  } = options;

  const latestRef = useRef({
    onClose,
    triggers,
    ignoreRefs,
    ignoreSelector,
    dismissOnEscape,
    dismissOnFocusOutside,
    dismissOnContextMenu,
    dismissOnWindowBlur,
    dismissOnScroll,
    onInteractOutside,
    onEscapeKeyDown,
  });
  latestRef.current = {
    onClose,
    triggers,
    ignoreRefs,
    ignoreSelector,
    dismissOnEscape,
    dismissOnFocusOutside,
    dismissOnContextMenu,
    dismissOnWindowBlur,
    dismissOnScroll,
    onInteractOutside,
    onEscapeKeyDown,
  };

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;

    const token = Symbol('dismiss-layer');
    pushDismissLayer(token);

    let pointerDownInside = false;
    let pointerDownDismissed = false;

    const resetPointerState = (): void => {
      pointerDownInside = false;
      pointerDownDismissed = false;
    };

    const getBoundaryOptions = (): DismissBoundaryCheckOptions => {
      const cur = latestRef.current;
      return {
        triggers: cur.triggers,
        ignoreRefs: cur.ignoreRefs,
        ignoreSelector: cur.ignoreSelector,
      };
    };

    const attemptDismiss = (
      reason: OutsideDismissReason,
      event: Event
    ): boolean => {
      const cur = latestRef.current;
      cur.onInteractOutside?.(event, reason);
      if (event.defaultPrevented) return false;
      cur.onClose(reason);
      return true;
    };

    const onPointerDown = (event: PointerEvent): void => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (isScrollbarInteraction(event)) return;

      const panel = boundary.current;
      if (!panel) return;
      if (!isTopmostDismissLayer(token)) return;
      if (isBlockedByActiveDialog(panel)) return;

      if (isInsideDismissBoundary(event, panel, getBoundaryOptions())) {
        pointerDownInside = true;
        pointerDownDismissed = false;
        return;
      }

      pointerDownInside = false;
      pointerDownDismissed = attemptDismiss('pointer', event);
    };

    const onClick = (event: MouseEvent): void => {
      // Prevent drag-inside-release-outside accidental close
      if (pointerDownInside) {
        resetPointerState();
        return;
      }

      // Prevent double-close when pointerdown already dismissed this gesture
      if (pointerDownDismissed) {
        resetPointerState();
        return;
      }

      if (isScrollbarInteraction(event)) return;

      // Ignore self-unmounting targets (e.g. chip remove button inside popover)
      const target = event.target;
      if (target instanceof Node && !target.isConnected) {
        return;
      }

      const panel = boundary.current;
      if (!panel) return;
      if (!isTopmostDismissLayer(token)) return;
      if (isBlockedByActiveDialog(panel)) return;

      if (!isInsideDismissBoundary(event, panel, getBoundaryOptions())) {
        attemptDismiss('click', event);
      }
    };

    const onContextMenu = (event: MouseEvent): void => {
      if (!latestRef.current.dismissOnContextMenu) return;
      if (isScrollbarInteraction(event)) return;

      const panel = boundary.current;
      if (!panel) return;
      if (!isTopmostDismissLayer(token)) return;
      if (isBlockedByActiveDialog(panel)) return;

      if (!isInsideDismissBoundary(event, panel, getBoundaryOptions())) {
        attemptDismiss('contextmenu', event);
      }
    };

    const onFocusIn = (event: FocusEvent): void => {
      if (!latestRef.current.dismissOnFocusOutside) return;

      const panel = boundary.current;
      if (!panel) return;
      if (!isTopmostDismissLayer(token)) return;
      if (isBlockedByActiveDialog(panel)) return;

      if (!isInsideDismissBoundary(event, panel, getBoundaryOptions())) {
        attemptDismiss('focus-outside', event);
      }
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      const cur = latestRef.current;
      if (!cur.dismissOnEscape) return;
      if (!isTopmostDismissLayer(token)) return;
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) {
        return;
      }
      if (event.key !== 'Escape') return;

      const panel = boundary.current;
      if (isBlockedByActiveDialog(panel)) return;

      cur.onEscapeKeyDown?.(event);
      if (event.defaultPrevented) return;

      event.preventDefault();
      cur.onClose('escape');
    };

    const onWindowBlur = (event: FocusEvent): void => {
      if (!latestRef.current.dismissOnWindowBlur) return;
      if (!isTopmostDismissLayer(token)) return;

      const panel = boundary.current;
      if (!panel || isBlockedByActiveDialog(panel)) return;

      attemptDismiss('window-blur', event);
    };

    const onScroll = (event: Event): void => {
      if (!latestRef.current.dismissOnScroll) return;
      if (!isTopmostDismissLayer(token)) return;

      const panel = boundary.current;
      if (!panel || isBlockedByActiveDialog(panel)) return;

      const target = event.target;
      if (target instanceof Node && panel.contains(target)) {
        return;
      }

      if (!isInsideDismissBoundary(event, panel, getBoundaryOptions())) {
        attemptDismiss('scroll', event);
      }
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointercancel', resetPointerState, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('contextmenu', onContextMenu, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('scroll', onScroll, true);

    if (typeof window !== 'undefined') {
      window.addEventListener('blur', onWindowBlur);
    }

    return () => {
      resetPointerState();
      removeDismissLayer(token);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointercancel', resetPointerState, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('contextmenu', onContextMenu, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('scroll', onScroll, true);
      if (typeof window !== 'undefined') {
        window.removeEventListener('blur', onWindowBlur);
      }
    };
  }, [open, boundary]);
}
