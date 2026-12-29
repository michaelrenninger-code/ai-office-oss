import { useId, useState } from 'react';
import { Field, FieldError, FieldLabel } from '#components/ui/field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#components/ui/select';
import { useCrmText } from '../../components/crm/api.js';
import type { TableChoice } from './office-flows.js';
import { mappingLabel } from './office-mapping-label.js';
import type {
  mappingOptions,
  MappingKey,
  MappingRow,
} from './office-mapping-options.js';
import { MappingChoiceCard, MappingPath } from './office-mapping-path.js';
import type { MappingCopy } from './office-mapping-presentation.js';

export function FlowMappingRow({
  row,
  index,
  menu,
  tables,
  copy,
  waiting,
  issues,
  disabled,
  update,
}: {
  row: MappingRow;
  index: number;
  menu: ReturnType<typeof mappingOptions>;
  tables: TableChoice[];
  copy: MappingCopy;
  waiting: boolean;
  issues?: Partial<Record<MappingKey, string>>;
  disabled: boolean;
  update: (change: Partial<MappingRow>) => void;
}) {
  const { text } = useCrmText();
  const issueId = useId();
  const [tableId, setTableId] = useState<string>();
  const labels = {
    source: copy('Quellspalte', 'Source column'),
    table: copy('Zieltabelle', 'Target table'),
    field: copy('Zielspalte', 'Target column'),
  };
  return (
    <fieldset
      id={'mapping-row-' + index}
      tabIndex={-1}
      className='grid min-w-0 gap-2 focus-visible:outline-2 focus-visible:outline-ring'
    >
      <legend className='px-1 text-sm font-medium'>
        {copy('Zuordnung', 'Mapping')} {index + 1}
      </legend>
      <MappingPath>
        {(['source', 'table', 'field'] as const).map((side: MappingKey) => {
          const selected = menu.choice(side, row, tableId);
          const control =
            side === 'table'
              ? 'target'
              : 'mapping.' + index + (side === 'field' ? '.id' : '.from');
          const label = labels[side];
          const issue = issues?.[side];
          const description = issueId + '-' + side;
          const options = menu.options(side, row, tableId);
          function select(value: string) {
            const change = menu.change(side, value, row, tableId);
            if (!change) return;
            if (side === 'table') setTableId(value);
            update(change);
          }
          return (
            <MappingChoiceCard
              key={side}
              side={side}
              label={label}
              row={row}
              tableId={tableId}
              menu={menu}
              tables={tables}
              copy={copy}
              disabled={disabled}
              waiting={waiting}
              onChange={select}
            >
              <Field
                className='office-mapping-native'
                title={copy('Als Liste öffnen', 'Open as list')}
              >
                <FieldLabel className='sr-only' htmlFor={side + index}>
                  {label}
                </FieldLabel>
                <Select
                  value={selected?.id ?? null}
                  disabled={disabled || waiting || !options.length}
                  onValueChange={(value) => value && select(value)}
                >
                  <SelectTrigger
                    id={side + index}
                    aria-invalid={Boolean(issue)}
                    aria-describedby={issue ? description : undefined}
                    data-k={control}
                    data-r9-control={'F7.field.' + control}
                    className='w-full min-w-0'
                  >
                    <SelectValue placeholder={copy('Auswählen', 'Select')}>
                      {selected &&
                        (selected.ref
                          ? selected.value
                          : mappingLabel(
                              tables,
                              text,
                              side,
                              selected.value,
                              row.table,
                            ))}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent
                    className='w-64 max-w-[calc(100vw-1rem)]'
                    alignItemWithTrigger={false}
                  >
                    {options.map((option) => (
                      <SelectItem
                        key={option.id}
                        value={option.id}
                        className='h-auto min-h-11 items-start whitespace-normal wrap-anywhere'
                      >
                        {option.ref
                          ? option.value
                          : mappingLabel(
                              tables,
                              text,
                              side,
                              option.value,
                              row.table,
                            )}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </MappingChoiceCard>
          );
        })}
      </MappingPath>
      {(['source', 'table', 'field'] as const).map((side) =>
        issues?.[side] ? (
          <FieldError
            key={side}
            id={issueId + '-' + side}
            className='wrap-anywhere'
          >
            {labels[side]} · {issues[side]}
          </FieldError>
        ) : null,
      )}
    </fieldset>
  );
}
