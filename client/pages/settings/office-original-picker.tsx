import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { officeBusinessRecordText } from '../../locales/office-business-records.js';
import { officeOriginalText } from '../../locales/office-original.js';
import { PageControls } from './office-record-pages.js';
import { officeOriginalSummary } from './office-original-summary.js';

export type OfficeOriginal = {
  kind: 'mail' | 'crm' | 'calendar' | 'document';
  context?: OfficeOriginalAnchor['context'];
  calendar?: OfficeOriginalAnchor['calendar'];
  mail?: NonNullable<OfficeOriginalAnchor['mail']> & {
    attachmentId?: string;
    excerpt?: string;
  };
  id: string;
  label: string;
  version: string;
  refs: string[];
  source: string;
  token: string;
};

export type OfficeOriginalAnchor = {
  projectId?: string;
  calendar?: { taskId: string; start: string };
  mail?: { accountId: string; messageId: string };
  context?: { entity: 'companies' | 'contacts'; id: string };
};

type OriginalCopy = ReturnType<typeof officeOriginalText>;

function originalLabel(original: OfficeOriginal, copy: OriginalCopy) {
  return original.label === original.id
    ? copy('untitledOriginal')
    : original.label;
}

function OriginalDisclosure({
  original,
  copy,
  children,
  choiceName,
}: {
  original: OfficeOriginal;
  copy: OriginalCopy;
  children?: ReactNode;
  choiceName?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <Disclosure
      className={
        choiceName
          ? 'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start'
          : 'grid min-w-0'
      }
      open={open}
      onOpenChange={setOpen}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      {children}
      <CollapsibleTrigger
        ref={trigger}
        render={<Button type='button' variant='ghost' />}
        aria-label={
          choiceName ? copy('details') + ' · ' + choiceName : undefined
        }
        className={
          choiceName
            ? 'group size-11 shrink-0'
            : 'group min-h-11 max-w-full justify-self-start whitespace-normal text-start'
        }
      >
        {!choiceName && copy('details')}
        <ChevronDown
          aria-hidden='true'
          className='shrink-0 group-aria-expanded:rotate-180'
        />
      </CollapsibleTrigger>
      <CollapsibleContent className='col-span-full grid min-w-0 gap-1 px-2 pb-2 text-sm wrap-anywhere'>
        <p>
          {copy('version')} <bdi>{original.version}</bdi>
        </p>
        <p>
          {copy('originalId')} <bdi>{original.id}</bdi>
        </p>
        {original.refs.length > 0 && (
          <div>
            <p>{copy('references')}</p>
            <ul className='list-inside list-disc'>
              {[...new Set(original.refs)].map((reference) => (
                <li key={reference}>
                  <bdi className='whitespace-pre-wrap'>{reference}</bdi>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CollapsibleContent>
    </Disclosure>
  );
}

export function OfficeOriginalDetails({
  original,
  language,
}: {
  original: OfficeOriginal;
  language: string;
}) {
  const copy = officeOriginalText(language);
  return (
    <div
      data-office-cluster='info'
      className='grid min-w-0 gap-1 wrap-anywhere'
    >
      <p className='font-medium'>{originalLabel(original, copy)}</p>
      <p className='text-sm text-muted-foreground'>
        {officeOriginalSummary(original, language, copy)}
      </p>
      <OriginalDisclosure
        key={original.token}
        original={original}
        copy={copy}
      />
    </div>
  );
}

const pageSize = 8;

function searchText(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{Mark}+/gu, '')
    .toLowerCase();
}

export function OfficeOriginalPicker({
  language,
  options,
  original,
  disabled,
  select,
  cancel,
  requiresOriginal = false,
}: {
  language: string;
  options: OfficeOriginal[];
  original?: OfficeOriginal;
  disabled: boolean;
  select: (original: OfficeOriginal) => void;
  cancel?: () => void;
  requiresOriginal?: boolean;
}) {
  const copy = officeOriginalText(language);
  const titleId = useId();
  const searchId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const focused = useRef<HTMLElement | null>(null);
  const ready = useRef(false);
  const [query, setQuery] = useState('');
  const selectedIndex = options.findIndex(
    (option) => option.token === original?.token,
  );
  const selectedPage = Math.max(0, Math.floor(selectedIndex / pageSize));
  const [requestedPage, setRequestedPage] = useState(selectedPage);
  const criteria = searchText(query).trim().split(/\s+/u).filter(Boolean);
  const rows = options.map((option) => ({
    option,
    label: originalLabel(option, copy),
    summary: officeOriginalSummary(option, language, copy),
  }));
  const similar = new Map<string, number>();
  const labels = new Map<string, number>();
  for (const { label, summary } of rows) {
    const key = JSON.stringify([label, summary]);
    labels.set(label, (labels.get(label) ?? 0) + 1);
    similar.set(key, (similar.get(key) ?? 0) + 1);
  }
  const occurrences = new Map<string, number>();
  const matches = rows.flatMap(({ option, label, summary }) => {
    const key = JSON.stringify([label, summary]);
    const total = similar.get(key) ?? 0;
    const occurrence = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key, occurrence);
    const description =
      total > 1
        ? summary +
          ' · ' +
          copy('sameName')
            .replace('{number}', String(occurrence))
            .replace('{count}', String(total))
        : summary;
    const text = searchText(label + ' ' + summary);
    return criteria.every((term) => text.includes(term))
      ? [{ option, label, description }]
      : [];
  });
  const last = Math.max(0, Math.ceil(matches.length / pageSize) - 1);
  const current = Math.min(requestedPage, last);
  const page = matches.slice(current * pageSize, (current + 1) * pageSize);

  const lookupFocus = () =>
    window.matchMedia?.('(pointer: coarse)').matches
      ? heading.current
      : (search.current ?? heading.current);
  useLayoutEffect(() => {
    if (!ready.current && disabled) return;
    if (ready.current) {
      const field = focused.current;
      if (
        !field ||
        field.isConnected ||
        document.activeElement !== document.body
      )
        return;
    }
    const target =
      !ready.current && selected.current ? selected.current : lookupFocus();
    ready.current = true;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  });

  function changePage(pageNumber: number) {
    setRequestedPage(pageNumber);
    const target = lookupFocus();
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
  function changeQuery(value: string) {
    setQuery(value);
    setRequestedPage(value.trim() ? 0 : selectedPage);
  }

  return (
    <section
      data-office-cluster='panel'
      aria-labelledby={titleId}
      className='grid min-w-0 gap-2'
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || !cancel) return;
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }}
      onFocus={(event) => {
        focused.current = event.target;
      }}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          focused.current = null;
      }}
    >
      <h4 id={titleId} ref={heading} tabIndex={-1} className='font-medium'>
        {copy('choose')}
      </h4>
      {(options.length > 1 || query) && (
        <div className='flex min-w-0 flex-wrap items-end gap-2'>
          <div className='grid min-w-0 flex-1 basis-36 gap-1'>
            <label htmlFor={searchId} className='text-sm'>
              {copy('filterOriginals')}
            </label>
            <Input
              id={searchId}
              ref={search}
              className='min-h-11'
              type='text'
              value={query}
              onChange={(event) => changeQuery(event.target.value)}
            />
          </div>
          {query && (
            <Button
              type='button'
              variant='ghost'
              className='min-h-11'
              onClick={() => {
                changeQuery('');
                search.current?.focus({ preventScroll: true });
              }}
            >
              {copy('clearFilter')}
            </Button>
          )}
        </div>
      )}
      {options.length === 0 && (
        <p role='status'>
          {copy(requiresOriginal ? 'noCurrentOriginal' : 'empty')}
        </p>
      )}
      {options.length > 0 && matches.length === 0 && (
        <p role='status' className='text-sm'>
          {copy('noFilteredOriginals')}
        </p>
      )}
      {criteria.length > 0 && matches.length > 0 && last === 0 && (
        <p role='status' className='text-sm text-muted-foreground'>
          {copy('filteredOriginals').replace(
            '{count}',
            new Intl.NumberFormat(language).format(matches.length),
          )}
        </p>
      )}
      {page.length > 0 && (
        <ul aria-labelledby={titleId} className='grid min-w-0 gap-1'>
          {page.map(({ option, label, description }, index) => {
            const active = option.token === original?.token;
            const labelId = titleId + '-' + index;
            const repeated = (labels.get(label) ?? 0) > 1;
            const choiceName = repeated ? label + ' · ' + description : label;
            return (
              <li
                key={option.token}
                data-office-item
                data-selected={active}
                className='min-w-0 rounded-lg'
              >
                <OriginalDisclosure
                  original={option}
                  copy={copy}
                  choiceName={choiceName}
                >
                  <Button
                    type='button'
                    variant='ghost'
                    ref={active ? selected : undefined}
                    className='h-auto min-h-11 min-w-0 justify-between whitespace-normal px-2 py-1 text-start'
                    aria-label={copy('select') + ' · ' + choiceName}
                    aria-describedby={repeated ? undefined : labelId}
                    aria-pressed={active}
                    disabled={disabled}
                    onClick={() => select(option)}
                  >
                    <span className='grid min-w-0 flex-1 gap-0.5 wrap-anywhere'>
                      <span>{label}</span>
                      <span
                        id={labelId}
                        className='text-xs font-normal text-muted-foreground'
                      >
                        {description}
                      </span>
                    </span>
                    {active ? (
                      <Check aria-hidden='true' />
                    ) : (
                      <ChevronRight aria-hidden='true' />
                    )}
                  </Button>
                </OriginalDisclosure>
              </li>
            );
          })}
        </ul>
      )}
      {last > 0 && (
        <PageControls
          compact
          current={current}
          last={last}
          size={pageSize}
          count={matches.length}
          text={officeBusinessRecordText(language)}
          onPage={changePage}
        />
      )}
    </section>
  );
}
