import { useState, type ReactElement } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { FunnelIcon, XIcon } from 'lucide-react';
import { Button } from '../ui/button.js';
import { Input } from '../ui/input.js';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover.js';
import { type FilterDimension } from '../filter-menu.js';
import { exactFields } from '../../../server/providers/crm/view-filters.js';
import { type Field, type Entity, useCrmText } from './api.js';
import { Choice } from './form.js';
import { CountryChoice, SubdivisionChoice } from './geography.js';
import { RecordPicker } from './record-picker.js';

/** The column and global views share the same URL state and server query.
 * Never derive options or results solely from the current paginated rows. */
export function ColumnFilter({
  label, field, dimension, relation, values, value, country, onChange,
}: {
  label: string;
  field?: Field;
  dimension?: FilterDimension;
  relation?: Entity;
  values: Record<string, string[]>;
  value: string;
  country: string;
  onChange: (value: string) => void;
}): ReactElement | null {
  const { t } = useTranslation();
  const { text } = useCrmText();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const supported = Boolean(dimension || relation || (field &&
    ([...exactFields, 'primary'] as string[]).includes(field.key) &&
    (field.key !== 'state' || country)));
  if (!supported) return null;
  const active = dimension?.value ?? value;
  const key = field?.key ?? dimension?.key ?? '';
  const apply = (next: string) => {
    if (dimension) dimension.onChange(next || null);
    else onChange(next);
    setOpen(false);
  };
  const caption = t('listToolbar.filters') + ' · ' + label;
  const options = dimension?.options.map((item) => ({...item})) ??
    (key === 'primary' ? [{value:'true', label:text('yes')},{value:'false', label:text('no')}] :
      (values[key] ?? field?.options ?? []).map((item) => ({
        value: item, label: text('options.' + item, {defaultValue: item}),
      })));
  return (
    <Popover open={open} onOpenChange={(next) => {
      if (next) setDraft(active ?? '');
      setOpen(next);
    }}>
      <PopoverTrigger
        className='ai-office-column-filter'
        data-active={active ? 'true' : undefined}
        aria-label={caption}
        title={caption}
      >
        <FunnelIcon className='size-3.5' aria-hidden />
      </PopoverTrigger>
      <PopoverContent align='start' className='w-64 space-y-3 p-3 text-sm'>
        <div className='flex items-center justify-between gap-2'>
          <span className='font-semibold'>{label}</span>
          {active && <Button variant='ghost' size='icon-sm' aria-label={t('listFeedback.clear')} onClick={() => apply('')}><XIcon /></Button>}
        </div>
        {relation ? <RecordPicker entity={relation} label={label} value={value} onChange={apply} /> :
          key === 'country' ? <CountryChoice label={label} codes={field?.options ?? []} value={value} onChange={apply} /> :
          key === 'state' ? <SubdivisionChoice label={label} country={country} value={value} onChange={apply} /> :
          options.length ? <Choice label={label} value={active ?? ''} choices={options} onChange={apply} /> :
          <form className='space-y-2' onSubmit={(event) => {
            event.preventDefault();
            apply(draft.trim());
          }}>
            <Input aria-label={label} placeholder={label} value={draft} maxLength={200} onChange={(event) => setDraft(event.target.value)} />
            <Button type='submit' size='sm'>{t('listToolbar.filters')}</Button>
          </form>}
      </PopoverContent>
    </Popover>
  );
}
