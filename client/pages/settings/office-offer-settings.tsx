import { useId, useState } from 'react';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { officeOfferText } from '../../locales/office-offer.js';
import type { Definition } from './office-draft.js';

import {
  offerEuros,
  offerReminderIssue,
  parseOfferCents,
  validOfferCents,
} from './office-offer-form.js';

export function OfferReminderPreview({
  d,
  language,
}: {
  d: Definition;
  language: string;
}) {
  if (d.event !== 'Antwort fehlt' || d.kind !== 'automation') return null;
  const t = officeOfferText(language);
  const cents = d.sourceSettings?.offerMinimumCents;
  const issue = offerReminderIssue(d);
  const wait = d.sourceSettings?.wait;
  return (
    <div
      className='office-island grid min-w-0 gap-2 rounded-lg bg-muted/50 p-3 text-sm wrap-anywhere'
      aria-label={t('preview')}
      role='group'
      data-office-cluster='info'
    >
      {cents === undefined ? (
        <p>{t('priorRule')}</p>
      ) : (
        validOfferCents(cents) && (
          <p className='font-semibold tabular-nums'>
            {t('fromAmount', offerEuros(cents, language, true))}
          </p>
        )
      )}
      {cents !== undefined &&
        Number.isInteger(wait) &&
        !!wait &&
        wait >= 1 &&
        wait <= 3650 && <p>{t('fromDate', String(wait))}</p>}
      {!issue && cents !== undefined && (
        <p className='wrap-anywhere text-muted-foreground'>
          {d.outputSettings?.task} · {t('chosenOutput')}
        </p>
      )}
      {issue && (
        <p role='alert' className='text-destructive'>
          {t(issue)}
        </p>
      )}
    </div>
  );
}

export function OfferReminderSettings({
  d,
  language,
  change,
  onPending,
}: {
  d: Definition;
  language: string;
  change: (cents: number | undefined) => void;
  onPending: (pending: boolean) => void;
}) {
  const t = officeOfferText(language);
  const id = useId();
  const cents = d.sourceSettings?.offerMinimumCents;
  const [draft, setDraft] = useState<{ basis?: number; text: string }>();
  const editing = draft && draft.basis === cents ? draft : undefined;
  const committedAmount =
    cents !== undefined && validOfferCents(cents)
      ? offerEuros(cents, language)
      : '';
  const value = editing?.text ?? committedAmount;
  const parsed = parseOfferCents(value);
  const enabled = cents !== undefined || !!editing;
  const invalid = !!editing && !!editing.text && parsed === undefined;

  function update(text: string) {
    const pending = text !== committedAmount || cents === undefined;
    setDraft(pending ? { basis: cents, text } : undefined);
    onPending(pending);
  }

  function apply() {
    if (!editing || parsed === undefined) return;
    setDraft(undefined);
    onPending(false);
    change(parsed);
  }

  return (
    <fieldset
      className='office-island office-settings my-3 grid min-w-0 gap-3 border-0 px-1 py-2'
      data-office-cluster='field'
    >
      <legend className='text-sm font-semibold'>{t('title')}</legend>
      <OfficeSelect
        triggerClassName='min-h-11'
        clearable={false}
        options={[
          { id: 'off', name: t('off') },
          { id: 'on', name: t('on') },
        ]}
        placeholder={''}
        hideLabel
        label={t('title')}
        value={enabled ? 'on' : 'off'}
        onChange={(next) => {
          if (next === 'on') update('');
          else {
            setDraft(undefined);
            onPending(false);
            if (cents !== undefined) change(undefined);
          }
        }}
      />
      {enabled && (
        <div className='grid min-w-0 gap-2'>
          <Label htmlFor={id}>{t('amount')}</Label>
          <div className='flex min-w-0 flex-wrap gap-2'>
            <Input
              id={id}
              className='min-h-11 min-w-0 flex-1 basis-40 tabular-nums'
              inputMode='decimal'
              value={value}
              aria-invalid={invalid}
              aria-describedby={editing ? `${id}-help` : undefined}
              onChange={(event) => update(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing)
                  return;
                event.preventDefault();
                apply();
              }}
            />
            <Button
              type='button'
              variant='outline'
              className='h-auto min-h-11 max-w-full grow whitespace-normal wrap-anywhere'
              disabled={!editing || parsed === undefined}
              onClick={apply}
            >
              {t('apply')}
            </Button>
          </div>
          {editing && (
            <p
              id={`${id}-help`}
              role={invalid ? 'alert' : 'status'}
              className={
                invalid
                  ? 'text-sm text-destructive'
                  : 'text-sm text-muted-foreground'
              }
            >
              {t(invalid ? 'amountError' : 'pending')}
            </p>
          )}
        </div>
      )}
      <OfferReminderPreview
        d={d}
        language={language}
        data-office-cluster='info'
      />
    </fieldset>
  );
}
