import { useEffect, useRef, type ComponentType } from 'react';

// The plugin mounts its member picker in a portal without a DialogTrigger.
// Keep its original page, restoring focus only if unmount left it on body.
export function withMemberFocus(Page: ComponentType): ComponentType {
  function RoleEditor() {
    const trigger = useRef<HTMLButtonElement | null>(null);
    const observer = useRef<MutationObserver | null>(null);
    useEffect(() => () => observer.current?.disconnect(), []);
    return (
      <div
        className='contents'
        data-office-cluster='page'
        onClickCapture={(event) => {
          if (
            event.target instanceof Element &&
            !event.target.closest('[role="dialog"]')
          )
            trigger.current = event.target.closest<HTMLButtonElement>(
              '[data-slot="role-members"] button',
            );
        }}
        onFocusCapture={(event) => {
          const button = trigger.current;
          const dialog = event.target.closest('[role="dialog"]');
          if (!button || !dialog) return;
          trigger.current = null;
          observer.current?.disconnect();
          const watch = new MutationObserver(() => {
            if (dialog.isConnected) return;
            watch.disconnect();
            if (document.activeElement === document.body && button.isConnected)
              button.focus();
          });
          watch.observe(document.body, { subtree: true, childList: true });
          observer.current = watch;
        }}
      >
        <Page />
      </div>
    );
  }
  return RoleEditor;
}
