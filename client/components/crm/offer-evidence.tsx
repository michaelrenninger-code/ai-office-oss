import { useState } from 'react';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from '#components/ui/dialog';
import {
  useCrmText,
  useCrmQuery,
  useLiveSessionUserId,
  toText,
  type CrmRecord,
} from './api.js';
import { evidenceText } from '../../locales/offer-evidence.js';
import type { offerEvidence } from '../../../server/providers/crm/office-offer-target.js';

export function OfferEvidencePanel({ task }: { task: CrmRecord }) {
  const owner = useLiveSessionUserId();
  if (
    !owner ||
    owner !== task.ownerId ||
    task.description !== '[Test] · AI OFFICE'
  )
    return null;
  return (
    <RulePanel key={owner + ':' + toText(task.id)} taskId={toText(task.id)} />
  );
}
function RulePanel({ taskId }: { taskId: string }) {
  const [open, setOpen] = useState(false);
  const { language } = useCrmText();
  const t = evidenceText(language);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button type='button' variant='outline' size='sm' />}
      >
        {t('open')}
      </DialogTrigger>
      <DialogContent className='max-h-[85dvh] overflow-y-auto wrap-anywhere'>
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>
          {t('proof')} · {t('rule')}
        </DialogDescription>
        {open && <Receipt taskId={taskId} language={language} />}
      </DialogContent>
    </Dialog>
  );
}
function Receipt({ taskId, language }: { taskId: string; language: string }) {
  const t = evidenceText(language);
  const { data, isError } = useCrmQuery<typeof offerEvidence._output>(
    'systemSettings/officeFlows/offerEvidence?taskId=' +
      encodeURIComponent(taskId),
  );
  if (isError || (data && data.taskId !== taskId))
    return <p role='alert'>{t('denied')}</p>;
  if (!data) return <p role='status'>{t('loading')}</p>;
  const money = (n: number) =>
    new Intl.NumberFormat(language, { style: 'currency', currency: 'EUR' })
      .formatToParts(BigInt(n) / 100n)
      .map((p) =>
        p.type === 'fraction' ? String(n % 100).padStart(2, '0') : p.value,
      )
      .join('');
  return (
    <dl className='grid gap-2 text-sm'>
      <dt className='font-medium'>{t('proof')}</dt>
      <dd>
        {data.documentId} · {data.date} · {money(data.amountCents)}
      </dd>
      <dt className='font-medium'>{t('rule')}</dt>
      <dd>
        {data.profileName} · {data.name} · V{data.revision}
      </dd>
      <dd>
        {data.days} {t('wait')}
      </dd>
      <dd>
        {t('minimum')} · {money(data.minimumCents)}
      </dd>
      <dt className='font-medium'>{t('task')}</dt>
      <dd>{data.task}</dd>
    </dl>
  );
}
