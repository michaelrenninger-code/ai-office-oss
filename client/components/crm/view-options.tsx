import { FieldLabelEditor } from './field-label-editor.js';
import { updateSet } from '../../../server/providers/crm/column-sets.js';
import { amountFilterField } from '../../../server/providers/crm/view-filters.js';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { Button } from '../ui/button.js';
import { Input } from '../ui/input.js';
import { Checkbox } from '../ui/checkbox.js';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover.js';
import { DatePicker } from '../date-picker.js';
import { dateLocale } from './date-locale.js';
import { Choice } from './form.js';
import { CountryChoice, SubdivisionChoice } from './geography.js';
import { type Field, type Entity, fieldLabelKey, useCrmText } from './api.js';
import { RecordPicker } from './record-picker.js';
import {
  applyView,
  asDay,
  dayString,
  readViews,
  savedQuery,
  viewFiltersAvailable,
  viewKey,
} from './view-state.js';

type Props = {
  valueMenus?:import('react').ReactNode;
  canPlan?:boolean;
  count: number;
  fields: Field[];
  options: Record<string, string[]>;
  user: string;
  entity: Entity;
  columns: string[];
  available: string[];
  relations: [string, Entity][];
  params: URLSearchParams;
  update: (fn: (params: URLSearchParams) => void) => void;
};

export function ViewOptions({
  valueMenus,
  canPlan,fields: definitions,
  options,
  count,
  user,
  entity,
  columns,
  available,
  relations,
  params,
  update,
}: Props) {
  const { t } = useTranslation();
  const { text, language } = useCrmText();
  const [name, setName] = useState('');
  const [error, setError] = useState<'storage' | 'view'>();
  const [views, setViews] = useState<[string, string][]>([]);
  const [open, setOpen] = useState(false);
  const storage = () => viewKey(window.location.pathname, user, entity);
  const sync = (edit?: (items: Map<string, string>) => void) => {
    try {
      const items = new Map(readViews(localStorage.getItem(storage())));
      if (edit) {
        edit(items);
        localStorage.setItem(storage(), JSON.stringify([...items]));
        setName('');
      }
      setViews([...items]);
      setError(undefined);
    } catch {
      setError('storage');
    }
  };
  const set = (key: string, value: string) =>
    update((next) => {
      next.delete('page');
      updateSet(next, key, []);
      if (key === 'country') updateSet(next, 'state', []);
      if (key === 'currency') {
        next.delete('minimum');
        next.delete('maximum');
      }
      if (value) next.set(key, value);
      else next.delete(key);
    });
  const readable = new Set(definitions.map((field) => field.key));
  const canApply = (query: URLSearchParams) =>
    viewFiltersAvailable(
      query,
      entity,
      readable,
      relations.map(([key]) => key),
      available,
      Boolean(canPlan),
    );
  const amountField = amountFilterField(entity);
  const label = (key: string) => text(fieldLabelKey(entity, key, text));
  const fields = [
    ...columns,
    ...available.filter((key) => !columns.includes(key)),
  ];
  const move = (index: number, delta: number) => {
    const next = [...columns];
    next.splice(index + delta, 0, ...next.splice(index, 1));
    set('columns', next.join(','));
  };
  const sort = params.get('sort');
  const first = columns.includes('name') ? 1 : 0;
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        if (value) sync();
        setOpen(value);
      }}
    >
      <PopoverTrigger className='inline-flex h-8 items-center gap-2 rounded-md border border-input bg-background px-2 text-sm hover:bg-hover'>
        <SlidersHorizontal className='size-4' />
        {t('dataTable.view')}
        {count ? ' · ' + count : ''}
      </PopoverTrigger>
      <PopoverContent
        align='end'
        className='max-h-[min(75dvh,var(--available-height))] w-[min(24rem,92vw)] space-y-3 overflow-y-auto p-3 text-sm'
      >
        {valueMenus}
        <div className='font-medium'>{t('crmViews.saved')}</div>
        {views.map(([title, query]) => (
          <div key={title} className='flex gap-1'>
            <Button
              className='min-w-0 flex-1 justify-start'
              variant='outline'
              size='sm'
              onClick={() => {
                if (!canApply(savedQuery(new URLSearchParams(query)))) {
                  setError('view');
                  return;
                }
                update((next) => applyView(next, query));
                setOpen(false);
              }}
            >
              <span className='truncate'>{title}</span>
            </Button>
            <Button
              variant='ghost'
              size='sm'
              aria-label={text('remove') + ' ' + title}
              onClick={() => sync((items) => items.delete(title))}
            >
              <X />
            </Button>
          </div>
        ))}
        <div className='flex gap-1'>
          <Input
            aria-label={t('crmViews.name')}
            placeholder={t('crmViews.name')}
            value={name}
            maxLength={70}
            onChange={(event) => setName(event.target.value)}
          />
          <Button
            size='sm'
            disabled={
              !name.trim() ||
              views.some(([key]) => key === name.trim()) ||
              params.has('ids') ||
              params.has('metric')
            }
            onClick={() => {
              const query = savedQuery(params);
              if (!canApply(query)) {
                setError('view');
                return;
              }
              sync((items) => items.set(name.trim(), query.toString()));
            }}
          >
            {text('save')}
          </Button>
        </div>
        {error && (
          <p role='alert'>
            {error === 'storage' ? t('crmViews.unavailable') : text('errors.forbidden')}
          </p>
        )}
        {definitions
          .filter((f) =>
            [
              ...(entity === 'contacts' || entity === 'companies' ? ['name', 'email', 'phone', 'website', 'linkedin', 'type', 'gender'] : []),
              'businessType',
              'country',
              'state',
              'city',
              'industry',
              'employees',
              'jobTitle','priority','followUp',
              'primary',
              'currency',
            ].includes(f.key),
          )
          .map((field) => {
            const key = field.key;
            const value = params.get(key) ?? '';
            const title = label(key);
            const choose = (v: string) => set(key, v);
            if (key === 'state' && !params.get('country')) return null;
            return (
              <div key={key}>
                <div>{title}</div>
                {key === 'country' ? (
                  <CountryChoice
                    label={title}
                    codes={field.options ?? []}
                    value={value}
                    onChange={choose}
                  />
                ) : key === 'state' ? (
                  <SubdivisionChoice
                    label={title}
                    country={params.get('country') ?? ''}
                    value={value}
                    onChange={choose}
                  />
                ) : ['text', 'email', 'url'].includes(field.type) ? (
                  <Input
                    aria-label={title}
                    value={value}
                    maxLength={200}
                    onChange={(event) => choose(event.target.value)}
                  />
                ) : (
                  <Choice
                    label={title}
                    value={value}
                    onChange={choose}
                    choices={
                      key === 'primary'
                        ? [
                            { value: 'true', label: text('yes') },
                            { value: 'false', label: text('no') },
                          ]
                        : (options[key] ?? field.options ?? []).map((v) => ({
                            value: v,
                            label: text('options.' + v, { defaultValue: v }),
                          }))
                    }
                  />
                )}
                {key === 'currency' &&
                  value &&
                  readable.has(amountField) && (
                    <div className='mt-2 grid grid-cols-2 gap-2'>
                      {['minimum', 'maximum'].map((k) => {
                        const caption =
                          label(amountField) +
                          (k === 'minimum' ? ' ≥ ' : ' ≤ ') +
                          value;
                        return (
                          <label key={k}>
                            {caption}
                            <Input
                              inputMode='decimal'
                              value={params.get(k) ?? ''}
                              onChange={(event) => {
                                const raw = event.target.value.replace(
                                  ',',
                                  '.',
                                );
                                if (/^-?\d{0,16}(?:\.\d{0,2})?$/.test(raw))
                                  set(k, raw);
                              }}
                            />
                          </label>
                        );
                      })}
                    </div>
                  )}
              </div>
            );
          })}
        {relations.map(([key, target]) => (
          <div key={key}>
            <div>{label(key)}</div>
            <RecordPicker
              entity={target}
              label={label(key)}
              value={params.get(key) ?? ''}
              onChange={(id) => set(key, id)}
            />
          </div>
        ))}
        {canPlan&&(entity==='leads'||entity==='opportunities')&&<>
        <div>{t('crmViews.nextAction')}</div>
        <Choice label={t('crmViews.nextAction')} value={params.get('nextAction')??''} onChange={v=>set('nextAction',v)} choices={['late','planned','none'].map(value=>({value,label:t('crmViews.'+value)}))}/>
        <div>{t('crmViews.lastTouch')}</div>
        <div className='grid grid-cols-2 gap-2'>{['contactStart','contactEnd'].map((key,i)=><DatePicker key={key} aria-label={t('crmViews.lastTouch')+(i?' ≤':' ≥')} locale={dateLocale(language)} value={asDay(params.get(key)??'')} onClear={()=>set(key,'')} onChange={d=>set(key,d?dayString(d):'')}/>)}</div>
        </>}
        {definitions.some(
          (field) => field.key === 'dueAt' || field.key === 'expectedCloseAt',
        ) && (
          <div className='grid grid-cols-2 gap-2'>
            {(entity === 'tasks'
              ? ['dueStart', 'dueEnd']
              : ['closeFrom', 'closeTo']
            ).map((key, index) => {
              const title =
                entity === 'tasks'
                  ? t(index ? 'crmViews.to' : 'crmViews.from')
                  : label('expectedCloseAt') + (index ? ' ≤' : ' ≥');
              return (
                <div key={key}>
                  {title}
                  <DatePicker
                    aria-label={title}
                    locale={dateLocale(language)}
                    value={asDay(params.get(key) ?? '')}
                    onClear={() => set(key, '')}
                    onChange={(day) =>
                      update((next) => {
                        next.delete('page');
                        if (!day) return next.delete(key);
                        const value = dayString(day);
                        next.set(key, value);
                        const other =
                          entity === 'tasks'
                            ? index
                              ? 'dueStart'
                              : 'dueEnd'
                            : index
                              ? 'closeFrom'
                              : 'closeTo';
                        const limit = next.get(other);
                        if (limit && (index ? value < limit : value > limit))
                          next.set(other, value);
                      })
                    }
                  />
                </div>
              );
            })}
          </div>
        )}
        <div className='flex items-center justify-between border-t pt-2'>
          <span>
            {entity === 'tasks'
              ? t('dataTable.sortBy')
              : t('dataTable.toggleColumns')}
          </span>
          <Button
            variant='ghost'
            size='sm'
            onClick={() =>
              update((next) => {
                for (const key of ['sort', 'columns', 'page']) next.delete(key);
              })
            }
          >
            {t('crmViews.reset')}
          </Button>
        </div>
        <div>
          {fields.map((key, i) => {
            const checked = columns.includes(key);
            return (
              <div key={key} className='flex min-h-9 flex-wrap items-center gap-1'>
                {entity !== 'tasks' && (
                  <Checkbox
                    aria-label={label(key)}
                    checked={checked}
                    disabled={
                      key === 'name' || (checked && columns.length === 1)
                    }
                    onCheckedChange={(value) =>
                      set(
                        'columns',
                        (value
                          ? [...columns, key]
                          : columns.filter((k) => k !== key)
                        ).join(','),
                      )
                    }
                  />
                )}
                <span className='min-w-0 flex-1 break-words pl-1'>
                  {label(key)}
                </span>
                {definitions.some(f=>f.key===key)&&<FieldLabelEditor key={user+entity+key} user={user} entity={entity} field={key}/>}
                {entity !== 'tasks' && checked && key !== 'name' && (
                  <>
                    <Button
                      size='sm'
                      variant='ghost'
                      disabled={i <= first}
                      aria-label={t('crmViews.up') + ' ' + label(key)}
                      onClick={() => move(i, -1)}
                    >
                      <ChevronUp />
                    </Button>
                    <Button
                      size='sm'
                      variant='ghost'
                      disabled={i === columns.length - 1}
                      aria-label={t('crmViews.down') + ' ' + label(key)}
                      onClick={() => move(i, 1)}
                    >
                      <ChevronDown />
                    </Button>
                  </>
                )}
                {[key, '-' + key].map((order, index) => (
                  <Button
                    key={order}
                    size='sm'
                    aria-pressed={sort === order}
                    variant={sort === order ? 'default' : 'ghost'}
                    aria-label={
                      label(key) +
                      ' ' +
                      t(
                        index
                          ? 'dataTable.sortDescending'
                          : 'dataTable.sortAscending',
                      )
                    }
                    onClick={() => set('sort', sort === order ? '' : order)}
                  >
                    {index ? <ArrowDown /> : <ArrowUp />}
                  </Button>
                ))}
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

