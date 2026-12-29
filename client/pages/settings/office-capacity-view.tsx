import { useId } from 'react';

import { useCrmText } from '../../components/crm/api.js';
import { capacityText } from '../../locales/office-capacity.js';
import type { Capacity, Table } from './use-office-profile.js';

function CapacityCount({
  value,
  kind,
  copy,
}: {
  value: Capacity['tables'];
  kind: 'tables' | 'fields';
  copy: ReturnType<typeof capacityText>;
}) {
  return (
    <>
      <p>
        {copy.summary(
          kind,
          value.occupied + value.reserved,
          value.limit,
          value.free,
        )}
      </p>
      <p className='text-muted-foreground'>
        {copy.details(value.occupied, value.reserved)}
      </p>
      {value.notice !== 'none' && (
        <p className='font-medium'>{copy.label(value.notice)}</p>
      )}
    </>
  );
}

export function OfficeCapacityOverview({
  capacity,
  tables,
}: {
  capacity?: Capacity;
  tables: readonly Pick<Table, 'id' | 'name'>[];
}) {
  const { language } = useCrmText();
  const titleId = useId();
  if (!capacity) return null;
  const copy = capacityText(language);
  const fields = new Map(capacity.fields.map((row) => [row.id, row]));
  const measuredAt = new Date(capacity.measuredAt);
  return (
    <section
      aria-labelledby={titleId}
      className='min-w-0 space-y-3 rounded-lg border p-3 text-sm wrap-anywhere'
    >
      <h3 id={titleId} className='font-semibold'>
        {copy.label('title')}
      </h3>
      {Number.isFinite(measuredAt.getTime()) && (
        <p className='text-muted-foreground'>
          {copy.label('measured')}{' '}
          <time dateTime={capacity.measuredAt}>
            {new Intl.DateTimeFormat(language, {
              dateStyle: 'medium',
              timeStyle: 'short',
            }).format(measuredAt)}
          </time>
        </p>
      )}
      <div>
        <h4 className='font-medium'>{copy.label('tables')}</h4>
        <CapacityCount value={capacity.tables} kind='tables' copy={copy} />
      </div>
      {tables.map(({ id, name }) => {
        const row = fields.get(id);
        return (
          row && (
            <div key={id}>
              <h4 className='font-medium'>{name}</h4>
              <CapacityCount value={row} kind='fields' copy={copy} />
            </div>
          )
        );
      })}
    </section>
  );
}

export function OfficeCapacityExtension({
  capacity,
  tableId,
}: {
  capacity?: Capacity;
  tableId?: string;
}) {
  const { language } = useCrmText();
  const titleId = useId();
  const value = tableId
    ? capacity?.fields.find(({ id }) => id === tableId)
    : capacity?.tables;
  if (value?.notice !== 'critical') return null;
  const copy = capacityText(language);
  return (
    <section
      aria-labelledby={titleId}
      className='min-w-0 rounded-lg border p-3 text-sm wrap-anywhere'
    >
      <h4 id={titleId} className='font-semibold'>
        {copy.label('extension')}
      </h4>
      <CapacityCount
        value={value}
        kind={tableId ? 'fields' : 'tables'}
        copy={copy}
      />
    </section>
  );
}
