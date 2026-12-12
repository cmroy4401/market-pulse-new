// src/SHARED_LIB/CHROME_UI/PAGE_INFO_DIALOG.tsx

import React, {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useDialog } from '../HOOKS/USE_DIALOG';
import {
  AlertTriangleIcon,
  CloseIcon,
  ExternalLinkIcon,
  InfoCircleIcon,
} from './ICONS_PROVIDER';
import { CapsuleSegmented, type CapsuleOption } from './CAPSULE_SEGMENTED';
import {
  getPageExplanation,
  guideHref,
  termHref,
  type GuideAnchorPart,
  type PageAction,
  type PageExplanation,
  type PageTerm,
} from './PAGE_INFO_CONTENT';
import './PageInfo.css';

export type { PageAction, PageExplanation, PageTerm };

/**
 * ============================================================================
 * SHARED WORKSPACE EXPLANATION DIALOG & TRIGGER (ⓘ)
 * Single Responsibility: Portalled, accessible modal/bottom-sheet explaining
 * workspace metrics, controls, glossary terms, and guide previews.
 * Connected strictly to SHARED_LIB hooks & primitives.
 * ============================================================================
 */

type HelpSection = 'overview' | 'controls' | 'terms' | 'guide';

const PHONE_VISIBLE_TERMS = 4;

const PART_LABEL: Readonly<Record<GuideAnchorPart, string>> = Object.freeze({
  measures: 'What it measures',
  steps: 'How to read it',
  caution: 'Caution',
  actions: 'What you can do here',
  terms: 'Key terms',
});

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
    const [section, setSection] = useState<HelpSection>('overview');

    const sections = useMemo<readonly CapsuleOption<HelpSection>[]>(() => {
      const list: CapsuleOption<HelpSection>[] = [
        { value: 'overview', label: 'Overview' },
      ];
      if ((help.actions && help.actions.length > 0) || (help.tips && help.tips.length > 0)) {
        list.push({ value: 'controls', label: 'Controls' });
      }
      if (help.terms && help.terms.length > 0) {
        list.push({ value: 'terms', label: 'Key terms' });
      }
      if (help.guide && help.glimpse) {
        list.push({ value: 'guide', label: 'Guide' });
      }
      return list;
    }, [help.actions, help.tips, help.terms, help.guide, help.glimpse]);

    // Derived active section prevents blank tabpanel if help prop changes
    const activeSection: HelpSection = sections.some((s) => s.value === section)
      ? section
      : 'overview';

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
    }, [help, termsOpen, activeSection, measureOverflow]);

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
    const glimpseId = `${uid}-glimpse`;

    if (typeof document === 'undefined') return null;

    const terms = help.terms ?? [];
    const collapsible = terms.length > PHONE_VISIBLE_TERMS;
    const activeTabLabel =
      sections.find((item) => item.value === activeSection)?.label ?? 'Overview';

    const renderSectionHead = (part: GuideAnchorPart, label: ReactNode) => {
      const anchor = help.guide ? help.guideAnchors?.[part] : undefined;
      return (
        <div className="ui-page-info-dialog__sechead">
          <h3>{label}</h3>
          {help.guide && anchor && (
            <a
              className="ui-page-info-dialog__learn"
              href={guideHref(help.guide, anchor)}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span aria-hidden="true">In the guide</span>
              <ExternalLinkIcon size={12} weight="bold" />
              <span className="ui-page-info-dialog__sr">
                In the guide: {PART_LABEL[part]} (opens in a new tab)
              </span>
            </a>
          )}
        </div>
      );
    };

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
              {renderSectionHead('measures', <span>What it measures</span>)}
              <p>{help.measures}</p>
            </section>

            <section hidden={activeSection !== 'overview'}>
              {renderSectionHead('steps', <span>How to read it</span>)}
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
              {renderSectionHead(
                'caution',
                <>
                  <AlertTriangleIcon size={14} weight="fill" />
                  <span>Caution</span>
                </>
              )}
              <p>{help.caution}</p>
            </section>

            {help.actions && help.actions.length > 0 && (
              <section hidden={activeSection !== 'controls'}>
                {renderSectionHead('actions', <span>What you can do here</span>)}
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
                {renderSectionHead('terms', <span>Key terms</span>)}
                <dl
                  id={termsId}
                  className={`ui-page-info-dialog__terms${
                    termsOpen ? ' is-expanded' : ''
                  }`}
                >
                  {terms.map((entry) => (
                    <div key={entry.term} data-tone={entry.tone}>
                      <dt>
                        {entry.id ? (
                          <a
                            href={termHref(entry.id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`${entry.term}: open its glossary entry in a new tab`}
                          >
                            {entry.term}
                          </a>
                        ) : (
                          entry.term
                        )}
                      </dt>
                      <dd>{entry.meaning}</dd>
                    </div>
                  ))}
                </dl>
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
                      : `Show all ${terms.length} terms`}
                  </button>
                )}
              </section>
            )}

            {help.guide && help.glimpse && (
              <section
                hidden={activeSection !== 'guide'}
                className="ui-page-info-dialog__glimpse"
                aria-labelledby={glimpseId}
              >
                <div className="ui-page-info-dialog__sechead">
                  <h3 id={glimpseId}>
                    <span>From the guide</span>
                  </h3>
                </div>
                {help.glimpse.image && (
                  <a
                    className="ui-page-info-dialog__shot"
                    href={guideHref(help.guide)}
                    target="_blank"
                    rel="noopener noreferrer"
                    tabIndex={-1}
                    aria-hidden="true"
                  >
                    <img
                      className="is-dark"
                      src={help.glimpse.image.src}
                      width={help.glimpse.image.width}
                      height={help.glimpse.image.height}
                      alt=""
                      loading="lazy"
                      decoding="async"
                    />
                    <img
                      className="is-light"
                      src={help.glimpse.image.srcLight}
                      width={help.glimpse.image.width}
                      height={help.glimpse.image.height}
                      alt=""
                      loading="lazy"
                      decoding="async"
                    />
                  </a>
                )}
                <p className="ui-page-info-dialog__glimpse-title">
                  {help.glimpse.title}
                </p>
                <p>{help.glimpse.lead}</p>
                {help.glimpse.example && (
                  <p className="ui-page-info-dialog__example">
                    <b>A real example</b>
                    {help.glimpse.example}
                  </p>
                )}
                <ul
                  role="list"
                  className="ui-page-info-dialog__doors"
                  aria-label="Start with"
                >
                  {help.glimpse.doors.map((door) => (
                    <li key={door.anchor}>
                      <a
                        href={guideHref(help.guide!, door.anchor)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <span>{door.label}</span>
                        <ExternalLinkIcon size={12} weight="bold" />
                        <span className="ui-page-info-dialog__sr">
                          (opens in a new tab)
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
                {help.glimpse.image && (
                  <span className="ui-page-info-dialog__sr">
                    {help.glimpse.image.alt}
                  </span>
                )}
              </section>
            )}
          </div>

          {help.guide && (
            <footer className="ui-page-info-dialog__foot">
              <a
                href={guideHref(help.guide)}
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>Read the full guide</span>
                <ExternalLinkIcon size={14} weight="bold" />
                <span className="ui-page-info-dialog__sr">
                  (opens in a new tab)
                </span>
              </a>
              <span className="ui-page-info-dialog__hint" aria-hidden="true">
                Esc to close
              </span>
            </footer>
          )}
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