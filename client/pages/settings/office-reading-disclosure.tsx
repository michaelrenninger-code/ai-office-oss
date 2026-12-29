import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { ChevronDown } from 'lucide-react';
import {
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';

export function ReadingDisclosure({
  label,
  children,
  triggerRef,
  initiallyOpen = false,
  open: controlled,
  keepMounted = false,
  onOpenChange,
}: {
  label: ReactNode;
  initiallyOpen?: boolean;
  open?: boolean;
  keepMounted?: boolean;
  children: ReactNode;
  triggerRef?: Ref<HTMLButtonElement>;
  onOpenChange?: (open: boolean) => void;
}) {
  const [localOpen, setLocalOpen] = useState(initiallyOpen);
  const open = controlled ?? localOpen;
  const trigger = useRef<HTMLButtonElement>(null);
  useImperativeHandle(triggerRef, () => trigger.current!, []);
  function change(next: boolean) {
    if (controlled === undefined) setLocalOpen(next);
    onOpenChange?.(next);
  }
  return (
    <Disclosure
      data-office-cluster='info'
      open={open}
      onOpenChange={change}
      className='min-w-0 rounded-lg border border-border px-3'
      onKeyDown={(event) => {
        if (
          event.key !== 'Escape' ||
          !open ||
          event.defaultPrevented ||
          !event.currentTarget.contains(event.target as Node)
        )
          return;
        event.stopPropagation();
        change(false);
        trigger.current?.focus();
      }}
    >
      <CollapsibleTrigger
        ref={trigger}
        className='r-row flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-md text-start focus-visible:outline-2 focus-visible:outline-ring'
      >
        <span className='min-w-0 wrap-anywhere'>{label}</span>
        <ChevronDown className='size-4 shrink-0' aria-hidden='true' />
      </CollapsibleTrigger>
      <CollapsibleContent
        keepMounted={keepMounted}
        className='grid min-w-0 gap-3 pb-3 pt-2 wrap-anywhere'
      >
        {children}
      </CollapsibleContent>
    </Disclosure>
  );
}
