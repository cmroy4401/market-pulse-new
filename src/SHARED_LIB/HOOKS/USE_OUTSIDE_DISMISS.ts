// src/SHARED_LIB/HOOKS/USE_OUTSIDE_DISMISS.ts

import { useEffect, useRef, type RefObject } from 'react';
import { getActiveDialogDepth } from './USE_DIALOG';

/**
 * ============================================================================
 * POPOVER & ANCHORED PANEL OUTSIDE-DISMISS HOOK
 * ============================================================================
 * Single Responsibility: Dismisses anchored popovers, dropdowns, and menus on
 * outside pointer, click, Escape, or optional focus-out interactions while
 * preserving trigger toggles, portalled aria-owned sub-menus, nested modal
 * dialogs, and browser scrollbar interactions.
 * ============================================================================
 */

export interface OutsideDismissOptions {
  /** External trigger refs that own their own click toggle (never closed early). */
  readonly triggers?: readonly RefObject<HTMLElement | null>[];
  /** Optional CSS selector for elements (e.g. toast layers) that should not dismiss. */
  readonly ignoreSelector?: string;
  /** Also close when Escape is pressed (respecting nested modals). Default: false. */
  readonly dismissOnEscape?: boolean;
  /** Also close when keyboard focus moves outside the ownership boundary. Default: false. */
  readonly dismissOnFocusOutside?: boolean;
}

const EMPTY_TRIGGERS: readonly RefObject<HTMLElement | null>[] = Object.freeze([]);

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

function isInsideOwnershipTree(
  event: Event,
  panel: HTMLElement,
  triggers: readonly RefObject<HTMLElement | null>[],
  ignoreSelector?: string
): boolean {
  const target = event.target;
  if (!(target instanceof Node)) return true;

  const path =
    typeof event.composedPath === 'function' ? event.composedPath() : [];

  // 1. Inside panel boundary itself
  if (panel.contains(target) || path.includes(panel)) {
    return true;
  }

  // 2. Inside any registered external trigger
  for (let i = 0; i < triggers.length; i += 1) {
    const triggerEl = triggers[i].current;
    if (triggerEl && (triggerEl.contains(target) || path.includes(triggerEl))) {
      return true;
    }
  }

  const targetEl = asElement(target);

  // 3. Optional ignored selector (e.g. global toast / overlay layer)
  if (ignoreSelector && targetEl && targetEl.closest(ignoreSelector)) {
    return true;
  }

  // 4. Embedded widget settings trigger inside the same widget frame
  const frame = panel.closest('.tw-widget');
  if (
    frame &&
    targetEl &&
    targetEl.closest('[data-widget-settings-trigger]') &&
    frame === targetEl.closest('.tw-widget')
  ) {
    return true;
  }

  // 5. Any desktop/mobile trigger whose aria-controls references this panel's id
  if (targetEl && panel.id) {
    const controller = targetEl.closest('[aria-controls]');
    const controlledIds = controller?.getAttribute('aria-controls');
    if (controlledIds && controlledIds.split(/\s+/).includes(panel.id)) {
      return true;
    }
  }

  // 6. Follow portalled menus/listboxes owned via aria-controls / aria-owns inside panel
  const roots: Element[] = [panel];
  const visited = new Set<Element>(roots);

  for (let r = 0; r < roots.length; r += 1) {
    const controls = roots[r].querySelectorAll('[aria-controls], [aria-owns]');
    for (let c = 0; c < controls.length; c += 1) {
      const ctrl = controls[c];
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

  // 7. Nested active dialog/menu/listbox that currently owns focus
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

  return false;
}

/**
 * Closes anchored panels/popovers when the user interacts outside the panel's
 * visual and ARIA ownership boundary, without swallowing trigger click toggles.
 */
export function useOutsideDismiss(
  open: boolean,
  boundary: RefObject<HTMLElement | null>,
  onClose: () => void,
  options: OutsideDismissOptions = {}
): void {
  const {
    triggers = EMPTY_TRIGGERS,
    ignoreSelector,
    dismissOnEscape = false,
    dismissOnFocusOutside = false,
  } = options;

  const latestRef = useRef({
    onClose,
    triggers,
    ignoreSelector,
    dismissOnEscape,
    dismissOnFocusOutside,
  });
  latestRef.current = {
    onClose,
    triggers,
    ignoreSelector,
    dismissOnEscape,
    dismissOnFocusOutside,
  };

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;

    let lastPointerTarget: EventTarget | null = null;
    let pointerResetTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

    const clearPointerTarget = (): void => {
      lastPointerTarget = null;
      if (pointerResetTimer !== null) {
        globalThis.clearTimeout(pointerResetTimer);
        pointerResetTimer = null;
      }
    };

    const onPointerDown = (event: PointerEvent): void => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (isScrollbarInteraction(event)) return;

      const panel = boundary.current;
      if (!panel) return;

      clearPointerTarget();
      lastPointerTarget = event.target;
      // Guard against detached DOM retention if no click follows pointerdown
      pointerResetTimer = globalThis.setTimeout(() => {
        lastPointerTarget = null;
        pointerResetTimer = null;
      }, 400);

      const {
        triggers: curTriggers,
        ignoreSelector: curIgnore,
        onClose: close,
      } = latestRef.current;

      if (!isInsideOwnershipTree(event, panel, curTriggers, curIgnore)) {
        close();
      }
    };

    const onClick = (event: MouseEvent): void => {
      if (event.target === lastPointerTarget) {
        clearPointerTarget();
        return;
      }
      clearPointerTarget();

      if (isScrollbarInteraction(event)) return;

      const panel = boundary.current;
      if (!panel) return;

      const {
        triggers: curTriggers,
        ignoreSelector: curIgnore,
        onClose: close,
      } = latestRef.current;

      if (!isInsideOwnershipTree(event, panel, curTriggers, curIgnore)) {
        close();
      }
    };

    const onFocusIn = (event: FocusEvent): void => {
      const {
        dismissOnFocusOutside: focusDismiss,
        triggers: curTriggers,
        ignoreSelector: curIgnore,
        onClose: close,
      } = latestRef.current;
      if (!focusDismiss) return;

      const panel = boundary.current;
      if (!panel) return;

      if (!isInsideOwnershipTree(event, panel, curTriggers, curIgnore)) {
        close();
      }
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      if (!latestRef.current.dismissOnEscape) return;
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key !== 'Escape') return;

      const panel = boundary.current;
      // Do not dismiss an underlying popover if a modal dialog owns the top stack
      if (
        getActiveDialogDepth() > 0 &&
        panel &&
        !panel.closest('[role="dialog"]')
      ) {
        return;
      }

      event.preventDefault();
      latestRef.current.onClose();
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointercancel', clearPointerTarget, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('keydown', onKeyDown);

    return () => {
      clearPointerTarget();
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointercancel', clearPointerTarget, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, boundary]);
}