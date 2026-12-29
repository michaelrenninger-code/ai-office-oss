import { Button } from '#components/ui/button';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '#components/ui/combobox';
import { Field, FieldLabel } from '#components/ui/field';
import { useTranslation } from '@nocobase/i18n/client';
import { useEffect, useId, useRef, useState } from 'react';
import type { output } from 'zod';
import type { businessRecordView } from '../../../server/providers/crm/office-business-records.js';
import { useEvidenceQuery } from '../../components/crm/api.js';
import type { companyProposalText } from '../../locales/office-company-proposal.js';

type Records = output<typeof businessRecordView>;
type RecordRow = Pick<Records['rows'][number], 'id' | 'name'>;
const path = 'systemSettings/officeProfile/businessRecords';
const pageSize = 25;

export function OfficeFormulaRecord({
  profileId,
  tableId,
  fieldId,
  label,
  recordId,
  legacy,
  text,
  onChoose,
}: {
  profileId: string;
  tableId: string;
  fieldId: string;
  label: string;
  recordId?: string;
  legacy: boolean;
  text: ReturnType<typeof companyProposalText>;
  onChoose: (recordId: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const filter = typed.trim();
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(filter), 250);
    return () => window.clearTimeout(timer);
  }, [filter]);

  const list = useEvidenceQuery<Records>(
    `${path}?${new URLSearchParams({ profileId, tableId, page: String(page), ...(search && { search }) })}`,
    true,
    profileId,
  );
  const detail = useEvidenceQuery<Records>(
    `${path}?${new URLSearchParams({ profileId, tableId, recordId: recordId ?? '' })}`,
    Boolean(recordId),
    profileId,
  );
  function authorized(data: Records | undefined) {
    return (
      data?.profileId === profileId &&
      data.table?.id === tableId &&
      data.table.fields.some(
        ({ id, type }) => id === fieldId && type === 'Formel',
      )
    );
  }
  const listReady = !list.isFetching && !list.isPaused && filter === search;
  const matching =
    listReady && authorized(list.data) && list.data?.page === page
      ? list.data
      : undefined;
  const listError = listReady && (list.isError || (!!list.data && !matching));
  const options = matching?.rows ?? [];
  const detailReady = !detail.isFetching && !detail.isPaused;
  const selected =
    detailReady && !listError && authorized(detail.data)
      ? (detail.data?.rows.find(({ id }) => id === recordId) ?? null)
      : null;
  const missing = Boolean(
    recordId && detailReady && (detail.data || detail.isError) && !selected,
  );

  function move(next: number) {
    setPage(next);
    setOpen(true);
    input.current?.focus();
  }

  return (
    <Field className='gap-2'>
      <FieldLabel htmlFor={id}>
        {text('formulaRecord')} · {label}
      </FieldLabel>
      <Combobox<RecordRow>
        items={options}
        filter={null}
        value={selected}
        open={open}
        onOpenChange={setOpen}
        onInputValueChange={(next) => {
          const value = next === selected?.name ? '' : next;
          if (typed.trim() !== value.trim()) setPage(1);
          setTyped(value);
        }}
        onValueChange={(next) => {
          if (next && options.some(({ id }) => id === next.id))
            onChoose(next.id);
        }}
        itemToStringLabel={(row) => row.name}
        isItemEqualToValue={(row, current) => row.id === current.id}
      >
        <ComboboxInput
          id={id}
          ref={input}
          maxLength={140}
          placeholder={text('formulaRecordSearch')}
          aria-describedby={`${id}-status`}
          aria-invalid={missing || undefined}
          className='min-h-11 w-full'
        />
        <ComboboxContent>
          {matching ? (
            <>
              <ComboboxEmpty className='p-2'>
                {text('formulaRecordEmpty')}
              </ComboboxEmpty>
              <ComboboxList>
                {(row: RecordRow) => (
                  <ComboboxItem key={row.id} value={row}>
                    <span className='min-w-0 wrap-anywhere'>
                      {row.name}
                      <span className='block font-mono text-xs text-muted-foreground'>
                        {row.id}
                      </span>
                    </span>
                  </ComboboxItem>
                )}
              </ComboboxList>
            </>
          ) : (
            <p className='p-2 text-sm' role={listError ? 'alert' : 'status'}>
              {text(
                listError
                  ? 'formulaRecordsUnavailable'
                  : 'formulaRecordLoading',
              )}
            </p>
          )}
        </ComboboxContent>
      </Combobox>
      <div
        id={`${id}-status`}
        className='wrap-anywhere text-sm text-muted-foreground'
      >
        {missing ? (
          <p role='alert'>{text('formulaRecordUnavailable')}</p>
        ) : selected ? (
          <p className='font-mono text-xs'>{selected.id}</p>
        ) : recordId ? (
          <p role='status'>{text('formulaRecordLoading')}</p>
        ) : legacy ? (
          <p>{text('formulaRecordLegacy')}</p>
        ) : null}
      </div>
      {listError && (
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={() => {
            void list.refetch();
            if (recordId) void detail.refetch();
          }}
        >
          {t('status.retry')}
        </Button>
      )}
      {matching && (page > 1 || matching.count > pageSize) && (
        <div className='flex flex-wrap gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={page === 1}
            onClick={() => move(page - 1)}
          >
            {t('dataTable.previousPage')}
          </Button>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={matching.count <= page * pageSize}
            onClick={() => move(page + 1)}
          >
            {t('dataTable.nextPage')}
          </Button>
        </div>
      )}
    </Field>
  );
}
