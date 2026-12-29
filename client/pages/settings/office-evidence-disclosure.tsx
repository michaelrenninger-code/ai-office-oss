import { useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Disclosure } from '#components/office/disclosure';
import { Button } from '#components/ui/button';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';

export function EvidenceDisclosure({
  name,
  caption,
  id,
  invalid,
  defaultOpen = false,
  retain = false,
  framed = true,
  children,
}: {
  name: string;
  caption?: string;
  id?: string;
  invalid?: boolean;
  defaultOpen?: boolean;
  retain?: boolean;
  framed?: boolean;
  children: ReactNode;
}) {
  const hint = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Disclosure
      id={id}
      data-office-cluster='panel'
      className={framed ? 'min-w-0 rounded-lg border' : 'min-w-0'}
      open={open}
      onOpenChange={setOpen}
      onKeyDown={(event) => {
        if (
          event.key !== 'Escape' ||
          !open ||
          event.defaultPrevented ||
          !event.currentTarget.contains(event.target as Node)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
      }}
    >
      <CollapsibleTrigger
        ref={trigger}
        render={<Button type='button' variant='ghost' />}
        className='group h-auto min-h-[var(--office-touch-target,2.75rem)] w-full min-w-0 justify-between gap-2 whitespace-normal px-3 py-1.5 text-start'
        aria-label={name}
        aria-describedby={caption ? hint : undefined}
        aria-invalid={invalid || undefined}
      >
        <span className='grid min-w-0 gap-0.5'>
          <span className='line-clamp-2 wrap-anywhere' title={name} dir='auto'>
            {name}
          </span>
          {caption && (
            <span
              id={hint}
              className='line-clamp-1 text-xs font-normal text-muted-foreground wrap-anywhere'
              title={caption}
              dir='auto'
            >
              {caption}
            </span>
          )}
        </span>
        <ChevronDown
          aria-hidden='true'
          className='shrink-0 transition-transform group-aria-expanded:rotate-180 motion-reduce:transition-none'
        />
      </CollapsibleTrigger>
      <CollapsibleContent keepMounted={retain}>
        <div className='min-w-0 space-y-2 border-t px-3 py-3 wrap-anywhere'>
          {children}
        </div>
      </CollapsibleContent>
    </Disclosure>
  );
}
