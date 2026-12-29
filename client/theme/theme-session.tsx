import { useAuthentication } from '@nocobase/app-plugin-authentication/client';
import { useTranslation } from '@nocobase/i18n/client';
import {
  useContext,
  useLayoutEffect,
  useState,
  type PropsWithChildren,
  type ReactNode,
} from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';

import { AppearanceSettings } from '../components/appearance-settings.js';
import { appearanceMessages } from '../locales/office-appearance.js';
import {
  AppearanceDialogContext,
  AppearanceIdentityContext,
} from './theme-context';

/** Apply account preferences before painting the authenticated application. */
export function AppearanceSession({ children }: PropsWithChildren): ReactNode {
  const identify = useContext(AppearanceIdentityContext);
  const { t, i18n } = useTranslation();
  const { session, isPending, preparation } = useAuthentication();
  const userId = session?.user.id ?? null;
  const [dialog, setDialog] = useState<{
    userId: string | null;
    open: boolean;
    returnFocus: HTMLElement | null;
  }>();
  useLayoutEffect(() => {
    if (!isPending && preparation === 'ready') identify?.(userId);
  }, [identify, isPending, preparation, userId]);

  if (dialog && dialog.userId !== userId) setDialog(undefined);
  const open = !!dialog?.open && dialog.userId === userId;
  const close = () =>
    setDialog((current) => current && { ...current, open: false });
  return (
    <AppearanceDialogContext.Provider
      value={(returnFocus) => setDialog({ userId, open: true, returnFocus })}
    >
      {children}
      {dialog && (
        <Dialog
          open={open}
          onOpenChange={(value) => {
            if (!value) close();
          }}
        >
          <DialogContent
            finalFocus={() =>
              dialog.returnFocus?.isConnected ? dialog.returnFocus : true
            }
            className='sm:max-w-4xl'
          >
            <DialogHeader>
              <DialogTitle>
                {t('appearance.title', {
                  defaultValue: appearanceMessages(i18n.language).title,
                })}
              </DialogTitle>
            </DialogHeader>
            {open && (
              <AppearanceSettings
                onFinish={close}
                data-office-cluster='panel'
              />
            )}
          </DialogContent>
        </Dialog>
      )}
    </AppearanceDialogContext.Provider>
  );
}
