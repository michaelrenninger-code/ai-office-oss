import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  useCrmText,
  useCrmApi,
  useCrmScopeKey,
  type Entity,
  type ListData,
  type CrmRecord,
} from './api.js';
import { InsightMenu } from './insight-menu.js';
import { Loading, ReadFailure } from './common.js';
import {
  workCounts,
} from '../../../server/providers/crm/work-insights.js';
export function WorkInsights({
  entity,
  params,
  rows,
  focus,
  onFocusChange,
  readable,
}: {
  entity: Entity;
  params: URLSearchParams;
  rows?: Record<string, unknown>[];
  focus: string;
  onFocusChange: (value: string) => void;
  readable: (key: string) => boolean;
}) {
  const { text } = useCrmText();
  const [open, setOpen] = useState(false);
  const api = useCrmApi(),
    scope = useCrmScopeKey();
  const selection = new URLSearchParams(params);
  selection.delete('page');
  selection.set('pageSize', '100');
  const query = useQuery({
    queryKey: [...scope, entity, 'work-insights', selection.toString()],
    enabled: open && !rows && !focus,
    retry: 1,
    queryFn: async ({ signal }) => {
      const result = new Map<string, CrmRecord>();
      let total = 0;
      for (let page = 1; page === 1 || result.size < total; page++) {
        signal.throwIfAborted();
        const data = await api<ListData>(
          entity + '?' + selection.toString() + '&page=' + page,
        );
        const before = result.size;
        if (page === 1) total = data.meta.total;
        for (const row of data.data) result.set(row.id, row);
        if (
          total !== data.meta.total ||
          result.size > total ||
          (total && before === result.size)
        )
          throw new Error('Selection changed');
      }
      return [...result.values()];
    },
  });
  const items = rows ?? query.data ?? [];
  const counts = workCounts(entity, items, readable);
  const feedback = rows ? undefined : query.isError ? (
    <ReadFailure query={query} />
  ) : query.isFetching || !query.data ? (
    <Loading />
  ) : undefined;
  if (rows && !items.length && !focus) return null;
  return (
    <InsightMenu
      total={items.length}
      focus={focus}
      onFocusChange={onFocusChange}
      unit={text((items.length === 1 ? 'entity.' : 'entities.') + entity)}
      reasons={feedback ? [] : [...counts.keys()]}
      counts={counts}
      onOpen={setOpen}
      feedback={feedback}
      note={
        !feedback && !items.length
          ? text('workEmpty')
          : entity === 'tasks' && items.length
            ? text('workNote')
            : undefined
      }
    />
  );
}
