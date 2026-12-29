import { useId, useState, useRef } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { createUuid } from '@nocobase/app-client';
import { format, parseISO } from 'date-fns';
import { dayPickerLocale } from '#components/crm/date-locale';
import { DatePicker } from '#components/date-picker';
import { Field, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import { Button } from '#components/ui/button';
import { runText } from '../locales/crm/acquisition-runs.js';

export type Proposal = {
  target: 'taskProposal' | 'opportunityProposal';
  name: string;
  date: string;
  evidence?: string;
  appointment?: { time: string; zone: string };
};
export function ProjectFollow({
  target,
  zone,
  busy,
  onConfirm,
}: {
  target: Proposal['target'];
  busy: boolean;
  zone: string;
  onConfirm: (proposal: Proposal, key: string) => void;
}) {
  const { i18n } = useTranslation();
  const t = runText(i18n.language);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [time, setTime] = useState('');
  const [date, setDate] = useState('');
  const [evidence, setEvidence] = useState('');
  const key = useRef<{ input: string; value: string } | undefined>(undefined);
  const chance = target === 'opportunityProposal';
  const label = t(chance ? 'newOpportunity' : 'newTask');
  if (!open)
    return (
      <Button
        type='button'
        variant='outline'
        disabled={busy}
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>
    );
  return (
    <section className='grid gap-4 rounded-lg bg-muted/40 p-4'>
      <h4 className='font-semibold'>{label}</h4>
      <div className='grid gap-4 sm:grid-cols-2'>
        <Field>
          <FieldLabel htmlFor={id}>{t('name')}</FieldLabel>
          <Input
            disabled={busy}
            id={id}
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={id + '-day'}>
            {t(chance ? 'closing' : 'due')}
          </FieldLabel>
          <DatePicker
            id={id + '-day'}
            placeholder={t('pick')}
            locale={dayPickerLocale(i18n.language)}
            disabled={busy}
            value={date ? parseISO(date) : undefined}
            onChange={(day) => setDate(day ? format(day, 'yyyy-MM-dd') : '')}
          />
        </Field>
      </div>
      {!chance && zone && (
        <Field>
          <FieldLabel htmlFor={id + '-time'}>
            {t('clock')} · {zone}
          </FieldLabel>
          <Input
            type='time'
            id={id + '-time'}
            disabled={busy}
            value={time}
            onChange={(e) => setTime(e.target.value)}
          />
        </Field>
      )}
      {chance && (
        <Field>
          <FieldLabel htmlFor={id + '-proof'}>{t('demand')}</FieldLabel>
          <Input
            id={id + '-proof'}
            disabled={busy}
            value={evidence}
            maxLength={500}
            onChange={(e) => setEvidence(e.target.value)}
          />
        </Field>
      )}
      <div className='flex flex-wrap gap-2'>
        <Button
          type='button'
          disabled={
            busy ||
            !name.trim() ||
            !date ||
            (chance && evidence.trim().length < 5)
          }
          onClick={() => {
            const proposal = {
              name: name.trim(),
              date,
              target,
              ...(chance
                ? { evidence: evidence.trim() }
                : time
                  ? { appointment: { time, zone } }
                  : {}),
            };
            const input = JSON.stringify(proposal);
            if (key.current?.input !== input)
              key.current = { input, value: Date.now() + '.' + createUuid() };
            onConfirm(proposal, key.current.value);
          }}
        >
          {label}
        </Button>
        <Button
          type='button'
          variant='ghost'
          disabled={busy}
          onClick={() => setOpen(false)}
        >
          {t('cancel')}
        </Button>
      </div>
    </section>
  );
}
