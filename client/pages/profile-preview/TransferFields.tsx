import { useId, type ReactNode } from 'react';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { Field, FieldLabel } from '#components/ui/field';
import type { Choice } from '../../c-contract.js';
export { OfficeSelect as TransferSelect } from '#components/office/OfficeSelect';
import type { TransferText } from '../../locales/c-transfer.js';

export function TransferCheck({
  label,
  checked,
  onChange,
}: {
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <Field orientation='horizontal' className='office-transfer-check'>
      <Checkbox id={id} checked={checked} onCheckedChange={onChange} />
      <FieldLabel className='min-w-0 wrap-anywhere' htmlFor={id}>
        {label}
      </FieldLabel>
    </Field>
  );
}

export function TransferChoices({
  label,
  choices,
  selected,
  onChange,
  text,
}: {
  label: string;
  choices: Choice[];
  selected: string[];
  onChange: (ids: string[]) => void;
  text: TransferText;
}) {
  return (
    <fieldset className='office-transfer-choices min-w-0 space-y-3 rounded-lg border p-3'>
      <legend className='max-w-full px-1 text-sm font-medium wrap-anywhere'>
        {label}
      </legend>
      {choices.length > 0 ? (
        <>
          <div className='flex flex-wrap gap-2'>
            <Button
              size='sm'
              variant='outline'
              onClick={() => onChange(choices.map(({ id }) => id))}
            >
              {text('all')}
            </Button>
            <Button size='sm' variant='outline' onClick={() => onChange([])}>
              {text('none')}
            </Button>
          </div>
          <div className='office-transfer-choice-grid grid min-w-0 gap-3'>
            {choices.map(({ id, name }) => (
              <TransferCheck
                key={id}
                label={name}
                checked={selected.includes(id)}
                onChange={(checked) =>
                  onChange(
                    checked
                      ? [...selected, id]
                      : selected.filter((item) => item !== id),
                  )
                }
              />
            ))}
          </div>
        </>
      ) : (
        <p className='text-sm text-muted-foreground'>{text('noTargets')}</p>
      )}
    </fieldset>
  );
}
