import {Button} from '#components/ui/button';
import type { ConnectionSummary } from '@nocobase/app-plugin-database-explorer/client';
import { useTranslation } from '@nocobase/i18n/client';
import { cn } from 'cn';
import { ChevronDown, Search, Table2, X } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import { Link } from 'react-router';
import { Badge } from '#components/ui/badge';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '#components/ui/input-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#components/ui/select';
import { LoadingLine, Recovery, StatusLine } from './feedback.js';
import { tableMatches, type TableListing } from './model.js';
import { describeFailure, type ReadState } from './read.js';

export interface TablesPanelProps {
  readonly className?: string;
  readonly connections: readonly ConnectionSummary[];
  readonly connection: string;
  /** Undefined when the URL names a connection that does not exist. */
  readonly summary: ConnectionSummary | undefined;
  readonly tables: ReadState<TableListing> & { readonly reload: () => void };
  /** Tables read so far while a long list loads. */
  readonly progress: number;
  readonly selected: string | null;
  readonly query: string;
  readonly onQuery: (value: string) => void;
  readonly onConnection: (name: string) => void;
  readonly tableLink: (name: string) => string;
}

/** Moves focus between the list's links with the arrow, Home and End keys. */
function moveFocus(list: HTMLElement | null, key: string, from?: Element) {
  const links = Array.from(list?.querySelectorAll<HTMLElement>('a') ?? []);
  if (!links.length) return false;
  const index = from ? links.indexOf(from as HTMLElement) : -1;
  const target =
    key === 'Home'
      ? 0
      : key === 'End'
        ? links.length - 1
        : key === 'ArrowDown'
          ? Math.min(index + 1, links.length - 1)
          : key === 'ArrowUp'
            ? Math.max(index - 1, 0)
            : undefined;
  if (target === undefined) return false;
  links[target].focus();
  return true;
}

export function TablesPanel({
  className,
  connections,
  connection,
  summary,
  tables,
  progress,
  selected,
  query,
  onQuery,
  onConnection,
  tableLink,
}: TablesPanelProps): ReactElement {
  const { t, i18n } = useTranslation();
  const [groupVisibility, setGroupVisibility] = useState<Readonly<Record<string, boolean>>>({});
  const listRef = useRef<HTMLUListElement>(null);
  const items = tables.status === 'ready' ? tables.data.items : [];
  const matched = items.filter((item) => tableMatches(query, item));
  const searching = Boolean(query.trim());
  // Display grouping only: group repeated technical name prefixes, without
  // guessing table ownership or changing the permission-filtered listing.
  type Entry = (typeof matched)[number];
  const prefixOf = (item: Entry): string => {
    const name = item.tableName || item.name;
    return name.match(/^([a-zA-Z0-9]+)[_-]/u)?.[1]?.toLowerCase()
      ?? name.match(/^([a-z]+)(?=[A-Z])/u)?.[1] ?? '';
  };
  const counts = new Map<string, number>();
  for (const item of matched) {
    const prefix = prefixOf(item);
    if (prefix) counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
  }
  const grouped = !searching && matched.length >= 24;
  const groups = new Map<string, Entry[]>();
  if (grouped) for (const item of matched) {
    const prefix = prefixOf(item);
    const key = prefix && (counts.get(prefix) ?? 0) >= 3 ? prefix : '@other';
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  type DisplayRow = { kind: 'group'; key: string; items: Entry[]; open: boolean } | { kind: 'table'; item: Entry };
  const displayRows: DisplayRow[] = grouped
    ? [...groups.entries()].sort(([a], [b]) => a === '@other' ? 1 : b === '@other' ? -1 : a.localeCompare(b)).flatMap<DisplayRow>(([key, items]) => {
        const open = groupVisibility[connection + ':' + key] ?? items.some((item) => item.name === selected);
        return [{ kind: 'group', key, items, open }, ...(open ? items.map((item): DisplayRow => ({ kind: 'table', item })) : [])];
      })
    : matched.map((item) => ({ kind: 'table', item }));
  const visible = displayRows.flatMap((row) => row.kind === 'table' ? [row.item] : []);
  const ready = tables.status === 'ready';

  // Bring the open table into view when the list first shows it, such as after a refresh or a shared link.
  // Only the list scrolls, so the page keeps its own position.
  useEffect(() => {
    const list = listRef.current;
    const item = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!ready || !list || !item || list.scrollHeight <= list.clientHeight)
      return;
    const top = item.offsetTop;
    if (
      top < list.scrollTop ||
      top + item.offsetHeight > list.scrollTop + list.clientHeight
    )
      list.scrollTop = top - (list.clientHeight - item.offsetHeight) / 2;
  }, [ready, selected]);

  const failure =
    tables.status === 'error' ? describeFailure(tables.error) : undefined;
  const partialFailure =
    ready && tables.data.error !== undefined
      ? describeFailure(tables.data.error)
      : undefined;

  return (
    <section
      aria-label={t('databaseExplorer.tables')}
      className={cn(
        'min-h-0 min-w-0 flex-col overflow-hidden lg:border-r',
        className,
      )}
    >
      <div className='flex shrink-0 flex-col gap-1.5 border-b px-3 py-2.5'>
        <label htmlFor='database-connection' className='text-sm font-medium'>
          {t('databaseExplorer.connection')}
        </label>
        <Select
          value={summary ? connection : null}
          onValueChange={(value) => {
            if (value && value !== connection) onConnection(value);
          }}
        >
          <SelectTrigger id='database-connection' className='w-full min-w-0'>
            <SelectValue>
              {(value: string | null) =>
                value ? (
                  <span className='truncate'>{value}</span>
                ) : (
                  <span className='text-muted-foreground'>
                    {t('databaseExplorer.chooseConnection')}
                  </span>
                )
              }
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {connections.map((item) => (
              <SelectItem key={item.name} value={item.name}>
                <span className='flex min-w-0 items-center gap-2'>
                  <span className='truncate'>{item.name}</span>
                  <span className='shrink-0 text-xs text-muted-foreground'>
                    {item.dialect}
                  </span>
                  {item.isDefault ? (
                    // ui-component-exception: a connection marker (default), not a status or other enumerated value
                    <Badge variant='secondary' data-size='sm'>
                      {t('databaseExplorer.defaultConnection')}
                    </Badge>
                  ) : null}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {summary ? (
          <p className='flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground'>
            <span className='wrap-anywhere'>
              {[
                summary.dialect,
                summary.databaseName,
                summary.schemaManagement &&
                  t(
                    `databaseExplorer.schemaManagement.${summary.schemaManagement}`,
                  ),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            {summary.isDefault ? (
              // ui-component-exception: a connection marker (default), not a status or other enumerated value
              <Badge variant='secondary' data-size='sm'>
                {t('databaseExplorer.defaultConnection')}
              </Badge>
            ) : null}
          </p>
        ) : null}
      </div>

      {!summary ? (
        <StatusLine notice='connectionNotFound' />
      ) : (
        <>
          <div className='flex shrink-0 flex-col gap-1.5 px-3 py-2'>
            <InputGroup>
              <InputGroupAddon>
                <Search aria-hidden='true' />
              </InputGroupAddon>
              <InputGroupInput
                id='database-explorer-table-search'
                type='search'
                aria-label={t('databaseExplorer.searchTables')}
                placeholder={t('databaseExplorer.searchTables')}
                value={query}
                onChange={(event) => onQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowDown') return;
                  const current = listRef.current?.querySelector<HTMLElement>(
                    '[aria-current="true"]',
                  );
                  if (current) current.focus();
                  else moveFocus(listRef.current, 'Home');
                  event.preventDefault();
                }}
              />
              {query ? (
                <InputGroupAddon align='inline-end'>
                  <InputGroupButton
                    size='icon-xs'
                    aria-label={t('databaseExplorer.clearSearch')}
                    title={t('databaseExplorer.clearSearch')}
                    onClick={() => {
                      onQuery('');
                      document
                        .getElementById('database-explorer-table-search')
                        ?.focus();
                    }}
                  >
                    <X />
                  </InputGroupButton>
                </InputGroupAddon>
              ) : null}
            </InputGroup>
            {ready ? (
              <p
                role='status'
                className='text-xs text-muted-foreground'
                aria-live='polite'
              >
                {searching
                  ? t('databaseExplorer.tablesMatched', {
                      count: matched.length,
                      total: items.length,
                    })
                  : t('databaseExplorer.tableCount', { count: items.length })}
              </p>
            ) : null}
            {ready && tables.data.truncated ? (
              <p className='text-xs text-muted-foreground'>
                {t('databaseExplorer.truncated', { count: items.length })}
              </p>
            ) : null}
            {partialFailure ? (
              <div
                role='alert'
                className='flex flex-col items-start gap-2 rounded-md border border-dashed p-3 text-xs'
              >
                <p>{t('databaseExplorer.partial', { count: items.length })}</p>
                <Recovery failure={partialFailure} onRetry={tables.reload} />
              </div>
            ) : null}
            {ready &&
            searching &&
            selected &&
            items.some((item) => item.name === selected) &&
            !matched.some((item) => item.name === selected) ? (
              <p className='text-xs text-muted-foreground wrap-anywhere'>
                {t('databaseExplorer.selectedHidden', { table: selected })}
              </p>
            ) : null}
          </div>

          {tables.status === 'loading' ? (
            <LoadingLine
              identity={connection}
              label={
                progress
                  ? t('databaseExplorer.loadingTables', { count: progress })
                  : undefined
              }
            />
          ) : failure ? (
            <div className='flex flex-col items-center gap-2 pb-4'>
              <StatusLine notice={failure} />
              <Recovery failure={failure} onRetry={tables.reload} />
            </div>
          ) : !items.length ? (
            <StatusLine notice='noTables' />
          ) : !matched.length ? (
            <StatusLine notice='noResults' />
          ) : (
            <ul
              ref={listRef}
              aria-label={t('databaseExplorer.tablesIn', { connection })}
              className='relative flex min-h-0 flex-1 flex-col gap-0.5 p-2 pt-0 lg:overflow-y-auto'
              onKeyDown={(event: KeyboardEvent<HTMLUListElement>) => {
                if (
                  document.activeElement?.matches('a[data-table]') &&
                  moveFocus(listRef.current, event.key, document.activeElement)
                )
                  event.preventDefault();
              }}
            >
              {displayRows.map((row) => {
                if (row.kind === 'group') return (
                  <li key={'group:' + row.key}>
                    <Button variant='ghost' data-office-action='' type='button' aria-expanded={row.open} onClick={() => setGroupVisibility((previous) => ({
                      ...previous, [connection + ':' + row.key]: !row.open,
                    }))} className='ai-office-explorer-group flex w-full items-center gap-1.5 rounded-md border border-border px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide focus-visible:outline-2 focus-visible:outline-ring'>
                      <ChevronDown aria-hidden className={'size-3.5 shrink-0 ' + (row.open ? '' : '-rotate-90')} />
                      <span className='min-w-0 flex-1 wrap-anywhere'>{row.key === '@other' ? (i18n.language?.startsWith('de') ? 'Weitere Tabellen' : 'Other tables') : row.key}</span>
                      <span className='tabular-nums text-muted-foreground'>{row.items.length}</span>
                    </Button>
                  </li>
                );
                const item = row.item;
                const current = item.name === selected;
                // The list is one Tab stop: the open table, or the first when it is not listed; arrows move within.
                const tabStop =
                  selected && visible.some((entry) => entry.name === selected)
                    ? current
                    : visible[0]?.name === item.name;
                const primary = item.title ?? item.name;
                const secondary = [
                  item.title ? item.name : undefined,
                  item.tableName !== item.name ? item.tableName : undefined,
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <li key={item.name}>
                    <Link
                      to={tableLink(item.name)}
                      data-table={item.name}
                      aria-current={current ? 'true' : undefined}
                      tabIndex={tabStop ? 0 : -1}
                      title={[primary, secondary].filter(Boolean).join('\n')}
                      className={cn(
                        'flex min-w-0 items-start gap-2 rounded-md border-b border-border/60 px-2 py-1.5 text-sm outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                        current &&
                          'bg-accent text-accent-foreground ring-1 ring-inset ring-primary/40 hover:bg-accent',
                      )}
                    >
                      <Table2
                        aria-hidden='true'
                        className='mt-0.5 size-4 shrink-0 text-muted-foreground'
                      />
                      <span className='flex min-w-0 flex-1 items-start gap-1.5'>
                        <span className='grid min-w-0 flex-1 gap-0.5'>
                          <span className={cn('wrap-anywhere leading-5', current ? 'font-semibold' : 'font-normal')}>
                            {primary}
                          </span>
                          {secondary && secondary !== primary ? (
                            <span className='wrap-anywhere text-xs leading-4 text-muted-foreground'>{secondary}</span>
                          ) : null}
                        </span>
                        {item.kind !== 'table' ? (
                          // ui-component-exception: labels a view or other object kind beside its name, not a status
                          <Badge variant='outline' className='shrink-0'>
                            {t(`databaseExplorer.kind.${item.kind}`, {
                              defaultValue: item.kind,
                            })}
                          </Badge>
                        ) : null}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
