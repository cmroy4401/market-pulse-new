// src/SHARED_LIB/CHROME_UI/PAGE_BAR.tsx

import React, { forwardRef, type ReactNode } from 'react';
import { Link, useInRouterContext, useLocation } from 'react-router-dom';
import { PageInfo, type PageTerm } from './PAGE_INFO_DIALOG';
import { ThemeToggle } from './THEME_TOGGLE_UI';
import './PAGE_BAR.css';

/**
 * ============================================================================
 * SHARED WORKSPACE PAGE BAR
 * Single Responsibility: Sticky breadcrumb, workspace help trigger (ⓘ),
 * optional brand/ticker slots, and right-aligned action strip.
 * Router-safe (works inside BrowserRouter AND standalone popup tabs).
 * ============================================================================
 */

export interface PageBarCrumb {
  readonly label: string;
  readonly to?: string;
}

export interface PageBarProps {
  readonly current: string;
  /** Compact title rendered on narrow (<520px) screens; full title remains accessible. */
  readonly compactTitle?: string;
  /** Custom action beside the breadcrumb title; defaults to PageInfo (ⓘ). */
  readonly breadcrumbAction?: ReactNode;
  /** Optional explanation lookup key when different from `current`. */
  readonly infoKey?: string;
  /** Dynamic glossary terms prepended to the ⓘ explanation dialog. */
  readonly infoTerms?: readonly PageTerm[];
  /** Home breadcrumb destination. Default: '/intraday'. */
  readonly homeTo?: string;
  /** Optional parent breadcrumb segment between Home and Current. */
  readonly parent?: PageBarCrumb;
  /** Optional ticker or status strip placed between title and actions. */
  readonly ticker?: ReactNode;
  /** Right-aligned workspace controls. */
  readonly children?: ReactNode;
  /** Optional built-in theme switch appended to actions strip. */
  readonly showThemeToggle?: boolean;
  readonly className?: string;
  readonly label?: string;
  /** Set false to hide breadcrumb/ⓘ and render only brand + controls. */
  readonly crumbs?: boolean;
  /** Leading product/workspace wordmark (e.g. Order Flow brand). */
  readonly brand?: ReactNode;
}

function normalizeRoutePath(path: string): string {
  return path.replace(/\/+$/, '') || '/';
}

function samePath(a: string, b: string): boolean {
  return normalizeRoutePath(a) === normalizeRoutePath(b);
}

interface CrumbLinkProps {
  readonly to: string;
  readonly label: string;
  readonly suppressWhenCurrent?: boolean;
}

function RouterCrumbLink({
  to,
  label,
  suppressWhenCurrent = false,
}: CrumbLinkProps) {
  const { pathname } = useLocation();
  if (suppressWhenCurrent && samePath(to, pathname)) {
    return <span className="ui-pagebar__here">{label}</span>;
  }
  return <Link to={to}>{label}</Link>;
}

function SafeCrumbLink({
  to,
  label,
  suppressWhenCurrent = false,
}: CrumbLinkProps) {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return (
      <RouterCrumbLink
        to={to}
        label={label}
        suppressWhenCurrent={suppressWhenCurrent}
      />
    );
  }

  const currentPath =
    typeof window !== 'undefined' ? window.location.pathname : '';
  if (suppressWhenCurrent && samePath(to, currentPath)) {
    return <span className="ui-pagebar__here">{label}</span>;
  }
  return <a href={to}>{label}</a>;
}

export const PageBar = React.memo(
  forwardRef<HTMLElement, PageBarProps>(function PageBar(
    {
      current,
      compactTitle,
      breadcrumbAction,
      infoKey,
      infoTerms,
      homeTo = '/intraday',
      parent,
      ticker,
      children,
      showThemeToggle = false,
      className = '',
      label = 'Workspace controls',
      crumbs = true,
      brand,
    },
    ref
  ) {
    const parentSegment = parent?.label !== current ? parent : undefined;
    const hasActions = Boolean(children || showThemeToggle);
    const resolvedInfoKey = infoKey ?? current;

    return (
      <section
        ref={ref}
        className={className ? `ui-pagebar ${className}` : 'ui-pagebar'}
        aria-label={label}
      >
        {brand}

        {crumbs && (
          <nav className="ui-pagebar__crumbs" aria-label="Breadcrumb">
            <ol>
              <li>
                <SafeCrumbLink to={homeTo} label="Home" suppressWhenCurrent />
              </li>
              <li className="ui-pagebar__chev" aria-hidden="true" />
              {parentSegment && (
                <>
                  <li>
                    {parentSegment.to ? (
                      <SafeCrumbLink
                        to={parentSegment.to}
                        label={parentSegment.label}
                      />
                    ) : (
                      parentSegment.label
                    )}
                  </li>
                  <li className="ui-pagebar__chev" aria-hidden="true" />
                </>
              )}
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
                  current
                )}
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
        )}

        {ticker ? <div className="ui-pagebar__ticker">{ticker}</div> : null}

        {hasActions && (
          <div className="ui-pagebar__actions">
            {children}
            {showThemeToggle && (
              <ThemeToggle className="ui-preview-theme" size="md" />
            )}
          </div>
        )}
      </section>
    );
  })
);

PageBar.displayName = 'PageBar';

export default PageBar;