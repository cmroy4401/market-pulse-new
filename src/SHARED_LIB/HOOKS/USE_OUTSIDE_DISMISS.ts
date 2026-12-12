// src/SHARED_LIB/HOOKS/USE_OUTSIDE_DISMISS.ts

import { useEffect, useRef, type RefObject } from 'react';

/**
 * ============================================================================
 * POPOVER & ANCHORED PANEL OUTSIDE-DISMISS HOOK
 * Single Responsibility: Dismisses anchored popovers/menus on outside pointer
 * or keyboard clicks while preserving trigger toggles, portalled aria-owned
 * sub-menus, nested dialogs, and browser scrollbar interactions.
 * ============================================================================
 */

export interface OutsideDismissOptions {
  /** External trigger refs that own their own click toggle (never closed early). */
  readonly triggers?: readonly RefObject<HTMLElement | null>[];
  /** Optional CSS selector for elements (e.g. toast layers) that should not dismiss. */
  readonly ignoreSelector?: string;
  /** Also close when Escape is pressed. Default: false. */
  readonly dismissOnEscape?: boolean;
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

function isInsideOwnershipTree(
  event: Event,
  panel: HTMLElement,
  triggers: readonly RefObject<HTMLElement | null>[],
  ignoreSelector?: string
): boolean {
  const target = event.target;
  if (!(target instanceof Node)) return true;

  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];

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

  // 3. Optional ignored selector (e.g. global toast / overlay layer)
  if (ignoreSelector && target instanceof Element && target.closest(ignoreSelector)) {
    return true;
  }

  // 4. Embedded widget settings trigger inside the same widget frame
  const frame = panel.closest('.tw-widget');
  if (
    frame &&
    target instanceof Element &&
    target.closest('[data-widget-settings-trigger]') &&
    frame === target.closest('.tw-widget')
  ) {
    return true;
  }

  // 5. Any desktop/mobile trigger whose aria-controls references this panel's id
  if (target instanceof Element && panel.id) {
    const controller = target.closest('[aria-controls]');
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
        const owned = document.getElementById(ids[k]);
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
  } = options;

  const latestRef = useRef({
    onClose,
    triggers,
    ignoreSelector,
    dismissOnEscape,
  });
  latestRef.current = {
    onClose,
    triggers,
    ignoreSelector,
    dismissOnEscape,
  };

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;

    let lastPointerTarget: EventTarget | null = null;

    const onPointerDown = (event: PointerEvent): void => {
      // Ignore secondary/right mouse clicks and browser scrollbar drags
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (isScrollbarInteraction(event)) return;

      const panel = boundary.current;
      if (!panel) return;

      lastPointerTarget = event.target;
      const { triggers: curTriggers, ignoreSelector: curIgnore, onClose: close } =
        latestRef.current;

      if (!isInsideOwnershipTree(event, panel, curTriggers, curIgnore)) {
        close();
      }
    };

    const onClick = (event: MouseEvent): void => {
      // Deduplicate ordinary click following a pointerdown; release ref immediately
      if (event.target === lastPointerTarget) {
        lastPointerTarget = null;
        return;
      }
      lastPointerTarget = null;

      if (isScrollbarInteraction(event)) return;

      const panel = boundary.current;
      if (!panel) return;

      const { triggers: curTriggers, ignoreSelector: curIgnore, onClose: close } =
        latestRef.current;

      if (!isInsideOwnershipTree(event, panel, curTriggers, curIgnore)) {
        close();
      }
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      if (!latestRef.current.dismissOnEscape) return;
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        latestRef.current.onClose();
      }
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKeyDown);

    return () => {
      lastPointerTarget = null;
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, boundary]);
}