import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useState, useRef } from 'react';
import { Mail, Undo2, ArrowRight } from 'lucide-react';
import { Button } from '#components/ui/button';
import { inboxText, type InboxText } from '../../locales/c-inbox.js';
import { useCrmQuery, useCrmText, toText, type Data } from './api.js';
import { RecordLink } from './common.js';

// A rehearsal owns no business identity, callbacks, cache or persistence.
function Practice({ t }: { t: InboxText }) {
  const [step, setStep] = useState<'closed' | 'ready' | 'filed' | 'undone'>(
    'closed',
  );
  const action = useRef<HTMLButtonElement>(null);
  const filed = step === 'filed';
  return (
    <section aria-label={t('practice')} className='min-w-0 space-y-3'>
      {step === 'closed' ? (
        <Button ref={action} variant='outline' onClick={() => setStep('ready')}>
          {t('practice')}
        </Button>
      ) : (
        <div className='min-w-0 space-y-3 rounded-lg border bg-card p-3 text-sm break-words'>
          <p className='text-muted-foreground'>{t('practiceScope')}</p>
          <p className='flex items-center gap-2 font-medium'>
            <Mail aria-hidden className='size-4 shrink-0' />
            {t('practiceSubject')}
          </p>
          <p role='status'>
            {filed
              ? t('practiceDone')
              : step === 'undone'
                ? t('practiceUndo')
                : t('directHint')}
          </p>
          <div className='flex flex-wrap gap-2'>
            <Button
              ref={action}
              variant='outline'
              className='h-auto min-h-11 max-w-full whitespace-normal'
              onClick={() => setStep(filed ? 'undone' : 'filed')}
            >
              {filed ? <Undo2 aria-hidden /> : <ArrowRight aria-hidden />}
              {filed ? t('undo') : t('practiceAction')}
            </Button>
            <Button
              variant='ghost'
              className='h-auto min-h-11 max-w-full whitespace-normal'
              onClick={() => {
                setStep('closed');
                requestAnimationFrame(() => action.current?.focus());
              }}
            >
              {t('practiceReturn')}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

export function FirstStep({ userId }: { userId: string }) {
  const { language } = useCrmText();
  const t = inboxText(language);
  const { can, isPending } = useCan({
    resource: { type: 'page', id: 'crm-tasks' },
    action: 'access',
  });
  const query = useCrmQuery<Data[]>(
    'tasks?involvedId=' +
      encodeURIComponent(userId) +
      '&status=open&sort=dueAt&pageSize=1',
    Boolean(can && userId),
    { refetchInterval: () => 30000 },
  );
  if (!userId || isPending || (can && !query.data)) return null;
  const first = can ? query.data?.[0] : undefined;
  if (!first) return <Practice t={t} />;
  const id = toText(first.id),
    name = toText(first.name);
  return id && name ? (
    <section className='min-w-0 space-y-1'>
      <h2 className='text-sm text-muted-foreground'>{t('nextTask')}</h2>
      <RecordLink entity='tasks' record={{ id, name }} lines={2} />
    </section>
  ) : null;
}
