import {ProfileMenu} from './profile-mark.js';
import { InsightMenu } from './insight-menu.js';
import { facetValues } from '../../../server/providers/crm/reach.js';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { HistoryFeed } from '../../pages/crm-detail.js';
import { Button } from '../ui/button.js';
import { Link } from 'react-router';
import { Building2, Users, Globe, Phone, Mail, History } from 'lucide-react';
import type { Directory } from '../../../server/providers/crm/next-directory.js';
import {
  fieldLabelKey,
  useCrmText,
  useCrmQuery,
  type Detail,
  useCrmApi,
  useCrmScopeKey,
  localDate,
  type ListData,
  type CrmRecord,
  type Entity,
} from './api.js';
import { Loading, ReadFailure } from './common.js';
import { recordTitle } from './lookups.js';
import { AcquisitionChronology } from '../../pages/settings/acquisition-timeline.js';

type Drill = { onSegment?:(key:string,value:string)=>void;focus?: string; onFocusChange?: (value: string) => void };
const reasons = [
  'focusReply',
  'focusFailure',
  'focusFirst',
  'focusReview',
  'focusRecent',
  'focusContact',
  'focusDetails',
  'focusHold',
  'focusFormer',
];
function SelectionInsights({
  onSegment,focus,
  onFocusChange,
  directory,
  entity,
  ids,
}: Drill & { directory: Directory; entity: Entity; ids: string[] }) {
  const { text } = useCrmText();
  const [open, setOpen] = useState(false);
  const counts = new Map<string, number>();
  if (open)
    for (const id of ids) {
      const key = facetValues(directory, entity, id, 'insight')[0];
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  return (
    <div className='desk-insight-slot'>
      <dt>
        <InsightMenu
          focus={focus}
          onFocusChange={onFocusChange}
          total={ids.length}
          unit={text((ids.length === 1 ? 'entity.' : 'entities.') + entity)}
          reasons={reasons}
          counts={counts}
          note={text('focusNote')}
          onOpen={setOpen}
        />
        {onSegment&&ids.length>0&&<ProfileMenu entity={entity} directory={directory} ids={ids} choose={onSegment}/>}
      </dt>
    </div>
  );
}

// No address or name matching. Scope the directory and the timeline by native IDs.
export function DirectoryStrip({
  onSegment,focus,
  onFocusChange,
  onFirms,
  onPeople,
  entity,
  directory,
  rows,
  total,
  scoped,
}: Drill & {
  entity: Entity;
  directory?: Directory;
  onFirms?: () => void;
  onPeople?: () => void;
  rows: { id: string; status?: unknown }[];
  total: number;
  scoped: boolean;
}) {
  const { text } = useCrmText();
  const firms = entity === 'companies';
  const ids = new Set(rows.map((r) => r.id));
  const companies = Object.entries(directory?.companies ?? {}).filter(
    ([id]) => !scoped || ids.has(id),
  );
  const people = Object.entries(directory?.contacts ?? {})
    .filter(
      ([id, c]) =>
        (!firms || !c.historical) &&
        (!scoped || ids.has(firms ? c.companyId : id)),
    )
    .map(([, c]) => c);
  const items: [string, number, typeof Users][] = [
    [text('entities.' + entity), total, firms ? Building2 : Users],
  ];
  if (entity === 'leads') {
    const groups = new Map<string, number>();
    for (const row of rows)
      if (typeof row.status === 'string' && row.status)
        groups.set(row.status, (groups.get(row.status) ?? 0) + 1);

    for (const [status, count] of groups)
      items.push([
        text('options.' + status, { defaultValue: status }),
        count,
        History,
      ]);
  }
  if (directory) {
    if (firms) {
      items.push(
        [
          text(fieldLabelKey('companies', 'website', text)),
          companies.filter(([, c]) => c.website).length,
          Globe,
        ],
        [text('entities.contacts'), people.length, Users],
      );
    } else {
      items.push([
        text('entities.companies'),
        new Set(
          people
            .filter((c) => !c.historical)
            .map((c) => c.companyId)
            .filter(Boolean),
        ).size,
        Building2,
      ]);
    }
    items.push(
      [text(fieldLabelKey('contacts', 'phone', text)), people.filter((c) => c.phone).length, Phone],
      [
        text(fieldLabelKey('contacts', 'email', text)),
        people.filter((c) => c.original || c.candidate || c.email || c.proof)
          .length,
        Mail,
      ],
    );
  }
  if (items.length === 1) return null;
  const drillIds =
    directory && onFocusChange
      ? Object.keys(firms ? directory.companies : directory.contacts).filter(
          (id) => !scoped || ids.has(id),
        )
      : [];
  return (
    <dl className='desk-stats'>
      {items.map(([label, count, Icon]) => (
        <div key={label}>
          <dt>
            <Icon aria-hidden size={15} />
            {(Icon === Building2 && onFirms) || (Icon === Users && onPeople) ? (
              <Button
                variant='ghost'
                onClick={Icon === Building2 ? onFirms : onPeople}
              >
                {label}
              </Button>
            ) : (
              label
            )}
          </dt>
          <dd>{count}</dd>
        </div>
      ))}
      {directory && onFocusChange && (focus || drillIds.length > 0) && (
        <SelectionInsights
          entity={entity}
          directory={directory}
          onSegment={onSegment} ids={drillIds}
          focus={focus}
          onFocusChange={onFocusChange}
        />
      )}
    </dl>
  );
}

export function DirectoryHistory({
  entity,
  rows,
  total,
  params,
  titles,
  zone,
  demometal,
  scoped,
}: {
  entity: Entity;
  rows: CrmRecord[];
  total: number;
  params: URLSearchParams;
  titles: Record<string, string>;
  zone: string;
  demometal: boolean;
  scoped: boolean;
}) {
  const { text, language } = useCrmText();
  const [open, setOpen] = useState<string>();
  const detail = useCrmQuery<Detail>(
    entity + '/' + (open ?? ''),
    Boolean(open),
  );
  const source = demometal && entity !== 'leads';
  const collect = source && scoped && total > rows.length;
  const matches = useSelection(entity, params, total, collect);
  if (collect && matches.isError) return <ReadFailure query={matches} />;
  if (collect && !matches.data) return <Loading />;
  if (source)
    return (
      <AcquisitionChronology
        mandate='demometal'
        selection={
          scoped
            ? {
                entity,
                ids: new Set(
                  (collect ? (matches.data ?? []) : rows).map((r) => r.id),
                ),
              }
            : undefined
        }
      />
    );
  return (
    <ol className='desk-chronology'>
      {[...rows]
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
        .map((row) => (
          <li key={row.id}>
            <div className='desk-row'>
              <Link
                to={'/' + entity + '/' + row.id + '/history'}
                className='desk-change'
              >
                <History size={16} />
                <strong>{recordTitle(entity, row, titles)}</strong>
                <time dateTime={row.updatedAt}>
                  {text(fieldLabelKey(entity, 'updatedAt', text))} ·{' '}
                  {localDate(row.updatedAt, language, zone)}
                </time>
              </Link>
              <Button
                type='button'
                variant='outline'
                aria-expanded={open === row.id}
                onClick={() => setOpen(open === row.id ? undefined : row.id)}
              >
                {text('historyTab')}
              </Button>
            </div>
            {open === row.id &&
              (detail.isError ? (
                <ReadFailure query={detail} />
              ) : detail.isPending || !detail.data ? (
                <Loading />
              ) : (
                <HistoryFeed
                  entity={entity}
                  id={row.id}
                  record={detail.data.record}
                  initial={{
                    data: detail.data.history,
                    total:
                      detail.data.historyTotal ?? detail.data.history.length,
                  }}
                  names={detail.data.names}
                  statusKey='status'
                />
              ))}
          </li>
        ))}
    </ol>
  );
}

// Read the same authorized list query as the table. The membership cache is
// independent of the current page and never shared across users or filters.
function useSelection(
  entity: Entity,
  params: URLSearchParams,
  total: number,
  enabled: boolean,
) {
  const api = useCrmApi();
  const key = useCrmScopeKey();
  const selection = new URLSearchParams(params);
  selection.delete('page');
  selection.set('pageSize', '100');
  if(entity==='companies'||entity==='contacts'){selection.set('selection','1');selection.delete('orderBy')}
  return useQuery({
    queryKey: [
      ...key,
      entity,
      'directory-members',
      selection.toString(),
      total,
    ],
    enabled,
    staleTime: 15000,
    retry: 1,
    queryFn: async ({ signal }) => {
      const matches = new Map<string, { id: string; status?: unknown }>();
      for (let page = 1; matches.size < total; page++) {
        signal.throwIfAborted();
        const result = await api<ListData>(
          entity + '?' + selection.toString() + '&page=' + page,
        );
        const before = matches.size;
        for (const row of result.data)
          matches.set(row.id, { id: row.id, status: row.status });
        if (
          result.meta.total !== total ||
          matches.size === before ||
          matches.size > total
        )
          throw new Error('Inconsistent directory pagination');
      }
      return [...matches.values()];
    },
  });
}

export function DirectoryTotals({
  onSegment,focus,
  onFocusChange,
  entity,
  directory,
  rows,
  total,
  params,
  scoped,
}: Drill & {
  entity: Entity;
  directory?: Directory;
  rows: CrmRecord[];
  total: number;
  params: URLSearchParams;
  scoped: boolean;
}) {
  const count =
    directory && entity !== 'leads'
      ? Object.keys(
          entity === 'companies' ? directory.companies : directory.contacts,
        ).length
      : undefined;
  const restrict = scoped || count !== total;
  const collect = restrict && total > rows.length;
  const matches = useSelection(entity, params, total, collect);
  if (collect && matches.isError) return <ReadFailure query={matches} />;
  if (collect && !matches.data)
    return (
      <div aria-busy='true' className='desk-totals-loading'>
        <Loading />
      </div>
    );
  return (
    <DirectoryStrip
      focus={focus}
      onFocusChange={onFocusChange}
      entity={entity}
      directory={directory}
      onSegment={onSegment} rows={collect ? (matches.data ?? []) : rows}
      total={total}
      scoped={restrict}
    />
  );
}
