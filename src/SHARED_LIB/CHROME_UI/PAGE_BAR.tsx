// src/SHARED_LIB/CHROME_UI/PAGE_BAR.tsx
/**
 * ============================================================================
 * FILE: src/SHARED_LIB/CHROME_UI/PAGE_BAR.tsx — STEP 02 (FILE 32/37)
 * INSTITUTIONAL WORKSPACE PAGE BAR & ROUTER-SAFE BREADCRUMB COMPONENT
 * ============================================================================
 *
 * Single Responsibility:
 *   Provides the shared sticky React 19 `PageBar` chrome header housing
 *   optional brand mark, multi-level router-safe breadcrumbs, semantic mobile
 *   back navigation, inline help trigger (ⓘ), live tabular ticker slot, and
 *   an overflow-aware right-aligned action strip:
 *     - Native React 19 `ref?: Ref<HTMLElement>` prop forwarding inside
 *       `React.memo` (zero legacy `forwardRef` wrapper) reusing
 *       `composeButtonRefs` from `BUTTON_UI.tsx`.
 *     - Dual-mode `react-router-dom` safety (`useInRouterContext()`) so links
 *       use `<Link>` inside `BrowserRouter` and protocol-sanitized `<a href>`
 *       inside standalone popups/previews without ever throwing.
 *     - Zero-re-render rAF-throttled sticky scroll elevation
 *       (`[data-scrolled='true']`) supporting `window` or custom split-pane
 *       scroll containers, plus rAF-throttled action-rail overflow edge
 *       detection (`[data-overflow-start]` / `[data-overflow-end]`) reusing
 *       `computeOverflowEdges` from `CAPSULE_SEGMENTED.tsx`.
 *     - Cascades density-matched toolbar button defaults (`SM` / `XS`) into
 *       `.ui-pagebar__actions` via `ButtonGroupProvider` (`BUTTON_UI.tsx`)
 *       and wires density/variant-aware `ThemeToggle` (`THEME_TOGGLE_UI.tsx`).
 *     - Full 1:1 contract parity with `PAGE_BAR.css` (`31/37`): glass/solid
 *       surfaces, default/compact densities, `@container` `.ui-pagebar-wrap`
 *       host, `.ui-pagebar__lead/brand/subtitle/divider/back/parent`, and
 *       accessible compact-title pairing.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  `react`, `react-router-dom`, `ChevronLeftIcon` from
 *              `./ICONS_PROVIDER` (File 24/37), `ButtonGroupProvider` &
 *              `composeButtonRefs` from `./BUTTON_UI` (File 26/37),
 *              `computeOverflowEdges` from `./CAPSULE_SEGMENTED` (File 28/37),
 *              `ThemeToggle` from `./THEME_TOGGLE_UI` (File 30/37),
 *              `PageInfo` & `PageTerm` from `./PAGE_INFO_DIALOG` (File 35/37),
 *              and `./PAGE_BAR.css` (File 31/37).
 *   - Exports: Constants (`PAGE_BAR_SURFACES`, `PAGE_BAR_DENSITIES`), types
 *              (`PageBarSurface`, `PageBarDensity`, `PageBarElement`,
 *              `PageBarCrumb`, `ResolvedPageBarCrumb`, `PageBarBackTarget`,
 *              `PageBarClassNameInput`, `PageBarProps`), pure helpers
 *              (`normalizeRoutePath`, `isSameRoutePath`, `sanitizeSafeHref`,
 *              `buildBreadcrumbTrail`, `resolveMobileBackTarget`,
 *              `buildPageBarClassName`), and `PageBar` (named + default).
 *   - State:   Zero module-level mutable state; scroll listeners, rAF handles,
 *              and `ResizeObserver` instances are cleaned up on unmount.
 *
 * Connected Modules:
 *   - Imports: `react`, `react-router-dom`, `./ICONS_PROVIDER`, `./BUTTON_UI`,
 *              `./CAPSULE_SEGMENTED`, `./THEME_TOGGLE_UI`,
 *              `./PAGE_INFO_DIALOG`, `./PAGE_BAR.css`.
 *   - Used by: `CHROME_UI/index.ts`, `SHARED_LIB/index.ts`, and workspace
 *              pages (`HEADER_SHELL/`, `PROFILE_PAGE/`, `AI_AGENTS/`,
 *              `INTRADAY_BOOSTER/`, `STOCKS_TAB/`, `CHART_PAGE/`, Market Tab).
 * ============================================================================
 */

import React, {
  Fragment,
  memo,
  useEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type NamedExoticComponent,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import { Link, useInRouterContext, useLocation } from 'react-router-dom';
import { ChevronLeftIcon } from './ICONS_PROVIDER';
import {
  ButtonGroupProvider,
  composeButtonRefs,
  type ButtonGroupDefaults,
} from './BUTTON_UI';
import { computeOverflowEdges } from './CAPSULE_SEGMENTED';
import {
  ThemeToggle,
  type ThemeToggleSize,
  type ThemeToggleVariant,
} from './THEME_TOGGLE_UI';
import { PageInfo, type PageTerm } from './PAGE_INFO_DIALOG';
import './PAGE_BAR.css';

export type PageBarSurface = 'solid' | 'glass';
export type PageBarDensity = 'default' | 'compact';
export type PageBarElement = 'section' | 'header' | 'div';

/** Frozen tuple of supported visual bar surfaces. */
export const PAGE_BAR_SURFACES: readonly PageBarSurface[] = Object.freeze([
  'solid',
  'glass',
] as const);

/** Frozen tuple of supported bar density steps. */
export const PAGE_BAR_DENSITIES: readonly PageBarDensity[] = Object.freeze([
  'default',
  'compact',
] as const);

export interface PageBarCrumb {
  readonly label: string;
  readonly to?: string;
}

export interface ResolvedPageBarCrumb {
  readonly label: string;
  readonly to?: string;
  readonly isHome: boolean;
  readonly isImmediateParent: boolean;
}

export interface PageBarBackTarget {
  readonly label: string;
  readonly to?: string;
  readonly onBack?: () => void;
}

export interface PageBarClassNameInput {
  readonly className?: string;
}

type NullableHtmlElement = HTMLElement | null;
type NullableDivElement = HTMLDivElement | null;
type NullableRafId = number | null;
type ScrollContainerRef = RefObject<NullableHtmlElement>;

export interface PageBarProps {
  /** Current workspace page title rendered as the active breadcrumb. */
  readonly current: string;
  /** Compact title rendered on narrow (<520px) screens; full title stays SR-accessible. */
  readonly compactTitle?: string;
  /** Optional secondary metadata/subtitle displayed beside the title on desktop. */
  readonly subtitle?: ReactNode;
  /** Custom action beside the breadcrumb title; defaults to `PageInfo` (ⓘ). */
  readonly breadcrumbAction?: ReactNode;
  /** Optional explanation lookup key when different from `current`. */
  readonly infoKey?: string;
  /** Dynamic glossary terms prepended to the ⓘ explanation dialog. */
  readonly infoTerms?: readonly PageTerm[];
  /** Home breadcrumb destination. Default: `'/intraday'`. */
  readonly homeTo?: string;
  /** Home breadcrumb label. Default: `'Home'`. */
  readonly homeLabel?: string;
  /** Optional single parent breadcrumb segment between Home and Current. */
  readonly parent?: PageBarCrumb;
  /** Optional multi-level ancestor trail between Home and Current. */
  readonly ancestors?: readonly PageBarCrumb[];
  /** Explicit mobile back destination override. */
  readonly backTo?: string;
  /** Explicit mobile back accessible label override. */
  readonly backLabel?: string;
  /** Optional custom mobile back click callback (renders `<button>` when provided). */
  readonly onBack?: () => void;
  /** Optional live ticker or status strip placed between title and actions. */
  readonly ticker?: ReactNode;
  /** Right-aligned workspace controls. */
  readonly children?: ReactNode;
  /** Optional built-in theme switch appended to the actions strip. */
  readonly showThemeToggle?: boolean;
  /** Size override for built-in `ThemeToggle`; defaults to `'sm'` in compact density, else `'md'`. */
  readonly themeToggleSize?: ThemeToggleSize;
  /** Visual variant for built-in `ThemeToggle`. Default: `'switch'`. */
  readonly themeToggleVariant?: ThemeToggleVariant;
  /** Surface treatment: opaque `'solid'` or translucent `'glass'`. Default: `'solid'`. */
  readonly surface?: PageBarSurface;
  /** Bar density: `'default'` (48px) or `'compact'` (40px). Default: `'default'`. */
  readonly density?: PageBarDensity;
  /** Wraps the bar in a `@container` query host (`.ui-pagebar-wrap`) for split panes. */
  readonly containerQuery?: boolean;
  /** Toggles `[data-scrolled='true']` elevation shadow when scrolled. Default: `true`. */
  readonly stickyElevation?: boolean;
  /** Scroll offset threshold in pixels for `[data-scrolled='true']`. Default: `4`. */
  readonly scrollThresholdPx?: number;
  /** Optional custom scroll container ref for split-pane layouts (defaults to `window`). */
  readonly scrollContainerRef?: ScrollContainerRef;
  /** Cascades density-matched button size defaults into `.ui-pagebar__actions`. Default: `true`. */
  readonly cascadeButtonDefaults?: boolean;
  /** Semantic landmark wrapper element. Default: `'section'`. */
  readonly as?: PageBarElement;
  readonly id?: string;
  readonly className?: string;
  readonly style?: CSSProperties;
  /** Accessible landmark label for the workspace bar. Default: `'Workspace controls'`. */
  readonly label?: string;
  /** Set `false` to hide breadcrumbs/ⓘ and render only brand + controls. Default: `true`. */
  readonly crumbs?: boolean;
  /** Leading product/workspace wordmark slot. */
  readonly brand?: ReactNode;
  /** React 19 native ref forwarded directly to the root bar element. */
  readonly ref?: Ref<HTMLElement>;
}

export interface BreadcrumbTrailInput {
  readonly current: string;
  readonly homeLabel?: string;
  readonly homeTo?: string;
  readonly parent?: PageBarCrumb;
  readonly ancestors?: readonly PageBarCrumb[];
}

export interface MobileBackTargetInput {
  readonly trail: readonly ResolvedPageBarCrumb[];
  readonly currentPathname: string;
  readonly backTo?: string;
  readonly backLabel?: string;
  readonly onBack?: () => void;
}

const DEFAULT_SCROLL_THRESHOLD_PX = 4;

const DEFAULT_BAR_BUTTON_DEFAULTS: Readonly<ButtonGroupDefaults> =
  Object.freeze({ size: 'SM' });

const COMPACT_BAR_BUTTON_DEFAULTS: Readonly<ButtonGroupDefaults> =
  Object.freeze({ size: 'XS' });

const SAFE_EXTERNAL_PROTOCOL_RE = /^https?:/i;
const HAS_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function readIsRtl(element: HTMLElement | null): boolean {
  if (!element || typeof window === 'undefined') return false;
  return window.getComputedStyle(element).direction === 'rtl';
}

function readWindowPathname(): string {
  if (typeof window === 'undefined') return '';
  return window.location.pathname || '';
}

/**
 * Normalizes a route path by stripping query/hash segments, collapsing
 * duplicate slashes, and trimming trailing slashes (preserving root `'/'`).
 */
export function normalizeRoutePath(rawPath: string): string {
  const withoutHash = rawPath.split('#')[0] ?? '';
  const withoutQuery = withoutHash.split('?')[0] ?? '';
  const collapsed = withoutQuery.trim().replace(/\/{2,}/g, '/');
  if (!collapsed) return '/';
  const trimmed = collapsed.replace(/\/+$/, '');
  return trimmed || '/';
}

/**
 * Compares two route paths after canonical normalization.
 */
export function isSameRoutePath(a: string, b: string): boolean {
  return normalizeRoutePath(a) === normalizeRoutePath(b);
}

/**
 * Sanitizes navigation targets for fallback `<a href>` anchors outside
 * `BrowserRouter`, blocking unsafe protocols (`javascript:`, `data:`, `vbscript:`)
 * and protocol-relative open redirects (`//evil.example`).
 */
export function sanitizeSafeHref(rawHref: string): string {
  const cleaned = rawHref.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!cleaned) return '/';

  if (cleaned.startsWith('//')) {
    return '/';
  }

  if (
    cleaned.startsWith('/') ||
    cleaned.startsWith('#') ||
    cleaned.startsWith('?') ||
    cleaned.startsWith('./') ||
    cleaned.startsWith('../')
  ) {
    return cleaned;
  }

  if (HAS_SCHEME_RE.test(cleaned)) {
    return SAFE_EXTERNAL_PROTOCOL_RE.test(cleaned) ? cleaned : '/';
  }

  return cleaned;
}

/**
 * Builds a deduplicated ancestor breadcrumb trail preceding `current` and
 * tags the immediate parent segment for responsive mobile back collapsing.
 */
export function buildBreadcrumbTrail({
  current,
  homeLabel = 'Home',
  homeTo = '/intraday',
  parent,
  ancestors,
}: BreadcrumbTrailInput): readonly ResolvedPageBarCrumb[] {
  const resolvedHomeLabel = homeLabel.trim() || 'Home';
  const rawTrail: PageBarCrumb[] = [
    { label: resolvedHomeLabel, to: homeTo },
  ];

  if (ancestors && ancestors.length > 0) {
    for (const item of ancestors) {
      if (item.label.trim().length > 0) {
        rawTrail.push(item);
      }
    }
  }

  if (parent && parent.label.trim().length > 0) {
    const alreadyPresent = rawTrail.some(
      (item, index) =>
        index > 0 &&
        item.label === parent.label &&
        item.to === parent.to
    );
    if (!alreadyPresent) {
      rawTrail.push(parent);
    }
  }

  const normalizedCurrent = current.trim();
  const deduped: PageBarCrumb[] = [];

  for (let i = 0; i < rawTrail.length; i += 1) {
    const item = rawTrail[i];
    if (!item) continue;
    const isHomeItem = i === 0;
    if (!isHomeItem && item.label.trim() === normalizedCurrent) {
      continue;
    }
    const prev = deduped[deduped.length - 1];
    if (
      prev &&
      prev.label.trim() === item.label.trim() &&
      prev.to === item.to
    ) {
      continue;
    }
    deduped.push(item);
  }

  const lastIndex = deduped.length - 1;
  return deduped.map((item, index) => ({
    label: item.label,
    ...(item.to !== undefined ? { to: item.to } : {}),
    isHome: index === 0,
    isImmediateParent: index === lastIndex,
  }));
}

/**
 * Resolves the semantic mobile back target from explicit overrides (`onBack` /
 * `backTo`) or the nearest navigable ancestor that differs from the current URL.
 */
export function resolveMobileBackTarget({
  trail,
  currentPathname,
  backTo,
  backLabel,
  onBack,
}: MobileBackTargetInput): PageBarBackTarget | null {
  const immediateParent = trail[trail.length - 1];

  if (onBack) {
    return {
      label: backLabel?.trim() || immediateParent?.label || 'Back',
      ...(backTo ? { to: backTo } : {}),
      onBack,
    };
  }

  if (typeof backTo === 'string' && backTo.trim().length > 0) {
    return {
      label: backLabel?.trim() || immediateParent?.label || 'Back',
      to: backTo.trim(),
    };
  }

  for (let i = trail.length - 1; i >= 0; i -= 1) {
    const candidate = trail[i];
    if (!candidate?.to) continue;
    if (
      candidate.isHome &&
      currentPathname &&
      isSameRoutePath(candidate.to, currentPathname)
    ) {
      continue;
    }
    return {
      label: backLabel?.trim() || candidate.label,
      to: candidate.to,
    };
  }

  return null;
}

/**
 * Pure root class-name builder aligned 1:1 with `PAGE_BAR.css` (File 31/37).
 */
export function buildPageBarClassName({
  className,
}: PageBarClassNameInput): string {
  const trimmed = typeof className === 'string' ? className.trim() : '';
  return trimmed.length > 0 ? `ui-pagebar ${trimmed}` : 'ui-pagebar';
}

interface CrumbLinkProps {
  readonly to: string;
  readonly label: string;
  readonly suppressWhenCurrent?: boolean;
  readonly currentPathname: string;
  readonly inRouter: boolean;
}

const SafeCrumbLink = memo(function SafeCrumbLink({
  to,
  label,
  suppressWhenCurrent = false,
  currentPathname,
  inRouter,
}: CrumbLinkProps) {
  if (
    suppressWhenCurrent &&
    currentPathname &&
    isSameRoutePath(to, currentPathname)
  ) {
    return <span className="ui-pagebar__here">{label}</span>;
  }

  if (inRouter) {
    return <Link to={to}>{label}</Link>;
  }

  return <a href={sanitizeSafeHref(to)}>{label}</a>;
});

SafeCrumbLink.displayName = 'SafeCrumbLink';

interface MobileBackControlProps {
  readonly target: PageBarBackTarget;
  readonly inRouter: boolean;
}

const MobileBackControl = memo(function MobileBackControl({
  target,
  inRouter,
}: MobileBackControlProps) {
  const ariaLabel = `Back to ${target.label}`;

  if (target.onBack) {
    return (
      <button
        type="button"
        className="ui-pagebar__back"
        aria-label={ariaLabel}
        title={ariaLabel}
        onClick={target.onBack}
      >
        <ChevronLeftIcon size={16} weight="bold" aria-hidden={true} />
      </button>
    );
  }

  if (!target.to) return null;

  if (inRouter) {
    return (
      <Link
        to={target.to}
        className="ui-pagebar__back"
        aria-label={ariaLabel}
        title={ariaLabel}
      >
        <ChevronLeftIcon size={16} weight="bold" aria-hidden={true} />
      </Link>
    );
  }

  return (
    <a
      href={sanitizeSafeHref(target.to)}
      className="ui-pagebar__back"
      aria-label={ariaLabel}
      title={ariaLabel}
    >
      <ChevronLeftIcon size={16} weight="bold" aria-hidden={true} />
    </a>
  );
});

MobileBackControl.displayName = 'MobileBackControl';
interface PageBarInnerProps extends PageBarProps {
  readonly currentPathname: string;
  readonly inRouter: boolean;
}

function PageBarInner({
  current,
  compactTitle,
  subtitle,
  breadcrumbAction,
  infoKey,
  infoTerms,
  homeTo = '/intraday',
  homeLabel = 'Home',
  parent,
  ancestors,
  backTo,
  backLabel,
  onBack,
  ticker,
  children,
  showThemeToggle = false,
  themeToggleSize,
  themeToggleVariant = 'switch',
  surface = 'solid',
  density = 'default',
  containerQuery = false,
  stickyElevation = true,
  scrollThresholdPx = DEFAULT_SCROLL_THRESHOLD_PX,
  scrollContainerRef,
  cascadeButtonDefaults = true,
  as = 'section',
  id,
  className,
  style,
  label = 'Workspace controls',
  crumbs = true,
  brand,
  ref,
  currentPathname,
  inRouter,
}: PageBarInnerProps): ReactElement {
  const barRef = useRef<NullableHtmlElement>(null);
  const actionsRef = useRef<NullableDivElement>(null);
  const scrollRafRef = useRef<NullableRafId>(null);
  const overflowRafRef = useRef<NullableRafId>(null);

  const mergedBarRef = useMemo(
    () => composeButtonRefs<HTMLElement>(barRef, ref),
    [ref]
  );

  const hasCustomActions =
    children !== undefined && children !== null && children !== false;
  const hasActions = Boolean(hasCustomActions || showThemeToggle);
  const hasTicker =
    ticker !== undefined && ticker !== null && ticker !== false;

  const resolvedInfoKey = infoKey ?? current;
  const resolvedThemeSize: ThemeToggleSize =
    themeToggleSize ?? (density === 'compact' ? 'sm' : 'md');

  const safeThreshold =
    Number.isFinite(scrollThresholdPx) && scrollThresholdPx >= 0
      ? scrollThresholdPx
      : DEFAULT_SCROLL_THRESHOLD_PX;

  // Zero-re-render sticky scroll elevation detector ([data-scrolled='true']).
  useEffect(() => {
    const barEl = barRef.current;
    if (!barEl) return undefined;

    if (!stickyElevation || typeof window === 'undefined') {
      barEl.removeAttribute('data-scrolled');
      return undefined;
    }

    const customScroller = scrollContainerRef?.current ?? null;
    const readScrollTop = (): number => {
      if (customScroller) return customScroller.scrollTop;
      return window.scrollY || document.documentElement.scrollTop || 0;
    };

    const syncScrolled = () => {
      const node = barRef.current;
      if (!node) return;
      if (readScrollTop() > safeThreshold) {
        node.setAttribute('data-scrolled', 'true');
      } else {
        node.removeAttribute('data-scrolled');
      }
    };

    const onScroll = () => {
      if (scrollRafRef.current !== null) return;
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        syncScrolled();
      });
    };

    syncScrolled();
    const target: EventTarget = customScroller ?? window;
    target.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      target.removeEventListener('scroll', onScroll);
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, [stickyElevation, safeThreshold, scrollContainerRef, scrollContainerRef?.current]);

  // Zero-re-render action-rail horizontal overflow detector (reuses CAPSULE_SEGMENTED math).
  useEffect(() => {
    const actionsEl = actionsRef.current;
    if (!actionsEl || !hasActions) return undefined;

    const syncOverflow = () => {
      const el = actionsRef.current;
      if (!el) return;
      const { hasStart, hasEnd } = computeOverflowEdges({
        scrollLeft: el.scrollLeft,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        isRtl: readIsRtl(el),
      });

      if (hasStart) {
        el.setAttribute('data-overflow-start', 'true');
      } else {
        el.removeAttribute('data-overflow-start');
      }

      if (hasEnd) {
        el.setAttribute('data-overflow-end', 'true');
      } else {
        el.removeAttribute('data-overflow-end');
      }
    };

    const scheduleOverflow = () => {
      if (overflowRafRef.current !== null) return;
      overflowRafRef.current = requestAnimationFrame(() => {
        overflowRafRef.current = null;
        syncOverflow();
      });
    };

    syncOverflow();
    actionsEl.addEventListener('scroll', scheduleOverflow, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(scheduleOverflow);
      observer.observe(actionsEl);
    }

    return () => {
      actionsEl.removeEventListener('scroll', scheduleOverflow);
      observer?.disconnect();
      if (overflowRafRef.current !== null) {
        cancelAnimationFrame(overflowRafRef.current);
        overflowRafRef.current = null;
      }
    };
  }, [hasActions, children, showThemeToggle, density]);

  const breadcrumbTrail = useMemo(
    () =>
      buildBreadcrumbTrail({
        current,
        homeLabel,
        homeTo,
        parent,
        ancestors,
      }),
    [current, homeLabel, homeTo, parent, ancestors]
  );

  const mobileBackTarget = useMemo(
    () =>
      resolveMobileBackTarget({
        trail: breadcrumbTrail,
        currentPathname,
        backTo,
        backLabel,
        onBack,
      }),
    [breadcrumbTrail, currentPathname, backTo, backLabel, onBack]
  );

  const resolvedClassName = useMemo(
    () => buildPageBarClassName({ className }),
    [className]
  );

  const buttonDefaults =
    density === 'compact'
      ? COMPACT_BAR_BUTTON_DEFAULTS
      : DEFAULT_BAR_BUTTON_DEFAULTS;

  const actionsContent = (
    <>
      {hasCustomActions ? children : null}
      {hasCustomActions && showThemeToggle ? (
        <span className="ui-pagebar__divider" aria-hidden="true" />
      ) : null}
      {showThemeToggle ? (
        <ThemeToggle
          className="ui-preview-theme"
          size={resolvedThemeSize}
          variant={themeToggleVariant}
        />
      ) : null}
    </>
  );

  const barBody = (
    <>
      <div className="ui-pagebar__lead">
        {brand ? <div className="ui-pagebar__brand">{brand}</div> : null}

        {crumbs ? (
          <nav className="ui-pagebar__crumbs" aria-label="Breadcrumb">
            {mobileBackTarget ? (
              <MobileBackControl
                target={mobileBackTarget}
                inRouter={inRouter}
              />
            ) : null}

            <ol>
              {breadcrumbTrail.map((crumb, index) => (
                <Fragment key={`${crumb.label}-${crumb.to ?? index}`}>
                  <li
                    className={
                      crumb.isImmediateParent ? 'ui-pagebar__parent' : undefined
                    }
                  >
                    {crumb.to ? (
                      <SafeCrumbLink
                        to={crumb.to}
                        label={crumb.label}
                        suppressWhenCurrent={crumb.isHome}
                        currentPathname={currentPathname}
                        inRouter={inRouter}
                      />
                    ) : (
                      crumb.label
                    )}
                  </li>
                  <li className="ui-pagebar__chev" aria-hidden="true" />
                </Fragment>
              ))}

              <li
                className="ui-pagebar__current"
                aria-current="page"
                title={current}
              >
                {compactTitle ? (
                  <>
                    <span className="ui-pagebar__title-full">{current}</span>
                    <span
                      className="ui-pagebar__title-compact"
                      aria-hidden="true"
                    >
                      {compactTitle}
                    </span>
                  </>
                ) : (
                  <span className="ui-pagebar__title-full">{current}</span>
                )}
                {subtitle ? (
                  <span className="ui-pagebar__subtitle">{subtitle}</span>
                ) : null}
              </li>
            </ol>

            {breadcrumbAction ?? (
              <PageInfo
                key={resolvedInfoKey}
                current={resolvedInfoKey}
                extraTerms={infoTerms}
              />
            )}
          </nav>
        ) : null}
      </div>

      {hasTicker ? (
        <div className="ui-pagebar__ticker">{ticker}</div>
      ) : null}

      {hasActions ? (
        <div ref={actionsRef} className="ui-pagebar__actions">
          {cascadeButtonDefaults ? (
            <ButtonGroupProvider defaults={buttonDefaults}>
              {actionsContent}
            </ButtonGroupProvider>
          ) : (
            actionsContent
          )}
        </div>
      ) : null}
    </>
  );

  const sharedRootProps = {
    id,
    className: resolvedClassName,
    style,
    'aria-label': label,
    'data-surface': surface,
    'data-density': density,
    'data-has-actions': hasActions ? 'true' : undefined,
    'data-has-ticker': hasTicker ? 'true' : undefined,
  } as const;

  let barElement: ReactElement;
  if (as === 'header') {
    barElement = (
      <header ref={mergedBarRef} {...sharedRootProps}>
        {barBody}
      </header>
    );
  } else if (as === 'div') {
    barElement = (
      <div ref={mergedBarRef} {...sharedRootProps}>
        {barBody}
      </div>
    );
  } else {
    barElement = (
      <section ref={mergedBarRef} {...sharedRootProps}>
        {barBody}
      </section>
    );
  }

  if (containerQuery) {
    return <div className="ui-pagebar-wrap">{barElement}</div>;
  }

  return barElement;
}

function RouterAwarePageBar(props: PageBarProps): ReactElement {
  const { pathname } = useLocation();
  return <PageBarInner {...props} currentPathname={pathname} inRouter={true} />;
}

/**
 * Shared sticky workspace chrome bar supporting React Router and standalone
 * rendering, multi-level breadcrumbs, semantic mobile back controls, sticky
 * scroll elevation, overflow-faded actions, and cascaded toolbar defaults.
 */
export const PageBar: NamedExoticComponent<PageBarProps> = memo(
  function PageBar(props: PageBarProps) {
    const inRouter = useInRouterContext();

    if (inRouter) {
      return <RouterAwarePageBar {...props} />;
    }

    return (
      <PageBarInner
        {...props}
        currentPathname={readWindowPathname()}
        inRouter={false}
      />
    );
  }
);

PageBar.displayName = 'PageBar';

export default PageBar;
