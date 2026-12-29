import { DatePicker } from '#components/date-picker';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Button } from '#components/ui/button';
import { ReadingDisclosure } from './office-reading-disclosure.js';
import { Field, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import { format, parseISO } from 'date-fns';
import { useId, useRef, useState } from 'react';
import {
  currencyRate,
  formulaCurrencies,
  type CurrencyRate,
} from '../../../server/providers/crm/office-formula.js';
import { officeFormulaText } from '../../locales/office-formula.js';

const currencies = formulaCurrencies.map((id) => ({ id, name: id }));
const emptyDraft = { from: '', to: '', rate: '', asOf: '', source: '' };
type Draft = typeof emptyDraft;

export function FormulaCurrencyRates({
  locale,
  rates,
}: {
  locale?: string;
  rates: readonly CurrencyRate[];
}) {
  const text = officeFormulaText(locale);
  const direction = ({ from, to, rate }: CurrencyRate) =>
    `1 ${from} = ${rate} ${to}`;
  if (!rates.length) return null;
  return (
    <ReadingDisclosure data-office-cluster='info' label={text('currencyRates')}>
      <ul className='grid min-w-0 divide-y divide-border'>
        {rates.map((rate) => (
          <li key={JSON.stringify(rate)} className='grid min-w-0 gap-1 py-2'>
            <div className='font-medium tabular-nums'>{direction(rate)}</div>
            <div className='text-sm text-muted-foreground wrap-anywhere'>
              {rate.source} · <time dateTime={rate.asOf}>{rate.asOf}</time>
            </div>
          </li>
        ))}
      </ul>
    </ReadingDisclosure>
  );
}

export function FormulaCurrencyRate({
  value,
  sourceCurrency,
  disabled,
  locale,
  change,
  onEditingChange,
}: {
  value?: CurrencyRate;
  sourceCurrency?: CurrencyRate['from'];
  disabled?: boolean;
  locale?: string;
  change: (rate?: CurrencyRate) => void;
  onEditingChange?: (editing: boolean) => void;
}) {
  const text = officeFormulaText(locale);
  const scope = JSON.stringify([sourceCurrency, value]);
  const [edit, setEdit] = useState<{ scope: typeof scope; draft: Draft }>();
  const draft =
    edit?.scope === scope && edit
      ? edit.draft
      : (value ?? { ...emptyDraft, from: sourceCurrency ?? '' });
  const set = (key: keyof Draft, value: string) => {
    setEdit({ scope, draft: { ...draft, [key]: value } });
    onEditingChange?.(true);
  };
  const parsed = currencyRate.safeParse({ ...draft, confirmed: true });
  const field = useId();
  const trigger = useRef<HTMLButtonElement>(null);

  function update(rate?: CurrencyRate) {
    setEdit(undefined);
    change(rate);
    onEditingChange?.(false);
    trigger.current?.focus();
  }

  return (
    <ReadingDisclosure
      data-office-cluster='info'
      label={text(value ? 'currencyRateConfirmed' : 'currencyRateChoose')}
      triggerRef={trigger}
    >
      <p className='text-sm text-muted-foreground'>
        {text('currencyRateHint')}
      </p>
      <div className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3'>
        <OfficeSelect
          label={text('currencyRateFrom')}
          placeholder={text('currencyRateFrom')}
          options={currencies}
          value={draft.from}
          disabled={disabled || Boolean(sourceCurrency)}
          onChange={(value) => set('from', value)}
        />
        <OfficeSelect
          label={text('currencyRateTo')}
          placeholder={text('currencyRateTo')}
          options={currencies.filter(({ id }) => id !== draft.from)}
          value={draft.to}
          disabled={disabled}
          onChange={(value) => set('to', value)}
        />
        <Field>
          <FieldLabel htmlFor={field + '-rate'}>
            {text('currencyRateValue')}
          </FieldLabel>
          <Input
            id={field + '-rate'}
            className='min-h-11'
            inputMode='decimal'
            value={draft.rate}
            maxLength={25}
            disabled={disabled}
            onChange={(event) => set('rate', event.currentTarget.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={field + '-date'}>
            {text('currencyRateDate')}
          </FieldLabel>
          <DatePicker
            id={field + '-date'}
            value={draft.asOf ? parseISO(draft.asOf) : undefined}
            onChange={(date) =>
              set('asOf', date ? format(date, 'yyyy-MM-dd') : '')
            }
            placeholder={text('currencyRateDate')}
            className='min-h-11 w-full'
            disabled={disabled}
          />
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor={field + '-source'}>
          {text('currencyRateSource')}
        </FieldLabel>
        <Input
          id={field + '-source'}
          className='min-h-11'
          value={draft.source}
          maxLength={180}
          disabled={disabled}
          onChange={(event) => set('source', event.currentTarget.value)}
        />
      </Field>
      <div className='flex flex-wrap gap-2' data-office-region='actions'>
        <Button
          type='button'
          variant='outline'
          className='min-h-11 max-w-full whitespace-normal'
          disabled={disabled || !parsed.success}
          onClick={() => parsed.success && update(parsed.data)}
        >
          {text('currencyRateConfirm')}
        </Button>
        {value && (
          <Button
            type='button'
            variant='ghost'
            className='min-h-11 max-w-full whitespace-normal'
            disabled={disabled}
            onClick={() => update()}
          >
            {text('currencyRateRemove')}
          </Button>
        )}
      </div>
    </ReadingDisclosure>
  );
}
