import { FormulaField } from './office-formula-field.js';
import { formulaOptions, readyFormula } from './office-formula-model.js';
import { officeFormulaText } from '../../locales/office-formula.js';
import {
  formula,
  type Formula,
} from '../../../server/providers/crm/office-formula.js';
import { semanticOptions } from '../../../server/providers/crm/office-measure.js';
import { useCrmApi, useCrmText, useCrmQuery } from '#components/crm/api';
import { ApiClientError } from '@nocobase/app-client';
import type { Version } from './office-draft.js';
import {
  blocksFieldEdit,
  fieldUse,
  typeImpact,
} from '../../../server/providers/crm/office-field-impact.js';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Button } from '#components/ui/button';
import { PendingButton } from '#components/pending-button';
import { useLayoutEffect, useState, useRef } from 'react';
import { Panel } from './office-recipe-sources.js';
import { Options } from './office-table-draft.js';
import type {
  Table,
  Column,
  FieldOptions,
  useOfficeProfile,
} from './use-office-profile.js';

function semantics(options?: FieldOptions) {
  if (!options) return undefined;
  const { selection, ...base } = semanticOptions(options)!;
  return {
    ...base,
    ...(options.relationTableId && { relation: options.relationTableId }),
    ...(selection && {
      choices: '',
      initial: '',
      recordValue: '',
      selection: {
        version: selection.version,
        items: selection.items.map(({ id }) => id).sort(),
        initialIds: selection.initialIds,
        recordIds: selection.recordIds,
      },
    }),
  };
}

export function TableEdit({
  profile,
  table,
  field,
  close,
}: {
  profile: ReturnType<typeof useOfficeProfile>;
  table: Table;
  field?: Column;
  close: () => void;
}) {
  const [initialRevision, setInitialRevision] = useState(
    profile.data?.revision,
  );
  const [type, setType] = useState(field?.type);
  const [name, setName] = useState(field?.name ?? table.name);
  const [draftOptions, setDraftOptions] = useState(field?.options);
  const [restricted, setRestricted] = useState(table.restricted ?? '');
  const [historyEdits, setHistoryEdits] = useState(0);
  const [restored, setRestored] = useState<{
    scope: string;
    options: FieldOptions;
  }>();
  if (initialRevision === undefined && profile.data)
    setInitialRevision(profile.data.revision);

  const { text, language } = useCrmText();
  const isFormula = field?.type === 'Formel';
  const formulaText = officeFormulaText(language);
  const readableTable = isFormula
    ? profile.permitted.find((candidate) => candidate.id === table.id)
    : undefined;
  const columns = readableTable?.fields ?? [];
  const native = readableTable?.formulaNativeOperands;
  const historyScope =
    isFormula &&
    field?.options?.formula &&
    profile.user &&
    profile.data?.canReadTables &&
    profile.data.canChangeTables &&
    initialRevision === profile.data.revision &&
    columns.some(
      (column) =>
        column.id === field.id &&
        column.read &&
        !column.protected &&
        !column.archived,
    )
      ? JSON.stringify([
          profile.user,
          profile.data.profileId,
          profile.data.revision,
          profile.data.role,
          table.id,
          field.id,
          native,
          columns
            .filter((column) => column.read && !column.archived)
            .map((column) => column.id),
        ])
      : undefined;
  const restoredDraft =
    restored && restored.scope === historyScope ? restored : undefined;
  // A retired scope must not recover a previously loaded draft if it returns.
  if (restored && !restoredDraft) setRestored(undefined);
  const options = restoredDraft?.options ?? draftOptions;
  const formulaField = isFormula && field ? { ...field, options } : undefined;
  const formulaColumns = formulaField
    ? columns.map((column) =>
        column.id === formulaField.id ? formulaField : column,
      )
    : columns;
  const legacyFormula = isFormula && !field.options?.formula;
  const legacyLocked =
    legacyFormula &&
    !!(
      field.options?.initial.trim() ||
      field.options?.recordValue.trim() ||
      field.options?.measure
    );
  const invalidFormula =
    formulaField?.options?.formula &&
    !readyFormula(formulaField, formulaColumns, native);
  const versions = useCrmQuery<Version[]>(
    'systemSettings/officeFlows',
    Boolean(field),
  );
  const optionsChanged =
    JSON.stringify(semantics(options)) !==
    JSON.stringify(semantics(field?.options));
  const impact =
    field &&
    typeImpact(
      profile.tables,
      table,
      field,
      type ?? field.type,
      optionsChanged,
    );
  const stamps = field && profile.data?.model.fieldRevisions?.[field.id];
  const uses = (versions.data ?? []).flatMap((v) => {
    if (!field) return [];
    const use = fieldUse(
      v.definition,
      profile.data?.profileId ?? '',
      table,
      field,
    );
    if (!use) return [];
    const blocked =
      v.active && blocksFieldEdit(use, type !== field.type, optionsChanged);
    return [
      {
        v,
        blocked,
        blocksFormulaChange: v.active && blocksFieldEdit(use, false, true),
      },
    ];
  });
  const blocked = impact?.blocked || uses.some((entry) => entry.blocked);
  const [failed, setFailed] = useState(false);
  async function submit() {
    if (invalidFormula) return;
    setHistoryEdits((count) => count + 1);
    const change = field
      ? {
          action: 'reviseColumn',
          table: table.id,
          field: field.id,
          newType: type !== field.type ? type : undefined,
          name,
          options,
        }
      : { action: 'reviseTable', table: table.id, name, restricted };
    if (await profile.save(change, initialRevision)) close();
    else setFailed(true);
  }
  return (
    <Panel
      title={field ? 'Feld bearbeiten' : 'Datenart · lokale Erweiterung'}
      close={close}
    >
      <label className='grid min-w-0 gap-1 wrap-anywhere'>
        {field ? 'Bezeichnung' : 'Tabellenname'}
        <Input
          data-control-id={field ? 'value.fieldName' : 'value.objectName'}
          className='min-h-11 min-w-0'
          maxLength={64}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setHistoryEdits((count) => count + 1);
          }}
        />
      </label>
      {field ? (
        <>
          <OfficeSelect
            label={'Datentyp'}
            placeholder={'Datentyp'}
            clearable={false}
            data-control-id='pick.fieldType'
            value={type ?? ''}
            disabled={isFormula}
            onChange={(selectedValue) => setType(selectedValue)}
            options={Array.from(
              new Set([
                field.type,
                'Text',
                'Datum',
                'Datum und Uhrzeit',
                'Ganzzahl',
                'Dezimalzahl',
                'Währung',
                'Auswahlliste',
                'Mehrfachauswahl',
                'Ja/Nein',
              ]),
            ).map((v) => ({ id: v, name: v }))}
          />
          {impact && (
            <section className='grid min-w-0 gap-3 rounded-lg border border-border bg-muted/30 p-4 text-sm wrap-anywhere'>
              <code className='break-all text-xs text-muted-foreground'>
                {field.id}
              </code>
              <dl
                className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-2'
                aria-label={text('fieldRevision')}
              >
                {(
                  [
                    ['fieldDisplay', stamps?.display],
                    ['fieldDataType', stamps?.type],
                    ['fieldValue', stamps?.value],
                  ] as const
                ).map(([key, n]) => (
                  <div
                    key={key}
                    className='grid min-w-0 gap-1 rounded-md bg-card px-3 py-2'
                  >
                    <dt className='text-muted-foreground'>{text(key)}</dt>
                    <dd className='m-0 font-medium tabular-nums'>
                      {n ? 'r' + n : '—'}
                    </dd>
                  </div>
                ))}
              </dl>
              {type !== field.type && (
                <p
                  role='status'
                  className={impact.blocked ? 'text-destructive' : ''}
                >
                  {field.type} → {type} · {text('fieldValue')} × {impact.values}{' '}
                  · {text('fieldConflicts')} × {impact.conflicts}
                </p>
              )}
              <div>
                {text('fieldReferences')} ·{' '}
                {versions.isError || versions.isPending
                  ? '—'
                  : uses.length + impact.links.length}
              </div>
              {impact.links.map((id) => (
                <p key={id}>{profile.tables.find((t) => t.id === id)?.name}</p>
              ))}
              {impact.separateEdits && (
                <p role='alert' className='text-destructive'>
                  {text('fieldSeparateEdits')}
                </p>
              )}
              {uses.map(({ v, blocked: preventsEdit }) => (
                <p
                  role={preventsEdit ? 'alert' : undefined}
                  className={
                    preventsEdit
                      ? 'break-words text-destructive'
                      : 'break-words'
                  }
                  key={v.flowId + ':' + v.revision}
                >
                  {v.definition.name} · r{v.revision}
                  {v.active && ' · ' + text('active')}
                  {preventsEdit && ' · ' + text('fieldFlowConflict')}
                </p>
              ))}
            </section>
          )}
          {formulaField ? (
            legacyLocked ? (
              <p>{formulaText('legacy')}</p>
            ) : (
              <>
                <FormulaField
                  data-office-cluster='field'
                  field={formulaField}
                  columns={formulaColumns}
                  native={native}
                  aliases={profile.data?.model.fieldAliases}
                  locale={language}
                  disabled={
                    profile.busy || profile.data?.canChangeTables === false
                  }
                  legacy={legacyFormula}
                  change={(rule) => {
                    setHistoryEdits((count) => count + 1);
                    const next = formulaOptions(
                      options,
                      rule,
                      profile.data?.role,
                    );
                    if (restoredDraft)
                      setRestored({ ...restoredDraft, options: next });
                    else setDraftOptions(next);
                  }}
                />
                {historyScope &&
                  profile.data &&
                  !profile.busy &&
                  !profile.uncertain &&
                  !profile.schemaConflict &&
                  !uses.some((entry) => entry.blocksFormulaChange) && (
                    <PreviousFormula
                      key={JSON.stringify([historyScope, historyEdits])}
                      profileId={profile.data.profileId}
                      tableId={table.id}
                      fieldId={field.id}
                      revision={profile.data.revision}
                      text={formulaText}
                      load={(rule) =>
                        setRestored({
                          scope: historyScope,
                          options: formulaOptions(
                            options,
                            rule,
                            profile.data?.role,
                          ),
                        })
                      }
                      clear={() => setRestored(undefined)}
                    />
                  )}
              </>
            )
          ) : (
            <Options
              field={{ ...field, type: type ?? field.type, options }}
              relationTargets={profile.permitted}
              originalLocked={Boolean(
                field.options?.measure ||
                field.options?.recordValue.trim() ||
                field.options?.initial.trim(),
              )}
              change={setDraftOptions}
            />
          )}
        </>
      ) : (
        <OfficeSelect
          label={'Verfügbar für'}
          placeholder={'Alle erlaubten Rollen'}
          data-k='restricted'
          data-r9-control='F7.field.restricted'
          value={restricted}
          onChange={(selectedValue) => setRestricted(selectedValue)}
          options={[
            { id: 'Team', name: 'Team' },
            { id: 'Eigentümer', name: 'Eigentümer' },
          ]}
        />
      )}
      {failed && <p role='alert'>{profile.error || text('errors.conflict')}</p>}
      <Button
        variant='ghost'
        type='button'
        data-office-action=''
        className='primary h-auto min-h-11 max-w-full whitespace-normal'
        data-control-id={field ? 'save' : 'saveObject'}
        disabled={profile.busy || !name.trim() || blocked || !!invalidFormula}
        onClick={() => void submit()}
      >
        Speichern
      </Button>
    </Panel>
  );
}

function PreviousFormula({
  profileId,
  tableId,
  fieldId,
  revision,
  text,
  load,
  clear,
}: {
  profileId: string;
  tableId: string;
  fieldId: string;
  revision: number;
  text: ReturnType<typeof officeFormulaText>;
  load: (rule: Formula) => void;
  clear: () => void;
}) {
  const api = useCrmApi();
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Parameters<typeof text>[0]>();
  useLayoutEffect(() => () => request.current?.abort(), []);

  async function retrieve() {
    if (request.current) return;
    const active = new AbortController();
    request.current = active;
    setBusy(true);
    setStatus(undefined);
    const query = new URLSearchParams({
      profileId,
      tableId,
      fieldId,
      revision: String(revision),
    });
    try {
      const { data } = await api<{
        data: { previous: { revision: number; rule: Formula } | null };
      }>(
        `systemSettings/officeProfile/previousFormula?${query}`,
        'GET',
        undefined,
        undefined,
        active.signal,
      );
      if (active.signal.aborted) return;
      if (data.previous === null) {
        clear();
        setStatus('previousNone');
        return;
      }
      const rule = formula.safeParse(data.previous.rule);
      if (
        !rule.success ||
        !Number.isSafeInteger(data.previous.revision) ||
        data.previous.revision < 0 ||
        data.previous.revision >= revision
      ) {
        clear();
        setStatus('previousFailed');
        return;
      }
      load(rule.data);
      setStatus('previousLoaded');
    } catch (reason) {
      if (active.signal.aborted) return;
      clear();
      setStatus(
        reason instanceof ApiClientError && reason.status === 409
          ? 'previousChanged'
          : 'previousFailed',
      );
    } finally {
      request.current = null;
      if (!active.signal.aborted) setBusy(false);
    }
  }

  return (
    <div className='grid min-w-0 justify-items-start gap-1'>
      <PendingButton
        type='button'
        variant='outline'
        className='min-h-11 max-w-full whitespace-normal'
        busy={busy}
        pendingLabel={text('previousLoading')}
        longWaitLabel={text('reportLongWait')}
        onClick={() => void retrieve()}
      >
        {text('previousLoad')}
      </PendingButton>
      {status && <p role='status'>{text(status)}</p>}
    </div>
  );
}
