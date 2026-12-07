import React from 'react';

export const FloatingPanel: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className = '',
  children,
  ...props
}) => {
  return (
    <div
      className={`bg-[var(--glass)] backdrop-blur-xl ring-1 ring-[var(--border)] shadow-[var(--shadow-floating)] rounded-xl text-[var(--foreground)] ${className}`}
      {...props}
    >
      {children}
    </div>
  );
};
