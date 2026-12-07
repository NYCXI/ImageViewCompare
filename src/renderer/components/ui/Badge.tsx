import React from 'react';

type BadgeVariant = 'neutral' | 'left' | 'right' | 'warning';

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  neutral: 'bg-[var(--muted)] text-[var(--muted-foreground)]',
  left: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
  right: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  warning: 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
};

export const Badge: React.FC<{
  variant?: BadgeVariant;
  className?: string;
  children: React.ReactNode;
  title?: string;
}> = ({ variant = 'neutral', className = '', children, title }) => {
  return (
    <span
      title={title}
      className={`inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[10.5px] font-medium leading-none ${VARIANT_CLASSES[variant]} ${className}`}
    >
      {children}
    </span>
  );
};
