import { type ComponentProps } from 'react';
import { Collapsible } from '#components/ui/collapsible';

// Retain field drafts when a settings section is folded. A caller may also
// control the open item, for example when navigating to a validation error.
export function Disclosure({
  open,
  defaultOpen = false,
  onOpenChange,
  ...props
}: ComponentProps<typeof Collapsible>) {
  return (
    <Collapsible
      data-office-disclosure=''
      {...props}
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
    />
  );
}
