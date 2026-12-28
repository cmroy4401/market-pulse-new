// src/SHARED_LIB/CHROME_UI/PAGE_INFO_DIALOG.tsx
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/CHROME_UI/PAGE_INFO_DIALOG.tsx — STEP 02 (FILE 35/37)
 * INSTITUTIONAL WORKSPACE EXPLANATION DIALOG, BOTTOM SHEET & TRIGGER (ⓘ)
 * ============================================================================
 *
 * Single Responsibility:
 *   Provides the portalled React 19 `PageInfoDialog` modal/bottom-sheet and
 *   its paired `PageInfo` (`ⓘ`) trigger button wired 1:1 with `PAGE_INFO.css`,
 *   `PAGE_INFO_CONTENT.ts`, `CAPSULE_SEGMENTED.tsx`, and `USE_DIALOG.ts`:
 *     - Native React 19 `ref` forwarding inside `React.memo` (reusing
 *       `composeButtonRefs` from `BUTTON_UI.tsx`).
 *     - Two-phase `[data-state='open' | 'closing']` exit lifecycle awaiting
 *       `animationend` with a bounded fallback timer and immediate close under
 *       `prefers-reduced-motion: reduce`.
 *     - 60fps mobile bottom-sheet swipe-to-dismiss pointer gesture (`<= 768px`)
 *       writing `--sheet-drag-y` and `[data-dragging='true']` directly to DOM
 *       (zero React re-renders) with distance + velocity dismissal thresholds.
 *     - rAF-coalesced body scroll-edge cue engine (`[data-scroll-top='true']`,
 *       `[data-scroll-bottom='true']`) and keyboard-scrollable body handling.
 *     - Full W3C APG `tablist` <-> `tabpanel` linkage via locked
 *       `CapsuleSegmented` (`size="S"`, `fullWidth`, `equalWidth`, `badge`,
 *       `controlsId`).
 *     - Deferred glossary search (`useDeferredValue`) with zero-XSS `<mark>`
 *       highlighting via `tokenizeHighlightSpans()`, two-stage `Escape`
 *       clearing, clear-button focus recovery, and polite SR result counts.
 *     - Controlled (`open` + `onOpenChange`) and uncontrolled parity on
 *       `PageInfo`, custom `help` override, and custom `portalContainer`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `react`, `react-dom` (`createPortal`), `useDialog` from
 *              `../HOOKS/USE_DIALOG`, icons from `./ICONS_PROVIDER` (24/37),
 *              `composeButtonRefs` from `./BUTTON_UI` (26/37),
 *              `CapsuleSegmented` from `./CAPSULE_SEGMENTED` (28/37),
 *              glossary registry & helpers from `./PAGE_INFO_CONTENT` (34/37),
 *              and `./PAGE_INFO.css` (33/37).
 *   - Exports: Constants (`PAGE_INFO_SECTIONS`, `PHONE_VISIBLE_TERMS`,
 *              `SHEET_DISMISS_DISTANCE_PX`, `SHEET_DISMISS_VELOCITY_PX_MS`),
 *              types (`PageInfoSection`, `BodyScrollEdges`, `SheetSwipeInput`,
 *              `SheetSwipeOutcome`, `PageInfoDialogProps`, `PageInfoProps`,
 *              plus re-exported `PageAction`, `PageExplanation`, `PageTerm`),
 *              pure helpers (`buildDialogSections`, `computeBodyScrollEdges`,
 *              `computeSheetSwipeOutcome`, `formatSearchResultSummary`), and
 *              components (`PageInfoDialog`, `PageInfo`, `default`).
 *   - State:   Zero module-level mutable state; all rAFs, closing timers,
 *              `ResizeObserver` instances, and pointer captures clean up on
 *              unmount.
 *
 * Connected Modules:
 *   - Imports: `react`, `react-dom`, `../HOOKS/USE_DIALOG`,
 *              `./ICONS_PROVIDER`, `./BUTTON_UI`, `./CAPSULE_SEGMENTED`,
 *              `./PAGE_INFO_CONTENT`, `./PAGE_INFO.css`.
 *   - Used by: `CHROME_UI/PAGE_BAR.tsx` (File 32/37), `CHROME_UI/index.ts`
 *              (File 36/37), `SHARED_LIB/index.ts`, and workspace tabs.
 * ============================================================================
 */

import React, {
  Fragment,
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type AnimationEvent,
  type ChangeEvent,
  type KeyboardEvent,
  type NamedExoticComponent,
  type PointerEvent,
  type ReactElement,
  type Ref,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useDialog } from '../HOOKS';
import {
  AlertTriangleIcon,
  CloseIcon,
  InfoCircleIcon,
  SearchIcon,
} from './ICONS_PROVIDER';
import { composeButtonRefs } from './BUTTON_UI';
import {
  CapsuleSegmented,
  type CapsuleSegmentedOption,
} from './CAPSULE_SEGMENTED';
import {
  getPageExplanation,
  mergePageTerms,
  resolveExplanationMeta,
  searchGlossaryTerms,
  tokenizeHighlightSpans,
  type PageAction,
  type PageExplanation,
  type PageTerm,
} from './PAGE_INFO_CONTENT';
import './PAGE_INFO.css';

export type { PageAction, PageExplanation, PageTerm };

export type PageInfoSection = 'overview' | 'controls' | 'terms';

/** Frozen tuple of supported explanation dialog section keys. */
export const PAGE_INFO_SECTIONS: readonly PageInfoSection[] = Object.freeze([
  'overview',
  'controls',
  'terms',
] as const);

/** Initial number of glossary entries visible before mobile collapse toggle. */
export const PHONE_VISIBLE_TERMS = 4;

/** Downward drag threshold in pixels to dismiss the mobile bottom sheet. */
export const SHEET_DISMISS_DISTANCE_PX = 96;

/** Downward flick velocity threshold (px/ms) to dismiss the mobile bottom sheet. */
export const SHEET_DISMISS_VELOCITY_PX_MS = 0.45;

const SHEET_DRAG_DEADZONE_PX = 6;
const SHEET_UPWARD_RESISTANCE = 0.18;
const SHEET_UPWARD_MAX_PX = -18;
const SCROLL_EDGE_EPSILON_PX = 1;
const CLOSING_FALLBACK_MS = 220;
const DEFAULT_FOOTER_NOTE = '100% Spot & Real Option Chain Reference';

export interface BodyScrollEdges {
  readonly hasTop: boolean;
  readonly hasBottom: boolean;
  readonly isScrollable: boolean;
}

export interface BodyScrollInput {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly epsilon?: number;
}

export interface SheetSwipeInput {
  readonly deltaY: number;
  readonly elapsedMs: number;
  readonly distanceThresholdPx?: number;
  readonly velocityThresholdPxMs?: number;
}

export interface SheetSwipeOutcome {
  readonly shouldDismiss: boolean;
  readonly velocityPxMs: number;
}

type NullableHtmlElement = HTMLElement | null;
type NullableDivElement = HTMLDivElement | null;
type NullableButtonElement = HTMLButtonElement | null;
type NullableInputElement = HTMLInputElement | null;
type NullableRafId = number | null;
type NullableTimerId = ReturnType<typeof setTimeout> | null;
type AnchorButtonRef = RefObject<NullableButtonElement>;
type SectionOption = CapsuleSegmentedOption<PageInfoSection>;
type SectionOptionList = readonly SectionOption[];

export interface PageInfoDialogProps {
  /** Explanation payload rendered inside the modal/bottom-sheet. */
  readonly help: PageExplanation;
  /** Invoked once the dialog completes its close lifecycle. */
  readonly onClose: () => void;
  /** Trigger button ref receiving restored keyboard focus after close. */
  readonly anchorRef: AnchorButtonRef;
  /** Initial active tab section. Default: `'overview'`. */
  readonly initialSection?: PageInfoSection;
  /** Accessible close button label override. */
  readonly closeLabel?: string;
  /** Accessible scrim dismiss button label override. */
  readonly dismissLabel?: string;
  /** Footer attribution text override. */
  readonly footerNote?: string;
  /** Optional portal host element override (defaults to `document.body`). */
  readonly portalContainer?: NullableHtmlElement;
  /** Deterministic DOM id for `aria-controls` linkage. */
  readonly id?: string;
  /** React 19 native ref forwarded directly to the dialog `<aside>` element. */
  readonly ref?: Ref<HTMLElement>;
}

export interface PageInfoProps {
  /** Workspace title or slug resolved via `getPageExplanation()`. */
  readonly current: string;
  /** Dynamic glossary terms prepended ahead of the page's base terms. */
  readonly extraTerms?: readonly PageTerm[];
  /** Explicit explanation payload override bypassing registry lookup. */
  readonly help?: PageExplanation;
  /** Controlled open state. */
  readonly open?: boolean;
  /** Initial open state for uncontrolled usage. Default: `false`. */
  readonly defaultOpen?: boolean;
  /** Callback fired when dialog visibility changes. */
  readonly onOpenChange?: (open: boolean) => void;
  /** Initial active tab section when opened. Default: `'overview'`. */
  readonly initialSection?: PageInfoSection;
  /** Optional portal host element override. */
  readonly portalContainer?: NullableHtmlElement;
  /** Footer attribution text override. */
  readonly footerNote?: string;
  /** Optional extra CSS class appended to `.ui-page-info` wrapper. */
  readonly className?: string;
  /** React 19 native ref forwarded directly to the `ⓘ` trigger `<button>`. */
  readonly ref?: Ref<HTMLButtonElement>;
}

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function prefersReducedMotion(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isMobileSheetViewport(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia('(max-width: 768px)').matches;
}

function getMonotonicNow(): number {
  if (
    typeof performance !== 'undefined' &&
    typeof performance.now === 'function'
  ) {
    return performance.now();
  }
  return Date.now();
}

/**
 * Pure tab builder producing `CapsuleSegmentedOption` entries with deterministic
 * `controlsId` tabpanel linkage and glossary counter badges.
 */
export function buildDialogSections(
  help: PageExplanation,
  panelIdPrefix: string
): SectionOptionList {
  const meta = resolveExplanationMeta(help);
  const list: SectionOption[] = [
    {
      value: 'overview',
      label: 'Overview',
      controlsId: `${panelIdPrefix}-overview`,
    },
  ];

  if (meta.hasControls) {
    list.push({
      value: 'controls',
      label: 'Controls',
      controlsId: `${panelIdPrefix}-controls`,
    });
  }

  if (meta.hasTerms) {
    list.push({
      value: 'terms',
      label: 'Key terms',
      badge: meta.termCount,
      controlsId: `${panelIdPrefix}-terms`,
    });
  }

  return list;
}

/**
 * Pure vertical scroll-edge calculator driving `[data-scroll-top]` and
 * `[data-scroll-bottom]` visual cues without React re-renders.
 */
export function computeBodyScrollEdges({
  scrollTop,
  scrollHeight,
  clientHeight,
  epsilon = SCROLL_EDGE_EPSILON_PX,
}: BodyScrollInput): BodyScrollEdges {
  const maxScroll = scrollHeight - clientHeight;
  if (!Number.isFinite(maxScroll) || maxScroll <= epsilon) {
    return { hasTop: false, hasBottom: false, isScrollable: false };
  }

  return {
    hasTop: scrollTop > epsilon,
    hasBottom: scrollTop < maxScroll - epsilon,
    isScrollable: true,
  };
}

/**
 * Pure bottom-sheet swipe gesture evaluator combining downward drag distance
 * and release velocity thresholds.
 */
export function computeSheetSwipeOutcome({
  deltaY,
  elapsedMs,
  distanceThresholdPx = SHEET_DISMISS_DISTANCE_PX,
  velocityThresholdPxMs = SHEET_DISMISS_VELOCITY_PX_MS,
}: SheetSwipeInput): SheetSwipeOutcome {
  if (!Number.isFinite(deltaY) || deltaY <= 0) {
    return { shouldDismiss: false, velocityPxMs: 0 };
  }

  const safeElapsed =
    Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 1;
  const velocityPxMs = deltaY / safeElapsed;
  const shouldDismiss =
    deltaY >= distanceThresholdPx ||
    (deltaY >= 32 && velocityPxMs >= velocityThresholdPxMs);

  return { shouldDismiss, velocityPxMs };
}

/**
 * Formats a concise human- and screen-reader-friendly glossary filter summary.
 */
export function formatSearchResultSummary(
  matchedCount: number,
  totalCount: number,
  query: string
): string {
  const trimmed = query.trim();
  if (!trimmed) return '';
  if (matchedCount === 0) {
    return `0 of ${totalCount} terms matched`;
  }
  const noun = matchedCount === 1 ? 'term' : 'terms';
  return `${matchedCount} of ${totalCount} ${noun} matched`;
}

interface HighlightedTextProps {
  readonly text: string;
  readonly query: string;
}

type HighlightedTextComponent = NamedExoticComponent<HighlightedTextProps>;

const HighlightedText: HighlightedTextComponent = memo(
  function HighlightedText({ text, query }: HighlightedTextProps) {
    if (!query.trim()) {
      return <>{text}</>;
    }

    const spans = tokenizeHighlightSpans(text, query);
    return (
      <>
        {spans.map((span, idx) =>
          span.match ? (
            <mark key={idx} className="ui-page-info-dialog__mark">
              {span.text}
            </mark>
          ) : (
            <Fragment key={idx}>{span.text}</Fragment>
          )
        )}
      </>
    );
  }
);

HighlightedText.displayName = 'HighlightedText';
interface SheetDragState {
  readonly pointerId: number;
  readonly startY: number;
  readonly startTime: number;
  didDrag: boolean;
  lastDeltaY: number;
}

type NullableSheetDrag = SheetDragState | null;
type InputKeyEvent = KeyboardEvent<HTMLInputElement>;
type InputChangeEvent = ChangeEvent<HTMLInputElement>;
type HeaderPointerEvent = PointerEvent<HTMLElement>;
type DialogAnimEvent = AnimationEvent<HTMLElement>;
type DialogComponent = NamedExoticComponent<PageInfoDialogProps>;

/**
 * Portalled, accessible workspace explanation modal (desktop) and
 * swipe-to-dismiss bottom sheet (`<= 768px`) with tabbed sections,
 * weighted glossary search, and zero-XSS `<mark>` match highlights.
 */
export const PageInfoDialog: DialogComponent = memo(function PageInfoDialog({
  help,
  onClose,
  anchorRef,
  initialSection = 'overview',
  closeLabel,
  dismissLabel,
  footerNote = DEFAULT_FOOTER_NOTE,
  portalContainer,
  id,
  ref,
}: PageInfoDialogProps) {
  const uid = useId();
  const titleId = `${uid}-title`;
  const leadId = `${uid}-lead`;
  const termsId = `${uid}-terms`;
  const sectionsId = `${uid}-sections`;
  const panelPrefix = `${uid}-panel`;

  const dialogRef = useRef<NullableHtmlElement>(null);
  const bodyRef = useRef<NullableDivElement>(null);
  const searchInputRef = useRef<NullableInputElement>(null);
  const scrollRafRef = useRef<NullableRafId>(null);
  const closeTimerRef = useRef<NullableTimerId>(null);
  const isClosingRef = useRef<boolean>(false);
  const hasClosedRef = useRef<boolean>(false);
  const dragStateRef = useRef<NullableSheetDrag>(null);

  const mergedDialogRef = useMemo(
    () => composeButtonRefs<HTMLElement>(dialogRef, ref),
    [ref]
  );

  const [isClosing, setIsClosing] = useState<boolean>(false);
  const [bodyScrolls, setBodyScrolls] = useState<boolean>(false);
  const [termsOpen, setTermsOpen] = useState<boolean>(false);
  const [termQuery, setTermQuery] = useState<string>('');
  const [section, setSection] = useState<PageInfoSection>(initialSection);

  const deferredQuery = useDeferredValue(termQuery);

  const sections = useMemo(
    () => buildDialogSections(help, panelPrefix),
    [help, panelPrefix]
  );

  const activeSection: PageInfoSection = useMemo(() => {
    if (sections.some((item) => item.value === section)) {
      return section;
    }
    return 'overview';
  }, [sections, section]);

  const activeSectionIndex = useMemo(
    () => Math.max(0, sections.findIndex((item) => item.value === activeSection)),
    [sections, activeSection]
  );

  const terms = help.terms ?? [];
  const isFilteringTerms = deferredQuery.trim().length > 0;
  const filteredTerms = useMemo(
    () => searchGlossaryTerms(terms, deferredQuery),
    [terms, deferredQuery]
  );

  const searchSummary = useMemo(
    () =>
      formatSearchResultSummary(
        filteredTerms.length,
        terms.length,
        deferredQuery
      ),
    [filteredTerms.length, terms.length, deferredQuery]
  );

  useEffect(() => {
    setTermQuery('');
    setTermsOpen(false);
    setSection(initialSection);
  }, [help, initialSection]);

  const finalizeClose = useCallback(() => {
    if (hasClosedRef.current) return;
    hasClosedRef.current = true;
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    onClose();
  }, [onClose]);

  const requestClose = useCallback(() => {
    if (isClosingRef.current || hasClosedRef.current) return;
    if (prefersReducedMotion()) {
      finalizeClose();
      return;
    }
    isClosingRef.current = true;
    setIsClosing(true);
    closeTimerRef.current = setTimeout(finalizeClose, CLOSING_FALLBACK_MS);
  }, [finalizeClose]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      if (closeTimerRef.current !== null) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, []);

  const handleDialogAnimationEnd = useCallback(
    (event: DialogAnimEvent) => {
      if (!isClosingRef.current) return;
      if (event.target !== event.currentTarget) return;
      finalizeClose();
    },
    [finalizeClose]
  );

  // Zero-re-render body scroll-edge cue sync ([data-scroll-top] / [data-scroll-bottom]).
  const syncBodyScrollEdges = useCallback(() => {
    const body = bodyRef.current;
    if (!body) return;

    const { hasTop, hasBottom, isScrollable } = computeBodyScrollEdges({
      scrollTop: body.scrollTop,
      scrollHeight: body.scrollHeight,
      clientHeight: body.clientHeight,
    });

    if (hasTop) {
      body.setAttribute('data-scroll-top', 'true');
    } else {
      body.removeAttribute('data-scroll-top');
    }

    if (hasBottom) {
      body.setAttribute('data-scroll-bottom', 'true');
    } else {
      body.removeAttribute('data-scroll-bottom');
    }

    setBodyScrolls((current) =>
      current === isScrollable ? current : isScrollable
    );
  }, []);

  const scheduleBodyScrollSync = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      syncBodyScrollEdges();
    });
  }, [syncBodyScrollEdges]);

  useIsomorphicLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return undefined;

    syncBodyScrollEdges();
    body.addEventListener('scroll', scheduleBodyScrollSync, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(scheduleBodyScrollSync);
      observer.observe(body);
    }

    return () => {
      body.removeEventListener('scroll', scheduleBodyScrollSync);
      observer?.disconnect();
    };
  }, [
    help,
    termsOpen,
    deferredQuery,
    activeSection,
    syncBodyScrollEdges,
    scheduleBodyScrollSync,
  ]);

  useIsomorphicLayoutEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
      syncBodyScrollEdges();
    }
  }, [help, activeSection, syncBodyScrollEdges]);

  // Delegate focus-trap, Escape dismissal, body scroll-lock, and return-focus to USE_DIALOG.
  useDialog(true, requestClose, {
    ref: dialogRef,
    returnFocusRef: anchorRef,
    lockScroll: true,
  });

  // 60fps mobile bottom-sheet swipe-to-dismiss gesture on grab/header zone.
  const handleSheetPointerDown = useCallback((event: HeaderPointerEvent) => {
    if (isClosingRef.current || !isMobileSheetViewport()) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    const target = event.target;
    if (
      typeof Element !== 'undefined' &&
      target instanceof Element &&
      target.closest('button, a, input')
    ) {
      return;
    }

    dragStateRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startTime: getMonotonicNow(),
      didDrag: false,
      lastDeltaY: 0,
    };
  }, []);

  const handleSheetPointerMove = useCallback((event: HeaderPointerEvent) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    const rawDeltaY = event.clientY - drag.startY;
    if (!drag.didDrag) {
      if (Math.abs(rawDeltaY) < SHEET_DRAG_DEADZONE_PX) return;
      drag.didDrag = true;
      const dialogEl = dialogRef.current;
      if (dialogEl) {
        dialogEl.setAttribute('data-dragging', 'true');
      }
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore synthetic pointer capture errors.
      }
    }

    drag.lastDeltaY = rawDeltaY;
    const visualY =
      rawDeltaY >= 0
        ? rawDeltaY
        : Math.max(SHEET_UPWARD_MAX_PX, rawDeltaY * SHEET_UPWARD_RESISTANCE);

    const dialogEl = dialogRef.current;
    if (dialogEl) {
      dialogEl.style.setProperty(
        '--sheet-drag-y',
        `${Math.round(visualY * 10) / 10}px`
      );
    }
  }, []);

  const finishSheetDrag = useCallback(
    (event: HeaderPointerEvent, allowDismiss: boolean) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      dragStateRef.current = null;

      if (
        typeof event.currentTarget.hasPointerCapture === 'function' &&
        event.currentTarget.hasPointerCapture(event.pointerId)
      ) {
        try {
          event.currentTarget.releasePointerCapture(event.pointerId);
        } catch {
          // Ignore already-released pointer capture.
        }
      }

      const dialogEl = dialogRef.current;
      if (dialogEl) {
        dialogEl.removeAttribute('data-dragging');
      }

      if (!drag.didDrag) return;

      const outcome = computeSheetSwipeOutcome({
        deltaY: drag.lastDeltaY,
        elapsedMs: getMonotonicNow() - drag.startTime,
      });

      if (allowDismiss && outcome.shouldDismiss) {
        requestClose();
        return;
      }

      if (dialogEl) {
        dialogEl.style.setProperty('--sheet-drag-y', '0px');
      }
    },
    [requestClose]
  );

  const handleSheetPointerUp = useCallback(
    (event: HeaderPointerEvent) => {
      finishSheetDrag(event, true);
    },
    [finishSheetDrag]
  );

  const handleSheetPointerCancel = useCallback(
    (event: HeaderPointerEvent) => {
      finishSheetDrag(event, false);
    },
    [finishSheetDrag]
  );

  // Two-stage Escape inside glossary search: clears query first, second Escape closes dialog.
  const handleSearchChange = useCallback((event: InputChangeEvent) => {
    setTermQuery(event.target.value);
  }, []);

  const handleSearchKeyDown = useCallback(
    (event: InputKeyEvent) => {
      if (event.key === 'Escape' && termQuery.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        event.nativeEvent.stopPropagation();
        setTermQuery('');
      }
    },
    [termQuery.length]
  );

  const handleClearSearch = useCallback(() => {
    setTermQuery('');
    searchInputRef.current?.focus();
  }, []);

  const handleToggleMoreTerms = useCallback(() => {
    setTermsOpen((open) => !open);
  }, []);
  const portalHost =
    portalContainer ??
    (typeof document !== 'undefined' ? document.body : null);

  if (!portalHost) return null;

  const dialogState = isClosing ? 'closing' : 'open';
  const collapsible =
    !isFilteringTerms && filteredTerms.length > PHONE_VISIBLE_TERMS;
  const activePanelId = `${panelPrefix}-${activeSection}`;
  const activeTabId = `${sectionsId}-opt-${activeSectionIndex}`;

  return createPortal(
    <>
      <button
        type="button"
        tabIndex={-1}
        className="ui-page-info-dialog-scrim"
        data-state={dialogState}
        aria-label={dismissLabel ?? `Dismiss ${help.title} explanation`}
        onClick={requestClose}
      />
      <aside
        ref={mergedDialogRef}
        id={id}
        tabIndex={-1}
        className="ui-page-info-dialog"
        data-state={dialogState}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={leadId}
        onAnimationEnd={handleDialogAnimationEnd}
      >
        <i
          className="ui-page-info-dialog__grab"
          aria-hidden="true"
          onPointerDown={handleSheetPointerDown}
          onPointerMove={handleSheetPointerMove}
          onPointerUp={handleSheetPointerUp}
          onPointerCancel={handleSheetPointerCancel}
        />
        <header
          className="ui-page-info-dialog__head"
          onPointerDown={handleSheetPointerDown}
          onPointerMove={handleSheetPointerMove}
          onPointerUp={handleSheetPointerUp}
          onPointerCancel={handleSheetPointerCancel}
        >
          <div className="ui-page-info-dialog__heading">
            <h2 id={titleId} className="ui-page-info-dialog__title">
              {help.title}
            </h2>
            <p id={leadId}>{help.summary}</p>
          </div>
          <button
            type="button"
            className="ui-page-info-dialog__close"
            aria-label={closeLabel ?? `Close ${help.title} explanation`}
            onClick={requestClose}
          >
            <CloseIcon size={16} weight="bold" aria-hidden={true} />
          </button>
        </header>

        {sections.length > 1 ? (
          <div className="ui-page-info-dialog__tabs">
            <CapsuleSegmented<PageInfoSection>
              id={sectionsId}
              options={sections}
              value={activeSection}
              onChange={setSection}
              size="S"
              role="tablist"
              ariaLabel="Explanation sections"
              fullWidth
              equalWidth
            />
          </div>
        ) : null}

        {sections.length > 1
          ? sections.map((s, idx) =>
              s.value !== activeSection ? (
                <div
                  key={s.value}
                  id={s.controlsId}
                  role="tabpanel"
                  aria-labelledby={`${sectionsId}-opt-${idx}`}
                  hidden
                />
              ) : null
            )
          : null}

        <div
          ref={bodyRef}
          id={sections.length > 1 ? activePanelId : undefined}
          className="ui-page-info-dialog__body"
          tabIndex={bodyScrolls ? 0 : undefined}
          role={sections.length > 1 ? 'tabpanel' : undefined}
          aria-labelledby={sections.length > 1 ? activeTabId : undefined}
        >
          {help.legend && help.legend.length > 0 ? (
            <ul
              role="list"
              hidden={activeSection !== 'overview'}
              className="ui-page-info-dialog__legend"
              aria-label="Colour key"
            >
              {help.legend.map((chip) => (
                <li key={chip.label} data-tone={chip.tone}>
                  <b>{chip.label}</b>
                  {chip.hint ? <span>{chip.hint}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}

          <section hidden={activeSection !== 'overview'}>
            <div className="ui-page-info-dialog__sechead">
              <h3>
                <span>What it measures</span>
              </h3>
            </div>
            <p>{help.measures}</p>
            {help.example ? (
              <p className="ui-page-info-dialog__example">
                <b>Example</b>
                {help.example}
              </p>
            ) : null}
          </section>

          <section hidden={activeSection !== 'overview'}>
            <div className="ui-page-info-dialog__sechead">
              <h3>
                <span>How to read it</span>
              </h3>
            </div>
            <ol role="list" className="ui-page-info-dialog__steps">
              {help.steps.map((step, index) => (
                <li key={`${index}-${step}`}>{step}</li>
              ))}
            </ol>
          </section>

          <section
            hidden={activeSection !== 'overview'}
            className="ui-page-info-dialog__caution"
          >
            <div className="ui-page-info-dialog__sechead">
              <h3>
                <AlertTriangleIcon size={14} weight="fill" aria-hidden={true} />
                <span>Caution</span>
              </h3>
            </div>
            <p>{help.caution}</p>
          </section>

          {help.actions && help.actions.length > 0 ? (
            <section hidden={activeSection !== 'controls'}>
              <div className="ui-page-info-dialog__sechead">
                <h3>
                  <span>What you can do here</span>
                </h3>
              </div>
              <dl className="ui-page-info-dialog__actions">
                {help.actions.map((action) => (
                  <div key={action.label}>
                    <dt>{action.label}</dt>
                    <dd>{action.text}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}

          {help.tips && help.tips.length > 0 ? (
            <section hidden={activeSection !== 'controls'}>
              <div className="ui-page-info-dialog__sechead">
                <h3>
                  <span>Quick tips</span>
                </h3>
              </div>
              <ul role="list" className="ui-page-info-dialog__tips">
                {help.tips.map((tip, index) => (
                  <li key={`${index}-${tip}`}>{tip}</li>
                ))}
              </ul>
            </section>
          ) : null}

          {terms.length > 0 ? (
            <section hidden={activeSection !== 'terms'}>
              <div className="ui-page-info-dialog__sechead">
                <h3>
                  <span>Key terms</span>
                </h3>
                {searchSummary ? (
                  <span className="ui-page-info-dialog__search-meta">
                    {searchSummary}
                  </span>
                ) : null}
              </div>

              {terms.length > PHONE_VISIBLE_TERMS ? (
                <div className="ui-page-info-dialog__search">
                  <span
                    aria-hidden="true"
                    className="ui-page-info-dialog__search-icon"
                  >
                    <SearchIcon size={14} aria-hidden={true} />
                  </span>
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={termQuery}
                    onChange={handleSearchChange}
                    onKeyDown={handleSearchKeyDown}
                    placeholder="Filter glossary terms..."
                    aria-label="Filter glossary terms"
                    className="ui-page-info-dialog__search-input"
                  />
                  {termQuery.length > 0 ? (
                    <button
                      type="button"
                      onClick={handleClearSearch}
                      aria-label="Clear glossary filter"
                      className="ui-page-info-dialog__search-clear"
                    >
                      <CloseIcon size={12} weight="bold" aria-hidden={true} />
                    </button>
                  ) : null}
                </div>
              ) : null}

              <span
                role="status"
                aria-live="polite"
                aria-atomic="true"
                className="ui-page-info-dialog__sr"
              >
                {searchSummary}
              </span>

              {filteredTerms.length === 0 ? (
                <p className="ui-page-info-dialog__empty">
                  No glossary terms matched &ldquo;{deferredQuery.trim()}&rdquo;.
                </p>
              ) : (
                <dl
                  id={termsId}
                  className={
                    termsOpen || isFilteringTerms
                      ? 'ui-page-info-dialog__terms is-expanded'
                      : 'ui-page-info-dialog__terms'
                  }
                >
                  {filteredTerms.map((entry) => (
                    <div key={entry.id ?? entry.term} data-tone={entry.tone}>
                      <dt>
                        <HighlightedText
                          text={entry.term}
                          query={deferredQuery}
                        />
                      </dt>
                      <dd>
                        <HighlightedText
                          text={entry.meaning}
                          query={deferredQuery}
                        />
                      </dd>
                    </div>
                  ))}
                </dl>
              )}

              {collapsible ? (
                <button
                  type="button"
                  className="ui-page-info-dialog__more"
                  aria-expanded={termsOpen}
                  aria-controls={termsId}
                  onClick={handleToggleMoreTerms}
                >
                  {termsOpen
                    ? 'Show fewer terms'
                    : `Show all ${filteredTerms.length} terms`}
                </button>
              ) : null}
            </section>
          ) : null}
        </div>

        <footer className="ui-page-info-dialog__foot">
          <span className="ui-page-info-dialog__foot-note">{footerNote}</span>
          <span className="ui-page-info-dialog__hint" aria-hidden="true">
            <kbd className="ui-page-info-dialog__kbd">Esc</kbd>
            <span>to close</span>
          </span>
        </footer>
      </aside>
    </>,
    portalHost
  );
});

PageInfoDialog.displayName = 'PageInfoDialog';

type TriggerComponent = NamedExoticComponent<PageInfoProps>;

/**
 * Inline `ⓘ` workspace help button managing controlled or uncontrolled
 * `PageInfoDialog` visibility and dynamic glossary term merging.
 */
export const PageInfo: TriggerComponent = memo(function PageInfo({
  current,
  extraTerms,
  help: helpOverride,
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  initialSection = 'overview',
  portalContainer,
  footerNote,
  className,
  ref,
}: PageInfoProps): ReactElement | null {
  const isControlled = openProp !== undefined;
  const [internalOpen, setInternalOpen] = useState<boolean>(defaultOpen);
  const isOpen = isControlled ? openProp : internalOpen;

  const buttonRef = useRef<NullableButtonElement>(null);
  const dialogId = useId();

  const mergedButtonRef = useMemo(
    () => composeButtonRefs<HTMLButtonElement>(buttonRef, ref),
    [ref]
  );

  const base = useMemo(
    () => helpOverride ?? getPageExplanation(current),
    [helpOverride, current]
  );

  const help = useMemo<PageExplanation | null>(() => {
    if (!base) return null;
    if (!extraTerms || extraTerms.length === 0) return base;
    return {
      ...base,
      terms: mergePageTerms(extraTerms, base.terms),
    };
  }, [base, extraTerms]);

  const setOpenState = useCallback(
    (next: boolean) => {
      if (!isControlled) {
        setInternalOpen(next);
      }
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange]
  );

  const handleOpen = useCallback(() => {
    setOpenState(true);
  }, [setOpenState]);

  const handleClose = useCallback(() => {
    setOpenState(false);
  }, [setOpenState]);

  if (!help) return null;

  const trimmedClass = typeof className === 'string' ? className.trim() : '';
  const wrapperClass = trimmedClass
    ? `ui-page-info ${trimmedClass}`
    : 'ui-page-info';

  return (
    <span className={wrapperClass}>
      <button
        ref={mergedButtonRef}
        type="button"
        aria-label={`About ${help.title}`}
        title={`How to read ${help.title}`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? dialogId : undefined}
        onClick={handleOpen}
      >
        <InfoCircleIcon size={16} weight="bold" aria-hidden={true} />
      </button>
      {isOpen ? (
        <PageInfoDialog
          id={dialogId}
          help={help}
          anchorRef={buttonRef}
          initialSection={initialSection}
          portalContainer={portalContainer}
          footerNote={footerNote}
          onClose={handleClose}
        />
      ) : null}
    </span>
  );
});

PageInfo.displayName = 'PageInfo';

export default PageInfo;
