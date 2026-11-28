import type { ReactNode } from 'react';

export interface CapsuleOption<T extends string> {
  value: T;
  label: ReactNode;
}

interface CapsuleSegmentedProps<T extends string> {
  options: readonly CapsuleOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  groupId?: string;
  fill?: boolean;
  className?: string;
}

export function CapsuleSegmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  fill,
  className = '',
}: CapsuleSegmentedProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={`mf-segmented${fill ? ' is-fill' : ''}${className ? ` ${className}` : ''}`}
    >
      {options.map(opt => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            className={`mf-segmented__btn${active ? ' is-active' : ''}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
