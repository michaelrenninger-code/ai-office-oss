import {
  canArchiveField,
  canArchiveTable,
} from './office-table-lifecycle-state.js';
import { TableArchive } from './office-table-lifecycle.js';
import { useTableLifecycle } from './use-office-table-lifecycle.js';
import { officeTableLifecycleText } from '../../locales/office-table-lifecycle.js';
import { useLocale } from '@nocobase/i18n/client';
import { FormulaResults } from './office-formula-field.js';
import { FormulaReport } from './office-formula-report.js';
import { MeasuredTable } from './office-measurement.js';
import { ProfileRules } from './office-profile-rules.js';
import { Button } from '#components/ui/button';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Disclosure } from '#components/office/disclosure';
import { CollapsibleContent } from '#components/ui/collapsible';
import { CollapsibleTrigger } from '#components/ui/collapsible';
import { TableEdit } from './office-table-edit.js';
import { FolderDown, Columns3 } from 'lucide-react';
import { TableDraft } from './office-table-draft.js';
import { OfficeCapacityOverview } from './office-capacity-view.js';
import { Fragment, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import {
  Building2,
  Contact,
  ChartNoAxesCombined,
  ArrowLeft,
  Plus,
  Table2,
  Layers,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import type { Column, Table, useOfficeProfile } from './use-office-profile.js';
function TableFormulaReport({
  profile,
  tableId,
  locale,
}: {
  profile: ReturnType<typeof useOfficeProfile>;
  tableId: string;
  locale?: string;
}) {
  const { data, user, busy, uncertain, schemaConflict, permitted } = profile;
  if (!data?.canReadTables || !user || busy || uncertain || schemaConflict)
    return null;
  const fieldIds = permitted
    .find((table) => table.id === tableId)
    ?.fields.filter((field) => data.model.formulaResults?.[field.id])
    .map(({ id }) => id);
  if (!fieldIds?.length) return null;
  return (
    <FormulaReport
      key={JSON.stringify([
        user,
        data.profileId,
        tableId,
        data.revision,
        fieldIds,
      ])}
      profileId={data.profileId}
      tableId={tableId}
      revision={data.revision}
      fieldIds={fieldIds}
      locale={locale}
    />
  );
}
export function TablePanel({
  profile,
  children,
  fields,
  preset,
  presetTableId,
  done,
}: {
  profile: ReturnType<typeof useOfficeProfile>;
  children: ReactNode;
  fields: boolean;
  preset?: string;
  presetTableId?: string;
  done?: () => void;
}) {
  const { tables, data, error, save, busy } = profile;
  const { locale } = useLocale();
  const lifecycleText = officeTableLifecycleText(locale);
  const [active, setActive] = useState(fields ? (presetTableId ?? 'new') : '');
  const [existing, setExisting] = useState<{
    tableId: string;
    fieldId: string;
  }>();
  const current = tables.find((t) => t.id === active);
  const lifecycle = useTableLifecycle(profile, (target) => {
    if (target.mode === 'restore' && !target.fieldId) setActive(target.tableId);
    if (
      target.mode === 'archive' &&
      !target.fieldId &&
      active === target.tableId
    )
      setActive('');
  });
  const currentColumns =
    profile.permitted.find((item) => item.id === active)?.fields ?? [];
  const editTable =
    existing && profile.permitted.find((t) => t.id === existing.tableId);
  const editField = editTable?.fields.find(
    (f) => f.id === existing?.fieldId && !f.archived && !f.protected,
  );
  function select(id: string) {
    if (!id && done) {
      done();
      return;
    }
    setActive(id);
  }
  function change(t: Table, f: Column, patch: Partial<Column>) {
    void save({
      action: 'schema',
      tables: tables.map((row) =>
        row.id === t.id
          ? {
              ...row,
              fields: t.fields.map((field) =>
                field.id === f.id ? { ...f, ...patch } : field,
              ),
            }
          : row,
      ),
    });
  }
  return (
    <>
      {!fields && data && profile.user && (
        <ProfileRules
          key={JSON.stringify([profile.user, data.profileId])}
          data={data}
          save={save}
          busy={busy}
          uncertain={profile.uncertain}
        />
      )}
      {lifecycle.dialog}
      {!fields && (
        <div className='title8 directory14' data-r9-part='directory14'>
          <div className='sectionTop8' data-r9-part='group'>
            <h2 ref={lifecycle.fallback} tabIndex={-1}>
              Tabellen &amp; Beziehungen
            </h2>
          </div>
          {data && (
            <Button
              variant='ghost'
              type='button'
              data-office-action=''
              className='hot'
              data-f7='table'
              data-r9-control='F7.table'
              onClick={() => select('new')}
            >
              <Plus className='s8' />
              <span>Eigene Tabelle</span>
            </Button>
          )}
        </div>
      )}
      {!fields && (
        <OfficeCapacityOverview
          capacity={profile.capacity}
          tables={profile.permitted}
        />
      )}
      {error && <p role='alert'>{error}</p>}
      {(!fields || current) && (
        <TableArchive
          profile={profile}
          open={lifecycle.open}
          tableId={fields ? current?.id : undefined}
        />
      )}
      {tables
        .filter((t) => !fields || t.id === active)
        .map((t) => (
          <Fragment key={t.id}>
            <div className='bar7' data-r9-part='entry14'>
              <Button
                variant='ghost'
                type='button'
                data-office-action=''
                className='grow7'
                data-f7='table'
                data-r9-control='F7.table'
                data-lifecycle-original-table={t.id}
                aria-expanded={active === t.id}
                onClick={() => select(active === t.id ? '' : t.id)}
              >
                <Table2 className='s8' />
                <span>
                  {t.name}
                  <small className='meta14' data-r9-part='caption14'>
                    {t.kind} · {t.fields.filter((f) => !f.archived).length}{' '}
                    Felder
                  </small>
                </span>
                <ChevronRight className='s8' />
              </Button>
              <Button
                variant='ghost'
                type='button'
                data-office-action=''
                data-f7='extend'
                data-r9-control='F7.extend'
                onClick={() => select(t.id)}
              >
                <Plus className='s8' />
                <span>Erweitern</span>
              </Button>
            </div>
            {(active === t.id || fields) && data?.canReadTables && (
              <>
                <MeasuredTable
                  key={JSON.stringify([data.profileId, t.id, data.revision])}
                  columns={currentColumns}
                />
                <FormulaResults
                  data-office-cluster='info'
                  key={JSON.stringify([
                    profile.user,
                    data.profileId,
                    t.id,
                    data.revision,
                  ])}
                  columns={currentColumns}
                  results={data.model.formulaResults}
                  aliases={data.model.fieldAliases}
                  locale={locale}
                />
                <TableFormulaReport
                  profile={profile}
                  tableId={t.id}
                  locale={locale}
                />
              </>
            )}
            {active === t.id && !fields && canArchiveTable(profile, t) && (
              <Button
                variant='outline'
                type='button'
                className='min-h-11 max-w-full whitespace-normal'
                disabled={busy || profile.uncertain}
                onClick={(event) =>
                  lifecycle.open({ tableId: t.id, mode: 'archive' }, event)
                }
              >
                <FolderDown aria-hidden='true' />
                {lifecycleText('archiveTable')}
              </Button>
            )}
            {(active === t.id || fields) &&
              t.fields
                .filter((f) => !f.archived)
                .map((f) => (
                  <div className='r-row flex-wrap' key={f.id}>
                    <span>
                      {data?.model.fieldAliases?.[f.id] ?? f.name}
                      <small>
                        {f.type}
                        {f.protected ? ' · Geschützt' : ''}
                      </small>
                    </span>
                    <OfficeSelect
                      clearable={false}
                      options={[
                        { id: 'none', name: 'Kein Zugriff' },
                        { id: 'read', name: 'Lesen' },
                        ...(f.type !== 'Formel'
                          ? [{ id: 'write', name: 'Lesen und ändern' }]
                          : []),
                      ]}
                      placeholder={''}
                      hideLabel
                      label={
                        t.name +
                        ' · ' +
                        (data?.model.fieldAliases?.[f.id] ?? f.name)
                      }
                      disabled={
                        busy ||
                        profile.uncertain ||
                        f.protected ||
                        !data?.canChangeTables
                      }
                      data-lifecycle-original-field={f.id}
                      value={
                        !f.read
                          ? 'none'
                          : f.write && f.type !== 'Formel'
                            ? 'write'
                            : 'read'
                      }
                      onChange={(next) => {
                        change(t, f, {
                          read: next === 'read' || next === 'write',
                          write: next === 'write' && f.type !== 'Formel',
                        });
                      }}
                    />
                    {canArchiveField(profile, t, f) && (
                      <Button
                        variant='ghost'
                        type='button'
                        className='min-h-11 max-w-full whitespace-normal'
                        aria-label={
                          lifecycleText('archiveField') +
                          ' · ' +
                          (data?.model.fieldAliases?.[f.id] ?? f.name)
                        }
                        disabled={busy || profile.uncertain}
                        onClick={(event) =>
                          lifecycle.open(
                            { tableId: t.id, fieldId: f.id, mode: 'archive' },
                            event,
                          )
                        }
                      >
                        <FolderDown aria-hidden='true' />
                        {lifecycleText('archiveField')}
                      </Button>
                    )}
                  </div>
                ))}
          </Fragment>
        ))}
      {active && (active === 'new' || current) && (
        <TableDraft
          key={active}
          profile={profile}
          current={current}
          preset={preset === undefined ? undefined : (current?.name ?? preset)}
          close={() => select('')}
          openExisting={(tableId, fieldId) => setExisting({ tableId, fieldId })}
        />
      )}
      {editTable && editField && (
        <TableEdit
          key={editField.id}
          profile={profile}
          table={editTable}
          field={editField}
          close={() => setExisting(undefined)}
        />
      )}
      <Disclosure defaultOpen={!tables.length}>
        <CollapsibleTrigger>
          <Layers className='s8' />
          <span>Verfügbare Tabellen in allen drei Ablaufarten</span>
          <ChevronDown className='s8' />
        </CollapsibleTrigger>
        <CollapsibleContent keepMounted>{children}</CollapsibleContent>
      </Disclosure>
      <p>
        Eigene Felder und Rechte werden im persönlichen Fachprofil gespeichert.
      </p>
    </>
  );
}

const categories = [
  ['Unternehmen', 'Firmen und Ansprechpartner', Building2, 'crmCompanies'],
  ['Kontakte', 'Personen und Kontaktdaten', Contact, 'crmContacts'],
  [
    'Verkaufschancen',
    'Angebote und Verkaufsphasen',
    ChartNoAxesCombined,
    'crmOpportunities',
  ],
] as const;
export function DataTypes({
  profile,
  back,
  available,
}: {
  profile: ReturnType<typeof useOfficeProfile>;
  back: string;
  available: string[];
}) {
  const navigate = useNavigate();
  const { locale } = useLocale();
  const lifecycleText = officeTableLifecycleText(locale);
  const [choice, setChoice] = useState<string>();
  const [edit, setEdit] = useState<{
    table: Table;
    field?: Column;
  }>();
  const own = profile.tables.filter((t) => t.kind === 'Eigene Tabelle');
  const custom = own.filter(
    (t) => !categories.some(([label]) => label === t.name),
  );
  const [object, setObject] = useState(false);
  const lifecycle = useTableLifecycle(profile, (target) => {
    if (target.mode === 'restore' && !target.fieldId) {
      setObject(false);
      setChoice(target.tableId);
    }
  });
  // Legacy categories have a fixed CRM source key until a table exists.
  // Once linked, a rename must never select another table with the old name.
  const cards: [string, string, typeof Table2, string, Table | undefined][] = [
    ...categories.map(
      ([label, desc, icon, table]): [
        string,
        string,
        typeof Table2,
        string,
        Table | undefined,
      ] => [label, desc, icon, table, own.find((t) => t.name === label)],
    ),
    ...custom.map((t): [string, string, typeof Table2, string, Table] => [
      t.name,
      'Eigene Datenart',
      Table2,
      '',
      t,
    ]),
  ];
  const options = cards
    .filter(([, , , source]) => !source || available.includes(source))
    .map(([name, , , source, row]) => ({ id: row?.id ?? source, name, row }));
  const activeCard = options.find((item) => item.id === choice);
  const selected = activeCard?.row;
  const showEditor = object || !!activeCard;
  return (
    <main id='main' data-view-id='stock'>
      {lifecycle.dialog}
      {edit && (
        <TableEdit
          {...edit}
          profile={profile}
          close={() => setEdit(undefined)}
        />
      )}
      <div className='identity' id='identity' data-r9-part='identity'>
        {showEditor ? (
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            data-control-id='back'
            data-r9-control='back'
            className='plain'
            aria-label='Zurück'
            onClick={() => {
              setObject(false);
              setChoice(undefined);
            }}
          >
            <ArrowLeft />
          </Button>
        ) : (
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            className='plain'
            data-control-id='back'
            data-r9-control='back'
            aria-label='Zurück'
            onClick={() => void navigate(back)}
          >
            <ArrowLeft />
          </Button>
        )}
        <h1 className='grow' ref={lifecycle.fallback} tabIndex={-1}>
          {activeCard?.name ?? 'Tabellen und Felder'}
        </h1>
        {!showEditor && (
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            className='primary'
            data-control-id='addObject'
            data-r9-control='addObject'
            disabled={!profile.data}
            onClick={() => {
              setObject(true);
              setChoice('');
            }}
          >
            <Plus />
            Datenart anlegen
          </Button>
        )}
      </div>
      <div id='content'>
        {!showEditor ? (
          <>
            <p className='lead'>
              Wähle die Tabelle, in der du ein Feld ergänzen oder ändern
              möchtest.
            </p>
            <TableArchive profile={profile} open={lifecycle.open} />
            <div className='grid dataGrid'>
              {cards.map(([label, desc, Icon, table, row]) => {
                const columns = row?.fields.filter((f) => !f.archived) ?? [];
                const count = columns.length;
                return (
                  <section
                    key={row?.id ?? table}
                    className='dataCard card'
                    data-r9-part='record13'
                  >
                    <span className='icon'>
                      <Icon />
                    </span>
                    <h3>{label}</h3>
                    <p>{desc}</p>
                    <div className='columnList'>
                      <small>{count} eigene Felder</small>
                      {row &&
                        columns.map((f) => (
                          <div className='line' key={f.id}>
                            <Button
                              variant='ghost'
                              type='button'
                              data-office-action=''
                              className='grow plain'
                              data-control-id='editColumn'
                              data-lifecycle-original-field={f.id}
                              disabled={f.protected}
                              onClick={() => setEdit({ table: row, field: f })}
                            >
                              <Columns3 />
                              {profile.data?.model.fieldAliases?.[f.id] ??
                                f.name}
                              <small>{f.type}</small>
                            </Button>
                            {canArchiveField(profile, row, f) && (
                              <Button
                                variant='ghost'
                                type='button'
                                data-office-action=''
                                className='plain min-h-11'
                                data-control-id='archiveColumn'
                                disabled={profile.busy || profile.uncertain}
                                aria-label={
                                  lifecycleText('archiveField') +
                                  ' · ' +
                                  (profile.data?.model.fieldAliases?.[f.id] ??
                                    f.name)
                                }
                                onClick={(event) =>
                                  lifecycle.open(
                                    {
                                      tableId: row.id,
                                      fieldId: f.id,
                                      mode: 'archive',
                                    },
                                    event,
                                  )
                                }
                              >
                                <FolderDown aria-hidden='true' />{' '}
                                {lifecycleText('archiveField')}
                              </Button>
                            )}
                          </div>
                        ))}
                    </div>
                    <Button
                      variant='ghost'
                      type='button'
                      data-office-action=''
                      data-r9-control='addColumn'
                      data-control-id='addColumn'
                      data-lifecycle-original-table={row?.id}
                      className='tint'
                      disabled={
                        !profile.data || (!!table && !available.includes(table))
                      }
                      onClick={() => {
                        setObject(false);
                        setChoice(row?.id ?? table);
                      }}
                    >
                      <Plus />
                      Feld hinzufügen
                    </Button>
                    {row && (
                      <TableFormulaReport
                        profile={profile}
                        tableId={row.id}
                        locale={locale}
                      />
                    )}
                    {!table && row && (
                      <div className='line'>
                        <Button
                          variant='ghost'
                          type='button'
                          data-office-action=''
                          className='plain'
                          data-control-id='editObject'
                          onClick={() => setEdit({ table: row })}
                        >
                          Umbenennen
                        </Button>
                        {canArchiveTable(profile, row) && (
                          <Button
                            variant='ghost'
                            type='button'
                            data-office-action=''
                            className='plain min-h-11'
                            data-control-id='archiveObject'
                            aria-label={
                              lifecycleText('archiveTable') + ' · ' + row.name
                            }
                            disabled={profile.busy || profile.uncertain}
                            onClick={(event) =>
                              lifecycle.open(
                                { tableId: row.id, mode: 'archive' },
                                event,
                              )
                            }
                          >
                            {lifecycleText('archiveTable')}
                          </Button>
                        )}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
            <div className='note'>
              Name und Status sind geschützt. Eigene Felder kannst du hier
              bearbeiten und archivieren.
            </div>
            {profile.error && <p role='alert'>{profile.error}</p>}
          </>
        ) : (
          <div className='office-island office-settings r14-form'>
            {!object && (
              <OfficeSelect
                label='Tabelle'
                clearable={false}
                options={options}
                placeholder={''}
                data-control-id='pick.table'
                value={choice ?? ''}
                onChange={(next) => setChoice(next)}
              />
            )}
            {selected && (
              <div className='line'>
                {selected.fields
                  .filter((f) => !f.archived && !f.protected)
                  .map((f) => (
                    <Button
                      variant='ghost'
                      type='button'
                      data-office-action=''
                      key={f.id}
                      data-control-id='loadField'
                      onClick={() => setEdit({ table: selected, field: f })}
                    >
                      {profile.data?.model.fieldAliases?.[f.id] ?? f.name} ·
                      Bearbeiten
                    </Button>
                  ))}
              </div>
            )}
            <TablePanel
              key={choice}
              fields
              profile={profile}
              preset={activeCard?.name ?? ''}
              presetTableId={selected?.id}
              done={() => {
                setObject(false);
                setChoice(undefined);
              }}
            >
              {available.join(', ')}
            </TablePanel>
          </div>
        )}
      </div>
    </main>
  );
}
