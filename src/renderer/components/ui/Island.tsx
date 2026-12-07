import React from 'react';

export const Island: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className = '',
  children,
  ...props
}) => {
  return (
    <div
      className={`relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl bg-[var(--island)] text-[var(--foreground)] shadow-[var(--shadow-island)] ring-1 ring-[var(--border)] ${className}`}
      {...props}
    >
      {children}
    </div>
  );
};
