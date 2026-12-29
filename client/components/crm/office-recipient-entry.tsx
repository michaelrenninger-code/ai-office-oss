import {
  useAuthorizationRevision,
  useCan,
} from '@nocobase/app-plugin-authorization/client';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '#components/ui/dialog';
import { useCrmText, useLiveSessionUserId, useMetadata } from './api.js';
import {
  OfficeRecipientDraftPanel,
  type OfficeRecipientDraftPanelProps,
} from './office-recipient-draft.js';
import { recipientDraftText } from '../../locales/office-recipient-draft.js';
import { recipientScope } from '../../locales/office-recipient-scope.js';

const mailAccess = {
  resource: { type: 'page', id: 'mail.workspace' },
  action: 'access',
} as const;

export function OfficeRecipientEntry(props: OfficeRecipientDraftPanelProps) {
  const revision = useAuthorizationRevision();
  const { can } = useCan(mailAccess);
  const user = useLiveSessionUserId();
  const { data: meta } = useMetadata();
  const { language } = useCrmText();
  if (
    !can ||
    !user ||
    meta?.userId !== user ||
    meta.sampleRound ||
    !meta.permissions.contacts?.read ||
    !meta.permissions.companies?.read
  )
    return null;
  if (props.entry === 'crm' && !props.contactIds?.length) return null;
  if (props.entry === 'acquisition' && !props.mandateId) return null;
  const officeText = recipientDraftText(language);
  return (
    <Dialog key={JSON.stringify([user, revision, props])}>
      <DialogTrigger
        render={<Button type='button' size='sm' variant='outline' />}
      >
        {officeText('open')}
      </DialogTrigger>
      <DialogContent className='max-h-[85dvh] overflow-y-auto sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>{officeText('title')}</DialogTitle>
          <DialogDescription>
            {recipientScope(language, props.entry)}
          </DialogDescription>
        </DialogHeader>
        <OfficeRecipientDraftPanel {...props} />
      </DialogContent>
    </Dialog>
  );
}
