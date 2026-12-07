import React from 'react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'outline' | 'capsule';
  size?: 'xs' | 'sm' | 'md' | 'icon-sm' | 'icon';
  active?: boolean;
}

const BASE_CLASSES =
  'app-no-drag inline-flex shrink-0 items-center justify-center font-medium transition-all duration-150 outline-none select-none cursor-pointer disabled:pointer-events-none disabled:opacity-45 active:scale-[0.985] focus-visible:ring-2 focus-visible:ring-[var(--ring)]/40';

const SIZE_CLASSES: Record<NonNullable<ButtonProps['size']>, string> = {
  xs: 'h-6 px-2 text-[11px] gap-1',
  sm: 'h-7 px-2.5 text-[12px] gap-1.5',
  md: 'h-8 px-3.5 text-[12.5px] gap-1.5',
  'icon-sm': 'size-6.5',
  icon: 'size-7'
};

function getVariantClasses(
  variant: NonNullable<ButtonProps['variant']>,
  active: boolean
): string {
  switch (variant) {
    case 'primary':
      return 'bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90 rounded-lg shadow-2xs';
    case 'secondary':
      return active
        ? 'bg-[var(--selection)] text-[var(--foreground)] rounded-lg'
        : 'bg-[var(--muted)] text-[var(--foreground)] hover:bg-[var(--selection)] rounded-lg';
    case 'ghost':
      return active
        ? 'bg-[var(--foreground)]/[0.09] text-[var(--foreground)] hover:bg-[var(--foreground)]/[0.12] rounded-lg'
        : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--foreground)]/[0.06] rounded-lg';
    case 'outline':
      return active
        ? 'border border-[var(--border-strong)] bg-[var(--muted)] text-[var(--foreground)] rounded-lg'
        : 'border border-[var(--border)] bg-[var(--island)]/70 text-[var(--foreground)] hover:bg-[var(--muted)] rounded-lg';
    case 'capsule':
      return active
        ? 'rounded-full border border-transparent bg-[var(--primary)] text-[var(--primary-foreground)] shadow-2xs'
        : 'rounded-full border border-[var(--border)] bg-[var(--island)]/75 text-[var(--foreground)] hover:bg-[var(--island)] shadow-2xs';
  }
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'ghost',
  size = 'sm',
  active = false,
  type = 'button',
  className = '',
  children,
  ...props
}) => {
  return (
    <button
      type={type}
      className={`${BASE_CLASSES} ${SIZE_CLASSES[size]} ${getVariantClasses(variant, active)} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
};
