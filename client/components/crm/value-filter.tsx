import {ProfileMark} from './profile-mark.js';
import { reachTone } from '../../../server/providers/crm/reach.js';
import { countedValues, type Option } from './counted-values.js';
import { labelTone } from '../../../server/providers/crm/acquisition-timeline.js';
import {
  pack,
  unpack,
  updateSet,
} from '../../../server/providers/crm/column-sets.js';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from '@nocobase/i18n/client';
import { Check, Earth, FunnelIcon, Search, X } from 'lucide-react';
import { Popover, PopoverTrigger, PopoverContent } from '../ui/popover.js';
import { Input } from '../ui/input.js';
import { Button } from '../ui/button.js';
import {
  useCrmText,
  useCrmScopeKey,
  useCrmApi,
  toText,
  type ListData,
  type Entity,
} from './api.js';

type Props = {
  label: string;
  value: string[];
  onChange: (value: string[]) => void;
};
export function ValueFilter({
  label,
  value,
  onChange,
  profileField,options,
  pending,
  error,
  retry,
  onOpen,
  colored,
  initials,
}: Props & {
  profileField?:string;options: Option[];
  colored?: boolean;
  initials?: boolean;
  pending?: boolean;
  error?: boolean;
  retry?: () => void;
  onOpen?: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { text } = useCrmText();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(7);
  const [without, setWithout] = useState(false);
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [letter, setLetter] = useState('');
  const first = (s: string) => s.trim().slice(0, 1).toLocaleUpperCase();
  const letters = [...new Set(options.map((o) => first(o.label)))].sort();
  const choices = options.filter(
    (o) =>
      (!letter || first(o.label) === letter) &&
      o.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const caption = t('listToolbar.filters') + ' · ' + label;
  const toggle = (next: boolean) => {
    if (next) {
      const s = unpack(value);
      setPicked(s.values);
      setAll(s.all);
      setWithout(s.without);
    }
    setLetter('');
    setOpen(next);
    onOpen?.(next);
    setQuery('');
    setLimit(7);
  };
  const apply = (v: string) =>
    setPicked((prev) =>
      prev.includes(v) ? prev.filter((x) => x !== v) : [...prev, v],
    );
  const confirm = () => {
    toggle(false);
    onChange(pack(picked, without, all));
  };
  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger
        className='ai-office-column-filter'
        data-active={value.length ? 'true' : undefined}
        aria-label={caption}
        title={caption}
      >
        {profileField==='continent'?<Earth className='size-3.5'/>:<FunnelIcon className='size-3.5' />}
        {value.length > 0 && (
          <b>
            {unpack(value).without ? '−' : ''}
            {unpack(value).values.length}
          </b>
        )}
      </PopoverTrigger>
      <PopoverContent align='start' className='desk-values'>
        <div className='flex items-center justify-between gap-2'>
          <strong>{label}</strong>
          {picked.length > 0 && (
            <Button
              variant='ghost'
              size='sm'
              onClick={() => {
                setPicked([]);
                setQuery('');
                setLetter('');
              }}
            >
              <X />
              {text('deskReset')}
            </Button>
          )}
        </div>
        <div className='desk-modes'>
          {(
            [
              [without, setWithout, 'deskOnly', 'deskWithout'],
              [all, setAll, 'deskOr', 'deskAnd'],
            ] as const
          ).map(([v, set, a, b]) => (
            <div key={a} role='group' aria-label={text(a) + ' / ' + text(b)}>
              {[a, b].map((k, i) => (
                <Button
                  key={k}
                  type='button'
                  size='sm'
                  variant={v === Boolean(i) ? 'default' : 'ghost'}
                  aria-pressed={v === Boolean(i)}
                  onClick={() => set(Boolean(i))}
                >
                  {text(k)}
                </Button>
              ))}
            </div>
          ))}
        </div>
        <div className='desk-value-search'>
          <Search size={15} />
          <Input
            type='search'
            aria-label={caption}
            value={query}
            placeholder={text('globalSearch.label')}
            onChange={(event) => {
              setQuery(event.target.value);
              setLimit(7);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && choices.length === 1) {
                event.preventDefault();
                apply(choices[0].value);
              }
            }}
          />
        </div>
        {initials && options.length > 30 && (
          <div className='desk-alphabet'>
            {letters.map((l) => (
              <Button
                variant='ghost'
                key={l}
                aria-pressed={letter === l}
                onClick={() => {
                  setLetter(letter === l ? '' : l);
                  setLimit(7);
                  setQuery('');
                }}
              >
                {l}
              </Button>
            ))}
          </div>
        )}
        {pending ? (
          <span role='status'>{text('loading')}</span>
        ) : error ? (
          <Button variant='outline' onClick={retry}>
            {text('globalSearch.retry')}
          </Button>
        ) : !choices.length ? (
          <span role='status'>{text('globalSearch.noResults')}</span>
        ) : (
          <div className='desk-value-options'>
            {choices.slice(0, limit).map((o) => (
              <Button
                key={o.value}
                aria-label={o.label + ' · ' + o.count}
                variant='ghost'
                aria-pressed={picked.includes(o.value)}
                onClick={() => apply(o.value)}
              >
                <span className='desk-check'>
                  {picked.includes(o.value) && <Check />}
                </span>
                <span
                  data-classification={profileField && ['stage','status','type','priority','source','followUp'].includes(profileField)?o.value:undefined}
                  className={
                    colored || /^(mail|phone)/.test(o.value)
                      ? 'act-tag'
                      : undefined
                  }
                  data-label-tone={
                    /^(mail|phone)/.test(o.value)
                      ? reachTone(o.value)
                      : colored && !['stage','status','type','priority','source','followUp'].includes(profileField??'')
                        ? labelTone(o.label)
                        : undefined
                  }
                >
                  {profileField&&['sector','industry','branch'].includes(profileField)?<ProfileMark field="sector" value={o.label}/>:profileField&&['region','level','continent'].includes(profileField)?<ProfileMark field={profileField} value={o.value}/>:o.label}
                </span>
                <b>{o.count}</b>
              </Button>
            ))}
            {choices.length > limit && (
              <Button
                variant='outline'
                size='sm'
                onClick={() => setLimit((n) => n + 25)}
              >
                {text('showMore')} · {choices.length - limit}
              </Button>
            )}
          </div>
        )}
        <div className='flex items-center justify-between gap-2'>
          <strong aria-live='polite'>
            {label} · {picked.length}
          </strong>
          <Button size='sm' onClick={confirm}>
            {text('confirm')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// A facet is scoped by all other conditions, never by the visible page.
// Only values returned by the permitted native list endpoint are offered.
export function RecordValueFilter({
  entity,
  params,
  field,
  getValues,
  label,
  value,
  onChange,
}: Props & {
  entity: Entity;
  params: URLSearchParams;
  field: string;
  getValues?: (id: string) => string[];
}) {
  const api = useCrmApi(),
    scope = useCrmScopeKey(),
    { text } = useCrmText();
  const [open, setOpen] = useState(false);
  const query = new URLSearchParams(params);
  query.delete('page');
  updateSet(query, field, []);
  query.set('pageSize', '100');
  query.delete('orderBy');if(getValues)query.set('selection','1');
  else if(['companies','contacts'].includes(entity)&&['name','industry','jobTitle','type','city','country','status'].includes(field))query.set('selection',field==='status'?'1':field);
  const result = useQuery({
    queryKey: [...scope, entity, 'column-values', field, query.toString()],
    enabled: open,
    staleTime: 15000,
    retry: 1,
    queryFn: async ({ signal }) => {
      const entries = new Map<string, readonly [string, string]>();
      let total = 1;
      for (let page = 1; entries.size < total; page++) {
        signal.throwIfAborted();
        const data = await api<ListData>(
          entity + '?' + query.toString() + '&page=' + page,
        );
        total = data.meta.total;
        const before = entries.size;
        for (const row of data.data) {
          if (getValues) {
            entries.set(row.id, [row.id, row.id]);
            continue;
          }
          const raw = toText(row[field] ?? '');
          const name =
            field === 'name' || field === 'jobTitle' || field === 'city'
              ? raw
              : field.endsWith('Id')
                ? data.meta.names?.[raw] || data.meta.titles?.[raw] || ''
                : text('options.' + raw, { defaultValue: raw });
          entries.set(row.id, [name ? raw : '', name]);
        }
        if (entries.size < total && before === entries.size)
          throw new Error('Incomplete value selection');
      }
      return countedValues(entries.values());
    },
  });
  return (
    <ValueFilter
      profileField={field} label={label}
      value={value}
      onChange={onChange}
      initials={field === 'name' || field === 'companyId'}
      colored={['stage', 'status', 'type', 'priority'].includes(field)}
      options={
        getValues
          ? countedValues(
              (result.data ?? []).flatMap((o) =>
                getValues(o.value)
                  .filter((k) => k !== 'mailSource')
                  .map(
                    (v) =>
                      [
                        v,
                        field === 'reach' || field === 'age'||v==='desk_unknown' ? text(v) : v,
                      ] as const,
                  ),
              ),
            )
          : (result.data ?? [])
      }
      onOpen={setOpen}
      pending={result.isPending}
      error={result.isError}
      retry={() => void result.refetch()}
    />
  );
}
