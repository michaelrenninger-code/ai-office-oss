import { useId, useState } from 'react';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import { Textarea } from '#components/ui/textarea';
import type { Choice } from '../../c-contract.js';
import type { EditorText, EditorWord } from '../../locales/c-editor.js';

export function EditorChoices({
  name,
  choices,
  selected,
  change,
  t: officeText,
  disabled,
  detail,
}: {
  name: EditorWord;
  choices: Choice[];
  selected: string[];
  change: (ids: string[]) => void;
  t: EditorText;
  disabled?: boolean;
  detail?: string;
}) {
  const searchId = useId();
  const [query, setQuery] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const rows = choices.filter(
    (choice) =>
      (!selectedOnly || selected.includes(choice.id)) &&
      choice.name
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()),
  );
  const inaccessible = selected.some(
    (id) => !choices.some((choice) => choice.id === id),
  );
  return (
    <fieldset className='grid min-w-0 gap-2 rounded-lg border p-3'>
      <legend className='px-1 text-sm font-medium'>{officeText(name)}</legend>
      {detail && <p className='text-xs text-muted-foreground'>{detail}</p>}
      {choices.length > 0 && (
        <div className='grid min-w-0 gap-2 sm:grid-cols-2'>
          <div className='grid gap-1'>
            <Label htmlFor={searchId}>{officeText('catalogSearch')}</Label>
            <Input
              id={searchId}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <Label className='min-h-9 self-end'>
            <Checkbox
              checked={selectedOnly}
              onCheckedChange={(checked) => setSelectedOnly(checked)}
            />
            {officeText('checkedOnly')}
          </Label>
        </div>
      )}
      {(name === 'companies' || name === 'contacts') && rows.length > 1 && (
        <Button
          type='button'
          variant='outline'
          className='h-auto min-h-10 whitespace-normal'
          disabled={
            disabled ||
            rows.every((row) => selected.includes(row.id)) ||
            new Set([...selected, ...rows.map((row) => row.id)]).size > 5000
          }
          onClick={() =>
            change([...new Set([...selected, ...rows.map((row) => row.id)])])
          }
        >
          {officeText('selectResults')} ({rows.length}) · {officeText(name)}
        </Button>
      )}
      <div className='grid min-w-0 max-h-80 gap-2 overflow-y-auto p-1'>
        {rows.map((choice) => (
          <Label
            key={choice.id}
            className='min-h-10 min-w-0 rounded-lg border px-3 py-2'
          >
            <Checkbox
              checked={selected.includes(choice.id)}
              disabled={disabled}
              onCheckedChange={(checked) =>
                change(
                  checked
                    ? [...selected, choice.id]
                    : selected.filter((id) => id !== choice.id),
                )
              }
            />
            <span className='min-w-0 wrap-anywhere'>
              {choice.name}{' '}
              <span className='text-xs text-muted-foreground'>
                · {choice.id.slice(0, 8)}
              </span>
            </span>
          </Label>
        ))}
      </div>
      {rows.length === 0 && (
        <p className='text-sm text-muted-foreground'>
          {officeText(choices.length === 0 ? 'noChoices' : 'emptyResults')}
        </p>
      )}
      {inaccessible && (
        <p role='status' className='text-sm text-muted-foreground'>
          {officeText('notAvailable')}
        </p>
      )}
    </fieldset>
  );
}

export function EditorAddresses({
  name,
  value,
  change,
  t,
  disabled,
}: {
  name: 'domains' | 'excluded';
  value: string;
  change: (value: string) => void;
  t: EditorText;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className='grid min-w-0 gap-2'>
      <Label htmlFor={id}>{t(name)}</Label>
      <Textarea
        id={id}
        value={value}
        onChange={(event) => change(event.target.value)}
        aria-describedby={id + '-hint'}
        disabled={disabled}
        rows={3}
      />
      <p className='text-xs text-muted-foreground' id={id + '-hint'}>
        {t(name === 'domains' ? 'domainHint' : 'exclusionsHint')}
      </p>
    </div>
  );
}
