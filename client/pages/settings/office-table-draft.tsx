import { fieldVisible } from '../../../server/providers/crm/office-modul-fields.js';
import { FormulaField } from './office-formula-field.js';
import { draftFormula, formulaOptions, readyFormula } from './office-formula-model.js';
import { MeasureOptions } from './office-measurement.js';
import { deadlineChoices } from './office-case-mapping.js';
import { CaseMappingForm } from './office-case-mapping-form.js';
import {Button} from '#components/ui/button';
import {Input} from '#components/ui/input';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import { OfficeSelect } from '#components/office/OfficeSelect';
import {Checkbox} from '#components/ui/checkbox';
import {ValidatedInput} from '#components/office/validated-input';
import { CalendarPicker } from './office-calendar.js';
import { useCrmApi, useCrmText } from '../../components/crm/api.js';
import { ApiClientError, createUuid } from '@nocobase/app-client';
import { useState, useRef } from 'react';
import { useOfficeDialogText } from './office-b-editor.js';
import { OfficeCapacityExtension } from './office-capacity-view.js';
import { capacityText } from '../../locales/office-capacity.js';
import { compareFieldNames } from '../../../server/providers/crm/office-field-comparison.js';
import { officeFieldComparisonText } from '../../locales/office-field-comparison.js';
import {
  FieldNameComparison,
  type FieldComparisonChoice,
} from './office-field-name-comparison.js';
import type {
  Table,
  Column,
  FieldOptions,
  useOfficeProfile,
} from './use-office-profile.js';
const defaults: FieldOptions = {
  fieldEN: '',
  choices: '',
  currency: '',
  relation: 'Unternehmen',
  mandatory: false,
  initial: '',
  recordValue: '',
  visible: ['Vertrieb'],
  legacy: false,
};
const split = (value: string) => value.split(',').map((part) => part.trim());

function selectionFromLabels(options: FieldOptions, ids = new Map<string, string>()) {
  const choices = split(options.choices);
  const initial = options.initial.trim() ? split(options.initial) : [];
  const record = options.recordValue.trim() ? split(options.recordValue) : [];
  if (
    choices.some((label) => !label) ||
    new Set(choices.map((label) => label.toLowerCase())).size !== choices.length ||
    [...initial, ...record].some((label) => !choices.includes(label))
  ) return undefined;
  const items = choices.map((label) => {
    const id = ids.get(label) ?? createUuid();
    ids.set(label, id);
    return { id, label };
  });
  return {
    version: 1 as const,
    items,
    initialIds: initial.map((label) => ids.get(label)!),
    recordIds: record.map((label) => ids.get(label)!),
  };
}
export function Options({
  field,
  change,
  originalLocked = false,
  relationTargets = [],
  preparation = false,
}: {
  field: Column;
  preparation?: boolean;
  originalLocked?: boolean;
  change: (o: FieldOptions) => void;
  relationTargets?: readonly Pick<Table, 'id' | 'name'>[];
}) {
  const o = field.options ?? defaults;
  const copy = useOfficeDialogText();
  const [newChoice, setNewChoice] = useState('');
  const choices = split(o.choices).filter(Boolean);
  const choiceBinding = o.selection;
  const choiceInputs = [
    ['initial', 'initialIds'],
    ['recordValue', 'recordIds'],
  ] as const;
  function applySelection(selection: NonNullable<FieldOptions['selection']>) {
    const labels = new Map(selection.items.map(({ id, label }) => [id, label]));
    change({
      ...o,
      selection,
      choices: selection.items.map(({ label }) => label).join(', '),
      initial: selection.initialIds.map((id) => labels.get(id)).join(', '),
      recordValue: selection.recordIds.map((id) => labels.get(id)).join(', '),
    });
  }
  function bindLegacyChoices() {
    const binding = selectionFromLabels(o);
    if (binding) applySelection(binding);
  }
  function multi(k: 'initial' | 'recordValue') {
    const values = split(o[k]).filter(Boolean);
    const kind = k === 'initial' ? 'initialIds' : 'recordIds';
    const items = choiceBinding?.items ?? Array.from(new Set(choices)).map((label) => ({ id: label, label }));
    return (
      field.type === 'Mehrfachauswahl' && (
        <div data-multi={k}>
          {items.map(({ id, label }) => {
            const selected = choiceBinding?.[kind] ?? values;
            const next = () => selected.includes(id)
              ? selected.filter((item) => item !== id)
              : [...selected, id];
            return (
            <Button variant='ghost' data-office-action=''
              type='button'
              key={id}
              data-control-id='multiCell'
              aria-pressed={selected.includes(id)}
              onClick={() => choiceBinding
                ? applySelection({ ...choiceBinding, [kind]: next() })
                : change({ ...o, [k]: next().join(', ') })}
            >
              {label}
            </Button>
          ); })}
        </div>
      )
    );
  }
  function text(
    k:
      | 'fieldEN'
      | 'choices'
      | 'currency'
      | 'relation'
      | 'initial'
      | 'recordValue',
    title: string,
  ) {
    const valueKey = choiceInputs.find(([value]) => value === k)?.[1];
    if (choiceBinding && valueKey && field.type === 'Auswahlliste') return (
      <OfficeSelect
        label={title}
        placeholder={copy('Leer', 'Empty')}
        data-control-id={'value.' + k}
        value={choiceBinding[valueKey][0] ?? ''}
        onChange={(selectedValue) =>
          applySelection({
            ...choiceBinding,
            [valueKey]: selectedValue ? [selectedValue] : [],
          })
        }
        options={choiceBinding.items.map(({ id, label }) => ({ id, name: label }))}
      />
    );
    return (
      <label>
        {title}
        <Input
          data-control-id={'value.' + k}
          maxLength={
            k === 'currency'
              ? 3
              : k === 'fieldEN' || k === 'relation'
                ? 64
                : k === 'choices'
                  ? 1000
                  : 500
          }
          value={o[k]}
          readOnly={Boolean((choiceBinding && (k === 'choices' || valueKey)) ||
            (k === 'relation' && o.relationTableId))}
          onChange={(e) =>
            change({
              ...o,
              [k]:
                k === 'currency'
                  ? e.target.value.toUpperCase()
                  : e.target.value,
            })
          }
        />
      </label>
    );
  }
  function date(k: 'initial' | 'recordValue') {
    return (
      ['Datum', 'Datum und Uhrzeit'].includes(field.type) && (
        <Disclosure data-date-cell={k}>
          <CollapsibleTrigger>Kalender öffnen</CollapsibleTrigger><CollapsibleContent keepMounted>
          <CalendarPicker
            cell
            clock={field.type === 'Datum und Uhrzeit'}
            value={o[k]}
            clearProbe={() => change({ ...o })}
            change={(value) => change({ ...o, [k]: value })}
          />
        </CollapsibleContent></Disclosure>
      )
    );
  }
  return (
    <div data-stock-options=''>
      {!preparation && text('fieldEN', 'Englischer Name')}
      {['Auswahlliste', 'Mehrfachauswahl'].includes(field.type) && (
        <>
          {!preparation && text('choices', 'Optionen')}
          {!choiceBinding && choices.length > 0 && (
              <Button type='button' variant='outline' onClick={bindLegacyChoices}>
                {copy('Optionen fest zuordnen', 'Use stable option bindings')}
              </Button>
            )}
          {(choiceBinding?.items ?? choices.map((label, index) => ({ id: String(index), label }))).map(({ id, label: v }, i) => (
            <div
              className='line'
              key={id}
            >
              {choiceBinding ? <Input aria-label={copy('Optionsname', 'Option name') + ' ' + (i + 1)}
                value={v} maxLength={500}
                onChange={(event) => applySelection({ ...choiceBinding, items: choiceBinding.items.map((item) =>
                  item.id === id ? { ...item, label: event.target.value } : item) })} /> : v}
              <Button variant='ghost' data-office-action=''
                type='button'
                data-control-id='optionUp'
                disabled={!i}
                onClick={() => {
                  if (choiceBinding) {
                    const items = [...choiceBinding.items];
                    [items[i - 1], items[i]] = [items[i], items[i - 1]];
                    applySelection({ ...choiceBinding, items });
                    return;
                  }
                  const a = [...choices];
                  a.splice(i, 1);
                  a.splice(i - 1, 0, v);
                  change({ ...o, choices: a.join(', ') });
                }}
              >
                Nach oben
              </Button>
              <Button variant='ghost' data-office-action=''
                type='button'
                data-control-id='optionDrop'
                disabled={choiceBinding
                  ? choiceBinding.items.length === 1 || [...choiceBinding.initialIds, ...choiceBinding.recordIds].includes(id)
                  : [o.initial, o.recordValue].some((s) => split(s).includes(v))}
                onClick={() => choiceBinding
                  ? applySelection({ ...choiceBinding, items: choiceBinding.items.filter((item) => item.id !== id) })
                  : change({
                    ...o,
                    choices: choices
                      .filter((_, index) => index !== i)
                      .join(', '),
                  })
                }
              >
                Entfernen
              </Button>
            </div>
          ))}
          {choiceBinding && <div className='line'>
            <Input aria-label={copy('Neue Option', 'New option')} maxLength={500} value={newChoice}
              onChange={(event) => setNewChoice(event.target.value)} />
            <Button type='button' variant='outline' disabled={!newChoice.trim() || newChoice.includes(',') ||
              choiceBinding.items.some(({ label }) => label.toLowerCase() === newChoice.trim().toLowerCase())}
              onClick={() => {
                applySelection({ ...choiceBinding, items: [...choiceBinding.items, { id: createUuid(), label: newChoice.trim() }] });
                setNewChoice('');
              }}>{copy('Option hinzufügen', 'Add option')}</Button>
          </div>}
        </>
      )}
      {field.type === 'Währung' && text('currency', 'Währungscode, z. B. EUR')}
      {field.type === 'Beziehung' && <>
        {!preparation && text('relation', 'Beziehung')}
        {!!relationTargets.length && <OfficeSelect
          label={copy('Zieltabelle', 'Target table')}
          placeholder={copy('Tabelle wählen', 'Choose table')}
          clearable={false}
          value={o.relationTableId ?? ''}
          disabled={originalLocked && !!o.relationTableId}
          onChange={(selectedValue) => {
            const target = relationTargets.find(({ id }) => id === selectedValue);
            if (target)
              change({ ...o, relation: target.name, relationTableId: target.id });
          }}
          options={relationTargets.map(({ id, name }) => ({ id, name }))}
        />}
      </>}
      {!preparation && <OfficeSelect
        label={'Pflichtfeld'}
        placeholder={'Pflichtfeld'}
        clearable={false}
        data-control-id='pick.mandatory'
        value={o.mandatory ? 'Pflicht' : 'Optional'}
        onChange={(selectedValue) =>
          change({ ...o, mandatory: selectedValue === 'Pflicht' })
        }
        options={[
          { id: 'Optional', name: 'Optional' },
          { id: 'Pflicht', name: 'Pflicht' },
        ]}
      />}
      {(['Zahl', 'Dezimalzahl', 'Ganzzahl'].includes(field.type) || o.measure) && (
        <MeasureOptions
          type={field.type}
          options={o}
          originalLocked={originalLocked}
          change={change}
        />
      )}
      {!preparation && <>
      {text('initial', 'Standardwert')}
      {date('initial')}
      {multi('initial')}
      <fieldset>
        <legend>Sichtbar für · Musterrollen</legend>
        {['Vertrieb', 'Leitung'].map((v) => (
          <label key={v}>
            <Checkbox

              data-control-id='pick.visible'
              checked={o.visible.includes(v)}
              onCheckedChange={(checkedNow) =>
                change({
                  ...o,
                  visible: checkedNow
                    ? [...o.visible, v]
                    : o.visible.filter((t) => t !== v),
                })
              }
            />
            {v}
          </label>
        ))}
      </fieldset>
      <OfficeSelect
        label={'Bestehende Einträge'}
        placeholder={'Bestehende Einträge'}
        clearable={false}
        data-control-id='pick.legacy'
        value={
          o.legacy ? 'Gültigen Vorgabewert ergänzen' : 'Vor Aktivierung prüfen'
        }
        onChange={(selectedValue) =>
          change({
            ...o,
            legacy: selectedValue === 'Gültigen Vorgabewert ergänzen',
          })
        }
        options={[
          { id: 'Vor Aktivierung prüfen', name: 'Vor Aktivierung prüfen' },
          {
            id: 'Gültigen Vorgabewert ergänzen',
            name: 'Gültigen Vorgabewert ergänzen',
          },
        ]}
      />
      {text('recordValue', 'Datensatzwert')}
      {date('recordValue')}
      {multi('recordValue')}
      <p>
        Vorschau · {o.recordValue || (o.legacy && o.initial) || 'Leer'} ·{' '}
        {o.visible.join(', ') || 'Keine Rolle'}
      </p>
      </>}
    </div>
  );
}
function field(name = ''): Column {
  return { id: createUuid(), name, type: 'Text', read: true, write: true };
}
export function TableDraft({
  profile,
  current,
  preset,
  close,
  openExisting,
}: {
  profile: ReturnType<typeof useOfficeProfile>;
  current?: Table;
  preset?: string;
  close: () => void;
  openExisting?: (tableId: string, fieldId: string) => void;
}) {
  const { save, tables, busy } = profile;
  const api = useCrmApi();
  const { language } = useCrmText();
  const copy = capacityText(language);
  const comparisonText = officeFieldComparisonText(language);
  const comparisonCopy = comparisonText.label;
  const tableId = useRef<string | null>(null);
  const optionIds = useRef(new Map<string, Map<string, string>>());
  const epoch = useRef(0);
  const aliasPending = useRef(false);
  const [aliasSaving, setAliasSaving] = useState(false);
  const [aliasFailed, setAliasFailed] = useState(false);
  const [review, setReview] = useState<{
    basis: string;
    choices: Record<string, FieldComparisonChoice>;
  }>();
  const [checked, setChecked] = useState<{
    revision: number;
    fields: number;
  }>();
  const [checking, setChecking] = useState(false);
  const [probeConflict, setProbeConflict] = useState(false);
  const [saveAttempted, setSaveAttempted] = useState(false);
  const [existingTableId, setExistingTableId] = useState('');
  const [existingFieldId, setExistingFieldId] = useState('');
  const [caseRevision, setCaseRevision] = useState<number>();
  const mapping = caseRevision !== undefined;
  const stale = mapping && caseRevision !== profile.data?.revision;
  const unchecked = mapping && (stale || checked?.revision !== caseRevision);
  function invalidate() {
    epoch.current++;
    setChecked(undefined);
    setWarning('');
    setProbeConflict(false);
    setSaveAttempted(false);
    setAliasFailed(false);
  }
  const [restricted, setRestricted] = useState('');
  const [name, setName] = useState(preset ?? '');
  const newField = (label = '') =>
    preset !== undefined
      ? { ...field(label), type: 'Datum', options: defaults }
      : field(label);
  const [fields, setFields] = useState(() => [newField()]);
  const [keys, setKeys] = useState<string[]>([]);
  const [parent, setParent] = useState('');
  const [link, setLink] = useState<NonNullable<Table['link']>>('1 : n');
  const [join, setJoin] = useState('');
  const [remote, setRemote] = useState('');
  const [conflict, setConflict] =
    useState<NonNullable<Table['conflict']>>('Rückfrage');
  const [warning, setWarning] = useState('');
  const target = tables.find((t) => t.id === parent);
  const names = [...(current?.fields ?? []), ...fields].map((f) =>
    f.name.trim().toLowerCase(),
  );
  const problem =
    preset &&
    fields.some((f) => ['name', 'status'].includes(f.name.trim().toLowerCase()))
      ? 'Name und Status sind geschützt.'
      : new Set(names).size !== names.length
        ? 'Bitte eindeutige Feldnamen verwenden.'
        : !current &&
            tables.some(
              (t) => t.name.toLowerCase() === name.trim().toLowerCase(),
            )
          ? 'Dieser Tabellenname ist bereits vergeben.'
          : '';
  const permitted = profile.permitted ?? [];
  const readableTable = current?.kind === 'Eigene Tabelle'
    ? permitted.find(({ id }) => id === current.id)
    : undefined;
  const native = current
    ? readableTable?.formulaNativeOperands
    : profile.data?.formulaNativeOperands;
  const canChange = profile.data?.canChangeTables !== false;
  const formulaColumns = [
    ...(readableTable?.fields ?? []),
    ...fields.map((column) =>
      fieldVisible(column, profile.data?.role)
        ? column : { ...column, read: false },
    ),
  ];
  const unfinishedFormula = fields.some((column) =>
    column.type === 'Formel' && !readyFormula(column, formulaColumns, native),
  );
  const comparisons = compareFieldNames(
    readableTable,
    fields,
    profile.data?.model?.fieldAliases,
  );
  const preparedDeadline = mapping
    ? fields.find(
        ({ options }) =>
          options && options.fieldEN === `case.${options.recordValue}.deadlineField`,
      )?.options?.recordValue
    : undefined;
  const separateDeadline =
    preparedDeadline &&
    !stale &&
    canChange &&
    readableTable &&
    profile.data?.role === 'Eigentümer' &&
    profile.data.canReadTables
      ? deadlineChoices(readableTable).find(({ id }) => id === preparedDeadline)
      : undefined;
  const basis = JSON.stringify([
    profile.user, profile.data?.profileId, profile.data?.revision,
    profile.data?.role, canChange, readableTable?.id, fields, comparisons,
    separateDeadline?.id, separateDeadline?.name,
  ]);
  if (review && review.basis !== basis) setReview(undefined);
  const choices = review?.basis === basis ? review.choices : {};
  const purposes = Object.fromEntries(
    comparisons.flatMap(({ id }) => {
      const reason = choices[id]?.purpose?.trim();
      return reason && reason.length >= 3 && reason.length <= 180
        ? [[id, reason]] : [];
    }),
  );
  const unresolved = comparisons.some(({ id }) => !Object.hasOwn(purposes, id));
  const singleAlias = canChange && !!profile.data && fields.length === 1 && !mapping;
  function updateChoice(id: string, choice: FieldComparisonChoice) {
    invalidate();
    setReview({ basis, choices: { ...choices, [id]: choice } });
  }
  const canSuggestReasons = comparisons.some(
    ({ id }) => choices[id]?.purpose === undefined,
  );
  function suggestDeadlineReasons() {
    if (!separateDeadline || busy || checking || aliasSaving || !canSuggestReasons)
      return;
    invalidate();
    setReview((previous) => {
      const currentChoices = previous?.basis === basis ? previous.choices : {};
      const reasons = Object.fromEntries(
        comparisons
          .filter(({ id }) => currentChoices[id]?.purpose === undefined)
          .map(({ id, name }) => [
            id,
            {
              purpose: comparisonText
                .deadlineReason(separateDeadline.name, name)
                .slice(0, 180)
                .trimEnd(),
            },
          ]),
      );
      return { basis, choices: { ...currentChoices, ...reasons } };
    });
  }
  async function applyAlias(field: string) {
    const proposed = comparisons[0];
    const revision = profile.data?.revision;
    if (
      !current || !readableTable || revision === undefined || !singleAlias ||
      busy || checking || aliasPending.current ||
      !proposed?.matches.some((match) => match.id === field && match.compatible)
    ) return;
    aliasPending.current = true;
    setAliasSaving(true);
    invalidate();
    try {
      const saved = await save(
        { action: 'fieldAlias', table: current.id, field, label: proposed.name },
        revision,
      );
      if (saved) close();
      else setAliasFailed(true);
    } catch {
      setAliasFailed(true);
    } finally {
      aliasPending.current = false;
      setAliasSaving(false);
    }
  }
  const candidateTables = permitted.filter(
    (t) =>
      (!current || t.id === current.id) &&
      t.fields.some((f) => !f.protected && !f.archived),
  );
  const existingTable =
    candidateTables.find(({ id }) => id === existingTableId) ??
    candidateTables.find(
      (t) => !current && t.name.trim().toLowerCase() === name.trim().toLowerCase(),
    ) ??
    candidateTables[0];
  const existingFields =
    existingTable?.fields.filter((f) => !f.protected && !f.archived) ?? [];
  const draftedNames = new Set(fields.map((f) => f.name.trim().toLowerCase()));
  const existingField =
    existingFields.find(({ id }) => id === existingFieldId) ??
    existingFields.find((f) => draftedNames.has(f.name.trim().toLowerCase()));
  const canOpenExisting =
    openExisting &&
    existingTable &&
    (problem || probeConflict || (saveAttempted && profile.schemaConflict));
  function patch(id: string, change: Partial<Column>) {
    if (aliasPending.current) return;
    invalidate();
    setWarning('');
    setFields((prev) =>
      prev.map((f) => (f.id === id ? { ...f, ...change } : f)),
    );
  }
  function used(id: string) {
    return keys.includes(id) || join === id;
  }
  function remove(id: string) {
    if (aliasPending.current) return;
    if (used(id)) {
      setWarning('Zuerst Schlüssel oder Beziehung ändern.');
      return;
    }
    setWarning('');
    invalidate();
    setFields(fields.filter((f) => f.id !== id));
  }
  async function submit(probe = false) {
    if (
      problem || unresolved || unfinishedFormula || aliasPending.current || (!probe && !canChange) ||
      stale || (!probe && unchecked) ||
      busy ||
      !fields.length ||
      (parent && (!target || !join || !remote))
    )
      return;
    const clean = fields.map((f) => {
      const name = f.name.trim();
      if (!f.options || f.options.selection || !['Auswahlliste', 'Mehrfachauswahl'].includes(f.type))
        return { ...f, name };
      const ids = optionIds.current.get(f.id) ?? new Map<string, string>();
      optionIds.current.set(f.id, ids);
      return { ...f, name, options: { ...f.options, selection: selectionFromLabels(f.options, ids) } };
    });
    const next = current
      ? tables.map((t) =>
          t.id === current.id ? { ...t, fields: [...t.fields, ...clean] } : t,
        )
      : [
          ...tables,
          {
            id: (tableId.current ??= createUuid()),
            name: name.trim(),
            kind: 'Eigene Tabelle',
            ...(restricted && { restricted }),
            fields: clean,
            key: keys,
            conflict,
            ...(parent && { parent, remote, link, join }),
          },
        ];
    if (probe) {
      if (!profile.data) return;
      invalidate();
      const token = epoch.current;
      setChecking(true);
      try {
        const response = await api<{
          data: { revision: number; fields: number };
        }>('systemSettings/officeProfile/probe', 'POST', {
          profileId: profile.data.profileId,
          revision: profile.data.revision,
          tables: next,
          ...(Object.keys(purposes).length && { purposes }),
        });
        if (epoch.current === token) setChecked(response.data);
      } catch (reason) {
        if (epoch.current === token) {
          setWarning(
            'Probe nicht bestanden. Namen, Rechte, Schlüssel, Beziehung und aktuelle Version prüfen.',
          );
          if (reason instanceof ApiClientError && reason.status === 409) {
            setProbeConflict(true);
            await profile.reload();
          }
        }
      } finally {
        setChecking(false);
      }
    } else {
      setSaveAttempted(true);
      if (await save({
        action: 'schema',
        tables: next,
        ...(Object.keys(purposes).length && { purposes }),
      })) close();
    }
  }
  return (
    <form
      data-table-draft=''
      aria-busy={aliasSaving}
      onChangeCapture={(event) => {
        if (!(event.target as Element).closest(
          '[data-existing-field-picker], [data-field-name-comparison]',
        ))
          invalidate();
      }}
      className='r-advice grid gap-2'
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <strong>
        {current ? current.name + ' erweitern' : 'Eigene Tabelle'}
      </strong>
      <OfficeCapacityExtension
        capacity={profile.capacity}
        tableId={current?.id}
      />
      {current?.restricted === 'Eigentümer' &&
        current.kind === 'Eigene Tabelle' &&
        profile.data?.role === 'Eigentümer' &&
        profile.data.canReadTables &&
        (mapping || (fields.length === 1 && !fields[0].name &&
          (!fields[0].options || fields[0].options === defaults))) &&
        current.fields.some((f) => f.type === 'Datum') &&
        (!current.fields.some((f) => f.options?.fieldEN.startsWith('case.')) ||
          deadlineChoices(current).length > 0) && (
          <CaseMappingForm
            key={profile.data.profileId}
            revision={profile.data.revision}
            profileId={profile.data.profileId}
            table={current}
            prepared={mapping}
            stale={stale}
            prepare={(next) => {
              invalidate();
              setCaseRevision(next ? profile.data?.revision : undefined);
              setFields(next ?? [newField()]);
            }}
          />
        )}
      {!current && (
        <section className='band13' aria-label='Grundlagen'>
          <h3>Grundlagen</h3>
          <div className='inside13'>
            <label>
              Tabellenname
              <ValidatedInput
                readOnly={!!preset}
                data-control-id={preset === '' ? 'value.objectName' : undefined}
                aria-label='Tabellenname'
                maxLength={64}
                mandatory
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <OfficeSelect
              label={'Verfügbar für'}
              placeholder={'Alle erlaubten Rollen'}
              data-k='restricted'
              data-r9-control='F7.field.restricted'
              value={restricted}
              onChange={(selectedValue) => {
                invalidate();
                setRestricted(selectedValue);
              }}
              options={[
                { id: 'Team', name: 'Team' },
                { id: 'Eigentümer', name: 'Eigentümer' },
              ]}
            />
          </div>
        </section>
      )}
      {!mapping && <Disclosure defaultOpen>
        <CollapsibleTrigger>Felder &amp; Rechte · {fields.length}</CollapsibleTrigger><CollapsibleContent keepMounted>
        {fields.map((f, i) => {
          const attr = (k: string) => ({
            'data-r9-control': 'F7.field.fields.' + i + '.' + k,
          });
          return (
            <Disclosure key={f.id} defaultOpen={i === fields.length - 1}>
              <CollapsibleTrigger>
                {f.name || 'Neues Feld'} · {f.type}
              </CollapsibleTrigger><CollapsibleContent keepMounted>
              <label>
                Bezeichnung
                <ValidatedInput
                  {...attr('name')}
                  data-control-id='value.fieldName'
                  aria-label={i ? 'Feldname ' + (i + 1) : 'Feldname'}
                  maxLength={64}
                  mandatory
                  disabled={aliasSaving}
                  value={f.name}
                  onChange={(e) => patch(f.id, { name: e.target.value })}
                />
              </label>
              <OfficeSelect
                label={'Datentyp'}
                placeholder={'Datentyp'}
                clearable={false}
                {...attr('type')}
                data-control-id='pick.fieldType'
                aria-label={i ? 'Datenart ' + (i + 1) : 'Datenart'}
                value={f.type}
                disabled={aliasSaving}
                onChange={(selectedValue) => {
                  const type = selectedValue;
                  const role = profile.data?.role;
                  const visibility = role === 'Eigentümer' ? 'Leitung' : 'Vertrieb';
                  const existingVisibility =
                    f.options?.visible === defaults.visible ? [] : f.options?.visible;
                  const options =
                    type === 'Formel'
                      ? {
                          ...formulaOptions(f.options, draftFormula, role),
                          visible: [
                            ...new Set([...(existingVisibility ?? []), visibility]),
                          ],
                        }
                      : f.options && {
                          ...f.options,
                          formula: undefined,
                          selection: ['Auswahlliste', 'Mehrfachauswahl'].includes(type)
                            ? f.options.selection
                            : undefined,
                          relationTableId:
                            type === 'Beziehung' ? f.options.relationTableId : undefined,
                        };
                  patch(f.id, {
                    type,
                    options,
                    ...(type === 'Formel' && { write: false }),
                  });
                }}
                options={(preset !== undefined
                  ? [
                      'Datum',
                      'Datum und Uhrzeit',
                      'Text',
                      'Auswahlliste',
                      'Ganzzahl',
                      'Dezimalzahl',
                      'Währung',
                      'Ja/Nein',
                      'Mehrfachauswahl',
                      'Beziehung',
                      'Formel',
                    ]
                  : [
                      'Text',
                      'Datum',
                      'Zahl',
                      'Beziehung',
                      'Formel',
                      'Ja / Nein',
                      'E-Mail',
                      'Betrag',
                    ]
                ).map((v) => ({ id: v, name: v }))}
              />
              {f.type === 'Formel' ? (
                <FormulaField
                  data-office-cluster='field'
                  field={f}
                  columns={formulaColumns}
                  native={native}
                  locale={language}
                  aliases={profile.data?.model.fieldAliases}
                  disabled={busy || checking || aliasSaving || !canChange}
                  change={(rule) => patch(f.id, {
                    options: formulaOptions(f.options, rule, profile.data?.role),
                    write: false,
                  })}
                />
              ) : preset !== undefined && (
                <Options
                  field={f}
                  relationTargets={profile.permitted}
                  change={(options) => patch(f.id, { options })}
                />
              )}
              <label>
                <Checkbox
                  {...attr('read')}

                  checked={f.read}
                  disabled={used(f.id)}
                  onCheckedChange={(checkedNow) =>
                    patch(f.id, {
                      read: checkedNow,
                      write: checkedNow && f.write,
                    })
                  }
                />
                Lesen
              </label>
              <label>
                <Checkbox
                  {...attr('write')}

                  checked={f.write}
                  disabled={!f.read || f.type === 'Formel'}
                  onCheckedChange={(checkedNow) => patch(f.id, { write: checkedNow })}
                />
                Ändern
              </label>
              <Disclosure>
                <CollapsibleTrigger>Technische Kennung</CollapsibleTrigger><CollapsibleContent keepMounted>
                <small>{f.id}</small>
              </CollapsibleContent></Disclosure>
              <Button variant='ghost' data-office-action=''
                type='button'
                data-r9-control='F7.removeField'
                disabled={aliasSaving || fields.length === 1}
                onClick={() => remove(f.id)}
              >
                Feld entfernen
              </Button>
            </CollapsibleContent></Disclosure>
          );
        })}
        <Button variant='ghost' data-office-action=''
          type='button'
          data-r9-control='F7.addField'
          disabled={aliasSaving || fields.length + (current?.fields.length ?? 0) >= 120}
          onClick={() => {
            invalidate();
            setFields([...fields, newField('Feld ' + (fields.length + 1))]);
          }}
        >
          ＋ Feld ergänzen
        </Button>
      </CollapsibleContent></Disclosure>}
      {!current && (
        <section className='band13' aria-label='Zuordnung'>
          <h3>Zuordnung</h3>
          <div className='inside13'>
            <fieldset>
              <legend>Eindeutiger Schlüssel</legend>
              {fields.map((f) => (
                <label key={f.id}>
                  <Checkbox

                    data-r9-control='F7.field.key'
                    disabled={!f.read}
                    checked={keys.includes(f.id)}
                    onCheckedChange={(checkedNow) => {
                      setWarning('');
                      setKeys(
                        checkedNow
                          ? [...keys, f.id]
                          : keys.filter((id) => id !== f.id),
                      );
                    }}
                  />
                  {f.name || 'Neues Feld'}
                </label>
              ))}
            </fieldset>
            <Disclosure>
              <CollapsibleTrigger>Beziehung{target ? ' · ' + target.name : ''}</CollapsibleTrigger><CollapsibleContent keepMounted>
              <OfficeSelect
                label={'Verknüpft mit'}
                placeholder={'Ohne Beziehung'}
                aria-label='Übergeordnete Tabelle'
                data-r9-control='F7.field.parent'
                value={parent}
                onChange={(selectedValue) => {
                  setParent(selectedValue);
                  setJoin('');
                  setRemote('');
                  setWarning('');
                }}
                options={tables
                  .filter((t) => t.fields.some((f) => f.read && !f.archived))
                  .map((t) => ({ id: t.id, name: t.name }))}
              />
              {target && (
                <>
                  <OfficeSelect
                    label={'Kardinalität'}
                    placeholder={'Kardinalität'}
                    clearable={false}
                    data-r9-control='F7.field.link'
                    value={link}
                    onChange={(selectedValue) => setLink(selectedValue as typeof link)}
                    options={['1 : n', '1 : 1', 'n : m'].map((t) => ({ id: t, name: t }))}
                  />
                  {(
                    [
                      ['join', 'Dieses Feld', fields, join, setJoin],
                      [
                        'remote',
                        'Dortiges Feld',
                        target.fields,
                        remote,
                        setRemote,
                      ],
                    ] as const
                  ).map(([k, title, list, value, set]) => (
                    <OfficeSelect
                      label={title}
                      placeholder={'Bitte wählen'}
                      key={k}
                      data-r9-control={'F7.field.' + k}
                      required
                      value={value}
                      onChange={(selectedValue) => {
                        set(selectedValue);
                        setWarning('');
                      }}
                      options={list
                        .filter((f) => f.read && !f.archived)
                        .map((f) => ({ id: f.id, name: f.name }))}
                    />
                  ))}
                </>
              )}
            </CollapsibleContent></Disclosure>
            <OfficeSelect
              label={'Mehrere Treffer'}
              placeholder={'Mehrere Treffer'}
              clearable={false}
              data-r9-control='F7.field.conflict'
              value={conflict}
              onChange={(selectedValue) => setConflict(selectedValue as typeof conflict)}
              options={['Rückfrage', 'Anhalten', 'Nur anzeigen'].map((t) => ({
                id: t,
                name: t,
              }))}
            />
          </div>
        </section>
      )}
      {!!comparisons.length && (
        <section aria-label={comparisonCopy('title')} className='grid min-w-0 gap-2'>
          {canChange && fields.length > 1 && comparisons.some(({ matches }) => matches.some(({ compatible }) => compatible)) && (
            <p>{comparisonCopy('separate')}</p>
          )}
          {separateDeadline && (
            <>
              <Button
                type='button'
                variant='outline'
                disabled={busy || checking || aliasSaving || !canSuggestReasons}
                className='h-auto min-h-11 max-w-full justify-self-start whitespace-normal text-start'
                onClick={suggestDeadlineReasons}
              >
                {comparisonCopy('justifyDeadline')}
              </Button>
              <p className='text-sm text-muted-foreground'>
                {comparisonCopy('justifyDeadlineHint')}
              </p>
            </>
          )}
          {comparisons.map((comparison) => (
            <FieldNameComparison
              data-office-cluster='panel'
              key={comparison.id}
              comparison={comparison}
              language={language}
              choice={choices[comparison.id]}
              update={(choice) => updateChoice(comparison.id, choice)}
              onUseExisting={singleAlias ? (field) => void applyAlias(field) : undefined}
              disabled={busy || checking || aliasSaving}
            />
          ))}
          {aliasFailed && <p role='alert'>{comparisonCopy('failed')}</p>}
        </section>
      )}
      {(problem || warning) && <p role='alert'>{problem || warning}</p>}
      {canOpenExisting && (
        <div data-existing-field-picker='' className='grid min-w-0 gap-2'>
          <p>{copy.label('retained')}</p>
          {candidateTables.length > 1 && (
            <OfficeSelect
              label={copy.label('tables')}
              placeholder={copy.label('tables')}
              className='grid gap-1'
              clearable={false}
              value={existingTable.id}
              disabled={busy}
              onChange={(selectedValue) => {
                setExistingTableId(selectedValue);
                setExistingFieldId('');
              }}
              options={candidateTables.map((t) => ({ id: t.id, name: t.name }))}
            />
          )}
          <OfficeSelect
            label={copy.label('existing')}
            placeholder={copy.label('select')}
            className='grid gap-1'
            value={existingField?.id ?? ''}
            disabled={busy}
            onChange={(selectedValue) => setExistingFieldId(selectedValue)}
            options={existingFields.map((f) => ({ id: f.id, name: f.name }))}
          />
          <Button
            type='button'
            variant='outline'
            disabled={busy || !existingField}
            onClick={() => existingField && openExisting(existingTable.id, existingField.id)}
          >
            {copy.label('open')}
          </Button>
        </div>
      )}
      {checked && checked.revision === profile.data?.revision && (
        <p role='status' data-schema-probe=''>
          Struktur geprüft · {checked.fields} Felder im Fachprofil · nichts
          gespeichert
        </p>
      )}
      <Button variant='ghost' data-office-action=''
        type='button'
        disabled={busy || checking || aliasSaving || stale || unresolved || unfinishedFormula || !!problem}
        data-schema-check=''
        onClick={(e) => {
          if (e.currentTarget.form?.reportValidity()) void submit(true);
        }}
      >
        Struktur prüfen
      </Button>
      {!mapping && preset !== undefined && (
        <Button variant='ghost' data-office-action=''
          type='button'
          data-control-id='nextField'
          disabled={busy || checking || aliasSaving || !!parent || !!keys.length}
          onClick={(e) => {
            invalidate();
            setFields([newField()]);
            const form = e.currentTarget.form;
            requestAnimationFrame(() =>
              form
                ?.querySelector<HTMLInputElement>(
                  '[data-control-id="value.fieldName"]',
                )
                ?.focus(),
            );
          }}
        >
          Neues Feld
        </Button>
      )}
      <div className='r-flex'>
        <Button variant='ghost' data-office-action='' type='button' disabled={busy || aliasSaving} onClick={close}>
          Abbrechen
        </Button>
        {canChange && (
          <Button variant='ghost' data-office-action=''
            type='submit'
            disabled={busy || aliasSaving || unresolved || unfinishedFormula || unchecked || !!problem || fields.some((f) => !f.name.trim())}
          >
            Übernehmen
          </Button>
        )}
      </div>
    </form>
  );
}
