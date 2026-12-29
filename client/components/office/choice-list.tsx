import { ButtonGroup } from '#components/ui/button-group';
import type { ComponentProps } from 'react';
import { cn } from 'cn';
// Options are operated as a single column. Text entry in an external
// combobox (for example mentions) keeps its own focus and key handling.
export function ChoiceList({ className, ...props }: ComponentProps<'div'>) {
  return (
    <ButtonGroup
      {...props}
      orientation='vertical'
      role='listbox'
      data-office-list=''
      className={cn('w-full', className)}
      onKeyDown={(e) => {
        props.onKeyDown?.(e);
        if (
          e.defaultPrevented ||
          e.altKey ||
          e.ctrlKey ||
          e.metaKey ||
          e.shiftKey ||
          (e.target instanceof Element &&
            e.target.closest(
              'input,textarea,select,[contenteditable=true],[role=combobox]',
            ))
        )
          return;
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
        const choices = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>(
            '[role="option"]:not(:disabled):not([aria-disabled=true])',
          ),
        ).filter(
          (item) =>
            item.closest('[role="listbox"]') === e.currentTarget &&
            !item.closest('[hidden],[inert]'),
        );
        if (!choices.length || e.defaultPrevented) return;
        const active = (e.target as HTMLElement).closest<HTMLElement>(
          '[role="option"]',
        );
        if (active && active.closest('[role="listbox"]') !== e.currentTarget)
          return;
        e.preventDefault();
        e.stopPropagation();
        const index = active ? choices.indexOf(active) : -1;
        const next =
          e.key === 'Home' || (index < 0 && e.key === 'ArrowDown')
            ? 0
            : e.key === 'End' || index < 0
              ? choices.length - 1
              : (index + choices.length + (e.key === 'ArrowDown' ? 1 : -1)) %
                choices.length;
        choices[next].focus({ preventScroll: true });
        choices[next].scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }}
    />
  );
}
