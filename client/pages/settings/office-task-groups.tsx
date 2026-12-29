import { useRef, useState, type ReactNode } from 'react';
import { Search, X, LayoutGrid } from 'lucide-react';
import { keys, tasks, type TaskKey } from './office-task-types.js';
import { Button } from '#components/ui/button';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Input } from '#components/ui/input';
import { useOfficeDialogText } from './office-b-editor.js';
export type TaskRow = {
  active: boolean;
  template?: boolean;
  module?: string;
  activeModule?: string;
  archived?: boolean;
  id: string;
  task: TaskKey;
  area: string;
  words: string;
  render: (icon: ReactNode) => ReactNode;
};
export function TaskGroups({
  items,
  create,
  searchLabel,
  empty,
}: {
  items: TaskRow[];
  create: ReactNode;
  searchLabel: string;
  empty: string;
}) {
  const officeText = useOfficeDialogText();
  const [status, setStatus] = useState<
    'all' | 'active' | 'inactive' | 'template' | 'archived'
  >('all');
  const [moduleFilter, setModuleFilter] = useState('');
  const [query, setQuery] = useState('');
  const [task, setTask] = useState<TaskKey | ''>('');
  const [area, setArea] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const allStatuses = useRef<HTMLButtonElement>(null);
  const areas = [...new Set(items.map((x) => x.area).filter(Boolean))];
  const scope = areas.includes(area) ? area : '';
  const modules = [
    ...new Set(
      items
        .flatMap((x) => [x.module, x.activeModule])
        .filter((m): m is string => !!m),
    ),
  ].sort((a, b) => a.localeCompare(b));
  const moduleScope = modules.includes(moduleFilter) ? moduleFilter : '';
  const searched = items.filter(
    (x) =>
      (!moduleScope ||
        x.module === moduleScope ||
        x.activeModule === moduleScope) &&
      (!scope || x.area === scope) &&
      query
        .trim()
        .toLocaleLowerCase()
        .split(/\s+/u)
        .every((w) =>
          [
            x.words,
            x.module,
            x.activeModule,
            x.area,
            officeText(tasks[x.task][1], tasks[x.task][2]),
          ]
            .join(' ')
            .toLocaleLowerCase()
            .includes(w),
        ),
  );
  // Keep the user's own work near the top, with the same order in the navigation.
  const own = new Set(
    items
      .filter((row) => !row.id.startsWith('template:'))
      .map((row) => row.task),
  );
  const all = keys
    .filter((k) => items.some((x) => x.task === k))
    .sort((a, b) => Number(own.has(b)) - Number(own.has(a)));
  const current = all.includes(task as TaskKey) ? task : '';
  const category = (row: TaskRow) =>
    row.id.startsWith('template:')
      ? 'template'
      : row.active
        ? 'active'
        : row.archived
          ? 'archived'
          : 'inactive';
  // Template membership and activation are independent. Count each ID once per tab.
  const belongs = (row: TaskRow, key: typeof status) =>
    key === 'all' ||
    (key === 'template' && row.template && !row.archived) ||
    category(row) === key;
  const matches = (row: TaskRow, key: typeof status) =>
    key === 'all' ||
    (belongs(row, key) &&
      (!moduleScope ||
        (key === 'active' ? (row.activeModule ?? row.module) : row.module) === moduleScope));
  const matchesStatus = (row: TaskRow) => matches(row, status);
  const scopeRows = searched.filter((x) => !current || x.task === current);
  const byStatus = searched.filter(matchesStatus);
  const rows = scopeRows.filter(matchesStatus);
  const count = (key: ReturnType<typeof category>) =>
    scopeRows.filter((row) => matches(row, key)).length;
  const activeCount = count('active');
  const statuses = [
    ['all', officeText('Alle', 'All'), scopeRows.length],
    ['active', officeText('Im Test aktiv', 'Active in test'), activeCount],
    ['inactive', officeText('Inaktiv', 'Inactive'), count('inactive')],
    ['template', officeText('Vorlagen', 'Templates'), count('template')],
    ['archived', officeText('Archiv', 'Archive'), count('archived')],
  ] as const;
  const options = [
    '' as const,
    ...all.filter((k) => k === current || searched.some((x) => x.task === k)),
  ].map((k) => ({
    key: k,
    label: k
      ? officeText(tasks[k][1], tasks[k][2])
      : officeText('Alle Aufgaben', 'All tasks'),
    Icon: k ? tasks[k][0] : LayoutGrid,
    count: k ? byStatus.filter((r) => r.task === k).length : byStatus.length,
  }));
  const reset = () => {
    setStatus('all');
    setModuleFilter('');
    setArea('');
    setTask('');
    setQuery('');
    (items.length > 1 ? search.current : allStatuses.current)?.focus();
  };
  return (
    <>
      <div
        className='task-tabs library-status office-task-settings-status'
        role='group'
        aria-label={officeText('Statusfilter', 'Status filter')}
      >
        {statuses
          .filter(
            ([key]) =>
              !['template', 'archived'].includes(key) ||
              status === key || items.some((row) => belongs(row, key)),
          )
          .map(([id, label, count]) => (
            <Button
              key={id}
              ref={id === 'all' ? allStatuses : undefined}
              variant='ghost'
              aria-pressed={status === id}
              onClick={() => setStatus(id)}
            >
              {label}
              <small>{count}</small>
            </Button>
          ))}
        {create}
      </div>
      <div className='task-layout office-task-settings-layout'>
        {all.length > 1 && (
          <nav
            aria-label={officeText('Aufgabenart', 'Task type')}
            className='task-nav'
          >
            {options.map(({ key, Icon, label, count }) => (
              <Button
                variant='ghost'
                key={key}
                aria-pressed={current === key}
                onClick={() => setTask(key)}
              >
                <Icon />
                <span>{label}</span>
                <small>{count}</small>
              </Button>
            ))}
          </nav>
        )}
        <div className='task-results'>
          {(items.length > 1 || query || scope) && (
            <div className='task-filters'>
              <label className='task-search'>
                <Search aria-hidden='true' />
                <Input
                  ref={search}
                  value={query}
                  aria-label={searchLabel}
                  placeholder={officeText('Suchen …', 'Search…')}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              {all.length > 1 && (
                <OfficeSelect
                  options={options.slice(1).map((o) => ({
                    id: o.key,
                    name: o.label + ' · ' + o.count,
                  }))}
                  placeholder={options[0].label + ' · ' + options[0].count}
                  className='task-mobile'
                  hideLabel
                  label={officeText('Aufgabenart', 'Task type')}
                  value={current}
                  onChange={(next) => setTask(next as TaskKey | '')}
                />
              )}
              {modules.length > 1 && (
                <OfficeSelect
                  options={modules.map((id) => ({ id, name: id }))}
                  placeholder={officeText('Alle Module', 'All modules')}
                  hideLabel
                  label={officeText('Modul', 'Module')}
                  value={moduleScope}
                  onChange={(next) => {
                    setModuleFilter(next);
                    setTask('');
                  }}
                />
              )}
              {areas.length > 1 && (
                <OfficeSelect
                  options={areas.map((id) => ({ id, name: id }))}
                  placeholder={officeText('Alle Bereiche', 'All areas')}
                  hideLabel
                  label={officeText('Anwendungsbereich', 'Business area')}
                  value={scope}
                  onChange={(next) => {
                    setArea(next);
                    setTask('');
                  }}
                />
              )}
              {!!(
                query ||
                moduleScope ||
                scope ||
                current ||
                status !== 'all'
              ) && (
                <Button
                  variant='ghost'
                  size='icon'
                  aria-label={officeText(
                    'Filter zurücksetzen',
                    'Clear filters',
                  )}
                  onClick={reset}
                >
                  <X />
                </Button>
              )}
            </div>
          )}
          {!rows.length && (
            <p role='status' className='py-5 text-sm text-muted-foreground'>
              {empty}
            </p>
          )}
          {all.map((k) => {
            const list = rows.filter((x) => x.task === k);
            if (!list.length) return null;
            const [Icon, de, en] = tasks[k];
            return (
              <section
                key={k}
                className='task-group'
                aria-label={officeText(de, en)}
              >
                <h2>{officeText(de, en)}</h2>
                <div className='task-stack'>
                  {list.map((row) => (
                    <article key={row.id} data-topic={k}>
                      {row.render(
                        <span className='task-icon'>
                          <Icon aria-hidden='true' />
                        </span>,
                      )}
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </>
  );
}
