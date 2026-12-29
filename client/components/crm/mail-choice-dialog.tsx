import type { ReactNode } from 'react';
import {
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';

export const mailChoiceTrigger =
  'h-auto! whitespace-normal! [&_[data-slot=select-value]>span]:whitespace-normal! [&_[data-slot=select-value]>span]:overflow-visible!';

export function MailChoiceDialog({
  title,
  description,
  context,
  children,
  actions,
}: {
  title: string;
  description: string;
  context?: ReactNode;
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <DialogContent
      data-office-cluster='dialog'
      className='min-w-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-(--office-region-inset) wrap-anywhere sm:max-w-2xl'
      showCloseButton={false}
    >
      <DialogHeader className='max-h-[28dvh] overflow-y-auto border-b pb-3'>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        {context}
      </DialogHeader>
      <div className='-mx-1 grid min-h-0 min-w-0 content-start items-start gap-3 overflow-y-auto px-1 py-3 scroll-py-3'>
        {children}
      </div>
      <DialogFooter className='mx-0 mb-0 max-h-[35dvh] min-w-0 overflow-y-auto rounded-none bg-transparent px-0 [&_button]:min-h-(--office-touch-target)'>
        {actions}
      </DialogFooter>
    </DialogContent>
  );
}
