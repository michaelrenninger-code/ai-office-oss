import { Disclosure } from '#components/office/disclosure';
import { Button } from '#components/ui/button';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { ChevronDown } from 'lucide-react';
import type { ProfileReview } from '../../c-contract.js';
import type { profileDialogText } from './profile-dialog-text.js';

type Addition = Extract<
  NonNullable<ProfileReview['schema']>,
  { addition: unknown }
>['addition'];

export function ProfilePlannedFieldOptions({
  addition: { settings, relationName },
  words,
}: {
  addition: Addition;
  words: ReturnType<typeof profileDialogText>;
}) {
  if (!settings) return null;
  const fields = [
    { label: 'englishLabel', value: settings.fieldEN },
    { label: 'Währung', value: settings.currency },
    { label: 'Beziehung', value: relationName },
    { label: 'originalUnit', value: settings.measure?.original },
    { label: 'displayUnit', value: settings.measure?.display },
    { label: 'decimalPlaces', value: settings.measure?.precision },
    { label: 'defaultOption', value: settings.initial },
  ] as const;
  const options = settings.items ?? [];
  const visible = fields.filter(({ value }) => value !== undefined);
  if (!visible.length && !options.length) return null;
  return (
    <>
      {visible.length > 0 && (
        <dl className='grid min-w-0 gap-1'>
          {visible.map(({ label, value }) => (
            <div key={label} className='flex min-w-0 flex-wrap gap-x-2'>
              <dt className='font-medium'>{words(label)}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {options.length > 0 && (
        <Disclosure defaultOpen={options.length <= 5}>
          <CollapsibleTrigger
            render={
              <Button
                type='button'
                variant='ghost'
                className='min-h-11 max-w-full whitespace-normal'
              />
            }
          >
            {words('columnOptions')}
            <ChevronDown aria-hidden='true' />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul className='grid min-w-0 gap-1 ps-4'>
              {options.map(({ id, label, initial }) => (
                <li key={id}>
                  {label}
                  {initial && (
                    <span className='ms-2 text-muted-foreground'>
                      {words('defaultOption')}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </CollapsibleContent>
        </Disclosure>
      )}
    </>
  );
}
