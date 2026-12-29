import { useId, useLayoutEffect, useRef } from 'react';
import { Button } from '#components/ui/button';
import { Label } from '#components/ui/label';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Textarea } from '#components/ui/textarea';
import type { compareFieldNames } from '../../../server/providers/crm/office-field-comparison.js';
import { officeFieldComparisonText } from '../../locales/office-field-comparison.js';

export type FieldComparison = ReturnType<typeof compareFieldNames>[number];
export type FieldComparisonChoice = { field?: string; purpose?: string };

export function FieldNameComparison({
  comparison,
  language,
  choice,
  update,
  onUseExisting,
  disabled,
}: {
  comparison: FieldComparison;
  language: string;
  choice?: FieldComparisonChoice;
  update: (choice: FieldComparisonChoice) => void;
  onUseExisting?: (field: string) => void;
  disabled: boolean;
}) {
  const id = useId();
  const copy = officeFieldComparisonText(language);
  const t = copy.label;
  const { name, matches } = comparison;
  const direct =
    onUseExisting && matches.length === 1 && matches[0].compatible
      ? matches[0]
      : undefined;
  const compatible = matches.filter((match) => match.compatible);
  const field = direct?.id ?? choice?.field;
  const different = choice?.purpose !== undefined;
  const purpose = useRef<HTMLTextAreaElement>(null);
  const other = useRef<HTMLButtonElement>(null);
  const focus = useRef<'purpose' | 'other' | undefined>(undefined);
  useLayoutEffect(() => {
    const next = focus.current;
    focus.current = undefined;
    if (next === 'purpose' && different) purpose.current?.focus();
    if (next === 'other' && !different) other.current?.focus();
  }, [different]);
  return (
    <fieldset
      data-field-name-comparison=''
      aria-labelledby={`${id}-title`}
      disabled={disabled}
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          different &&
          !disabled
        ) {
          event.stopPropagation();
          focus.current = 'other';
          update({});
        }
      }}
      className='grid min-w-0 gap-3 rounded-lg border border-border bg-card p-4 wrap-anywhere'
    >
      <h4 id={`${id}-title`} className='font-semibold'>
        {direct ? copy.ask(direct.name, name) : copy.review(name)}
      </h4>
      {!direct && (
        <ul
          aria-label={t('available')}
          className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-2'
        >
          {matches.map((match) => (
            <li
              key={match.id}
              className='grid min-w-0 gap-1 rounded-md bg-muted/40 p-3'
            >
              {match.name} · {t(match.compatible ? 'compatible' : 'different')}
            </li>
          ))}
        </ul>
      )}
      {different ? (
        <>
          <Label htmlFor={`${id}-purpose`}>{t('purpose')}</Label>
          <Textarea
            ref={purpose}
            id={`${id}-purpose`}
            rows={2}
            value={choice.purpose}
            maxLength={180}
            aria-required='true'
            aria-describedby={`${id}-purpose-hint`}
            onChange={(event) => update({ purpose: event.currentTarget.value })}
          />
          <p
            id={`${id}-purpose-hint`}
            className='text-sm text-muted-foreground'
          >
            {t('purposeHint')}
          </p>
          <Button
            type='button'
            variant='outline'
            className='min-h-11 max-w-full justify-self-start whitespace-normal'
            onClick={() => {
              focus.current = 'other';
              update({});
            }}
          >
            {t('cancel')}
          </Button>
        </>
      ) : (
        <>
          {onUseExisting && !direct && !!compatible.length && (
            <OfficeSelect
              id={`${id}-field`}
              label={t('choose')}
              placeholder={t('choose')}
              value={field ?? ''}
              onChange={(field) => update({ field })}
              options={compatible.map(({ id, name }) => ({ id, name }))}
            />
          )}
          <div
            className='flex min-w-0 flex-wrap gap-2'
            data-office-region='actions'
          >
            {onUseExisting && !!compatible.length && (
              <Button
                type='button'
                className='min-h-11 max-w-full whitespace-normal'
                disabled={!compatible.some((match) => match.id === field)}
                onClick={() => field && onUseExisting(field)}
              >
                {t('use')}
              </Button>
            )}
            <Button
              ref={other}
              type='button'
              variant='outline'
              className='min-h-11 max-w-full whitespace-normal'
              onClick={() => {
                focus.current = 'purpose';
                update({ purpose: '' });
              }}
            >
              {t('other')}
            </Button>
          </div>
        </>
      )}
    </fieldset>
  );
}
