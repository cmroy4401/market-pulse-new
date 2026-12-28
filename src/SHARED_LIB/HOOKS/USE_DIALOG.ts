// src/SHARED_LIB/HOOKS/USE_DIALOG.ts
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/HOOKS/USE_DIALOG.ts — STEP 02 (FILE 21/37)
 * INSTITUTIONAL MODAL & DIALOG ACCESSIBILITY LIFECYCLE HOOK
 * ============================================================================
 *
 * Single Responsibility:
 *   Manages the complete accessibility and stacking lifecycle for modals,
 *   drawers, and command palettes:
 *     - Module-level LIFO dialog stack with React 19 `useSyncExternalStore`
 *       subscription (`subscribeDialogStack`, `useDialogDepth`) so only the
 *       topmost modal handles Escape dismissal and focus containment.
 *     - Spec-compliant tabbable engine (`isFocusableElement`,
 *       `getFocusableItems`) supporting positive `tabindex` ascending order,
 *       radio-group collapsing (checked or first), `<audio/video controls>`,
 *       and `[hidden]` / `[inert]` / `:disabled` guards.
 *     - Airtight `Tab` / `Shift+Tab` trapping + capture-phase `focusin`
 *       containment + automatic temporary `tabindex="-1"` on dialog roots.
 *     - Ref-counted `aria-hidden="true"` background isolation preserving
 *       pre-existing attributes on sibling subtrees.
 *     - Ref-counted body scroll lock with scrollbar-width compensation,
 *       `--sp-scrollbar-width` CSS variable sync for fixed headers, and
 *       `overscrollBehavior: 'contain'` for iOS/touch scroll containment.
 *     - Ref-stabilized callbacks so high-frequency live-tick parent re-renders
 *       never re-run the dialog effect or reset user focus.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `react` (`useEffect`, `useRef`, `useSyncExternalStore`,
 *              `RefObject`) and browser DOM APIs.
 *   - Exports: Types (`UseDialogOptions`, `DialogStackStats`), tabbable &
 *              stack helpers (`isFocusableElement`, `getFocusableItems`,
 *              `getActiveDialogDepth`, `isDialogOpen`,
 *              `getTopmostDialogElement`, `subscribeDialogStack`,
 *              `getDialogStackStats`, `disposeDialogStack`), and React hooks
 *              (`useDialogDepth`, `useDialog`).
 *   - State:   Module-scoped LIFO `activeDialogStack`, `stackListeners`,
 *              ref-counted `scrollLockDepth`, and ref-counted
 *              `ariaHiddenCounts` — 100% cleared by `disposeDialogStack()`.
 *
 * Connected Modules:
 *   - Imports: `react` only (zero internal dependencies).
 *   - Used by: `USE_OUTSIDE_DISMISS.ts`, `HOOKS/index.ts`, `CHROME_UI/`,
 *              `HEADER_SHELL/`, `PROFILE_PAGE/`, `AI_AGENTS/`,
 *              `INTRADAY_BOOSTER/`, `STOCKS_TAB/`, `CHART_PAGE/`, and
 *              `src/SHARED_LIB/index.ts`.
 * ============================================================================
 */

import {
  useEffect,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from 'react';

export interface UseDialogOptions {
  /** Dialog root container ref for focus trapping, containment, and `aria-hidden` isolation. */
  readonly ref?: RefObject<HTMLElement | null>;
  /** Optional element to focus on open instead of the dialog container itself. */
  readonly initialFocusRef?: RefObject<HTMLElement | null>;
  /** Optional explicit element to receive focus on close (overrides activeElement). */
  readonly returnFocusRef?: RefObject<HTMLElement | null>;
  /** Lock document body scrolling while open (ref-counted for nested dialogs). Default: `false`. */
  readonly lockScroll?: boolean;
  /** Automatically move focus into the dialog on open. Default: `true`. */
  readonly autoFocus?: boolean;
  /** Restore focus to opener on close if still connected and focusable. Default: `true`. */
  readonly restoreFocus?: boolean;
  /** Dismiss topmost dialog on Escape key (ignoring IME composition). Default: `true`. */
  readonly closeOnEscape?: boolean;
  /** Optional hook invoked before Escape closes the dialog; call `event.preventDefault()` to cancel. */
  readonly onEscapeKeyDown?: (event: KeyboardEvent) => void;
  /** Trap `Tab` / `Shift+Tab` navigation strictly inside the dialog boundary. Default: `true`. */
  readonly trapFocus?: boolean;
  /** Pull escaped focus (`focusin` outside the dialog) back into the topmost dialog. Default: `true`. */
  readonly containFocus?: boolean;
  /** Apply ref-counted `aria-hidden="true"` to background sibling subtrees while open. Default: `true`. */
  readonly hideOutside?: boolean;
}

export interface DialogStackStats {
  readonly activeDepth: number;
  readonly scrollLockDepth: number;
  readonly ariaHiddenNodes: number;
  readonly stackSubscribers: number;
}

interface DialogStackEntry {
  readonly token: symbol;
  readonly getElement: () => HTMLElement | null;
}

interface AriaHiddenRecord {
  count: number;
  readonly previousValue: string | null;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'audio[controls]',
  'video[controls]',
  'summary',
  'iframe',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const SCROLLBAR_WIDTH_CSS_VAR = '--sp-scrollbar-width';
const getServerZero = (): number => 0;

/**
 * Checks whether an HTML element is currently visible, enabled, and eligible
 * to receive keyboard focus.
 */
export function isFocusableElement(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.closest('[hidden], [inert]')) return false;
  if (typeof el.matches === 'function' && el.matches(':disabled')) {
    return false;
  }
  if (el.tabIndex < 0) return false;
  if (
    el.offsetWidth === 0 &&
    el.offsetHeight === 0 &&
    el.getClientRects().length === 0
  ) {
    return false;
  }
  if (typeof window === 'undefined') return true;
  const style = window.getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none';
}

function getEffectiveTabIndex(el: HTMLElement): number {
  const attr = el.getAttribute('tabindex');
  if (attr === null) return 0;
  const parsed = Number.parseInt(attr, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Returns all keyboard-tabbable elements inside `container` in spec-compliant
 * tab order (positive `tabindex` ascending first, then DOM order, with radio
 * groups collapsed to the checked or first enabled radio input).
 */
export function getFocusableItems(container: HTMLElement): HTMLElement[] {
  const candidates =
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);

  const formIds = new WeakMap<HTMLFormElement, number>();
  let nextFormId = 1;
  const getFormKey = (el: HTMLInputElement): string => {
    if (!el.form) return '__root__';
    let id = formIds.get(el.form);
    if (id === undefined) {
      id = nextFormId;
      nextFormId += 1;
      formIds.set(el.form, id);
    }
    return `__form_${id}__`;
  };

  const checkedRadioByGroup = new Map<string, HTMLInputElement>();
  const firstRadioByGroup = new Map<string, HTMLInputElement>();
  const visible: HTMLElement[] = [];

  for (let i = 0; i < candidates.length; i += 1) {
    const el = candidates[i];
    if (!el || !isFocusableElement(el)) continue;

    if (el instanceof HTMLInputElement && el.type === 'radio' && el.name) {
      const groupKey = `${getFormKey(el)}\u0000${el.name}`;
      if (!firstRadioByGroup.has(groupKey)) {
        firstRadioByGroup.set(groupKey, el);
      }
      if (el.checked) {
        checkedRadioByGroup.set(groupKey, el);
      }
    }

    visible.push(el);
  }

  const ordered: Array<{
    readonly el: HTMLElement;
    readonly tabIndex: number;
    readonly domOrder: number;
  }> = [];

  for (let i = 0; i < visible.length; i += 1) {
    const el = visible[i];
    if (!el) continue;

    if (el instanceof HTMLInputElement && el.type === 'radio' && el.name) {
      const groupKey = `${getFormKey(el)}\u0000${el.name}`;
      const chosen =
        checkedRadioByGroup.get(groupKey) ?? firstRadioByGroup.get(groupKey);
      if (chosen !== el) continue;
    }

    ordered.push({
      el,
      tabIndex: getEffectiveTabIndex(el),
      domOrder: i,
    });
  }

  ordered.sort((a, b) => {
    if (a.tabIndex === b.tabIndex) return a.domOrder - b.domOrder;
    if (a.tabIndex === 0) return 1;
    if (b.tabIndex === 0) return -1;
    return a.tabIndex - b.tabIndex;
  });

  return ordered.map((item) => item.el);
}
const activeDialogStack: DialogStackEntry[] = [];
const stackListeners = new Set<() => void>();

let scrollLockDepth = 0;
let savedBodyOverflow = '';
let savedBodyPaddingRight = '';
let savedBodyOverscroll = '';
let savedRootScrollbarVar = '';

const ariaHiddenRegistry = new Map<Element, AriaHiddenRecord>();

function notifyStackListeners(): void {
  stackListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Isolate failing stack subscriber
    }
  });
}

function isTopmostDialog(token: symbol): boolean {
  const top = activeDialogStack[activeDialogStack.length - 1];
  return top !== undefined && top.token === token;
}

function pushDialogStack(entry: DialogStackEntry): void {
  activeDialogStack.push(entry);
  notifyStackListeners();
}

function removeDialogStack(token: symbol): void {
  for (let i = activeDialogStack.length - 1; i >= 0; i -= 1) {
    if (activeDialogStack[i]?.token === token) {
      activeDialogStack.splice(i, 1);
      notifyStackListeners();
      return;
    }
  }
}

function acquireBodyScrollLock(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (scrollLockDepth === 0) {
    const body = document.body;
    const docEl = document.documentElement;
    savedBodyOverflow = body.style.overflow;
    savedBodyPaddingRight = body.style.paddingRight;
    savedBodyOverscroll = body.style.overscrollBehavior;
    savedRootScrollbarVar = docEl.style.getPropertyValue(
      SCROLLBAR_WIDTH_CSS_VAR
    );

    const scrollbarWidth = Math.max(0, window.innerWidth - docEl.clientWidth);
    if (scrollbarWidth > 0) {
      const currentPad =
        Number.parseFloat(window.getComputedStyle(body).paddingRight) || 0;
      body.style.paddingRight = `${currentPad + scrollbarWidth}px`;
      docEl.style.setProperty(SCROLLBAR_WIDTH_CSS_VAR, `${scrollbarWidth}px`);
    }

    body.style.overflow = 'hidden';
    body.style.overscrollBehavior = 'contain';
  }
  scrollLockDepth += 1;
}

function releaseBodyScrollLock(): void {
  if (typeof document === 'undefined' || scrollLockDepth === 0) return;
  scrollLockDepth -= 1;
  if (scrollLockDepth === 0) {
    const body = document.body;
    const docEl = document.documentElement;
    body.style.overflow = savedBodyOverflow;
    body.style.paddingRight = savedBodyPaddingRight;
    body.style.overscrollBehavior = savedBodyOverscroll;
    if (savedRootScrollbarVar) {
      docEl.style.setProperty(SCROLLBAR_WIDTH_CSS_VAR, savedRootScrollbarVar);
    } else {
      docEl.style.removeProperty(SCROLLBAR_WIDTH_CSS_VAR);
    }
    savedBodyOverflow = '';
    savedBodyPaddingRight = '';
    savedBodyOverscroll = '';
    savedRootScrollbarVar = '';
  }
}

function acquireAriaHideOutside(dialogNode: HTMLElement): () => void {
  if (typeof document === 'undefined' || !document.body) {
    return () => {};
  }

  const keepVisible = new Set<Element>();
  let cursor: Element | null = dialogNode;
  while (cursor && cursor !== document.documentElement) {
    keepVisible.add(cursor);
    cursor = cursor.parentElement;
  }

  const hiddenInThisScope: Element[] = [];
  const walkAncestors = (parent: Element): void => {
    const children = parent.children;
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      if (!child) continue;
      if (keepVisible.has(child)) {
        if (child !== dialogNode) {
          walkAncestors(child);
        }
        continue;
      }

      const tag = child.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEMPLATE') {
        continue;
      }

      const existing = ariaHiddenRegistry.get(child);
      if (existing) {
        existing.count += 1;
      } else {
        ariaHiddenRegistry.set(child, {
          count: 1,
          previousValue: child.getAttribute('aria-hidden'),
        });
        child.setAttribute('aria-hidden', 'true');
      }
      hiddenInThisScope.push(child);
    }
  };

  walkAncestors(document.body);

  return () => {
    for (let i = 0; i < hiddenInThisScope.length; i += 1) {
      const node = hiddenInThisScope[i];
      if (!node) continue;
      const record = ariaHiddenRegistry.get(node);
      if (!record) continue;
      record.count -= 1;
      if (record.count <= 0) {
        if (record.previousValue === null) {
          node.removeAttribute('aria-hidden');
        } else {
          node.setAttribute('aria-hidden', record.previousValue);
        }
        ariaHiddenRegistry.delete(node);
      }
    }
  };
}

/**
 * Returns the number of currently active dialogs in the LIFO stack.
 */
export function getActiveDialogDepth(): number {
  return activeDialogStack.length;
}

/**
 * Returns `true` when at least one modal dialog is currently open.
 */
export function isDialogOpen(): boolean {
  return activeDialogStack.length > 0;
}

/**
 * Returns the DOM element of the currently topmost open dialog, or `null`.
 */
export function getTopmostDialogElement(): HTMLElement | null {
  const top = activeDialogStack[activeDialogStack.length - 1];
  return top ? top.getElement() : null;
}

/**
 * Subscribes to LIFO dialog stack depth changes (compatible with React 19
 * `useSyncExternalStore`). Returns an idempotent unsubscribe function.
 */
export function subscribeDialogStack(onStoreChange: () => void): () => void {
  stackListeners.add(onStoreChange);
  return () => {
    stackListeners.delete(onStoreChange);
  };
}

/**
 * Returns live diagnostic metrics for the global dialog stack, scroll lock,
 * and `aria-hidden` isolation registry.
 */
export function getDialogStackStats(): DialogStackStats {
  return Object.freeze({
    activeDepth: activeDialogStack.length,
    scrollLockDepth,
    ariaHiddenNodes: ariaHiddenRegistry.size,
    stackSubscribers: stackListeners.size,
  });
}

/**
 * Emergency deterministic teardown for HMR or test suites: clears the LIFO
 * stack, releases any stuck body scroll lock, and restores all `aria-hidden`
 * attributes.
 */
export function disposeDialogStack(): void {
  const hadDialogs = activeDialogStack.length > 0;
  activeDialogStack.length = 0;

  while (scrollLockDepth > 0) {
    releaseBodyScrollLock();
  }

  for (const [node, record] of Array.from(ariaHiddenRegistry.entries())) {
    if (record.previousValue === null) {
      node.removeAttribute('aria-hidden');
    } else {
      node.setAttribute('aria-hidden', record.previousValue);
    }
  }
  ariaHiddenRegistry.clear();

  if (hadDialogs) {
    notifyStackListeners();
  }
}

/**
 * React 19 concurrent-safe hook returning the live count of open dialogs.
 */
export function useDialogDepth(): number {
  return useSyncExternalStore(
    subscribeDialogStack,
    getActiveDialogDepth,
    getServerZero
  );
}
function safeFocus(el: HTMLElement | null | undefined): void {
  if (!el || !el.isConnected) return;
  try {
    el.focus({ preventScroll: true });
  } catch {
    // Ignore focus errors on detached or non-focusable nodes
  }
}

/**
 * Shared modal/dialog lifecycle hook:
 * - Tracks nested modal stacking (LIFO)
 * - Ensures dialog root is focusable (temporary `tabindex="-1"` when absent)
 * - Focuses initial target or dialog container on open
 * - Traps `Tab` / `Shift+Tab` in spec-compliant tab order & contains `focusin`
 * - Dismisses topmost dialog on Escape (ignoring IME composition)
 * - Applies ref-counted `aria-hidden` background isolation & body scroll lock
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
    autoFocus = true,
    restoreFocus = true,
    closeOnEscape = true,
    onEscapeKeyDown,
    trapFocus = true,
    containFocus = true,
    hideOutside = true,
  } = options;

  // Store latest callbacks & flags in refs so live-tick parent re-renders
  // never tear down listeners or reset user focus inside an open modal
  const latestRef = useRef({
    onClose,
    onEscapeKeyDown,
    closeOnEscape,
    trapFocus,
    containFocus,
  });
  latestRef.current = {
    onClose,
    onEscapeKeyDown,
    closeOnEscape,
    trapFocus,
    containFocus,
  };

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;

    const token = Symbol('dialog');
    pushDialogStack({
      token,
      getElement: () => ref?.current ?? null,
    });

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
    let addedTemporaryTabIndex = false;
    if (dialogNode && !dialogNode.hasAttribute('tabindex')) {
      dialogNode.setAttribute('tabindex', '-1');
      addedTemporaryTabIndex = true;
    }

    const releaseAriaHidden =
      hideOutside && dialogNode
        ? acquireAriaHideOutside(dialogNode)
        : () => {};

    if (autoFocus) {
      const initialTarget = initialFocusRef?.current ?? dialogNode;
      safeFocus(initialTarget);
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      if (!isTopmostDialog(token)) return;
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) {
        return;
      }

      const {
        onClose: closeFn,
        onEscapeKeyDown: escapeHook,
        closeOnEscape: escEnabled,
        trapFocus: trapEnabled,
      } = latestRef.current;

      if (escEnabled && event.key === 'Escape') {
        escapeHook?.(event);
        if (event.defaultPrevented) return;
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
          safeFocus(container);
          return;
        }

        const first = items[0];
        const last = items[items.length - 1];
        if (!first || !last) return;

        const active = document.activeElement;
        if (!active || active === container || !container.contains(active)) {
          event.preventDefault();
          safeFocus(event.shiftKey ? last : first);
          return;
        }

        if (event.shiftKey && active === first) {
          event.preventDefault();
          safeFocus(last);
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          safeFocus(first);
        }
      }
    };

    const onFocusIn = (event: FocusEvent): void => {
      if (!latestRef.current.containFocus) return;
      if (!isTopmostDialog(token)) return;

      const container = ref?.current ?? dialogNode;
      if (!container) return;

      const target = event.target;
      if (target instanceof Node && container.contains(target)) {
        return;
      }

      const items = getFocusableItems(container);
      safeFocus(items[0] ?? container);
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('focusin', onFocusIn, true);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('focusin', onFocusIn, true);
      releaseAriaHidden();

      if (addedTemporaryTabIndex && dialogNode) {
        dialogNode.removeAttribute('tabindex');
      }

      removeDialogStack(token);

      if (lockScroll) {
        releaseBodyScrollLock();
      }

      if (restoreFocus) {
        const canRestore = (target: HTMLElement): boolean => {
          if (isFocusableElement(target)) return true;
          if (
            !target.isConnected ||
            target.closest('[hidden], [inert]') ||
            (typeof target.matches === 'function' && target.matches(':disabled'))
          ) {
            return false;
          }
          if (target.getAttribute('tabindex') === null) return false;
          if (
            target.offsetWidth === 0 &&
            target.offsetHeight === 0 &&
            target.getClientRects().length === 0
          ) {
            return false;
          }
          if (typeof window === 'undefined') return true;
          const style = window.getComputedStyle(target);
          return style.visibility !== 'hidden' && style.display !== 'none';
        };
        const explicitReturn = returnFocusRef?.current;
        if (explicitReturn && canRestore(explicitReturn)) {
          safeFocus(explicitReturn);
        } else if (previousFocused && canRestore(previousFocused)) {
          safeFocus(previousFocused);
        }
      }
    };
  }, [
    open,
    ref,
    initialFocusRef,
    returnFocusRef,
    lockScroll,
    autoFocus,
    restoreFocus,
    hideOutside,
  ]);
}
