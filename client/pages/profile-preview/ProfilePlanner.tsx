import { officeTableLifecycleText } from '../../locales/office-table-lifecycle.js';
import { ProfilePlannedFieldOptions } from './ProfilePlannedFieldOptions.js';
import { ProfilePlanFields } from './ProfilePlanSteps.js';
import { isPlanFieldType } from './ProfilePlanFieldTypes.js';
import { ProfilePlanParts, type CheckedPlanPart } from './ProfilePlanParts.js';
import { sameAmendmentBase } from './profile-amendment.js';
import { ProfileSourceDecisions } from './ProfileSourceDecisions.js';
import { OfficeModelRecommendation } from '#components/crm/office-model-recommendation';
import { createUuid } from '@nocobase/app-client';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { ChevronDown } from 'lucide-react';
import { Textarea } from '#components/ui/textarea';
import { Label } from '#components/ui/label';
import type {
  Choice,
  OfficeClient,
  ProfilePlanResult,
  Profile,
} from '../../c-contract.js';
import type { EditorText } from '../../locales/c-editor.js';
import { profileDialogText } from './profile-dialog-text.js';

type Proposal = Exclude<ProfilePlanResult, { status: 'blocked' }>;
type PlanChoice = Proposal['choices'][number];
const fieldsPerPart = 31;
const fieldOptionLabels = {
  fieldEN: 'englishLabel',
  initial: 'defaultOption',
  display: 'displayUnit',
  precision: 'decimalPlaces',
  alias: 'amendFieldAlias',
} as const;

type AmendmentSchema = NonNullable<PlanChoice['review']['schema']>;
type PlannedAddition = Extract<
  AmendmentSchema,
  { addition: unknown }
>['addition'];

type FieldSettingsDiff = Extract<
  AmendmentSchema,
  { settingsChange: unknown }
>['settingsChange']['differences'];

function FieldSettingsDifferences({
  differences,
  words,
}: {
  differences: FieldSettingsDiff;
  words: ReturnType<typeof profileDialogText>;
}) {
  return (
    <dl className='grid min-w-0 gap-1'>
      {differences.map(({ key, before, after }) => (
        <div key={key} className='flex min-w-0 flex-wrap gap-x-2'>
          <dt className='font-medium'>{words(fieldOptionLabels[key])}</dt>
          <dd className='min-w-0 whitespace-pre-wrap wrap-anywhere'>
            {before || '—'} → {after || '—'}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function FieldSettingsList({
  fields,
  words,
}: {
  fields: readonly {
    fieldId: string;
    table: string;
    field: string;
    settings: { differences: FieldSettingsDiff };
  }[];
  words: ReturnType<typeof profileDialogText>;
}) {
  return (
    <ul className='grid min-w-0 gap-3'>
      {fields.map(({ fieldId, table, field, settings }) => (
        <li key={fieldId} className='grid min-w-0 gap-1'>
          <span className='font-medium'>
            {table} / {field}
          </span>
          <FieldSettingsDifferences
            differences={settings.differences}
            words={words}
          />
        </li>
      ))}
    </ul>
  );
}

function FieldBatchAdditions({
  fields,
  words,
}: {
  fields: readonly {
    field: string;
    fieldId: string;
    table?: string;
    addition: PlannedAddition;
  }[];
  words: ReturnType<typeof profileDialogText>;
}) {
  return (
    <ul className='grid min-w-0 gap-3'>
      {fields.map(({ field, fieldId, table, addition }) => (
        <li key={fieldId} className='grid min-w-0 gap-1'>
          {table && <span className='text-muted-foreground'>{table}</span>}
          <span className='font-medium'>
            {field} · {words(addition.type)}
          </span>
          <ProfilePlannedFieldOptions addition={addition} words={words} />
        </li>
      ))}
    </ul>
  );
}

function FieldBatchArchive({
  batch,
  words,
  language,
  tableCreation,
  mixed,
}: {
  batch: {
    retained: number;
    fields: readonly { id: string; name: string; table?: string }[];
    links?: readonly { id: string; name: string; table: string }[];
    retainedLinked?: number;
  };
  words: ReturnType<typeof profileDialogText>;
  language?: string;
  tableCreation?: boolean;
  mixed?: boolean;
}) {
  return (
    <div className='grid min-w-0 gap-1'>
      <strong>
        {words(
          mixed
            ? 'amendMixedArchived'
            : tableCreation
              ? 'amendUndoTableCreation'
              : 'amendUndoFieldBatch',
        )}
      </strong>
      <span className='text-muted-foreground'>
        {words(tableCreation ? 'retainedTableRows' : 'retainedFieldValues')}{' '}
        {new Intl.NumberFormat(language).format(batch.retained)}
      </span>
      <ul className='grid min-w-0 gap-1 ps-4'>
        {batch.fields.map(({ id, name, table }) => (
          <li key={id}>{table ? `${table} / ${name}` : name}</li>
        ))}
      </ul>
      {batch.links && (
        <>
          <span className='text-muted-foreground'>
            {words('retainedLinkedValues')}{' '}
            {new Intl.NumberFormat(language).format(batch.retainedLinked ?? 0)}
          </span>
          <ul className='grid min-w-0 gap-1 ps-4'>
            {batch.links.map(({ id, name, table }) => (
              <li key={id}>
                {table} / {name}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function inspectParts(choice: PlanChoice) {
  const { profile, review } = choice;
  const multipart =
    choice.parts !== undefined ||
    profile.labels.length > fieldsPerPart + 1 ||
    review.columns.length > fieldsPerPart;
  const parts: CheckedPlanPart[] = [];
  const rawParts = Array.isArray(choice.parts) ? choice.parts : [];
  const labels = new Map(profile.labels.map((label) => [label.id, label]));
  const areas = new Map(
    profile.labels
      .filter((l) => l.active && l.kind === 'area')
      .map((l) => [l.id, l]),
  );
  const fields = profile.labels.filter((l) => l.active && l.kind === 'field');
  const columns = new Map(review.columns.map((column) => [column.id, column]));
  const validColumns = new Map<string, CheckedPlanPart['fields'][number]>();
  const seenAreas = new Set<string>();
  const seenFields = new Set<string>();
  const areaWithFields = new Set(review.columns.map(({ area }) => area));
  let firstCount = 0;
  let valid =
    (!multipart || rawParts.length > 0) &&
    !!review.context &&
    !!review.proof &&
    labels.size === profile.labels.length &&
    profile.labels.every(
      ({ id }) =>
        typeof id === 'string' && id.trim().length > 0 && id === id.trim(),
    ) &&
    columns.size === review.columns.length &&
    fields.length === review.columns.length;

  const fieldNames = new Map<string, Set<string>>();
  for (const label of fields) {
    const column = columns.get(label.id);
    const linked = [...areas.values()].filter(
      (area) =>
        area.related.includes(label.id) || label.related.includes(area.id),
    );
    const area =
      linked.length === 1
        ? linked[0]
        : linked.length === 0 && areas.size === 1
          ? areas.values().next().value
          : undefined;
    if (
      !column ||
      !area ||
      column.area !== area.id ||
      !isPlanFieldType(column.type)
    ) {
      valid = false;
      continue;
    }
    const names = fieldNames.get(area.id) ?? new Set<string>();
    const name = label.name.trim().normalize('NFKC').toLowerCase();
    if (names.has(name)) valid = false;
    names.add(name);
    fieldNames.set(area.id, names);
    validColumns.set(label.id, { label, column });
  }

  if (!multipart) return { valid, multipart: false as const };

  for (const [index, part] of rawParts.entries()) {
    const area = part && areas.get(part.areaId);
    if (
      !area ||
      !Array.isArray(part.fieldIds) ||
      part.fieldIds.length > fieldsPerPart ||
      (!part.fieldIds.length &&
        (areaWithFields.has(area.id) || seenAreas.has(area.id)))
    ) {
      valid = false;
      continue;
    }
    seenAreas.add(area.id);
    const rows = [];
    for (const id of part.fieldIds) {
      const field = validColumns.get(id);
      if (!field || field.column.area !== area.id || seenFields.has(id)) {
        valid = false;
        continue;
      }
      seenFields.add(id);
      rows.push(field);
    }
    if (index === 0) firstCount = rows.length;
    parts.push({ area, fields: rows });
  }
  const missingCount = review.columns.length - seenFields.size;
  const missingAreas = areas.size - seenAreas.size;
  return {
    multipart: true as const,
    parts,
    firstCount,
    fieldCount: review.columns.length,
    missingCount,
    missingAreas,
    valid: valid && missingCount === 0 && missingAreas === 0,
  };
}

type Props = (
  | {
      amendment: {
        base: Profile;
        confirm: (choice: Proposal['choices'][number]) => Promise<void>;
      };
      start?: never;
    }
  | {
      amendment?: never;
      start: (choice: Proposal['choices'][number]) => void;
    }
) & {
  scope?: Choice;
  develop: NonNullable<OfficeClient['developProfile']>;
  goal: string;
  setGoal: (text: string) => void;
  t: EditorText;
  language?: string;
  disabled: boolean;
};

export function ProfilePlanner(props: Props) {
  const base = props.amendment?.base;
  const context = JSON.stringify([props.scope?.id, base?.id, base?.revision]);
  return <PlannerSession key={context} {...props} />;
}

function PlannerSession({
  scope,
  amendment,
  develop,
  start,
  goal,
  setGoal,
  t: officeText,
  language,
  disabled,
}: Props) {
  const words = profileDialogText(language);
  const id = useId();
  const pending = useRef<AbortController | null>(null);
  const accepted = useRef<PlanChoice>(undefined);
  const input = useRef<HTMLTextAreaElement>(null);
  const options = useRef<(HTMLButtonElement | null)[]>([]);
  const correct = useRef<HTMLButtonElement>(null);
  const unavailable = useRef<HTMLParagraphElement>(null);
  const choiceFocus = useRef<number | 'correct' | 'input'>(undefined);
  const [submittedGoal, setSubmittedGoal] = useState(goal);
  const saving = useRef(false);
  const [confirming, setConfirming] = useState(false);

  const [result, setResult] = useState<ProfilePlanResult>();
  const [selected, setSelected] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [wholePlanChecked, setWholePlanChecked] = useState(false);
  const [started, setStarted] = useState(false);
  function failed(error: unknown) {
    if (
      amendment &&
      [401, 403, 409].includes(
        (error as { status?: number } | null)?.status ?? 0,
      )
    ) {
      setResult(undefined);
      setSelected(undefined);
      setStale(true);
    } else setResult({ status: 'blocked' });
  }
  useLayoutEffect(() => () => pending.current?.abort(), []);
  useLayoutEffect(() => {
    if (stale) unavailable.current?.focus();
  }, [stale]);
  // Controlled goal changes also invalidate a previous review.
  if (submittedGoal !== goal) {
    setSubmittedGoal(goal);
    setResult(undefined);
    setSelected(undefined);
    setWholePlanChecked(false);
    setStale(false);
    setStarted(false);
    setBusy(false);
  }
  useLayoutEffect(() => {
    pending.current?.abort();
    pending.current = null;
    accepted.current = undefined;
  }, [goal]);
  useLayoutEffect(() => {
    const target = choiceFocus.current;
    choiceFocus.current = undefined;
    if (target === 'correct') correct.current?.focus();
    else if (target === 'input') input.current?.focus();
    else if (target !== undefined) options.current[target]?.focus();
  });
  function reset() {
    pending.current?.abort();
    pending.current = null;
    setResult(undefined);
    setStale(false);
    setSelected(undefined);
    setWholePlanChecked(false);
    setStarted(false);
    accepted.current = undefined;
    setBusy(false);
  }
  async function request() {
    if (pending.current || disabled || !scope || !goal.trim()) return;
    const controller = new AbortController();
    pending.current = controller;
    setSubmittedGoal(goal);
    setBusy(true);
    try {
      const reply = await develop(
        scope.id,
        goal.trim(),
        createUuid(),
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (
        reply.status !== 'blocked' &&
        (!reply.choices.length ||
          new Set(reply.choices.map(({ label }) => label)).size !==
            reply.choices.length ||
          reply.choices.some(
            ({ profile: p, review, parts }) =>
              p.scope !== scope.id ||
              (amendment
                ? parts !== undefined ||
                  !review.existing ||
                  review.columns.length !== 0 ||
                  !sameAmendmentBase(amendment.base, p, review.schema)
                : !!review.existing ||
                  !!review.schema ||
                  !p.draft ||
                  !!p.id ||
                  !!p.revision),
          ))
      )
        throw Error();
      setResult(reply);
      setSelected(reply.status === 'preview' ? 0 : undefined);
      setWholePlanChecked(false);
      setStarted(false);
      accepted.current = undefined;
    } catch (error) {
      if (!controller.signal.aborted) failed(error);
    } finally {
      if (controller === pending.current) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  async function confirm(choice: PlanChoice) {
    if (disabled || busy || saving.current || !amendment) return;
    saving.current = true;
    setConfirming(true);
    try {
      await amendment.confirm(choice);
      setStarted(true);
    } catch (error) {
      failed(error);
    } finally {
      saving.current = false;
      setConfirming(false);
    }
  }

  const choice =
    result && result.status !== 'blocked' && selected !== undefined
      ? result.choices[selected]
      : undefined;
  const draft = choice?.profile;
  const schema = choice?.review.schema;
  const checkedPlan = useMemo(
    () => (choice && !amendment ? inspectParts(choice) : undefined),
    [choice, amendment],
  );
  const multipart = checkedPlan?.multipart ? checkedPlan : undefined;
  function choose(index?: number) {
    choiceFocus.current = index === undefined ? selected : 'correct';
    setWholePlanChecked(false);
    setSelected(index);
  }
  return (
    <section
      className='profile-conversation grid min-w-0 gap-2 wrap-anywhere'
      aria-busy={busy || confirming}
      aria-label={amendment ? words('amendTitle') : undefined}
    >
      <OfficeModelRecommendation purpose='design' />
      <Label htmlFor={id}>{words(amendment ? 'amendGoal' : 'freeGoal')}</Label>
      {amendment && <p>{words('amendScope')}</p>}
      {stale && (
        <p ref={unavailable} role='alert' tabIndex={-1}>
          {words('amendConflict')}
        </p>
      )}
      <Textarea
        id={id}
        ref={input}
        disabled={disabled || busy || stale || confirming || started}
        value={goal}
        maxLength={2000}
        onChange={(event) => {
          reset();
          setSubmittedGoal(event.target.value);
          setGoal(event.target.value);
        }}
      />
      {goal.trim() && (
        <p>
          {scope
            ? scope.name + ' · ' + scope.id.slice(0, 8)
            : officeText('scopeRequired')}
        </p>
      )}
      {!stale &&
        goal.trim() &&
        !busy &&
        (!result || result.status === 'blocked') && (
          <>
            <p>{words('consent')}</p>
            <Button
              type='button'
              variant='outline'
              disabled={disabled || !scope}
              onClick={() => void request()}
            >
              {words(amendment ? 'amendSuggest' : 'develop')}
            </Button>
          </>
        )}
      {busy && <p role='status'>{words('developing')}</p>}
      {result?.status === 'blocked' && (
        <p role='alert'>{words('unavailable')}</p>
      )}
      {result?.status === 'question' && (
        <>
          <strong>{result.question}</strong>
          <p>{result.reason}</p>
          {choice ? (
            <Button
              type='button'
              disabled={disabled || busy || confirming || started}
              variant='outline'
              ref={correct}
              onClick={() => choose()}
            >
              {amendment
                ? words('amendCorrect')
                : words('correctPlan') + ' · ' + choice.label}
            </Button>
          ) : (
            result.choices.map((row, i) => (
              <div key={row.label}>
                <p>{row.consequence}</p>
                <Button
                  type='button'
                  variant='outline'
                  disabled={disabled || busy || confirming || started}
                  className='h-auto whitespace-normal'
                  ref={(node) => {
                    options.current[i] = node;
                  }}
                  onClick={() => choose(i)}
                >
                  {row.label}
                  {i === result.recommended ? ' · ' + words('recommended') : ''}
                </Button>
              </div>
            ))
          )}
        </>
      )}
      {choice && draft && amendment && (
        <div className='grid min-w-0 gap-2 wrap-anywhere'>
          <strong>
            {amendment.base.name} · {officeText('version')}{' '}
            {amendment.base.revision}
          </strong>
          <ul>
            {schema && (
              <li>
                {'table' in schema && (
                  <span className='block font-medium'>
                    {schema.table}
                    {'field' in schema && <> / {schema.field}</>}
                  </span>
                )}
                {'tableLifecycle' in schema ? (
                  <div className='grid min-w-0 gap-1'>
                    <span>
                      {words(
                        schema.tableLifecycle.state === 'active'
                          ? 'reactivateTable'
                          : 'archiveTable',
                      )}
                    </span>
                    <span className='text-muted-foreground'>
                      {words('retainedTableRows')}{' '}
                      {new Intl.NumberFormat(language).format(
                        schema.tableLifecycle.retained,
                      )}
                    </span>
                    <span className='text-muted-foreground'>
                      {officeTableLifecycleText(language)('archivedFieldCount')}{' '}
                      {new Intl.NumberFormat(language).format(
                        schema.tableLifecycle.fields,
                      )}
                    </span>
                  </div>
                ) : 'mixedFields' in schema ? (
                  <div className='grid min-w-0 gap-3'>
                    <div className='grid min-w-0 gap-1'>
                      <strong>{words('amendMixedNewFields')}</strong>
                      <FieldBatchAdditions
                        fields={schema.mixedFields.additions}
                        words={words}
                      />
                    </div>
                    <div className='grid min-w-0 gap-1'>
                      <strong>{words('amendMixedSettings')}</strong>
                      <FieldSettingsList
                        fields={schema.mixedFields.edits}
                        words={words}
                      />
                    </div>
                  </div>
                ) : 'undoMixedFields' in schema ? (
                  <div className='grid min-w-0 gap-3'>
                    <FieldBatchArchive
                      mixed
                      batch={{
                        retained: schema.undoMixedFields.retained,
                        fields: schema.undoMixedFields.archives.map(
                          ({ fieldId, field, table }) => ({
                            id: fieldId,
                            name: field,
                            table,
                          }),
                        ),
                      }}
                      language={language}
                      words={words}
                    />
                    <div className='grid min-w-0 gap-1'>
                      <strong>{words('amendMixedRestoredSettings')}</strong>
                      <FieldSettingsList
                        fields={schema.undoMixedFields.edits}
                        words={words}
                      />
                    </div>
                  </div>
                ) : 'undoTableCreation' in schema ? (
                  <FieldBatchArchive
                    tableCreation
                    batch={schema.undoTableCreation}
                    language={language}
                    words={words}
                  />
                ) : 'tableCreation' in schema ? (
                  <>
                    <FieldBatchAdditions
                      fields={schema.tableCreation}
                      words={words}
                    />
                    {schema.linkedFields && (
                      <div className='grid min-w-0 gap-2'>
                        <strong>{words('tableBacklinks')}</strong>
                        <FieldBatchAdditions
                          fields={schema.linkedFields}
                          words={words}
                        />
                      </div>
                    )}
                  </>
                ) : 'undoFieldBatch' in schema ||
                  'undoAcrossTables' in schema ? (
                  <FieldBatchArchive
                    batch={
                      'undoFieldBatch' in schema
                        ? schema.undoFieldBatch
                        : schema.undoAcrossTables
                    }
                    language={language}
                    words={words}
                  />
                ) : 'additions' in schema || 'crossTableAdditions' in schema ? (
                  <FieldBatchAdditions
                    fields={
                      'additions' in schema
                        ? schema.additions
                        : schema.crossTableAdditions
                    }
                    words={words}
                  />
                ) : 'addition' in schema ? (
                  <>
                    <span className='block'>
                      {words('amendNewField')} {words(schema.addition.type)}
                    </span>
                    <ProfilePlannedFieldOptions
                      key={choice.review.proof}
                      addition={schema.addition}
                      words={words}
                    />
                  </>
                ) : 'lifecycle' in schema ? (
                  <div className='grid min-w-0 gap-1'>
                    <span>
                      {words(
                        schema.lifecycle.state === 'archived'
                          ? 'archiveField'
                          : 'reactivateField',
                      )}
                    </span>
                    <span className='text-muted-foreground'>
                      {words('retainedFieldValues')}{' '}
                      {new Intl.NumberFormat(language).format(
                        schema.lifecycle.retained,
                      )}
                    </span>
                    {schema.lifecycle.mandatory && (
                      <span>
                        {officeTableLifecycleText(language)('requiredField')}
                      </span>
                    )}
                    {schema.lifecycle.state === 'active' && (
                      <span>
                        {words(
                          schema.lifecycle.writable
                            ? 'fieldWritable'
                            : 'fieldReadOnly',
                        )}
                      </span>
                    )}
                  </div>
                ) : 'aliasChange' in schema ? (
                  <span className='block'>
                    {words('amendFieldAlias')} {schema.field} →{' '}
                    {schema.aliasChange.to}
                  </span>
                ) : 'settingsChange' in schema ? (
                  <>
                    {schema.settingsChange.restoring && (
                      <strong>{words('amendRestoreFieldOptions')}</strong>
                    )}
                    <FieldSettingsDifferences
                      differences={schema.settingsChange.differences}
                      words={words}
                    />
                  </>
                ) : 'fieldSettingsBatch' in schema ? (
                  <div className='grid min-w-0 gap-2'>
                    {schema.fieldSettingsBatch.restoredRevision !==
                      undefined && (
                      <strong>{words('amendRestoreFieldSettingsBatch')}</strong>
                    )}
                    <FieldSettingsList
                      fields={schema.fieldSettingsBatch.fields}
                      words={words}
                    />
                  </div>
                ) : (
                  <>
                    {'relation' in schema ? (
                      <span className='block'>
                        {schema.relation.from.name} → {schema.relation.to.name}
                      </span>
                    ) : (
                      <>
                        {words(
                          schema.from === 'Ja / Nein' ? 'Ja/Nein' : schema.from,
                        )}
                        {' → '}
                        {words(
                          schema.to === 'Ja / Nein' ? 'Ja/Nein' : schema.to,
                        )}
                      </>
                    )}
                    <span className='block text-muted-foreground'>
                      {words('amendRows')}{' '}
                      {new Intl.NumberFormat(language).format(schema.affected)}
                    </span>
                  </>
                )}
                {'relation' in schema && schema.relation.mapping.length > 0 && (
                  <Disclosure
                    key={choice.review.proof}
                    defaultOpen={schema.relation.mapping.length <= 3}
                  >
                    <CollapsibleTrigger
                      render={
                        <Button
                          type='button'
                          variant='ghost'
                          className='min-h-11 max-w-full whitespace-normal'
                        />
                      }
                    >
                      {words('amendRecordMapping')}
                      <ChevronDown aria-hidden='true' />
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <ul className='grid min-w-0 gap-1 ps-4'>
                        {schema.relation.mapping.map(({ from, to }) => (
                          <li key={from.id}>
                            {from.name} → {to.name}
                          </li>
                        ))}
                      </ul>
                    </CollapsibleContent>
                  </Disclosure>
                )}
              </li>
            )}
            {draft.name !== amendment.base.name && (
              <li>
                {officeText('name')} · {amendment.base.name} → {draft.name}
              </li>
            )}
            {draft.subtitle !== amendment.base.subtitle && (
              <li>
                {officeText('subtitle')} · {amendment.base.subtitle || '—'} →{' '}
                {draft.subtitle || '—'}
              </li>
            )}
            {draft.labels.map(
              (label, i) =>
                amendment.base.labels[i] &&
                label.name !== amendment.base.labels[i].name && (
                  <li key={label.id}>
                    {officeText(label.kind)} · {amendment.base.labels[i].name} →{' '}
                    {label.name}
                  </li>
                ),
            )}
          </ul>
          <p>
            {words(
              schema && 'undoMixedFields' in schema
                ? 'amendMixedUndoEffect'
                : schema && 'mixedFields' in schema
                  ? 'amendMixedEffect'
                  : schema && 'undoTableCreation' in schema
                    ? schema.undoTableCreation.links
                      ? 'amendUndoTableLinksEffect'
                      : 'amendUndoTableCreationEffect'
                    : schema && 'tableCreation' in schema
                      ? schema.linkedFields
                        ? 'amendCreateTableLinksEffect'
                        : 'amendTableCreationEffect'
                      : schema &&
                          ('undoFieldBatch' in schema ||
                            'undoAcrossTables' in schema)
                        ? 'amendUndoFieldBatchEffect'
                        : schema && 'tableLifecycle' in schema
                          ? 'amendTableLifecycleEffect'
                          : schema &&
                              ('addition' in schema ||
                                'additions' in schema ||
                                'crossTableAdditions' in schema)
                            ? 'amendNewFieldEffect'
                            : schema && 'lifecycle' in schema
                              ? schema.lifecycle.state === 'archived'
                                ? 'amendArchiveFieldEffect'
                                : 'amendReactivateFieldEffect'
                              : schema && 'fieldSettingsBatch' in schema
                                ? 'amendFieldSettingsBatchEffect'
                                : schema &&
                                    ('settingsChange' in schema ||
                                      'aliasChange' in schema)
                                  ? 'amendFieldOptionsEffect'
                                  : schema
                                    ? 'amendSchemaEffect'
                                    : 'amendEffect',
            )}
          </p>
          <Button
            type='button'
            className='h-auto whitespace-normal'
            disabled={disabled || busy || confirming || started}
            onClick={() => void confirm(choice)}
          >
            {words('amendConfirm')}
          </Button>
        </div>
      )}
      {choice && draft && !amendment && (
        <>
          <strong>{draft.name}</strong>
          <p>{draft.subtitle}</p>
          <ul>
            {draft.labels
              .filter(
                (l) => !multipart || (l.kind !== 'area' && l.kind !== 'field'),
              )
              .map((l) => (
                <li key={l.id}>
                  {officeText(l.kind)} · {l.name}
                  {l.related
                    .map(
                      (r) => ' → ' + draft.labels.find((v) => v.id === r)?.name,
                    )
                    .join('')}
                </li>
              ))}
          </ul>
          {multipart ? (
            <ProfilePlanParts
              profile={draft}
              {...multipart}
              words={words}
              checked={wholePlanChecked}
              disabled={disabled || busy || confirming || started}
              confirm={() => setWholePlanChecked(true)}
            />
          ) : checkedPlan?.valid ? (
            <ProfilePlanFields
              profile={draft}
              columns={choice.review.columns}
              words={words}
              disabled={disabled}
            />
          ) : (
            <p role='alert'>{words('unavailable')}</p>
          )}
          {checkedPlan?.valid && (!multipart || wholePlanChecked) && (
            <ProfileSourceDecisions
              key={choice.review.proof}
              requests={choice.sources ?? []}
              profile={draft}
              words={words}
              t={officeText}
              disabled={disabled || started}
              accept={(profile) => {
                if (
                  accepted.current ||
                  disabled ||
                  !checkedPlan.valid ||
                  (multipart && !wholePlanChecked)
                )
                  return;
                accepted.current = choice;
                setStarted(true);
                start({ ...choice, profile });
              }}
            />
          )}
        </>
      )}
      {(busy || result) && (
        <Button
          type='button'
          variant='ghost'
          disabled={disabled || confirming || started}
          onClick={() => {
            choiceFocus.current = 'input';
            reset();
            if (amendment) {
              setSubmittedGoal('');
              setGoal('');
            }
          }}
        >
          {words(amendment ? 'amendCancel' : 'laterPlan')}
        </Button>
      )}
    </section>
  );
}
