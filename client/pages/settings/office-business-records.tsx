import {shortRecordIds} from './office-record-identities.js';
import { ArrowLeft } from 'lucide-react';
import { ReadingDisclosure } from './office-reading-disclosure.js';
import { PageControls } from './office-record-pages.js';
import {
  connectedParents,
  nextParents,
  maximumParents,
} from '#components/crm/record-journey';
import { recordLinkClass } from '#components/crm/record-link-style';
import { businessRecordReturn } from '#components/crm/business-record-return';
import { OfficeBusinessRecordLinks } from '#components/crm/office-business-record-links';
import { CompanyDocumentArchive } from '#components/crm/company-document-archive';
import { DatePicker } from '#components/date-picker';
import { DataTable } from '#components/data-table';
import { FeedbackForm } from '#components/feedback-form';
import { PendingButton } from '#components/pending-button';
import { RowActions } from '#components/row-actions';
import { Button } from '#components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#components/ui/card';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '#components/ui/combobox';
import { Field, FieldError, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Checkbox } from '#components/ui/checkbox';
import { ApiClientError, useSubmission } from '@nocobase/app-client';
import type { ColumnDef } from '@tanstack/react-table';
import { format, isValid, parseISO } from 'date-fns';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { z, type output } from 'zod';
import type { businessRecordView } from '../../../server/providers/crm/office-business-records.js';
import { useCrmApi, useEvidenceQuery } from '../../components/crm/api.js';
import { Loading, ReadFailure } from '../../components/crm/common.js';
import { officeBusinessRecordText } from '../../locales/office-business-records.js';
import { useRouteAccess, useRouteTree } from '../../routing/route-context.js';
import {
  BusinessRecordSchema,
  type SchemaChoice,
} from './office-business-record-schema.js';

type Text = ReturnType<typeof officeBusinessRecordText>;
type Records = output<typeof businessRecordView>;
type RecordOption = Records['tables'][number];
type RecordRow = Records['rows'][number];
type BusinessTable = NonNullable<Records['table']>;
type BusinessField = BusinessTable['fields'][number];
type NativeRecord = NonNullable<RecordRow['native']>;
type NativeEntity = NativeRecord['entity'];
type NativeOption = Pick<NativeRecord, 'id' | 'name'>;
type Value = RecordRow['values'][string] | null;
type Values = Record<string, Value>;
type Scope = {
  profileId: string;
  user?: string;
  accessGeneration: RefObject<number>;
  locale?: string;
};
type BusinessRecordsProps = Scope & {
  acrossTables?: boolean;
  tableId?: string;
  recordId?: string;
  selectTable: (id: string) => void;
  recordLink: (id?: string) => string;
  renderReport: (source: {
    allowedTables?: readonly string[];
    tableId: string;
    recordId?: string;
    recordName?: string;
    recordRevision?: number;
    revision: number;
    refresh: number;
  }) => ReactNode;
};
type RecordsPanelProps = Scope &
  Pick<
    BusinessRecordsProps,
    'acrossTables' | 'recordId' | 'recordLink' | 'renderReport'
  > & {
    tableId: string;
    revision: number;
    tables: Records['tables'];
    resume?: SchemaChoice;
    remember: (choice?: SchemaChoice) => void;
    onSchemaSaved: () => void;
  };
type Editor =
  { kind: 'new' } | { kind: 'view' | 'edit'; id: string; revision: number };

const path = 'systemSettings/officeProfile/businessRecords';
const nativePath = 'systemSettings/officeProfile/nativeRecords';
const nativeEntities = [
  'companies',
  'contacts',
  'opportunities',
  'tasks',
  'approvals',
] as const satisfies readonly NativeEntity[];
const pageSize = 25;
const listPage = z.number().int().min(1).max(1_000_000);
function readPage(search: string, key = 'formulaPage') {
  const values = new URLSearchParams(search).getAll(key);
  return values.length === 1 && /^[1-9]\d{0,6}$/u.test(values[0])
    ? (listPage.safeParse(Number(values[0])).data ?? 1)
    : 1;
}
function writePage(params: URLSearchParams, page = 1, key = 'formulaPage') {
  if (page > 1) params.set(key, String(page));
  else params.delete(key);
}
const maxNameLength = 140;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu;
const numbers = ['Ganzzahl', 'Zahl', 'Dezimalzahl', 'Währung'];

function recordPath(params: Record<string, string>) {
  return `${path}?${new URLSearchParams(params)}`;
}

export function BusinessRecords({
  tableId,
  selectTable,
  ...props
}: BusinessRecordsProps) {
  const { profileId, locale } = props;
  const text = officeBusinessRecordText(locale);
  const [choice, setChoice] = useState<{ key: string; value: SchemaChoice }>();
  const [schemaSaved, setSchemaSaved] = useState(false);
  const catalog = useEvidenceQuery<Records>(
    recordPath({ profileId }),
    true,
    profileId,
  );
  if (catalog.isError) return <ReadFailure query={catalog} />;
  if (
    !catalog.data ||
    catalog.isFetching ||
    catalog.isPaused ||
    catalog.isPlaceholderData
  )
    return <Loading />;
  if (catalog.data.profileId !== profileId) {
    return <p role='alert'>{text('unavailable')}</p>;
  }
  const { tables, schemaRevision } = catalog.data;
  const schemaKey = JSON.stringify([
    profileId,
    catalog.accessScope,
    tableId,
    schemaRevision,
  ]);
  const selected = tables.some(({ id }) => id === tableId);
  if (!tables.length) return <p role='status'>{text('noTables')}</p>;
  return (
    <div className='grid min-w-0 gap-4'>
      <OfficeSelect
        label={text('table')}
        placeholder={text('chooseTable')}
        className='grid min-w-0 max-w-sm gap-1'
        value={
          props.acrossTables && !props.recordId
            ? 'all'
            : selected
              ? (tableId ?? '')
              : ''
        }
        onChange={(selectedValue) => {
          setChoice(undefined);
          setSchemaSaved(false);
          selectTable(selectedValue);
        }}
        options={[
          { id: 'all', name: text('allTables') },
          ...tables.map(({ id, name }) => ({ id, name })),
        ]}
      />
      {schemaSaved && <p role='status'>{text('schemaSaved')}</p>}
      {props.acrossTables &&
        !props.recordId &&
        props.renderReport({
          tableId: 'all',
          allowedTables: tables.map((t) => t.id),
          revision: schemaRevision,
          refresh: 0,
        })}
      {tableId && !selected && <p role='status'>{text('unavailable')}</p>}
      {tableId && selected && (
        <BusinessRecordsPanel
          key={JSON.stringify([
            catalog.accessScope,
            tableId,
            props.recordId,
            schemaRevision,
          ])}
          tableId={tableId}
          revision={schemaRevision}
          tables={tables}
          resume={
            !props.recordId && choice?.key === schemaKey
              ? choice.value
              : undefined
          }
          remember={(value) =>
            setChoice(value ? { key: schemaKey, value } : undefined)
          }
          onSchemaSaved={() => {
            setChoice(undefined);
            setSchemaSaved(true);
            void catalog.refetch();
          }}
          {...props}
        />
      )}
    </div>
  );
}

function BusinessRecordsPanel({
  tableId,
  recordId,
  recordLink,
  renderReport,
  revision,
  tables,
  onSchemaSaved,
  acrossTables,
  resume,
  remember,
  ...scope
}: RecordsPanelProps) {
  const { profileId, locale, user } = scope;
  const text = officeBusinessRecordText(locale);
  const location = useLocation();
  const navigate = useNavigate();
  const page = recordId ? 1 : readPage(location.search);
  const filter =
    new URLSearchParams(location.search)
      .get('formulaListSearch')
      ?.trim()
      .slice(0, maxNameLength) ?? '';
  const incomingPage = readPage(location.search, 'formulaIncomingPage');
  const [editor, setEditor] = useState<Editor>();
  const [refresh, setRefresh] = useState(0);
  const [saved, setSaved] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const viewTitle = useRef<HTMLHeadingElement>(null);
  const create = useRef<HTMLButtonElement>(null);
  const focusBack = useRef<
    { id: string } | 'new' | 'search' | 'list' | undefined
  >(undefined);
  const focusDetail = useRef(false);
  const request = useEvidenceQuery<Records>(
    recordPath({
      profileId,
      tableId,
      ...(recordId
        ? { recordId, incomingPage: String(incomingPage) }
        : { page: String(page), ...(filter && { search: filter }) }),
    }),
    true,
    profileId,
  );
  function closeEditor() {
    if (editor)
      focusBack.current = editor.kind === 'new' ? 'new' : { id: editor.id };
    setEditor(undefined);
  }
  function reload(confirmed: boolean) {
    closeEditor();
    setSaved(confirmed);
    setRefresh((value) => value + 1);
    void request.refetch();
  }
  function changePage(next: number, term = filter, searching = false) {
    if (next !== page || term !== filter)
      focusBack.current = searching ? 'search' : 'list';
    setEditor(undefined);
    setSaved(false);
    const params = new URLSearchParams(location.search);
    writePage(params, next);
    if (term) params.set('formulaListSearch', term);
    else params.delete('formulaListSearch');
    void navigate(
      { search: '?' + params.toString(), hash: location.hash },
      { preventScrollReset: true },
    );
  }
  function open(next: Editor) {
    focusDetail.current = next.kind === 'view';
    setSaved(false);
    setEditor(next);
  }

  useLayoutEffect(() => {
    if (editor || !card.current || !focusBack.current) return;
    const target = focusBack.current;
    focusBack.current = undefined;
    if (target === 'new') (create.current ?? title.current)?.focus();
    else if (target === 'search') (search.current ?? title.current)?.focus();
    else if (target === 'list') title.current?.focus();
    else {
      const buttons = Array.from(
        card.current.querySelectorAll<HTMLButtonElement>(
          '[data-business-record-action] [data-slot="dropdown-menu-trigger"]',
        ),
      ).filter(
        (button) =>
          button.closest<HTMLElement>('[data-business-record-action]')?.dataset
            .businessRecordAction === target.id,
      );
      (
        buttons.find((button) => button.getClientRects().length > 0) ??
        buttons[0] ??
        title.current
      )?.focus();
    }
  });
  useLayoutEffect(() => {
    if (!focusDetail.current || !viewTitle.current) return;
    focusDetail.current = false;
    const target = viewTitle.current;
    const frame = requestAnimationFrame(() => target.focus());
    return () => cancelAnimationFrame(frame);
  }, [editor]);

  if (request.isError)
    return (
      <>
        {recordId && (
          <Link className={recordLinkClass + ' gap-2'} to={recordLink()}>
            <ArrowLeft aria-hidden='true' className='size-4 shrink-0' />
            {text(acrossTables ? 'backAllTables' : 'allRecords')}
          </Link>
        )}
        <ReadFailure query={request} />
      </>
    );
  if (
    !request.data ||
    request.isFetching ||
    request.isPaused ||
    request.isPlaceholderData
  )
    return <Loading />;
  const { table, rows, count, schemaRevision } = request.data;
  if (
    request.data.profileId !== profileId ||
    table?.id !== tableId ||
    schemaRevision !== revision ||
    (recordId && rows.some((row) => row.id !== recordId))
  )
    return <p role='alert'>{text('unavailable')}</p>;
  const target = recordId ? rows.find(({ id }) => id === recordId) : undefined;
  const canWrite = Boolean(table.canWrite && user);
  const columns: ColumnDef<RecordRow>[] = [
    {
      accessorKey: 'name',
      header: text('name'),
      cell: ({ row }) => (
        <span className='block max-w-sm truncate' title={row.original.name}>
          {row.original.name}
        </span>
      ),
    },
    { id: 'actions', cell: ({ row }) => actions(row.original) },
  ];
  function actions(record: RecordRow) {
    return (
      <div
        data-business-record-action={record.id}
        data-office-cluster='toolbar'
        className='shrink-0 [&_[data-slot=dropdown-menu-trigger]]:size-11'
      >
        <RowActions
          label={text('actions').replace('{name}', record.name)}
          actions={[
            {
              key: 'view',
              label: text('view'),
              onClick: () =>
                open({
                  kind: 'view',
                  id: record.id,
                  revision: record.revision,
                }),
            },
            canWrite && {
              key: 'edit',
              label: text('edit'),
              onClick: () =>
                open({
                  kind: 'edit',
                  id: record.id,
                  revision: record.revision,
                }),
            },
            !recordId && {
              key: 'report',
              label: text('filterRecord'),
              render: <Link to={recordLink(record.id)} />,
            },
          ]}
        />
      </div>
    );
  }
  const editorRow =
    editor && editor.kind !== 'new'
      ? rows.find(
          ({ id, revision }) =>
            id === editor.id && revision === editor.revision,
        )
      : undefined;
  const nativeOriginal = editorRow?.native;
  return (
    <>
      <Card ref={card} className='min-w-0'>
        <CardHeader>
          <div
            className='flex flex-wrap items-start justify-between gap-3'
            data-office-region='heading'
          >
            <CardTitle
              ref={title}
              role='heading'
              aria-level={2}
              tabIndex={-1}
              className='min-w-0 wrap-anywhere focus-visible:outline-2 focus-visible:outline-ring'
            >
              {target && (
                <span className='block text-sm font-normal text-muted-foreground'>
                  {table.name}
                </span>
              )}
              {target?.name ?? table.name}
            </CardTitle>
            {recordId ? (
              <Link className={recordLinkClass + ' gap-2'} to={recordLink()}>
                <ArrowLeft aria-hidden='true' className='size-4 shrink-0' />
                {text(acrossTables ? 'backAllTables' : 'allRecords')}
              </Link>
            ) : (
              canWrite && (
                <Button
                  ref={create}
                  type='button'
                  className='min-h-11'
                  onClick={() => open({ kind: 'new' })}
                >
                  {text('add')}
                </Button>
              )
            )}
          </div>
        </CardHeader>
        <CardContent className='grid min-w-0 gap-4'>
          {saved && <p role='status'>{text('saved')}</p>}
          {target && (
            <RelatedBusinessRecords
              data={request.data}
              row={target}
              text={text}
            />
          )}
          {target?.native && (
            <dl>
              <NativeOriginal original={target.native} text={text} />
            </dl>
          )}
          {target?.native && target.native.entity !== 'companies' && (
            <OfficeBusinessRecordLinks
              archiveOnly
              selectedProfile={profileId}
              entity={target.native.entity}
              id={target.native.id}
            />
          )}
          {target?.native?.entity === 'companies' && (
            <CompanyDocumentArchive
              profileId={profileId}
              companyId={target.native.id}
              source={target.native}
            />
          )}
          {!recordId && (
            <form
              key={filter}
              role='search'
              aria-label={text('searchList')}
              className='flex flex-wrap items-center gap-2'
              onSubmit={(event) => {
                event.preventDefault();
                const value = new FormData(event.currentTarget).get('term');
                if (typeof value === 'string')
                  changePage(1, value.trim().slice(0, maxNameLength), true);
              }}
            >
              <Input
                ref={search}
                name='term'
                type='search'
                defaultValue={filter}
                maxLength={maxNameLength}
                aria-label={text('searchList')}
                placeholder={text('searchList')}
                className='min-h-11 min-w-0 flex-[1_1_12rem]'
              />
              <Button type='submit' className='min-h-11'>
                {text('runSearch')}
              </Button>
              {filter && (
                <Button
                  type='button'
                  className='min-h-11'
                  variant='ghost'
                  onClick={() => changePage(1, '', true)}
                >
                  {text('clearList')}
                </Button>
              )}
            </form>
          )}
          <DataTable
            columns={columns}
            data={rows}
            getRowId={(row) => row.id}
            manualPagination
            rowCount={count}
            pageSizeOptions={[pageSize]}
            pagination={!recordId && count > pageSize}
            paginationState={{ pageIndex: page - 1, pageSize }}
            onPaginationChange={(update) => {
              const next =
                typeof update === 'function'
                  ? update({ pageIndex: page - 1, pageSize })
                  : update;
              changePage(next.pageIndex + 1);
            }}
            emptyMessage={text(recordId ? 'unavailable' : 'noRecords')}
            renderCard={({ original }, card) => (
              <div className='flex min-w-0 items-center justify-between gap-2'>
                <span className='min-w-0 wrap-anywhere'>{original.name}</span>
                {card.actions}
              </div>
            )}
          />
          {editor?.kind === 'view' && editorRow && (
            <section
              aria-label={editorRow.name}
              className='grid min-w-0 gap-4 rounded-lg border border-border bg-card p-4'
              onKeyDown={(event) => {
                if (event.key === 'Escape' && !event.defaultPrevented) {
                  event.stopPropagation();
                  closeEditor();
                }
              }}
            >
              <h3
                ref={viewTitle}
                tabIndex={-1}
                className='font-semibold wrap-anywhere focus-visible:outline-2 focus-visible:outline-ring'
              >
                {editorRow.name}
              </h3>
              <dl className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-3'>
                {nativeOriginal && !target?.native && (
                  <NativeOriginal original={nativeOriginal} text={text} />
                )}
                {table.fields.map((field) => (
                  <div
                    key={field.id}
                    className='min-w-0 rounded-md bg-muted/40 p-3 wrap-anywhere'
                  >
                    <dt className='font-medium'>{fieldLabel(field)}</dt>
                    <dd className='mt-1 whitespace-pre-wrap'>
                      {displayValue(editorRow.values[field.id], field, text)}
                    </dd>
                  </div>
                ))}
              </dl>
              <ReadingDisclosure
                data-office-cluster='info'
                label={text('stableId')}
              >
                <code className='text-sm wrap-anywhere'>{editorRow.id}</code>
              </ReadingDisclosure>
              <div className='flex flex-wrap' data-office-region='actions'>
                <Button
                  type='button'
                  variant='outline'
                  className='min-h-11'
                  onClick={closeEditor}
                >
                  <ArrowLeft aria-hidden='true' />
                  {text('cancel')}
                </Button>
              </div>
            </section>
          )}
          {canWrite &&
            (editor?.kind === 'new' ||
              (editor?.kind === 'edit' && editorRow)) && (
              <RecordForm
                key={editorRow?.id ?? 'new'}
                scope={scope}
                table={table}
                schemaRevision={schemaRevision}
                record={editorRow}
                onClose={closeEditor}
                onSaved={() => reload(true)}
                onReload={() => reload(false)}
              />
            )}
          {table.canWrite && user && (
            <BusinessRecordSchema
              resume={resume}
              remember={recordId ? undefined : remember}
              recordLink={recordLink}
              scope={{ ...scope, user }}
              table={table}
              tables={tables}
              schemaRevision={schemaRevision}
              onSaved={onSchemaSaved}
              onUnavailable={() => reload(false)}
            />
          )}
        </CardContent>
      </Card>
      {(!recordId || target) && (
        <Card className='min-w-0'>
          <CardHeader>
            <CardTitle>{text('specialist')}</CardTitle>
          </CardHeader>
          <CardContent className='min-w-0'>
            {renderReport({
              tableId,
              recordId: target?.id,
              recordName: target?.name,
              recordRevision: target?.revision,
              revision,
              refresh,
            })}
          </CardContent>
        </Card>
      )}
    </>
  );
}

const recordStep = z.object({
  tableId: z.uuid(),
  id: z.uuid(),
  page: listPage.optional(),
  incomingPage: listPage.optional(),
  filter: z.string().max(140).optional(),
  formula: z.uuid().optional(),
  reportSearch: z.string().max(180).optional(),
  origin: z
    .object({ tableId: z.uuid(), id: z.uuid(), fieldId: z.uuid().optional() })
    .optional(),
});
const relatedTrail = z.object({
  profileId: z.uuid(),
  current: recordStep,
  parents: z.array(recordStep).max(maximumParents),
});

function RelatedBusinessRecords({
  data,
  row,
  text,
}: {
  data: Records;
  row: RecordRow;
  text: Text;
}) {
  const {
    search,
    hash,
    state: raw,
  } = useLocation() as { search: string; hash: string; state: unknown };
  const state =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const trail = relatedTrail.safeParse(state.relatedTrail).data;
  const table = data.table;
  const returnLink = useRef<HTMLAnchorElement>(null);
  const origin =
    trail?.profileId === data.profileId &&
    trail.current.tableId === table?.id &&
    trail.current.id === row.id
      ? trail.current.origin
      : undefined;
  useLayoutEffect(() => {
    if (document.activeElement === document.body) returnLink.current?.focus();
  }, [origin?.id, origin?.tableId, origin?.fieldId]);
  if (!table) return null;
  const recorded =
    trail?.profileId === data.profileId &&
    trail.current.tableId === table.id &&
    trail.current.id === row.id
      ? trail.parents
      : [];
  const parents = connectedParents(recorded, (step) =>
    data.tables.some((t) => t.id === step.tableId),
  );
  const previous = parents.at(-1);
  // Only keep scoped keys in the trail. Names and values always come from
  // the latest guarded response, never from browser history.
  function step(
    current: z.infer<typeof recordStep>,
    parents: z.infer<typeof recordStep>[],
  ) {
    const params = new URLSearchParams(search);
    params.set('formulaBusinessTable', current.tableId);
    params.set('formulaRecord', current.id);
    if (current.formula) params.set('formulaField', current.formula);
    else params.delete('formulaField');
    if (current.reportSearch) params.set('formulaSearch', current.reportSearch);
    else params.delete('formulaSearch');
    writePage(params, current.page);
    writePage(params, current.incomingPage, 'formulaIncomingPage');
    if (current.filter) params.set('formulaListSearch', current.filter);
    else params.delete('formulaListSearch');
    return {
      to: { search: '?' + params.toString(), hash },
      state: {
        businessRecordOrigin: state.businessRecordOrigin,
        mailRecordTrail: state.mailRecordTrail,
        relatedTrail: { profileId: data.profileId, current, parents },
      },
    };
  }
  const here = {
    tableId: table.id,
    id: row.id,
    page: readPage(search),
    incomingPage: readPage(search, 'formulaIncomingPage'),
    formula: z.uuid().safeParse(new URLSearchParams(search).get('formulaField'))
      .data,
    reportSearch: new URLSearchParams(search)
      .get('formulaSearch')
      ?.slice(0, 180),
    filter: new URLSearchParams(search)
      .get('formulaListSearch')
      ?.slice(0, maxNameLength),
  };
  function visit(record: { tableId: string; id: string }, fieldId?: string) {
    const destination = parents.findLast(
      (item) => item.tableId === record.tableId && item.id === record.id,
    ) ?? { tableId: record.tableId, id: record.id };
    return {
      ref:
        origin?.id === record.id &&
        origin.tableId === record.tableId &&
        origin.fieldId === fieldId
          ? returnLink
          : undefined,
      ...step(
        destination,
        nextParents<z.infer<typeof recordStep>>(
          parents,
          {
            ...here,
            origin: { tableId: record.tableId, id: record.id, fieldId },
          },
          destination,
          (item) => item.tableId + '/' + item.id,
        ),
      ),
    };
  }
  const incoming =
    data.incoming?.page === here.incomingPage ? data.incoming : undefined;
  const references =
    incoming?.rows.flatMap((record) => {
      const source = data.tables.find((t) => t.id === record.tableId);
      if (!source || (record.tableId === here.tableId && record.id === row.id))
        return [];
      return [
        <li key={record.tableId + '/' + record.id} className='min-w-0 py-1'>
          <Link className={recordLinkClass} {...visit(record)}>
            {record.name}
            {incoming.rows.some(
              (other) =>
                other.tableId === record.tableId &&
                other.id !== record.id &&
                other.name === record.name,
            ) && (
              <span className='ms-1 text-xs text-muted-foreground'>
                {record.id}
              </span>
            )}
          </Link>
          <p className='text-sm text-muted-foreground wrap-anywhere'>
            {source.name} ·{' '}
            {record.fields.map((field) => field.name).join(' · ')}
          </p>
        </li>,
      ];
    }) ?? [];
  const links = (data.related ?? []).flatMap((record) => {
    const field = table.fields.find(
      (field) =>
        field.id === record.fieldId &&
        field.type === 'Beziehung' &&
        field.targetTableId === record.tableId,
    );
    if (
      !field ||
      row.values[field.id] !== record.id ||
      !data.tables.some((t) => t.id === record.tableId) ||
      (record.tableId === table.id && record.id === row.id)
    )
      return [];
    return [
      <div
        key={field.id}
        className='min-w-0 rounded-md border border-border p-3 wrap-anywhere'
      >
        <dt className='font-medium'>{field.name}</dt>
        <dd>
          <Link className={recordLinkClass} {...visit(record, field.id)}>
            {record.name}
          </Link>
        </dd>
      </div>,
    ];
  });
  return (
    <>
      {previous && (
        <Link
          className={recordLinkClass}
          {...step(previous, parents.slice(0, -1))}
        >
          {text('backRelated')}
        </Link>
      )}
      {links.length > 0 && (
        <dl className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-3'>
          {links}
        </dl>
      )}
      {incoming && (references.length > 0 || incoming.page > 1) && (
        <section
          className='min-w-0 space-y-3 rounded-lg border border-border p-3'
          aria-label={text('incoming')}
        >
          <h3 className='text-sm font-semibold'>{text('incoming')}</h3>
          <ul className='divide-y divide-border'>{references}</ul>
          {(incoming.more || incoming.page > 1) && (
            <div className='flex flex-wrap items-center gap-3'>
              {incoming.page > 1 && (
                <Link
                  className={recordLinkClass}
                  {...step(
                    { ...here, incomingPage: incoming.page - 1 },
                    parents,
                  )}
                >
                  {text('mappingPrevious')}
                </Link>
              )}
              <span role='status'>
                {text('page').replace('{page}', String(incoming.page))}
              </span>
              {incoming.more && (
                <Link
                  className={recordLinkClass}
                  {...step(
                    { ...here, incomingPage: incoming.page + 1 },
                    parents,
                  )}
                >
                  {text('mappingNext')}
                </Link>
              )}
            </div>
          )}
        </section>
      )}
    </>
  );
}

function NativeOriginal({
  original,
  text,
}: {
  original: NativeRecord;
  text: Text;
}) {
  const state: unknown = useLocation().state;
  const access = useRouteAccess();
  const routes = useRouteTree();
  const destination = businessRecordReturn(original, state, routes, access);
  return (
    <div className='min-w-0 wrap-anywhere'>
      <dt className='font-medium'>{text('nativeOriginal')}</dt>
      <dd>
        {destination ? (
          <Link className={recordLinkClass} {...destination}>
            {original.name}
          </Link>
        ) : (
          original.name
        )}
      </dd>
    </div>
  );
}

function fieldLabel(field: BusinessField) {
  return field.unit ? `${field.name} (${field.unit})` : field.name;
}

function displayValue(
  value: Value | undefined,
  field: BusinessField,
  text: Text,
): string {
  if (typeof value === 'boolean') return text(value ? 'yes' : 'no');
  const label = (id: string) =>
    field.choices?.find((item) => item.id === id)?.label ?? id;
  if (Array.isArray(value))
    return value.map(label).join(', ') || text('noValue');
  if (typeof value === 'string') return label(value) || text('noValue');
  return text('noValue');
}

function RecordForm({
  scope,
  table,
  schemaRevision,
  record,
  onClose,
  onSaved,
  onReload,
}: {
  scope: Scope;
  table: BusinessTable;
  schemaRevision: number;
  record?: RecordRow;
  onClose: () => void;
  onSaved: () => void;
  onReload: () => void;
}) {
  const { profileId, user, accessGeneration, locale } = scope;
  const api = useCrmApi();
  const text = officeBusinessRecordText(locale);
  const id = useId();
  const fields = table.fields.filter(({ writable }) => writable);
  const mounted = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(record?.name ?? '');
  // Only edits belong in the write payload. In particular, omitted fields
  // must never clear values the current reader couldn't see.
  const [values, setValues] = useState<Values>({});
  const [native, setNative] = useState<NativeRecord | null>(
    record?.native ?? null,
  );
  const nativeChanged =
    native?.entity !== record?.native?.entity ||
    native?.id !== record?.native?.id;
  const [invalid, setInvalid] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>();
  const submission = useSubmission({
    scope: user
      ? JSON.stringify([
          'office-business-record',
          user,
          profileId,
          table.id,
          record?.id ?? 'new',
        ])
      : undefined,
  });
  useLayoutEffect(() => {
    mounted.current = true;
    const frame = requestAnimationFrame(() => nameInput.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      mounted.current = false;
    };
  }, []);
  const conflict =
    !submission.pending &&
    error instanceof ApiClientError &&
    error.status === 409;
  const feedback = conflict
    ? text('changed')
    : submission.pending
      ? text('unknown')
      : undefined;

  async function save() {
    if (!user || conflict) return;
    setError(undefined);
    const generation = accessGeneration.current;
    try {
      const confirmed = await submission.run(
        {
          profileId,
          tableId: table.id,
          schemaRevision,
          ...(record ? { recordId: record.id } : {}),
          revision: record?.revision ?? 0,
          name: name.trim(),
          values,
          ...(nativeChanged
            ? { native: native && { entity: native.entity, id: native.id } }
            : {}),
        },
        async (operation, signal, input) => {
          const errors: Record<string, string> = {};
          if (!input.name) errors.name = text('nameRequired');
          for (const field of fields) {
            const value = input.values[field.id];
            if (
              field.type === 'Beziehung' &&
              typeof value === 'string' &&
              !uuid.test(value)
            )
              errors[field.id] = text('invalidId');
            const initial = field.relationDefault;
            if (
              !record &&
              initial?.required &&
              (value === null || (!initial.record && value === undefined))
            )
              errors[field.id] = text('relationDefaultRequired');
          }
          setInvalid(errors);
          if (
            Object.keys(errors).length ||
            generation !== accessGeneration.current ||
            !mounted.current
          )
            return;
          const { data } = await api<{
            data: { id: string; revision: number };
          }>(path, 'POST', input, operation, signal);
          if (
            !data?.id ||
            (input.recordId && input.recordId !== data.id) ||
            !Number.isInteger(data.revision) ||
            data.revision <= input.revision
          )
            throw new Error('Unconfirmed business record write');
          return data;
        },
      );
      if (
        confirmed &&
        mounted.current &&
        generation === accessGeneration.current
      )
        onSaved();
    } catch (reason) {
      if (generation !== accessGeneration.current || !mounted.current) return;
      if (
        reason instanceof ApiClientError &&
        (reason.status === 401 ||
          reason.status === 403 ||
          reason.status === 404)
      )
        onReload();
      else setError(reason);
    }
  }

  return (
    <FeedbackForm
      aria-label={text(record ? 'edit' : 'add')}
      className='grid min-w-0 gap-4 rounded-lg border border-border bg-card p-4'
      onSubmit={save}
      error={error}
      errorContent={feedback}
      submitting={submission.submitting}
      values={() => ({
        name,
        values: { ...record?.values, ...values },
        native,
      })}
      savedValues={{
        name: record?.name ?? '',
        values: record?.values ?? {},
        native: record?.native ?? null,
      }}
    >
      <h3 className='font-semibold'>{text(record ? 'edit' : 'add')}</h3>
      <div
        className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] items-start gap-4'
        data-office-cluster='field'
      >
        <Field>
          <FieldLabel htmlFor={id}>
            {text('name')}{' '}
            <span aria-hidden='true' className='text-destructive'>
              *
            </span>
          </FieldLabel>
          <Input
            ref={nameInput}
            id={id}
            name='name'
            className='min-h-11'
            aria-required='true'
            aria-invalid={Boolean(invalid.name)}
            aria-describedby={invalid.name ? id + '-error' : undefined}
            value={name}
            maxLength={maxNameLength}
            disabled={submission.submitting || conflict}
            onChange={(event) => {
              setInvalid((prior) => ({ ...prior, name: '' }));
              setName(event.currentTarget.value);
            }}
          />
          {invalid.name && (
            <FieldError id={id + '-error'}>{invalid.name}</FieldError>
          )}
        </Field>
        {fields.map((field) => (
          <RecordField
            key={field.id}
            profileId={profileId}
            field={field}
            text={text}
            value={
              Object.hasOwn(values, field.id)
                ? values[field.id]
                : record?.values[field.id]
            }
            newDefault={
              !record && !Object.hasOwn(values, field.id)
                ? field.relationDefault
                : undefined
            }
            disabled={submission.submitting || conflict}
            error={invalid[field.id]}
            onChange={(next) => {
              setInvalid((prior) => ({ ...prior, [field.id]: '' }));
              setValues((prior) => ({ ...prior, [field.id]: next }));
            }}
          />
        ))}
      </div>
      <NativeRecordField
        profileId={profileId}
        value={native}
        onChange={setNative}
        disabled={submission.submitting || conflict}
        text={text}
      />
      <div className='flex flex-wrap gap-2' data-office-region='actions'>
        {conflict ? (
          <Button type='button' onClick={onReload}>
            {text('reload')}
          </Button>
        ) : (
          <PendingButton
            type='submit'
            busy={submission.submitting}
            pendingLabel={text('saving')}
            longWaitLabel={text('wait')}
            className='min-h-11'
          >
            {text('save')}
          </PendingButton>
        )}
        <Button
          type='button'
          variant='outline'
          disabled={submission.submitting}
          onClick={onClose}
          className='min-h-11'
        >
          {text('cancel')}
        </Button>
      </div>
    </FeedbackForm>
  );
}

function NativeRecordField({
  profileId,
  value,
  onChange,
  disabled,
  text,
}: {
  profileId: string;
  value: NativeRecord | null;
  onChange: (value: NativeRecord | null) => void;
  disabled: boolean;
  text: Text;
}) {
  const id = useId();
  const [entity, setEntity] = useState<NativeEntity | ''>(value?.entity ?? '');
  return (
    <div className='grid min-w-0 gap-2'>
      <OfficeSelect
        label={text('nativeType')}
        placeholder={text('chooseNativeType')}
        id={id}
        value={entity}
        disabled={disabled}
        onChange={(selectedValue) => {
          const next = selectedValue;
          setEntity(nativeEntities.find((item) => item === next) ?? '');
        }}
        options={nativeEntities.map((item) => ({ id: item, name: text(item) }))}
      />
      {entity && (
        <NativeRecordPicker
          key={entity}
          profileId={profileId}
          entity={entity}
          value={value?.entity === entity ? value : null}
          onChoose={(option) => onChange({ entity, ...option })}
          disabled={disabled}
          text={text}
        />
      )}
      {value && (
        <div className='flex min-w-0 flex-wrap items-center gap-2'>
          {value.entity !== entity && (
            <span className='min-w-0 wrap-anywhere'>{value.name}</span>
          )}
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='min-h-11'
            disabled={disabled}
            onClick={() => onChange(null)}
          >
            {text('removeNativeLink')}
          </Button>
        </div>
      )}
    </div>
  );
}

function useRecordChoices(text: Text) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [search, setSearch] = useState('');
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(term), 300);
    return () => window.clearTimeout(timer);
  }, [term]);
  function setTyped(input: string) {
    const value = input.trim().slice(0, maxNameLength);
    if (value !== term) {
      setIndex(0);
      setTerm(value);
    }
  }
  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next) {
      setIndex(0);
      setTerm('');
      setSearch('');
    }
  }
  function controls(count = 0) {
    const last = Math.ceil(count / pageSize) - 1;
    const move = (next: number) => setIndex(Math.max(0, Math.min(last, next)));
    const input = {
      'aria-keyshortcuts': last > 0 ? 'PageUp PageDown' : undefined,
      onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
        if (!open || last < 1 || !['PageUp', 'PageDown'].includes(event.key))
          return;
        event.preventDefault();
        move(index + (event.key === 'PageUp' ? -1 : 1));
      },
    };
    const footer =
      last > 0 ? (
        <PageControls
          current={index}
          last={last}
          size={pageSize}
          count={count}
          onPage={move}
          text={text}
          inPicker
        />
      ) : null;
    return { input, footer };
  }
  return {
    ready: open && term === search,
    page: index + 1,
    search,
    setTyped,
    changeOpen,
    controls,
  };
}
function choiceLabel(
  row: RecordOption,
  matches: { count: number; rows: RecordOption[] },
) {
  const partial = matches.count > matches.rows.length;
  if (!partial && !matches.rows.some((other) => other.id !== row.id && other.name === row.name))
    return row.name;
  return (
    <span data-office-cluster='info' className='grid min-w-0 gap-1'>
      <span className='sr-only'>{row.name} · {row.id}</span>
      <span aria-hidden='true' className='font-medium'>{row.name}</span>
      <span aria-hidden='true' className='text-xs text-muted-foreground tabular-nums'>
        {partial ? row.id : shortRecordIds(matches.rows)(row.id)}
      </span>
    </span>
  );
}

function NativeRecordPicker({
  profileId,
  entity,
  value,
  onChoose,
  disabled,
  text,
}: {
  profileId: string;
  entity: NativeEntity;
  value: NativeOption | null;
  onChoose: (option: NativeOption) => void;
  disabled: boolean;
  text: Text;
}) {
  const id = useId();
  const choices = useRecordChoices(text);
  const params = new URLSearchParams({
    profileId,
    entity,
    search: choices.search,
    page: String(choices.page),
  });
  const query = useEvidenceQuery<{
    rows: NativeOption[];
    count: number;
    page: number;
  }>(`${nativePath}?${params}`, choices.ready && !disabled, profileId);
  const matches =
    choices.ready &&
    query.data?.page === choices.page &&
    !query.isError &&
    !query.isFetching &&
    !query.isPaused
      ? query.data
      : undefined;

  const controls = choices.controls(matches?.count);
  return (
    <Field>
      <FieldLabel htmlFor={id}>{text('nativeOriginal')}</FieldLabel>
      <Combobox<NativeOption>
        items={matches?.rows ?? []}
        filter={null}
        value={value}
        disabled={disabled}
        onOpenChange={choices.changeOpen}
        onInputValueChange={(next) =>
          choices.setTyped(next === value?.name ? '' : next)
        }
        onValueChange={(next) => {
          if (next) onChoose(next);
        }}
        itemToStringLabel={(item) => item.name}
        isItemEqualToValue={(item, current) => item.id === current.id}
      >
        <ComboboxInput
          {...controls.input}
          id={id}
          placeholder={text('chooseRecord')}
          disabled={disabled}
          className='min-h-11 w-full'
        />
        <ComboboxContent className='flex min-w-0 flex-col'>
          {query.isError && choices.ready ? (
            <p role='alert' className='p-2'>
              {text('relatedUnavailable')}
            </p>
          ) : !matches ? (
            <Loading />
          ) : (
            <>
              <ComboboxEmpty className='p-2'>{text('noMatches')}</ComboboxEmpty>
              <ComboboxList>
                {(row: NativeOption) => (
                  <ComboboxItem key={row.id} value={row} className='min-h-11'>
                    <span className='min-w-0 wrap-anywhere'>
                      {choiceLabel(row, matches)}
                    </span>
                  </ComboboxItem>
                )}
              </ComboboxList>
              {controls.footer}
            </>
          )}
        </ComboboxContent>
      </Combobox>
    </Field>
  );
}

function RecordField({
  profileId,
  field,
  value,
  newDefault,
  onChange,
  disabled,
  error,
  text,
}: {
  profileId: string;
  field: BusinessField;
  value?: Value;
  newDefault?: BusinessField['relationDefault'];
  onChange: (value: Value) => void;
  disabled: boolean;
  error?: string;
  text: Text;
}) {
  const id = useId();
  const stringValue = typeof value === 'string' ? value : '';
  const date = field.type.startsWith('Datum')
    ? parseISO(stringValue)
    : undefined;
  const props = {
    id,
    name: `values.${field.id}`,
    disabled,
    'aria-invalid': Boolean(error),
  };
  let control: ReactNode;
  if (field.type === 'Beziehung' && field.targetTableId) {
    control = (
      <RelationPicker
        {...props}
        profileId={profileId}
        tableId={field.targetTableId}
        value={newDefault?.record?.id ?? stringValue}
        newDefault={newDefault}
        error={Boolean(error)}
        onChange={onChange}
        text={text}
      />
    );
  } else if (
    field.type === 'Ja/Nein' ||
    field.type === 'Ja / Nein' ||
    field.type === 'Auswahlliste'
  ) {
    const boolean = field.type !== 'Auswahlliste';
    return (
      <Field>
        <OfficeSelect
          {...props}
          label={fieldLabel(field)}
          placeholder={text('noValue')}
          value={
            boolean
              ? typeof value === 'boolean'
                ? String(value)
                : ''
              : stringValue
          }
          aria-describedby={error ? id + '-error' : undefined}
          options={
            boolean
              ? [
                  { id: 'true', name: text('yes') },
                  { id: 'false', name: text('no') },
                ]
              : (field.choices ?? []).map(({ id, label }) => ({
                  id,
                  name: label,
                }))
          }
          onChange={(next) =>
            onChange(next === '' ? null : boolean ? next === 'true' : next)
          }
        />
        {error && <FieldError id={id + '-error'}>{error}</FieldError>}
      </Field>
    );
  } else if (field.type === 'Mehrfachauswahl') {
    const selected = Array.isArray(value) ? value : [];
    const choices = field.choices ?? [];
    return (
      <fieldset
        className='grid min-w-0 gap-1'
        disabled={disabled}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? id + '-error' : undefined}
      >
        <legend className='text-sm font-medium'>{fieldLabel(field)}</legend>
        {choices.map(({ id: choiceId, label }) => (
          <label
            key={choiceId}
            className='flex min-h-[var(--office-touch-target,2.75rem)] min-w-0 items-center gap-2 wrap-anywhere'
          >
            <Checkbox
              checked={selected.includes(choiceId)}
              disabled={disabled}
              onCheckedChange={(checked) =>
                onChange(
                  choices
                    .filter(({ id }) =>
                      id === choiceId ? checked : selected.includes(id),
                    )
                    .map(({ id }) => id),
                )
              }
            />
            {label}
          </label>
        ))}
        {error && <FieldError id={id + '-error'}>{error}</FieldError>}
      </fieldset>
    );
  } else if (field.type === 'Datum') {
    control = (
      <DatePicker
        id={id}
        disabled={disabled}
        className='min-h-11 w-full'
        value={date && isValid(date) ? date : undefined}
        onChange={(next) => onChange(next ? format(next, 'yyyy-MM-dd') : null)}
        onClear={() => onChange(null)}
        placeholder={text('date')}
        clearLabel={text('clear')}
      />
    );
  } else {
    control = (
      <Input
        {...props}
        inputMode={numbers.includes(field.type) ? 'decimal' : undefined}
        type={field.type === 'Datum und Uhrzeit' ? 'datetime-local' : 'text'}
        step={field.type === 'Datum und Uhrzeit' ? 1 : undefined}
        className='min-h-11'
        value={
          date && isValid(date)
            ? format(date, "yyyy-MM-dd'T'HH:mm:ss")
            : stringValue
        }
        maxLength={500}
        onChange={(event) => onChange(event.currentTarget.value || null)}
      />
    );
  }
  return (
    <Field>
      <FieldLabel htmlFor={id}>{fieldLabel(field)}</FieldLabel>
      {control}
      {error && <FieldError id={id + '-error'}>{error}</FieldError>}
    </Field>
  );
}

function RelationPicker({
  profileId,
  tableId,
  id,
  name,
  value,
  newDefault,
  disabled,
  error,
  onChange,
  text,
}: {
  profileId: string;
  tableId: string;
  id: string;
  name: string;
  value: string;
  newDefault?: BusinessField['relationDefault'];
  disabled: boolean;
  error: boolean;
  onChange: (value: Value) => void;
  text: Text;
}) {
  const choices = useRecordChoices(text);
  const inputRef = useRef<HTMLInputElement>(null);
  const [direct, setDirect] = useState(false);
  const query = useEvidenceQuery<Records>(
    recordPath({
      profileId,
      tableId,
      page: String(choices.page),
      ...(choices.search ? { search: choices.search } : {}),
    }),
    choices.ready && !direct && !disabled,
    profileId,
  );
  const selected = useEvidenceQuery<Records>(
    recordPath({ profileId, tableId, recordId: value }),
    uuid.test(value) && !direct,
    profileId,
  );
  const matches =
    choices.ready &&
    !query.isError &&
    !query.isFetching &&
    !query.isPaused &&
    query.data?.page === choices.page &&
    query.data?.profileId === profileId &&
    query.data.table?.id === tableId
      ? query.data
      : undefined;
  const controls = choices.controls(matches?.count);
  const confirmed =
    !selected.isError &&
    !selected.isPaused &&
    selected.data?.profileId === profileId &&
    selected.data.table?.id === tableId
      ? selected.data.rows.find(({ id }) => id === value)
      : undefined;
  const defaultUnavailable =
    newDefault && (!newDefault.record || selected.isError);
  const chosen = newDefault
    ? defaultUnavailable
      ? null
      : (confirmed ?? newDefault.record ?? null)
    : value
      ? (confirmed ??
        matches?.rows.find(({ id }) => id === value) ?? {
          id: value,
          name: text('relatedUnavailable'),
        })
      : null;
  return (
    <div className='grid min-w-0 gap-2'>
      {newDefault && (
        <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
          <p className='text-sm text-muted-foreground'>
            {text(
              defaultUnavailable
                ? 'relationDefaultUnavailable'
                : 'relationDefault',
            )}
          </p>
          {!newDefault.required && (
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='min-h-11'
              disabled={disabled}
              onClick={() => {
                onChange(null);
                inputRef.current?.focus();
              }}
            >
              {text('skipRelationDefault')}
            </Button>
          )}
        </div>
      )}
      {direct ? (
        <Input
          ref={inputRef}
          id={id}
          aria-invalid={error}
          aria-describedby={error ? id + '-error' : undefined}
          name={name}
          disabled={disabled}
          aria-label={text('stableId')}
          className='min-h-11'
          value={defaultUnavailable ? '' : value}
          onChange={(event) =>
            onChange(event.currentTarget.value.trim() || null)
          }
        />
      ) : (
        <Combobox<RecordOption>
          items={matches?.rows ?? []}
          filter={null}
          value={chosen}
          onOpenChange={choices.changeOpen}
          onInputValueChange={(next) =>
            choices.setTyped(next === chosen?.name ? '' : next)
          }
          onValueChange={(next) => onChange(next?.id ?? null)}
          itemToStringLabel={(item) => item.name}
          isItemEqualToValue={(item, current) => item.id === current.id}
        >
          <ComboboxInput
            {...controls.input}
            ref={inputRef}
            aria-invalid={error}
            aria-describedby={error ? id + '-error' : undefined}
            id={id}
            name={name}
            placeholder={text('chooseRecord')}
            disabled={disabled}
            className='min-h-11 w-full'
            showClear={Boolean(chosen) && !newDefault?.required}
          />
          <ComboboxContent className='flex min-w-0 flex-col'>
            {query.isError ? (
              <p role='alert' className='p-2'>
                {text('relatedUnavailable')}
              </p>
            ) : query.isFetching || !matches ? (
              <Loading />
            ) : (
              <>
                <ComboboxEmpty className='p-2'>
                  {text('noMatches')}
                </ComboboxEmpty>
                <ComboboxList>
                  {(row: RecordOption) => (
                    <ComboboxItem key={row.id} value={row} className='min-h-11'>
                      <span className='min-w-0 wrap-anywhere'>
                        {choiceLabel(row, matches)}
                      </span>
                    </ComboboxItem>
                  )}
                </ComboboxList>
                {controls.footer}
              </>
            )}
          </ComboboxContent>
        </Combobox>
      )}
      <div>
        <Button
          type='button'
          variant='outline'
          size='sm'
          className='min-h-11'
          disabled={disabled}
          onClick={() => {
            setDirect((value) => !value);
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
        >
          {text(direct ? 'chooseRecord' : 'stableId')}
        </Button>
      </div>
    </div>
  );
}
