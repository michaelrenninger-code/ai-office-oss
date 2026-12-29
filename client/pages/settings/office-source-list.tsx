import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { ChevronDown } from 'lucide-react';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { Input } from '#components/ui/input';
import { recordLinkClass } from '#components/crm/record-link-style';
import { navigationDestination } from '../../routing/navigation-destination.js';
import { useRouteAccess, useRouteTree } from '../../routing/route-context.js';
import { officeBusinessRecordText } from '../../locales/office-business-records.js';
import { developmentText } from '../../locales/office-development.js';
import { PageControls } from './office-record-pages.js';

export type SourceView = {
  group: string;
  query: string;
  page: number;
  anchor?: string;
};
export function SourceList({
  group,
  title,
  rows,
  language,
  selection,
  select,
  remember,
}: {
  group: string;
  title: string;
  rows: { id: string; name: string; path?: string }[];
  language?: string;
  selection?: SourceView;
  select: (next?: SourceView) => void;
  remember?: (focus: string, id: string) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const routes = useRouteTree();
  const access = useRouteAccess();
  const text = officeBusinessRecordText(language);
  const copy = developmentText(language);
  const current = selection?.group === group ? selection : undefined;
  const query = current?.query ?? '';
  const term = query.trim().toLocaleLowerCase(language);
  const size = 6;
  const filtered = term
    ? rows.filter((row) => row.name.toLocaleLowerCase(language).includes(term))
    : rows;
  const last = Math.max(0, Math.ceil(filtered.length / size) - 1);
  const index = current?.anchor
    ? filtered.findIndex((row) => row.id === current.anchor)
    : -1;
  const page =
    index >= 0 ? Math.floor(index / size) : Math.min(current?.page ?? 0, last);
  const list = (items: typeof rows) => (
    <ul
      className={
        current && remember
          ? 'grid min-w-0 gap-x-4 sm:grid-cols-2 lg:grid-cols-3'
          : 'min-w-0 divide-y'
      }
    >
      {items.map(({ id, name, path }) => {
        const to = path && navigationDestination(path, routes, access);
        const focus = JSON.stringify([group, id]);
        return (
          <li key={id} className='min-w-0 wrap-anywhere'>
            {to ? (
              <Link
                className={
                  recordLinkClass +
                  ' w-full px-1 hover:bg-accent focus-visible:bg-accent'
                }
                data-control-return={focus}
                to={to}
                onClick={() => remember?.(focus, id)}
              >
                {name}
              </Link>
            ) : (
              <span className='block py-1'>{name}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
  if (!rows.length) return null;
  if (rows.length <= 2)
    return (
      <dl>
        <dt className='font-medium text-muted-foreground'>{title}</dt>
        <dd>{list(rows)}</dd>
      </dl>
    );
  return (
    <div
      className={
        current
          ? 'col-span-full min-w-0 rounded-lg border bg-background'
          : 'min-w-0 rounded-lg border bg-background'
      }
    >
      <Disclosure
        open={!!current}
        onOpenChange={(open) =>
          select(open ? { group, query: '', page: 0 } : undefined)
        }
        onKeyDown={(e) => {
          if (current && e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            select();
            trigger.current?.focus();
          }
        }}
      >
        <CollapsibleTrigger
          ref={trigger}
          className='group flex min-h-(--office-touch-target) w-full items-center gap-2 rounded-lg px-3 text-start font-medium transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none'
        >
          <span className='min-w-0 wrap-anywhere'>{title}</span>
          <span className='ms-auto shrink-0 whitespace-nowrap text-muted-foreground tabular-nums'>
            {rows.length}
          </span>
          <ChevronDown
            aria-hidden
            className='size-4 shrink-0 group-aria-expanded:rotate-180'
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className='space-y-2 px-3 pb-3'>
            {rows.length > size && (
              <Input
                type='search'
                className='min-h-(--office-touch-target)'
                aria-label={title + ' · ' + text('chooseRecord')}
                placeholder={text('chooseRecord')}
                value={query}
                onChange={(e) =>
                  select({ group, query: e.target.value, page: 0 })
                }
              />
            )}
            {filtered.length ? (
              list(filtered.slice(page * size, (page + 1) * size))
            ) : (
              <p role='status'>{copy('none')}</p>
            )}
            {last > 0 && (
              <PageControls
                current={page}
                last={last}
                size={size}
                count={filtered.length}
                text={text}
                onPage={(page) => select({ group, query, page })}
              />
            )}
          </div>
        </CollapsibleContent>
      </Disclosure>
    </div>
  );
}

// Read-only comparisons do not navigate away from an unsaved draft.
export function ReviewValues({
  title,
  values,
  language,
}: {
  title: string;
  values: string[];
  language?: string;
}) {
  const [selection, setSelection] = useState<SourceView>();
  return (
    <SourceList
      data-office-cluster='panel'
      group={title}
      title={title}
      rows={values.map((name, index) => ({ id: String(index), name }))}
      language={language}
      selection={selection}
      select={setSelection}
    />
  );
}
