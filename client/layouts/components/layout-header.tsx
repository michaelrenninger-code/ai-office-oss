import type { ComponentProps } from 'react';
import { cn } from 'cn';

export function LayoutHeader({
  className,
  ...props
}: ComponentProps<'header'>) {
  return (
    <header
      className={cn(
        'flex h-16 shrink-0 md:h-14 items-center border-b border-border bg-[var(--ai-office-header)] px-3 md:px-4',
        className,
      )}
      {...props}
    />
  );
}
