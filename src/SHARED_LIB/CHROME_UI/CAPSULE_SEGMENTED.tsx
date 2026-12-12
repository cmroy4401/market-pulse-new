// src/SHARED_LIB/CHROME_UI/CAPSULE_SEGMENTED.tsx

import React, { useRef, type KeyboardEvent } from 'react';
import { motion, useReducedMotion, type Transition } from 'motion/react';
import './capsule-segmented.css';

/**
 * ============================================================================
 * SHARED ANIMATED CAPSULE SEGMENTED CONTROL
 * Single Responsibility: Accessible roving-tabindex segmented radio/tab switch
 * with GPU-composited sliding pill thumb and reduced-motion compliance.
 * ============================================================================
 */

export interface CapsuleOption<T extends string> {
  readonly value: T;
  readonly label: string;
  /** Optional status tag displayed after the label. */
  readonly badge?: string;
  /** 'brand' retains brand accent fill independently of active selection. */
  readonly badgeTone?: 'neutral' | 'brand';
  /** Tabular live count badge rendered beside the label. */
  readonly count?: number;
  readonly title?: string;
  readonly disabled?: boolean;
}

export interface CapsuleSegmentedProps<T extends string> {
  readonly options: readonly CapsuleOption<T>[];
  readonly value: T | '';
  readonly onChange: (next: T) => void;
  readonly ariaLabel: string;
  /** Unique identifier per segmented group on screen (scopes sliding pill layoutId). */
  readonly groupId: string;
  readonly role?: 'radiogroup' | 'tablist';
  readonly size?: 'page' | 'panel';
  readonly fill?: boolean;
  readonly className?: string;
}

const NAV_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
]);

const SPRING_TRANSITION: Transition = Object.freeze({
  type: 'spring',
  stiffness: 520,
  damping: 38,
  mass: 0.7,
});

const INSTANT_TRANSITION: Transition = Object.freeze({
  duration: 0,
});

function CapsuleSegmentedInner<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  groupId,
  role = 'radiogroup',
  size = 'panel',
  fill = false,
  className = '',
}: CapsuleSegmentedProps<T>) {
  const reduceMotion = useReducedMotion();
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const itemRole = role === 'tablist' ? 'tab' : 'radio';
  const tabStop =
    options.find((opt) => opt.value === value && !opt.disabled)?.value ??
    options.find((opt) => !opt.disabled)?.value;

  const commitSelection = (option: CapsuleOption<T>): void => {
    if (option.disabled || option.value === value) return;
    onChange(option.value);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (!NAV_KEYS.has(event.key)) return;

    event.preventDefault();

    const reachable: Array<{ option: CapsuleOption<T>; index: number }> = [];
    for (let i = 0; i < options.length; i += 1) {
      if (!options[i].disabled) {
        reachable.push({ option: options[i], index: i });
      }
    }
    if (reachable.length === 0) return;

    const currentValue = event.currentTarget.dataset.value;
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    const focusedPos = reachable.findIndex(
      (entry) => entry.option.value === currentValue
    );
    const currentPos = focusedPos >= 0 ? focusedPos : forward ? -1 : 0;
    const step = forward ? 1 : -1;

    const nextEntry =
      event.key === 'Home'
        ? reachable[0]
        : event.key === 'End'
          ? reachable[reachable.length - 1]
          : reachable[(currentPos + step + reachable.length) % reachable.length];

    commitSelection(nextEntry.option);
    buttonRefs.current[nextEntry.index]?.focus();
  };

  const containerClasses = [
    'ui-capsule',
    `ui-capsule--${size}`,
    fill ? 'ui-capsule--fill' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const pillTransition = reduceMotion ? INSTANT_TRANSITION : SPRING_TRANSITION;

  return (
    <div className={containerClasses} role={role} aria-label={ariaLabel}>
      {options.map((option, index) => {
        const active = option.value === value;
        const ariaState =
          itemRole === 'radio'
            ? { 'aria-checked': active }
            : { 'aria-selected': active };

        return (
          <button
            key={option.value}
            ref={(el) => {
              buttonRefs.current[index] = el;
            }}
            type="button"
            role={itemRole}
            {...ariaState}
            tabIndex={option.value === tabStop ? 0 : -1}
            disabled={option.disabled}
            data-value={option.value}
            className={`ui-capsule__option${active ? ' is-active' : ''}`}
            title={option.title}
            onClick={() => commitSelection(option)}
            onKeyDown={handleKeyDown}
          >
            {active && (
              <motion.span
                className="ui-capsule__pill"
                layoutId={`ui-capsule-${groupId}`}
                layoutDependency={value}
                transition={pillTransition}
                aria-hidden="true"
              />
            )}
            <span className="ui-capsule__label">{option.label}</span>
            {option.count != null && (
              <span className="ui-capsule__count">{option.count}</span>
            )}
            {option.badge && (
              <span
                className={`ui-capsule__badge${
                  option.badgeTone === 'brand' ? ' ui-capsule__badge--brand' : ''
                }`}
              >
                {option.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export const CapsuleSegmented = React.memo(
  CapsuleSegmentedInner
) as typeof CapsuleSegmentedInner;

export default CapsuleSegmented;