import { useLocale } from '@nocobase/i18n/client';
import { Alert, AlertDescription } from '#components/ui/alert';
import { Button } from '#components/ui/button';
import { DeskHeader } from '#components/crm/desk-header';
import { useProfileDesk } from '#components/crm/profile-desk';
import { PageContainer } from '#components/page-container';

import { inboxText } from '../../locales/c-inbox.js';
import Inbox from './Inbox.js';

export default function Assignment() {
  const { client, stamp, error, refetch } = useProfileDesk();
  const { locale } = useLocale();
  const text = inboxText(locale);
  if (stamp) return <Inbox key={stamp.scope} api={client} />;

  const unavailable =
    !!error || (typeof navigator !== 'undefined' && !navigator.onLine);
  return (
    <PageContainer className='mail-desk'>
      <DeskHeader title={text('title')} desk='mail-desk' />
      <div className='grid min-w-0 justify-items-start gap-3'>
        <Alert role={unavailable ? 'alert' : 'status'}>
          <AlertDescription>
            {text(unavailable ? 'queueUnavailable' : 'loading')}
          </AlertDescription>
        </Alert>
        {unavailable && (
          <Button
            type='button'
            variant='outline'
            className='min-h-(--office-touch-target)'
            onClick={() => void refetch()}
          >
            {text('retry')}
          </Button>
        )}
      </div>
    </PageContainer>
  );
}
