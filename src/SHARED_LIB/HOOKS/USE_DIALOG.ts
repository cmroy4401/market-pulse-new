// src/SHARED_LIB/HOOKS/USE_DIALOG.ts

import { useEffect, useRef, type RefObject } from 'react';

/**
 * ============================================================================
 * INSTITUTIONAL MODAL & DIALOG ACCESSIBILITY LIFECYCLE HOOK
 * ============================================================================
 * Single Responsibility: LIFO Escape stacking, airtight Tab/Shift+Tab focus
 * trapping, safe initial/return focus management, and ref-counted scroll
 * locking with scrollbar-width layout-shift compensation.
 * Immune to parent re-render focus resets during high-frequency live ticks.
 * ============================================================================
 */

export interface UseDialogOptions {
  /** Dialog root container ref for focus trapping. */
  readonly ref?: RefObject<HTMLElement | null>;
  /** Optional element to focus on open instead of the dialog container itself. */
  readonly initialFocusRef?: RefObject<HTMLElement | null>;
  /** Optional explicit element to receive focus on close (overrides activeElement). */
  readonly returnFocusRef?: RefObject<HTMLElement | null>;
  /** Lock document body scrolling while open (ref-counted for nested dialogs). Default: false. */
  readonly lockScroll?: boolean;
  /** Restore focus to opener on close. Default: true. */
  readonly restoreFocus?: boolean;
  /** Dismiss topmost dialog on Escape key. Default: true. */
  readonly closeOnEscape?: boolean;
  /** Trap Tab / Shift+Tab navigation inside dialog boundary. Default: true. */
  readonly trapFocus?: boolean;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  'iframe',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Module-level LIFO stack ensuring only the topmost open dialog handles
 * Escape dismissal and Tab trapping when modals are nested.
 */
const activeDialogStack: symbol[] = [];

let scrollLockDepth = 0;
let savedBodyOverflow = '';
let savedBodyPaddingRight = '';

function isTopmostDialog(token: symbol): boolean {
  return (
    activeDialogStack.length > 0 &&
    activeDialogStack[activeDialogStack.length - 1] === token
  );
}

function pushDialogStack(token: symbol): void {
  activeDialogStack.push(token);
}

function removeDialogStack(token: symbol): void {
  const idx = activeDialogStack.lastIndexOf(token);
  if (idx !== -1) {
    activeDialogStack.splice(idx, 1);
  }
}

function acquireBodyScrollLock(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (scrollLockDepth === 0) {
    const body = document.body;
    const docEl = document.documentElement;
    savedBodyOverflow = body.style.overflow;
    savedBodyPaddingRight = body.style.paddingRight;

    const scrollbarWidth = window.innerWidth - docEl.clientWidth;
    if (scrollbarWidth > 0) {
      const currentPad = parseFloat(window.getComputedStyle(body).paddingRight) || 0;
      body.style.paddingRight = `${currentPad + scrollbarWidth}px`;
    }
    body.style.overflow = 'hidden';
  }
  scrollLockDepth += 1;
}

function releaseBodyScrollLock(): void {
  if (typeof document === 'undefined' || scrollLockDepth === 0) return;
  scrollLockDepth -= 1;
  if (scrollLockDepth === 0) {
    document.body.style.overflow = savedBodyOverflow;
    document.body.style.paddingRight = savedBodyPaddingRight;
    savedBodyOverflow = '';
    savedBodyPaddingRight = '';
  }
}

function isFocusableElement(el: HTMLElement): boolean {
  if (el.closest('[hidden], [inert]')) return false;
  if (el.matches?.(':disabled')) return false;
  if (el.tabIndex < 0) return false;
  if (
    el.offsetWidth === 0 &&
    el.offsetHeight === 0 &&
    el.getClientRects().length === 0
  ) {
    return false;
  }
  const style = window.getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none';
}

function getFocusableItems(container: HTMLElement): HTMLElement[] {
  const candidates = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
  const result: HTMLElement[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const el = candidates[i];
    if (isFocusableElement(el)) {
      result.push(el);
    }
  }
  return result;
}

/**
 * Returns the number of currently active dialogs in the LIFO stack.
 */
export function getActiveDialogDepth(): number {
  return activeDialogStack.length;
}

/**
 * Shared modal/dialog lifecycle hook:
 * - Tracks nested modal stacking (LIFO)
 * - Focuses initial target or dialog container on open
 * - Traps Tab / Shift+Tab strictly inside the topmost dialog
 * - Dismisses topmost dialog on Escape (ignoring IME composition)
 * - Safely restores focus to opener when closed
 */
export function useDialog(
  open: boolean,
  onClose: () => void,
  options: UseDialogOptions = {}
): void {
  const {
    ref,
    initialFocusRef,
    returnFocusRef,
    lockScroll = false,
    restoreFocus = true,
    closeOnEscape = true,
    trapFocus = true,
  } = options;

  // Store latest callback & flags in refs so parent tick re-renders never reset focus
  const latestRef = useRef({ onClose, closeOnEscape, trapFocus });
  latestRef.current = { onClose, closeOnEscape, trapFocus };

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;

    const token = Symbol('dialog');
    pushDialogStack(token);

    if (lockScroll) {
      acquireBodyScrollLock();
    }

    const activeEl = document.activeElement;
    const previousFocused =
      activeEl instanceof HTMLElement &&
      activeEl !== document.body &&
      activeEl !== document.documentElement
        ? activeEl
        : null;

    const dialogNode = ref?.current ?? null;
    const initialTarget = initialFocusRef?.current ?? dialogNode;
    initialTarget?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent): void => {
      if (!isTopmostDialog(token)) return;
      if (event.defaultPrevented || event.isComposing) return;

      const {
        onClose: closeFn,
        closeOnEscape: escEnabled,
        trapFocus: trapEnabled,
      } = latestRef.current;

      if (escEnabled && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeFn();
        return;
      }

      if (trapEnabled && event.key === 'Tab') {
        const container = ref?.current ?? dialogNode;
        if (!container) return;

        const items = getFocusableItems(container);
        if (items.length === 0) {
          event.preventDefault();
          container.focus({ preventScroll: true });
          return;
        }

        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;

        if (!active || active === container || !container.contains(active)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
          return;
        }

        if (event.shiftKey && active === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      removeDialogStack(token);

      if (lockScroll) {
        releaseBodyScrollLock();
      }

      if (restoreFocus) {
        const explicitReturn = returnFocusRef?.current;
        if (explicitReturn && explicitReturn.isConnected) {
          explicitReturn.focus({ preventScroll: true });
        } else if (previousFocused && previousFocused.isConnected) {
          previousFocused.focus({ preventScroll: true });
        }
      }
    };
  }, [open, ref, initialFocusRef, returnFocusRef, lockScroll, restoreFocus]);
}