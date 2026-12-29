import { useRef, useState } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '#components/ui/alert-dialog';
import { Button } from '#components/ui/button';
import { profileSwitchDraftText } from '../locales/profile-switch-draft.js';

export function ProfileSwitchDraftDialog({
  profileName,
  decide,
  save,
}: {
  profileName: string;
  decide: (discard: boolean) => void;
  save?: () => Promise<boolean>;
}) {
  const { i18n } = useTranslation();
  const t = profileSwitchDraftText(i18n.language);
  const stay = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const [status, setStatus] = useState<'idle' | 'saving' | 'failed'>('idle');
  const busy = status === 'saving';

  async function saveDraft() {
    if (!save || pending.current) return;
    pending.current = true;
    setStatus('saving');
    try {
      if (await save()) return;
    } catch {
      // The form retains its draft on a failed or rejected save.
    } finally {
      pending.current = false;
    }
    setStatus('failed');
  }

  return (
    <AlertDialog
      open
      onOpenChange={(open) => !open && !pending.current && decide(false)}
    >
      <AlertDialogContent
        data-office-cluster='dialog'
        initialFocus={stay}
        className='office-profile-switch-dialog wrap-anywhere'
      >
        <AlertDialogHeader className='office-profile-switch-dialog-heading'>
          <AlertDialogTitle>{t.label('title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t.label('description')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className='office-profile-switch-feedback'>
          {status === 'failed' && <p role='alert'>{t.label('failed')}</p>}
          {busy && <p role='status'>{t.label('saving')}</p>}
        </div>
        <AlertDialogFooter className='office-profile-switch-dialog-actions'>
          <AlertDialogCancel ref={stay} disabled={busy}>
            {t.label('stay')}
          </AlertDialogCancel>
          <Button
            variant='destructive'
            disabled={busy}
            onClick={() => decide(true)}
          >
            {t.label('discard')}
          </Button>
          {save && (
            <Button
              className='min-w-0 whitespace-normal h-auto min-h-9'
              disabled={busy}
              onClick={() => void saveDraft()}
            >
              {t.save(profileName)}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
