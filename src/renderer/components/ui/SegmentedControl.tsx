import React from 'react';

export interface SegmentOption<T extends string> {
  value: T;
  label: React.ReactNode;
  title?: string;
}

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  size = 'sm',
  className = '',
  ariaLabel
}: {
  value: T;
  onChange: (v: T) => void;
  options: ReadonlyArray<SegmentOption<T>>;
  size?: 'xs' | 'sm';
  className?: string;
  ariaLabel?: string;
}) {
  const itemSizeClass =
    size === 'xs'
      ? 'h-[18px] px-2 text-[11px] rounded-[5px]'
      : 'h-[22px] px-2.5 text-[12px] rounded-[6px]';

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`app-no-drag inline-flex items-center rounded-lg bg-[var(--foreground)]/[0.06] p-[3px] ring-1 ring-[var(--border)] ${className}`}
    >
      {options.map((opt) => {
        const isActive = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={isActive}
            title={opt.title}
            onClick={() => onChange(opt.value)}
            className={`inline-flex items-center justify-center font-medium transition-all duration-150 select-none cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]/40 ${itemSizeClass} ${
              isActive
                ? 'bg-[var(--island)] text-[var(--foreground)] shadow-xs ring-1 ring-black/[0.05] dark:bg-white/[0.14] dark:ring-white/[0.08]'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
