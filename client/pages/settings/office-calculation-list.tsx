import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useCrmText } from '#components/crm/api';
import { recordLinkClass } from '#components/crm/record-link-style';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { officeBusinessRecordText } from '../../locales/office-business-records.js';
import { officeCalculationListText } from '../../locales/office-calculation-list.js';
import { calculationText } from '../../locales/office-calculation.js';
import { navigationDestination } from '../../routing/navigation-destination.js';
import { useRouteAccess, useRouteTree } from '../../routing/route-context.js';
import type { Version } from './office-draft.js';
import { PageControls } from './office-record-pages.js';

const pageSize = 9;

function searchable(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{Mark}+/gu, '')
    .toLowerCase()
    .replaceAll('ß', 'ss');
}

export function CalculationList({
  versions,
  language,
  select,
}: {
  versions: Version[];
  language: string;
  select: (v: Version, trigger: HTMLButtonElement) => void;
}) {
  const text = calculationText(language);
  const copy = officeCalculationListText(language);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);
  const focused = useRef<HTMLElement | null>(null);
  const id = useId();
  const headingId = useId();
  const searchId = useId();
  const terms = searchable(query).trim().split(/\s+/u).filter(Boolean);
  const filtered = versions.filter(({ definition }) => {
    const text = searchable(definition.name + ' ' + definition.profileName);
    return terms.every((term) => text.includes(term));
  });
  const last = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const current = Math.min(page, last);
  const count = new Intl.NumberFormat(language);
  const displayCount = count.format(versions.length);
  const descriptions = new Map<string, number>();
  for (const { definition } of versions) {
    const key = JSON.stringify([definition.name, definition.profileName]);
    descriptions.set(key, (descriptions.get(key) ?? 0) + 1);
  }

  useLayoutEffect(() => {
    if (!open) return;
    (search.current ?? results.current)?.focus();
  }, [open]);

  useLayoutEffect(() => {
    if (
      open &&
      focused.current &&
      !focused.current.isConnected &&
      document.activeElement === document.body
    ) {
      (search.current ?? results.current ?? trigger.current)?.focus({
        preventScroll: true,
      });
    }
  });

  function clearSearch() {
    setQuery('');
    setPage(0);
    search.current?.focus({ preventScroll: true });
  }
  function changePage(next: number) {
    setPage(next);
    results.current?.focus();
  }
  return (
    <section
      className='my-3 min-w-0 rounded-lg border bg-card'
      aria-labelledby={headingId}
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
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || !open) return;
        event.stopPropagation();
        event.preventDefault();
        if (query) clearSearch();
        else {
          setOpen(false);
          trigger.current?.focus({ preventScroll: true });
        }
      }}
    >
      <h2 id={headingId} className='min-w-0'>
        <Button
          type='button'
          variant='ghost'
          className='h-auto min-h-11 w-full justify-between px-3 text-start whitespace-normal'
          ref={trigger}
          aria-label={text('title') + ' · ' + displayCount}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          <span className='min-w-0 font-semibold wrap-anywhere'>
            {text('title')}
          </span>
          <span className='ml-auto shrink-0 text-xs tabular-nums text-muted-foreground'>
            {displayCount}
          </span>
          <ChevronDown
            aria-hidden='true'
            className={open ? 'rotate-180' : ''}
          />
        </Button>
      </h2>
      <div hidden={!open} id={id} className='px-3 pb-3'>
        <div className='grid min-w-0 gap-2'>
          {(versions.length > 1 || query) && (
            <div className='flex min-w-0 flex-wrap items-end gap-2'>
              <div className='grid min-w-0 flex-1 basis-44 gap-1'>
                <label htmlFor={searchId} className='text-sm'>
                  {text('search')}
                </label>
                <Input
                  id={searchId}
                  type='search'
                  ref={search}
                  className='min-h-11 [&::-webkit-search-cancel-button]:hidden'
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setPage(0);
                  }}
                />
              </div>
              {query && (
                <Button
                  type='button'
                  variant='ghost'
                  className='min-h-11'
                  onClick={clearSearch}
                >
                  {text('reset')}
                </Button>
              )}
            </div>
          )}
          {!filtered.length && (
            <p role='status' className='text-sm'>
              {text('empty')}
            </p>
          )}
          {terms.length > 0 && filtered.length > 0 && last === 0 && (
            <p role='status' className='text-sm text-muted-foreground'>
              {copy('matches')
                .replace('{matches}', count.format(filtered.length))
                .replace('{all}', displayCount)}
            </p>
          )}
          {filtered.length > 0 && (
            <ul
              aria-label={text('title')}
              ref={results}
              tabIndex={-1}
              className='grid min-w-0 gap-1 rounded-lg focus-visible:outline-2 focus-visible:outline-ring md:grid-cols-2'
            >
              {filtered
                .slice(current * pageSize, (current + 1) * pageSize)
                .map((v) => {
                  const { name, profileName } = v.definition;
                  const duplicate =
                    (descriptions.get(JSON.stringify([name, profileName])) ??
                      0) > 1;
                  return (
                    <li key={v.flowId} className='min-w-0 rounded-lg border'>
                      <Button
                        type='button'
                        variant='ghost'
                        className='h-auto min-h-11 w-full min-w-0 justify-between px-2 py-1 text-start whitespace-normal'
                        aria-label={
                          name + ' ' + profileName + ' · V' + v.revision
                        }
                        data-calculate={v.flowId}
                        onClick={(event) => select(v, event.currentTarget)}
                      >
                        <span className='grid min-w-0 gap-0.5 wrap-anywhere'>
                          <bdi>{name}</bdi>
                          <span className='text-xs font-normal text-muted-foreground'>
                            <bdi>{profileName}</bdi>
                            {duplicate &&
                              ' · ' +
                                copy('revision').replace(
                                  '{revision}',
                                  count.format(v.revision),
                                )}
                          </span>
                        </span>
                        <ChevronRight
                          className='text-muted-foreground'
                          aria-hidden='true'
                        />
                      </Button>
                    </li>
                  );
                })}
            </ul>
          )}
          {last > 0 && (
            <PageControls
              current={current}
              last={last}
              size={pageSize}
              count={filtered.length}
              onPage={changePage}
              text={officeBusinessRecordText(language)}
              compact
            />
          )}
        </div>
      </div>
    </section>
  );
}

export function CalculationSetup() {
  const { language } = useCrmText();
  const text = calculationText(language);
  const to = navigationDestination(
    '/ablaeufe',
    useRouteTree(),
    useRouteAccess(),
  );
  if (!to) return null;
  return (
    <section className='my-3 min-w-0 space-y-1 rounded-lg border bg-card p-3'>
      <h2 className='text-sm font-semibold'>{text('title')}</h2>
      <p className='text-sm text-muted-foreground'>{text('setupHint')}</p>
      <Link to={to} className={recordLinkClass}>
        {text('setup')}
        <ChevronRight className='size-4' />
      </Link>
    </section>
  );
}
