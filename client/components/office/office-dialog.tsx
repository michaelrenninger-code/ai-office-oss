import {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTitle,
} from '#components/ui/dialog';
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { useState, type ComponentProps } from 'react';
import { cn } from 'cn';

// Mount within the owning surface so the desk's scoped layout and theme
// remain available to nested panels. The portal manages focus and inertness.
export function OfficeDialog({
  open = true,
  close,
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof BaseDialog.Popup>, 'className'> & {
  open?: boolean;
  close: () => void;
  className?: string;
}) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <div ref={setContainer} className='contents' />
      {container && (
        <Dialog
          open={open}
          onOpenChange={(next, event) => {
            if (!next) {
              event.cancel();
              close();
            }
          }}
        >
          <DialogPortal container={container}>
            <DialogOverlay />
            <BaseDialog.Popup
              data-office-cluster='dialog'
              {...props}
              className={cn(
                'office-popup rounded-xl border bg-popover text-popover-foreground p-4 shadow-lg',
                className,
              )}
            >
              <DialogTitle className='sr-only'>
                {props['aria-label']}
              </DialogTitle>
              {children}
            </BaseDialog.Popup>
          </DialogPortal>
        </Dialog>
      )}
    </>
  );
}
