// src/SHARED_LIB/CHROME_UI/PAGE_INFO_DIALOG.tsx

import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useDialog } from '../HOOKS/USE_DIALOG';
import {
  AlertTriangleIcon,
  CloseIcon,
  InfoCircleIcon,
  SearchIcon,
} from './ICONS_PROVIDER';
import { CapsuleSegmented, type CapsuleOption } from './CAPSULE_SEGMENTED';
import {
  getPageExplanation,
  searchGlossaryTerms,
  type PageAction,
  type PageExplanation,
  type PageTerm,
} from './PAGE_INFO_CONTENT';
import './PAGE_INFO.css';

export type { PageAction, PageExplanation, PageTerm };

/**
 * ============================================================================
 * SHARED WORKSPACE EXPLANATION DIALOG & TRIGGER (ⓘ)
 * ============================================================================
 * Single Responsibility: Portalled, accessible modal/bottom-sheet explaining
 * workspace metrics, controls, and searchable glossary terms (100% offline &
 * self-contained — zero dead external links or missing guide images).
 * ============================================================================
 */

type HelpSection = 'overview' | 'controls' | 'terms';

const PHONE_VISIBLE_TERMS = 4;

export interface PageInfoDialogProps {
  readonly help: PageExplanation;
  readonly onClose: () => void;
  readonly anchorRef: RefObject<HTMLButtonElement | null>;
  readonly closeLabel?: string;
  readonly dismissLabel?: string;
  readonly id?: string;
}

export const PageInfoDialog: React.FC<PageInfoDialogProps> = React.memo(
  function PageInfoDialog({
    help,
    onClose,
    anchorRef,
    closeLabel,
    dismissLabel,
    id,
  }) {
    const dialogRef = useRef<HTMLElement | null>(null);
    const bodyRef = useRef<HTMLDivElement | null>(null);

    const [bodyScrolls, setBodyScrolls] = useState(false);
    const [termsOpen, setTermsOpen] = useState(false);
    const [termQuery, setTermQuery] = useState('');
    const [section, setSection] = useState<HelpSection>('overview');

    const sections = useMemo<readonly CapsuleOption<HelpSection>[]>(() => {
      const list: CapsuleOption<HelpSection>[] = [
        { value: 'overview', label: 'Overview' },
      ];
      if (
        (help.actions && help.actions.length > 0) ||
        (help.tips && help.tips.length > 0)
      ) {
        list.push({ value: 'controls', label: 'Controls' });
      }
      if (help.terms && help.terms.length > 0) {
        list.push({
          value: 'terms',
          label: 'Key terms',
          count: help.terms.length,
        });
      }
      return list;
    }, [help.actions, help.tips, help.terms]);

    const activeSection: HelpSection = sections.some((s) => s.value === section)
      ? section
      : 'overview';

    const terms = help.terms ?? [];
    const isFilteringTerms = termQuery.trim().length > 0;
    const filteredTerms = useMemo(
      () => searchGlossaryTerms(terms, termQuery),
      [terms, termQuery]
    );

    useEffect(() => {
      setTermQuery('');
      setTermsOpen(false);
    }, [help]);

    const measureOverflow = useCallback(() => {
      const body = bodyRef.current;
      if (!body) return;
      const scrolls = body.scrollHeight > body.clientHeight + 1;
      setBodyScrolls((current) => (current === scrolls ? current : scrolls));
    }, []);

    useLayoutEffect(() => {
      const body = bodyRef.current;
      if (!body) return undefined;
      measureOverflow();
      const observer =
        typeof ResizeObserver === 'function'
          ? new ResizeObserver(measureOverflow)
          : null;
      observer?.observe(body);
      return () => observer?.disconnect();
    }, [help, termsOpen, termQuery, activeSection, measureOverflow]);

    useLayoutEffect(() => {
      if (bodyRef.current) {
        bodyRef.current.scrollTop = 0;
      }
    }, [help, activeSection]);

    useDialog(true, onClose, {
      ref: dialogRef,
      returnFocusRef: anchorRef,
      lockScroll: true,
    });

    const uid = useId();
    const titleId = `${uid}-title`;
    const leadId = `${uid}-lead`;
    const termsId = `${uid}-terms`;

    if (typeof document === 'undefined') return null;

    const collapsible =
      !isFilteringTerms && filteredTerms.length > PHONE_VISIBLE_TERMS;
    const activeTabLabel =
      sections.find((item) => item.value === activeSection)?.label ?? 'Overview';

    return createPortal(
      <>
        <button
          type="button"
          tabIndex={-1}
          className="ui-page-info-dialog-scrim"
          aria-label={dismissLabel ?? `Dismiss ${help.title} explanation`}
          onClick={onClose}
        />
        <aside
          ref={dialogRef}
          id={id}
          tabIndex={-1}
          className="ui-page-info-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={leadId}
        >
          <i className="ui-page-info-dialog__grab" aria-hidden="true" />
          <header className="ui-page-info-dialog__head">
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
              onClick={onClose}
            >
              <CloseIcon size={16} weight="bold" />
            </button>
          </header>

          {sections.length > 1 && (
            <div className="ui-page-info-dialog__tabs">
              <CapsuleSegmented
                options={sections}
                value={activeSection}
                onChange={setSection}
                role="tablist"
                ariaLabel="Explanation sections"
                groupId={`${uid}-sections`}
                fill
              />
            </div>
          )}

          <div
            ref={bodyRef}
            className="ui-page-info-dialog__body"
            tabIndex={bodyScrolls ? 0 : undefined}
            onScroll={measureOverflow}
            role="tabpanel"
            aria-label={activeTabLabel}
          >
            {help.legend && help.legend.length > 0 && (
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
            )}

            <section hidden={activeSection !== 'overview'}>
              <div className="ui-page-info-dialog__sechead">
                <h3>
                  <span>What it measures</span>
                </h3>
              </div>
              <p>{help.measures}</p>
              {help.example && (
                <p className="ui-page-info-dialog__example">
                  <b>Example</b>
                  {help.example}
                </p>
              )}
            </section>

            <section hidden={activeSection !== 'overview'}>
              <div className="ui-page-info-dialog__sechead">
                <h3>
                  <span>How to read it</span>
                </h3>
              </div>
              <ol role="list" className="ui-page-info-dialog__steps">
                {help.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </section>

            <section
              hidden={activeSection !== 'overview'}
              className="ui-page-info-dialog__caution"
            >
              <div className="ui-page-info-dialog__sechead">
                <h3>
                  <AlertTriangleIcon size={14} weight="fill" />
                  <span>Caution</span>
                </h3>
              </div>
              <p>{help.caution}</p>
            </section>

            {help.actions && help.actions.length > 0 && (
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
            )}

            {help.tips && help.tips.length > 0 && (
              <section hidden={activeSection !== 'controls'}>
                <div className="ui-page-info-dialog__sechead">
                  <h3>
                    <span>Quick tips</span>
                  </h3>
                </div>
                <ul role="list" className="ui-page-info-dialog__tips">
                  {help.tips.map((tip) => (
                    <li key={tip}>{tip}</li>
                  ))}
                </ul>
              </section>
            )}

            {terms.length > 0 && (
              <section hidden={activeSection !== 'terms'}>
                <div className="ui-page-info-dialog__sechead">
                  <h3>
                    <span>Key terms</span>
                  </h3>
                </div>

                {terms.length > 4 && (
                  <div
                    className="relative flex items-center"
                    style={{ marginBottom: '4px' }}
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute left-2.5 flex items-center"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <SearchIcon size={14} />
                    </span>
                    <input
                      type="search"
                      value={termQuery}
                      onChange={(e) => setTermQuery(e.target.value)}
                      placeholder="Filter glossary terms..."
                      aria-label="Filter glossary terms"
                      className="w-full rounded-lg border py-1.5 pl-8 pr-8 text-xs focus:outline-none"
                      style={{
                        borderColor: 'var(--line-strong)',
                        background: 'var(--surface-sunken, var(--bg-sunken))',
                        color: 'var(--text)',
                      }}
                    />
                    {isFilteringTerms && (
                      <button
                        type="button"
                        onClick={() => setTermQuery('')}
                        aria-label="Clear glossary filter"
                        className="absolute right-2 flex h-5 w-5 items-center justify-center rounded"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <CloseIcon size={12} />
                      </button>
                    )}
                  </div>
                )}

                {filteredTerms.length === 0 ? (
                  <p style={{ color: 'var(--text-muted)' }}>
                    No glossary terms matched &ldquo;{termQuery.trim()}&rdquo;.
                  </p>
                ) : (
                  <dl
                    id={termsId}
                    className={`ui-page-info-dialog__terms${
                      termsOpen || isFilteringTerms ? ' is-expanded' : ''
                    }`}
                  >
                    {filteredTerms.map((entry) => (
                      <div key={entry.term} data-tone={entry.tone}>
                        <dt>{entry.term}</dt>
                        <dd>{entry.meaning}</dd>
                      </div>
                    ))}
                  </dl>
                )}

                {collapsible && (
                  <button
                    type="button"
                    className="ui-page-info-dialog__more"
                    aria-expanded={termsOpen}
                    aria-controls={termsId}
                    onClick={() => setTermsOpen((open) => !open)}
                  >
                    {termsOpen
                      ? 'Show fewer terms'
                      : `Show all ${filteredTerms.length} terms`}
                  </button>
                )}
              </section>
            )}
          </div>

          <footer className="ui-page-info-dialog__foot">
            <span
              className="text-xs font-medium"
              style={{ color: 'var(--text-muted)' }}
            >
              100% Spot &amp; Real Option Chain Reference
            </span>
            <span className="ui-page-info-dialog__hint" aria-hidden="true">
              Esc to close
            </span>
          </footer>
        </aside>
      </>,
      document.body
    );
  }
);

PageInfoDialog.displayName = 'PageInfoDialog';

export interface PageInfoProps {
  readonly current: string;
  readonly extraTerms?: readonly PageTerm[];
}

export const PageInfo: React.FC<PageInfoProps> = React.memo(function PageInfo({
  current,
  extraTerms,
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dialogId = useId();

  const base = getPageExplanation(current);

  const help = useMemo<PageExplanation | null>(() => {
    if (!base) return null;
    if (!extraTerms || extraTerms.length === 0) return base;

    const extraNames = new Set(extraTerms.map((t) => t.term));
    const filteredBaseTerms = (base.terms ?? []).filter(
      (entry) => !extraNames.has(entry.term)
    );
    return {
      ...base,
      terms: [...extraTerms, ...filteredBaseTerms],
    };
  }, [base, extraTerms]);

  const handleClose = useCallback(() => setOpen(false), []);

  if (!help) return null;

  return (
    <span className="ui-page-info">
      <button
        ref={buttonRef}
        type="button"
        aria-label={`About ${current}`}
        title={`How to read ${current}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        onClick={() => setOpen(true)}
      >
        <InfoCircleIcon size={16} weight="bold" />
      </button>
      {open && (
        <PageInfoDialog
          id={dialogId}
          help={help}
          anchorRef={buttonRef}
          onClose={handleClose}
        />
      )}
    </span>
  );
});

PageInfo.displayName = 'PageInfo';

export default PageInfo;