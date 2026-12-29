import { Link } from 'react-router';
import { recordLinkClass } from '#components/crm/record-link-style';
import { Button } from '#components/ui/button';
import { Disclosure } from '#components/office/disclosure';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';
import { Field, FieldLabel } from '#components/ui/field';
import { PendingButton } from '#components/pending-button';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { MultiChoice } from '#components/crm/form';
import { ApiClientError, useSubmission } from '@nocobase/app-client';
import { ChevronDown } from 'lucide-react';
import {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import type { output } from 'zod';
import type { businessRecordView } from '../../../server/providers/crm/office-business-records.js';
import type {
  businessSchemaInput,
  businessSchemaResult,
} from '../../../server/providers/crm/office-business-schema.js';
import {
  conflictPageSize,
  businessTypeTargets,
  businessBooleanType,
  businessTextRepairType,
  validBusinessTextRepair,
  businessSelectionType,
  businessCalendarTarget,
  canMigrateBusinessType,
  isBusinessCalendarTime,
  validTextSelectionLabels,
  type BusinessMigrationType,
} from '../../../shared/office-business-types.js';
import { useCrmApi, useEvidenceQuery } from '../../components/crm/api.js';
import { officeBusinessRecordText } from '../../locales/office-business-records.js';
import { PageControls } from './office-record-pages.js';
import {
  BusinessRelationCorrection,
  BusinessRelationMapping,
} from './office-business-relation-mapping.js';
import {
  parseRelationOptions,
  type RelationOptions,
} from './office-business-relation-options.js';
import { useTrialAccess } from './office-trial-access.js';
import {
  currencyRate,
  type CurrencyRate,
} from '../../../server/providers/crm/office-formula.js';
import { FormulaCurrencyRate } from './office-formula-currency-rate.js';

type Records = output<typeof businessRecordView>;
type Table = NonNullable<Records['table']>;
type Scope = {
  profileId: string;
  user: string;
  accessGeneration: RefObject<number>;
  locale?: string;
};
type Input = output<typeof businessSchemaInput>;
type PreviewInput = Extract<Input, { action: 'preview' | 'undoPreview' }>;
type CommitInput = Extract<Input, { action: 'apply' | 'undo' }>;
type Preview = output<typeof businessSchemaResult>;
type SelectionChange = Extract<
  Extract<PreviewInput, { action: 'preview' }>['change'],
  { kind: 'selection' | 'textSelection' }
>;
type SelectionFix = NonNullable<SelectionChange['fixes']>[number];
type Reviewed = {
  input: PreviewInput;
  data: Preview;
  options?: RelationOptions;
};
type TypeChange = Extract<
  Extract<PreviewInput, { action: 'preview' }>['change'],
  { kind: 'type' }
>;
type TypedFix = NonNullable<TypeChange['fixes']>[number];
type TypedDraft = TypedFix & { recordName: string };
type RelationChange = Extract<
  Extract<PreviewInput, { action: 'preview' }>['change'],
  { kind: 'relation' }
>;
type RelationFix = NonNullable<RelationChange['fixes']>[number];
type RelationDraft = RelationFix & { recordName: string };
type Mapping = { scope: string; pairs: ReadonlyMap<string, string> };

function validChoiceReview(
  projection: NonNullable<Preview['selection'] | Preview['textSelection']>,
  request: SelectionChange | undefined,
  affected: number,
) {
  const { corrected = 0, options, choices } = projection;
  return (
    Number.isSafeInteger(corrected) &&
    corrected >= 0 &&
    corrected <= affected &&
    corrected === (request?.fixes?.length ?? 0) &&
    (options === undefined ||
      (Boolean(request) &&
        Array.isArray(options) &&
        options.length === choices &&
        new Set(options.map(({ id }) => id)).size === options.length &&
        options.every(
          ({ id, label }) =>
            typeof label === 'string' &&
            Boolean(label.trim()) &&
            /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(id),
        )))
  );
}

const path = 'systemSettings/officeProfile/businessRecordSchema';
const typeLabels = {
  Text: 'plainText',
  Ganzzahl: 'integer',
  Dezimalzahl: 'decimal',
  Zahl: 'number',
  Datum: 'calendarDate',
  'Datum und Uhrzeit': 'dateTime',
  Auswahlliste: 'singleChoice',
  Mehrfachauswahl: 'multipleChoice',
  'Ja/Nein': 'booleanType',
  'Ja / Nein': 'legacyBooleanType',
} as const satisfies Record<
  BusinessMigrationType,
  Parameters<ReturnType<typeof officeBusinessRecordText>>[0]
>;
const noPairs: ReadonlyMap<string, string> = new Map();

// Only restore editing choices. Old names, relation pairs and confirmations
// must never be replayed after the linked record may have been corrected.
export type SchemaChoice = {
  fieldId: string;
  undo: boolean;
  type: string;
  targetTableId: string;
  textChoices?: string;
};
export function BusinessRecordSchema({
  resume,
  remember,
  scope,
  recordLink,
  table,
  tables,
  schemaRevision,
  onSaved,
  onUnavailable,
}: {
  resume?: SchemaChoice;
  remember?: (choice?: SchemaChoice) => void;
  scope: Scope;
  recordLink: (id: string) => string;
  table: Table;
  tables: Records['tables'];
  schemaRevision: number;
  onSaved: () => void;
  onUnavailable: () => void;
}) {
  const { profileId, user, accessGeneration, locale } = scope;
  const text = officeBusinessRecordText(locale);
  const api = useCrmApi();
  const activePreview = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const previous = table.fields.find(
    (f) => f.id === resume?.fieldId && (f.writable || f.legacySelection),
  );
  const seed =
    previous &&
    resume &&
    (resume.undo ||
      previous.legacySelection ||
      (previous.textSelectionAllowed && businessSelectionType(resume.type)) ||
      (Boolean(previous.choices?.length) &&
        businessSelectionType(previous.type) &&
        resume.type === 'Text') ||
      previous.currency ||
      (previous.type === 'Beziehung'
        ? tables.some(
            (item) =>
              item.id === resume.targetTableId &&
              item.id !== previous.targetTableId,
          )
        : businessCalendarTarget(previous.type) === resume.type ||
          canMigrateBusinessType(
            previous.type,
            resume.type,
            Boolean(previous.unit),
          )))
      ? resume
      : undefined;
  const [fieldId, setFieldId] = useState(seed?.fieldId ?? '');
  const [undo, setUndo] = useState(seed?.undo ?? false);
  const [type, setType] = useState(seed?.type ?? '');
  const [rate, setRate] = useState<CurrencyRate>();
  const [rateEditing, setRateEditing] = useState(false);
  const [calendarTime, setCalendarTime] = useState('');
  const [textChoices, setTextChoices] = useState(seed?.textChoices ?? '');
  const [typedFixes, setTypedFixes] =
    useState<ReadonlyMap<string, TypedDraft>>();
  const [relationFixes, setRelationFixes] =
    useState<ReadonlyMap<string, RelationDraft>>();
  const [selectionFixes, setSelectionFixes] =
    useState<Map<string, SelectionFix>>();
  const calendarTimeId = useId();
  const textChoicesId = useId();
  const [targetTableId, setTargetTableId] = useState(seed?.targetTableId ?? '');
  const trigger = useRef<HTMLButtonElement>(null);
  const [restored, setRestored] = useState(Boolean(seed));
  useLayoutEffect(() => {
    if (restored) trigger.current?.focus({ preventScroll: true });
  }, [restored]);
  const viewId = useId();
  const [viewGeneration, setViewGeneration] = useState(0);
  const [mapping, setMapping] = useState<Mapping>();
  const [candidate, setCandidate] = useState<{ from: string; to: string }>();
  const [previewing, setPreviewing] = useState(false);
  const [review, setReview] = useState<Reviewed>();
  const [error, setError] = useState<Parameters<typeof text>[0]>();
  const submission = useSubmission({
    scope: JSON.stringify([
      'office-business-record-schema',
      user,
      profileId,
      table.id,
      fieldId,
      undo,
    ]),
  });

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activePreview.current?.abort();
    };
  }, []);

  const fields = table.fields.filter(
    ({ writable, type, currency, legacySelection }) =>
      legacySelection ||
      (writable &&
        (businessTypeTargets(type).length > 0 ||
          type === 'Beziehung' ||
          Boolean(currency))),
  );
  const field = fields.find(({ id }) => id === fieldId);
  const targets = tables.filter(({ id }) => id !== field?.targetTableId);
  const relation = field?.type === 'Beziehung';
  const currency = field?.currency;
  const legacySelection = field?.legacySelection;
  const selectionField = businessSelectionType(field?.type);
  const stableSelection = selectionField && Boolean(field?.choices?.length);
  const choosingRelation = Boolean(
    relation && !undo && targets.some(({ id }) => id === targetTableId),
  );
  const relationPath = `systemSettings/officeProfile/businessRelationOptions?${new URLSearchParams(
    {
      profileId,
      tableId: table.id,
      fieldId,
      schemaRevision: String(schemaRevision),
      targetTableId,
    },
  )}`;
  const relationQuery = useEvidenceQuery<unknown>(
    relationPath,
    choosingRelation,
    profileId,
    `${viewId}:${viewGeneration}`,
  );
  const parsedOptions = useMemo(
    () => parseRelationOptions(relationQuery.data),
    [relationQuery.data],
  );
  const relationScope = JSON.stringify([
    user,
    relationPath,
    viewGeneration,
    relationQuery.accessScope,
  ]);
  const options =
    choosingRelation &&
    relationQuery.accessScope &&
    !relationQuery.isError &&
    !relationQuery.isFetching &&
    !relationQuery.isPaused &&
    !relationQuery.isPlaceholderData
      ? parsedOptions
      : undefined;
  const clearRelation = useCallback(() => {
    activePreview.current?.abort();
    activePreview.current = null;
    setPreviewing(false);
    setReview(undefined);
    setError(undefined);
    setMapping(undefined);
    setCandidate(undefined);
    setRate(undefined);
    setRateEditing(false);
    setCalendarTime('');
    setTextChoices('');
    setSelectionFixes(undefined);
    setRelationFixes(undefined);
    setTypedFixes(undefined);
  }, []);
  const withdraw = useCallback(() => {
    clearRelation();
    setViewGeneration((value) => value + 1);
  }, [clearRelation]);
  const relationAccess = useTrialAccess(profileId, withdraw);
  // Compare the actual evidence, so a failed read or changed grant retires any old draft.
  const evidenceKey = choosingRelation ? relationScope : undefined;
  const evidenceError = choosingRelation && relationQuery.isError;
  const [evidence, setEvidence] = useState({
    key: evidenceKey,
    error: evidenceError,
    options: parsedOptions,
  });
  const evidenceChanged =
    evidence.key !== evidenceKey ||
    evidence.error !== evidenceError ||
    evidence.options !== parsedOptions;
  if (evidenceChanged) {
    setEvidence({
      key: evidenceKey,
      error: evidenceError,
      options: parsedOptions,
    });
    if (evidence.key) {
      setMapping(undefined);
      setRelationFixes(undefined);
      setCandidate(undefined);
      setReview(undefined);
      setPreviewing(false);
      setError(undefined);
    }
  }
  useLayoutEffect(() => {
    return () => {
      if (evidence.key) {
        activePreview.current?.abort();
        activePreview.current = null;
      }
    };
  }, [evidence]);

  const pairs = useMemo(() => {
    if (!options || mapping?.scope !== relationScope) return noPairs;
    const sourceIds = new Set(options.sources.map(({ id }) => id));
    const targetIds = new Set(options.targets.map(({ id }) => id));
    return new Map(
      [...mapping.pairs].filter(
        ([from, to]) => sourceIds.has(from) && targetIds.has(to),
      ),
    );
  }, [mapping, options, relationScope]);
  const complete =
    options &&
    !options.legacyDefaults &&
    !candidate &&
    pairs.size === options.sources.length;
  const reviewed =
    review?.input.action === 'preview' &&
    review.input.change.kind === 'relation'
      ? complete && review.options === options
        ? review
        : undefined
      : review;
  const genericTypeTargets = field
    ? businessTypeTargets(field.type, Boolean(field.unit))
    : [];
  const calendarTarget = field && businessCalendarTarget(field.type);
  const typeTargets: readonly BusinessMigrationType[] = calendarTarget
    ? [calendarTarget, ...genericTypeTargets]
    : stableSelection
      ? [...genericTypeTargets, 'Text']
      : field?.textSelectionAllowed
        ? [...genericTypeTargets, 'Auswahlliste', 'Mehrfachauswahl']
        : genericTypeTargets;
  const selectedType = typeTargets.find((candidate) => candidate === type);
  const textChoice =
    field?.textSelectionAllowed && businessSelectionType(selectedType)
      ? selectedType
      : undefined;
  const declaredChoices = textChoices
    .split('\n')
    .map((label) => label.trim())
    .filter(Boolean);
  const validChoices = validTextSelectionLabels(declaredChoices);
  const choiceReview = reviewed?.data.selection ?? reviewed?.data.textSelection;
  const directCalendar =
    calendarTarget !== undefined && type === calendarTarget;
  const reviewedType =
    reviewed &&
    (reviewed.data.targetType ??
      (reviewed.input.action === 'preview' &&
      reviewed.input.change.kind === 'type'
        ? reviewed.input.change.type
        : undefined));
  const typeLabel = (label: string) =>
    Object.hasOwn(typeLabels, label)
      ? text(typeLabels[label as BusinessMigrationType])
      : label;
  const editing = !(
    previewing ||
    submission.submitting ||
    (reviewed && submission.pending)
  );
  function denied(reason: unknown) {
    return (
      reason instanceof ApiClientError &&
      [401, 403, 404].includes(reason.status)
    );
  }
  const invalidTypedFix = Boolean(
    selectedType &&
    typedFixes &&
    [...typedFixes.values()].some(
      ({ value }) => !validBusinessTextRepair(selectedType, value),
    ),
  );
  const mayPreview =
    field &&
    !invalidTypedFix &&
    (undo ||
      legacySelection ||
      (relation
        ? complete
        : currency
          ? !rateEditing && rate?.from === currency
          : selectedType &&
            (!textChoice || validChoices) &&
            (!directCalendar || isBusinessCalendarTime(calendarTime))));

  function revise() {
    setReview(undefined);
    setError(undefined);
    remember?.();
  }
  const conflictList = useRef<HTMLUListElement>(null);
  const legacyNotice = useRef<HTMLParagraphElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  function reviseAfterRemovingCorrection() {
    revise();
    requestAnimationFrame(() => {
      const button = previewButton.current;
      if (button && !button.disabled) button.focus();
      else trigger.current?.focus();
    });
  }
  useLayoutEffect(() => {
    if (reviewed?.input.page) conflictList.current?.focus();
    if (
      reviewed?.data.legacyRelation &&
      document.activeElement === document.body
    )
      legacyNotice.current?.focus();
  }, [reviewed]);
  async function preview(index?: number) {
    if (!field || !mayPreview || !editing || activePreview.current) return;
    revise();
    const target = {
      profileId,
      tableId: table.id,
      fieldId: field.id,
      schemaRevision,
    };
    let input: PreviewInput;
    if (undo) input = { ...target, action: 'undoPreview' };
    else if (relation) {
      if (!complete) return;
      const previousMapping =
        reviewed?.input.action === 'preview' &&
        reviewed.input.change.kind === 'relation'
          ? reviewed.input.change
          : undefined;
      input = {
        ...target,
        action: 'preview',
        change: (index !== undefined && previousMapping) || {
          kind: 'relation',
          targetTableId,
          mapping: [...pairs].map(([from, to]) => ({ from, to })),
          ...(relationFixes?.size && {
            fixes: [...relationFixes.values()].map(
              ({ id, revision, reference, to }) => ({
                id,
                revision,
                reference,
                to,
              }),
            ),
          }),
        },
      };
    } else if (legacySelection || textChoice) {
      const currentSelection =
        reviewed?.input.action === 'preview' &&
        (reviewed.input.change.kind === 'selection' ||
          reviewed.input.change.kind === 'textSelection')
          ? reviewed.input.change
          : undefined;
      input = {
        ...target,
        action: 'preview',
        change: (index !== undefined && currentSelection) || {
          ...(textChoice
            ? {
                kind: 'textSelection',
                type: textChoice,
                labels: declaredChoices,
              }
            : { kind: 'selection' }),
          ...(selectionFixes?.size && { fixes: [...selectionFixes.values()] }),
        },
      };
    } else if (currency && rate) {
      input = {
        ...target,
        action: 'preview',
        change: { kind: 'currency', rate },
      };
    } else if (directCalendar && calendarTarget) {
      input = {
        ...target,
        action: 'preview',
        change: { kind: 'calendar', type: calendarTarget, time: calendarTime },
      };
    } else if (stableSelection && selectedType === 'Text') {
      input = {
        ...target,
        action: 'preview',
        change: { kind: 'selectionText', type: 'Text' },
      };
    } else {
      if (!selectedType) return;
      const previousType =
        reviewed?.input.action === 'preview' &&
        reviewed.input.change.kind === 'type'
          ? reviewed.input.change
          : undefined;
      input = {
        ...target,
        action: 'preview',
        change: (index !== undefined && previousType) || {
          kind: 'type',
          type: selectedType,
          ...(typedFixes?.size && {
            fixes: [...typedFixes.values()].map(
              ({ id, reference, revision, value }) => ({
                id,
                reference,
                revision,
                value,
              }),
            ),
          }),
        },
      };
    }
    if (index !== undefined) {
      if (!reviewed?.data.page) return;
      input.page = { index, token: reviewed.data.page.token };
    }
    const request = new AbortController();
    const generation = accessGeneration.current;
    const relationGeneration = relationAccess.current;
    const current = () =>
      !request.signal.aborted &&
      generation === accessGeneration.current &&
      relationGeneration === relationAccess.current;
    activePreview.current = request;
    setPreviewing(true);
    try {
      const { data } = await api<{ data: Preview }>(
        path,
        'POST',
        input,
        undefined,
        request.signal,
      );
      if (!current()) return;
      const requestedCalendar =
        input.action === 'preview' && input.change.kind === 'calendar'
          ? input.change
          : undefined;
      const requestedSelection =
        input.action === 'preview' &&
        (input.change.kind === 'selection' ||
          input.change.kind === 'textSelection')
          ? input.change
          : undefined;
      const requestedTextSelection =
        requestedSelection?.kind === 'textSelection'
          ? requestedSelection
          : undefined;
      const choiceProjection = data?.selection ?? data?.textSelection;
      const requestedText =
        input.action === 'preview' && input.change.kind === 'selectionText';
      const relationRequest =
        input.action === 'preview' && input.change.kind === 'relation'
          ? input.change
          : undefined;
      const expectedRepairs = relationRequest?.fixes?.length ?? 0;
      const reportedRepairs = data?.relationRecords?.corrected ?? 0;
      const typedRequest =
        input.action === 'preview' &&
        input.change.kind === 'type' &&
        field.type === 'Text'
          ? input.change
          : undefined;
      const repairFormat =
        typedRequest && businessTextRepairType(typedRequest.type);
      const booleanRequest = repairFormat === 'boolean';
      const scalarRequest = Boolean(repairFormat && repairFormat !== 'boolean');
      const booleanRepairs = data?.booleanRepairs ?? 0;
      const scalarRepairs = data?.scalarRepairs ?? 0;
      const undoFormat =
        input.action === 'undoPreview' && data?.targetType === 'Text'
          ? businessTextRepairType(field.type)
          : undefined;
      const expectedRelationDefaults =
        input.action === 'preview' && input.change.kind === 'relation'
          ? options?.sources.reduce(
              (total, row) => total + (row.defaults ?? 0),
              0,
            )
          : undefined;
      if (
        data?.schemaRevision !== schemaRevision ||
        !Number.isSafeInteger(data.affected) ||
        data.affected < 0 ||
        !Number.isSafeInteger(data.conflicts) ||
        data.conflicts < 0 ||
        (expectedRelationDefaults !== undefined &&
          (data.relationDefaults?.count ?? 0) !== expectedRelationDefaults) ||
        (data.booleanRepairs !== undefined &&
          (!Number.isSafeInteger(booleanRepairs) ||
            booleanRepairs < 1 ||
            booleanRepairs > data.affected ||
            (!booleanRequest && undoFormat !== 'boolean'))) ||
        (data.scalarRepairs !== undefined &&
          (!Number.isSafeInteger(scalarRepairs) ||
            scalarRepairs < 1 ||
            scalarRepairs > data.affected ||
            (!scalarRequest && (!undoFormat || undoFormat === 'boolean')))) ||
        (typedRequest &&
          booleanRepairs + scalarRepairs !==
            (typedRequest.fixes?.length ?? 0)) ||
        (data.relationRecords &&
          (!relation ||
            !Number.isSafeInteger(reportedRepairs) ||
            reportedRepairs < 0 ||
            reportedRepairs > data.affected ||
            !Number.isSafeInteger(data.relationRecords.unresolved) ||
            data.relationRecords.unresolved < 0 ||
            data.relationRecords.unresolved >
              Math.min(data.affected, data.conflicts) ||
            !Number.isSafeInteger(data.relationRecords.normalized) ||
            data.relationRecords.normalized < 0 ||
            data.relationRecords.normalized > data.affected ||
            !Number.isSafeInteger(data.relationRecords.changed) ||
            data.relationRecords.changed < 0 ||
            data.relationRecords.changed > data.conflicts ||
            !Number.isSafeInteger(data.relationRecords.added) ||
            data.relationRecords.added < 0 ||
            data.relationRecords.added > data.affected ||
            (input.action === 'preview' &&
              (data.relationRecords.added !== 0 ||
                data.relationRecords.changed !== 0 ||
                reportedRepairs !== expectedRepairs ||
                data.relationRecords.unresolved + reportedRepairs !==
                  (options?.unresolvedRecords ?? 0) ||
                data.relationRecords.normalized !==
                  (options?.normalizedRecords ?? 0))))) ||
        (input.action === 'preview' &&
          input.change.kind === 'relation' &&
          Boolean(options?.normalizedRecords || options?.unresolvedRecords) &&
          !data.relationRecords) ||
        (data.relationDefaults &&
          (!relation ||
            data.relationDefaults.restoring !==
              (input.action === 'undoPreview') ||
            !Number.isSafeInteger(data.relationDefaults.count) ||
            data.relationDefaults.count < 1 ||
            data.relationDefaults.count > 2)) ||
        (requestedText && !data.selectionText) ||
        (data.selectionText &&
          (input.action === 'undoPreview'
            ? !data.selectionText.restoring ||
              field.type !== 'Text' ||
              !businessSelectionType(data.targetType)
            : data.selectionText.restoring !== false ||
              !requestedText ||
              !stableSelection ||
              data.targetType !== 'Text')) ||
        (data.selectionText?.newRecords !== undefined &&
          (input.action !== 'undoPreview' ||
            !Number.isSafeInteger(data.selectionText.newRecords) ||
            data.selectionText.newRecords < 1 ||
            data.selectionText.newRecords > data.affected)) ||
        (requestedTextSelection && !data.textSelection) ||
        (data.textSelection &&
          (Boolean(data.selection) ||
            data.textSelection.restoring !== (input.action === 'undoPreview') ||
            !Number.isSafeInteger(data.textSelection.choices) ||
            data.textSelection.choices < 1 ||
            data.textSelection.choices > 120 ||
            !Number.isSafeInteger(data.textSelection.newRecords) ||
            data.textSelection.newRecords < 0 ||
            data.textSelection.newRecords > data.affected ||
            (data.textSelection.profileDefaultsBlocked !== undefined &&
              (data.textSelection.profileDefaultsBlocked !== true ||
                !requestedTextSelection ||
                data.conflicts === 0 ||
                Boolean(data.proof))) ||
            (input.action === 'undoPreview'
              ? !stableSelection ||
                data.targetType !== 'Text' ||
                data.textSelection.choices !== field.choices?.length
              : !requestedTextSelection ||
                field.type !== 'Text' ||
                data.targetType !== requestedTextSelection.type ||
                data.textSelection.choices !==
                  requestedTextSelection.labels?.length ||
                data.textSelection.newRecords !== 0))) ||
        (requestedSelection?.kind === 'selection' && !data.selection) ||
        (data.selection &&
          (!selectionField ||
            data.selection.restoring !== (input.action === 'undoPreview') ||
            (input.action === 'preview' &&
              requestedSelection?.kind !== 'selection') ||
            data.targetType !== undefined ||
            !Number.isSafeInteger(data.selection.choices) ||
            data.selection.choices < 0 ||
            data.selection.choices > 120 ||
            (!data.selection.choices && Boolean(data.proof)) ||
            !Number.isSafeInteger(data.selection.defaults) ||
            data.selection.defaults < 0 ||
            data.selection.defaults > 2)) ||
        (choiceProjection &&
          !validChoiceReview(
            choiceProjection,
            requestedSelection,
            data.affected,
          )) ||
        (data.exactUndo &&
          (input.action !== 'undoPreview' ||
            !data.targetType ||
            data.currency ||
            data.selection ||
            data.selectionText ||
            data.textSelection ||
            !Number.isSafeInteger(data.exactUndo.changedRecords) ||
            data.exactUndo.changedRecords < 0 ||
            data.exactUndo.changedRecords > data.conflicts ||
            !Number.isSafeInteger(data.exactUndo.newRecords) ||
            data.exactUndo.newRecords < 0 ||
            data.exactUndo.newRecords > data.affected ||
            ((data.exactUndo.changedDefaults ||
              data.exactUndo.missingHistory) &&
              (data.conflicts === 0 || data.proof !== undefined)))) ||
        (requestedCalendar &&
          (data.calendar?.time !== requestedCalendar.time ||
            data.targetType !== requestedCalendar.type)) ||
        (data.calendar &&
          (!calendarTarget ||
            !isBusinessCalendarTime(data.calendar.time) ||
            data.targetType !== calendarTarget ||
            (input.action === 'preview' && !requestedCalendar))) ||
        Boolean(data.currency) !== Boolean(currency) ||
        (data.currency &&
          (!currencyRate.safeParse(data.currency.rate).success ||
            data.currency.restoring !== (input.action === 'undoPreview') ||
            (data.currency.restoring
              ? data.currency.rate.to
              : data.currency.rate.from) !== currency ||
            (input.action === 'preview' &&
              (input.change.kind !== 'currency' ||
                JSON.stringify(input.change.rate) !==
                  JSON.stringify(data.currency.rate))) ||
            !Number.isSafeInteger(data.currency.rounded) ||
            data.currency.rounded < 0 ||
            data.currency.rounded > data.affected ||
            !Number.isSafeInteger(data.currency.defaults) ||
            data.currency.defaults < 0 ||
            data.currency.defaults > 2 ||
            !Array.isArray(data.currency.examples) ||
            data.currency.examples.length > Math.min(3, data.affected) ||
            data.currency.examples.some(
              (example) =>
                typeof example.before !== 'string' ||
                typeof example.after !== 'string',
            ))) ||
        (data.legacyRelation !== undefined &&
          (data.legacyRelation !== true ||
            input.action !== 'undoPreview' ||
            !relation ||
            (data.affected === 0 && !data.relationDefaults) ||
            data.conflicts === 0 ||
            data.proof !== undefined)) ||
        (input.page &&
          (data.page?.token !== input.page.token ||
            data.page?.count !== reviewed?.data.page?.count)) ||
        (data.page !== undefined &&
          (!Number.isSafeInteger(data.page.count) ||
            data.page.count <= conflictPageSize ||
            data.page.count > Math.min(data.conflicts, data.affected) ||
            data.page.index !== (input.page?.index ?? 0) ||
            !/^[0-9a-f]{64}$/u.test(data.page.token) ||
            !data.blockedRows?.length ||
            data.blockedRows.length !==
              Math.min(
                conflictPageSize,
                data.page.count - data.page.index * conflictPageSize,
              ))) ||
        (data.blockedRows !== undefined &&
          (!Array.isArray(data.blockedRows) ||
            data.proof !== undefined ||
            data.blockedRows.length >
              Math.min(data.affected, data.conflicts, conflictPageSize) ||
            new Set(data.blockedRows.map((row) => row.id)).size !==
              data.blockedRows.length ||
            data.blockedRows.some(
              (row) =>
                !row.name?.trim() ||
                !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(
                  row.id,
                ) ||
                (row.boolean &&
                  (!booleanRequest ||
                    typeof row.boolean.before !== 'string' ||
                    row.boolean.before.length > 500 ||
                    !Number.isSafeInteger(row.boolean.revision) ||
                    row.boolean.revision < 1 ||
                    !/^[0-9a-f]{64}$/u.test(row.boolean.reference))) ||
                (row.scalar &&
                  (!scalarRequest ||
                    typeof row.scalar.before !== 'string' ||
                    row.scalar.before.length > 500 ||
                    !Number.isSafeInteger(row.scalar.revision) ||
                    row.scalar.revision < 1 ||
                    !/^[0-9a-f]{64}$/u.test(row.scalar.reference))) ||
                (row.relation &&
                  (!relationRequest ||
                    !Number.isSafeInteger(row.relation.revision) ||
                    row.relation.revision < 1 ||
                    !/^[0-9a-f]{64}$/u.test(row.relation.reference))) ||
                (row.selection &&
                  (!choiceProjection?.options?.length ||
                    typeof row.selection.before !== 'string' ||
                    row.selection.before.length > 500 ||
                    !Number.isSafeInteger(row.selection.revision) ||
                    row.selection.revision < 1)),
            ))) ||
        (data.targetType !== undefined &&
          !data.calendar &&
          !data.selectionText &&
          !data.textSelection &&
          (!canMigrateBusinessType(
            field.type,
            data.targetType,
            Boolean(field.unit),
            input.action === 'undoPreview',
          ) ||
            (input.action === 'preview' &&
              (input.change.kind !== 'type' ||
                input.change.type !== data.targetType))))
      )
        throw new Error('Unconfirmed impact preview');
      setReview({ input, data, options });
    } catch (reason) {
      if (current()) {
        if (
          input.action === 'preview' &&
          input.change.kind === 'type' &&
          input.change.fixes?.length &&
          reason instanceof ApiClientError &&
          reason.status === 409
        )
          setTypedFixes(undefined);
        if (
          input.action === 'preview' &&
          input.change.kind === 'relation' &&
          input.change.fixes?.length &&
          reason instanceof ApiClientError &&
          reason.status === 409
        )
          setRelationFixes(undefined);
        if (denied(reason)) onUnavailable();
        else setError('schemaPreviewFailed');
      }
    } finally {
      if (activePreview.current === request) activePreview.current = null;
      if (current()) setPreviewing(false);
    }
  }

  async function apply() {
    if (
      !reviewed?.data.proof ||
      reviewed.data.conflicts ||
      submission.submitting
    )
      return;
    setError(undefined);
    const generation = accessGeneration.current;
    const relationGeneration = relationAccess.current;
    const proof = reviewed.data.proof;
    const input: CommitInput =
      reviewed.input.action === 'undoPreview'
        ? { ...reviewed.input, action: 'undo', proof }
        : { ...reviewed.input, action: 'apply', proof };
    try {
      const saved = await submission.run(
        input,
        async (operation, signal, snapshot) => {
          if (
            generation !== accessGeneration.current ||
            relationGeneration !== relationAccess.current ||
            !mounted.current
          )
            return;
          const { data } = await api<{ data: Preview }>(
            path,
            'POST',
            snapshot,
            operation,
            signal,
          );
          if (
            !Number.isSafeInteger(data?.schemaRevision) ||
            data.schemaRevision <= schemaRevision ||
            data.conflicts !== 0
          )
            throw new Error('Unconfirmed schema write');
          return data;
        },
      );
      if (
        saved &&
        mounted.current &&
        generation === accessGeneration.current &&
        relationGeneration === relationAccess.current
      )
        onSaved();
    } catch (reason) {
      if (
        mounted.current &&
        generation === accessGeneration.current &&
        relationGeneration === relationAccess.current
      ) {
        if (denied(reason)) onUnavailable();
        else setError('schemaApplyFailed');
      }
    }
  }

  if (!fields.length) return null;
  return (
    <Disclosure
      defaultOpen={restored}
      onOpenChange={(open) => {
        if (!open) {
          setRestored(false);
          remember?.();
        }
      }}
      className='min-w-0 border-t pt-2'
    >
      <CollapsibleTrigger
        ref={trigger}
        className='r-row flex min-h-11 w-full items-center justify-between gap-2 text-start'
      >
        <span>{text('schema')}</span>
        <ChevronDown className='shrink-0' aria-hidden='true' />
      </CollapsibleTrigger>
      <CollapsibleContent className='grid min-w-0 gap-3 pt-2'>
        <OfficeSelect
          label={text('schemaField')}
          placeholder={text('chooseField')}
          className='grid min-w-0 max-w-sm gap-1'
          disabled={!editing}
          value={fieldId}
          onChange={(selectedValue) => {
            revise();
            setFieldId(selectedValue);
            setUndo(false);
            setTargetTableId('');
            setMapping(undefined);
            setCandidate(undefined);
            setRate(undefined);
            setRateEditing(false);
            setCalendarTime('');
            setTextChoices('');
            setSelectionFixes(undefined);
            setRelationFixes(undefined);
            setTypedFixes(undefined);
            setType('');
          }}
          options={fields.map(({ id, name }) => ({ id, name }))}
        />
        {field && !legacySelection && (
          <OfficeSelect
            label={text('schemaAction')}
            placeholder={text('schemaAction')}
            className='grid min-w-0 max-w-sm gap-1'
            clearable={false}
            disabled={!editing}
            value={undo ? 'undo' : 'change'}
            onChange={(selectedValue) => {
              revise();
              setUndo(selectedValue === 'undo');
              setTypedFixes(undefined);
              setRelationFixes(undefined);
              setRate(undefined);
              setRateEditing(false);
              setCalendarTime('');
              setMapping(undefined);
              setCandidate(undefined);
            }}
            options={[
              { id: 'change', name: text('schemaChange') },
              { id: 'undo', name: text('schemaUndo') },
            ]}
          />
        )}
        {field &&
          !undo &&
          (legacySelection ? (
            <p className='text-sm text-muted-foreground'>
              {text('schemaLegacySelectionHint')}
            </p>
          ) : relation ? (
            <>
              <OfficeSelect
                label={text('targetTable')}
                placeholder={text('chooseTable')}
                className='grid min-w-0 max-w-sm gap-1'
                disabled={!editing}
                value={targetTableId}
                onChange={(selectedValue) => {
                  revise();
                  setTargetTableId(selectedValue);
                  setMapping(undefined);
                  setCandidate(undefined);
                }}
                options={targets.map(({ id, name }) => ({ id, name }))}
              />
              {choosingRelation &&
                (options?.legacyDefaults ? (
                  <p role='status'>{text('schemaLegacyRelationDefault')}</p>
                ) : options ? (
                  <>
                    {!!options.unresolvedRecords && (
                      <p role='status'>
                        {text(
                          options.unresolvedRecords === 1
                            ? 'schemaUnresolvedRelationRecordsOne'
                            : 'schemaUnresolvedRelationRecords',
                        ).replace('{count}', String(options.unresolvedRecords))}
                      </p>
                    )}
                    {(options.sources.length > 0 ||
                      !options.unresolvedRecords) && (
                      <BusinessRelationMapping
                        key={relationScope}
                        options={options}
                        mapping={pairs}
                        candidate={candidate}
                        onChoose={(next) => {
                          if (next || candidate) revise();
                          setCandidate(next);
                        }}
                        disabled={!editing}
                        text={text}
                        onMap={(from, to) => {
                          const next = new Map(pairs);
                          if (
                            to &&
                            [...next].some(
                              ([source, target]) =>
                                source !== from && target === to,
                            )
                          )
                            return;
                          revise();
                          if (to) next.set(from, to);
                          else next.delete(from);
                          setMapping({ scope: relationScope, pairs: next });
                          setCandidate(undefined);
                        }}
                      />
                    )}
                  </>
                ) : relationQuery.isError ||
                  relationQuery.isPaused ||
                  (relationQuery.data !== undefined && !parsedOptions) ? (
                  <div className='grid min-w-0 gap-3 rounded-lg border border-border bg-muted/40 p-3'>
                    <p role='alert' className='wrap-anywhere'>
                      {text('mappingUnavailable')}
                    </p>
                    <Button
                      type='button'
                      variant='outline'
                      className='min-h-11 max-w-full justify-self-start whitespace-normal'
                      onClick={() => {
                        withdraw();
                        if (!relationQuery.accessScope)
                          void relationQuery.refetch();
                      }}
                    >
                      {text('mappingRetry')}
                    </Button>
                  </div>
                ) : (
                  <p role='status'>{text('mappingLoading')}</p>
                ))}
            </>
          ) : currency ? (
            <FormulaCurrencyRate
              data-office-cluster='field'
              key={field.id}
              locale={locale}
              sourceCurrency={currency}
              value={rate}
              disabled={!editing}
              change={(next) => {
                revise();
                setRate(next);
              }}
              onEditingChange={(editing) => {
                if (editing) revise();
                setRateEditing(editing);
              }}
            />
          ) : (
            <>
              <OfficeSelect
                label={text('schemaType')}
                placeholder={text('chooseType')}
                className='grid min-w-0 max-w-sm gap-1'
                disabled={!editing}
                value={type}
                onChange={(selectedValue) => {
                  revise();
                  setType(selectedValue);
                  setTypedFixes(undefined);
                  setCalendarTime('');
                  setSelectionFixes(undefined);
                }}
                options={typeTargets.map((id) => ({ id, name: typeLabel(id) }))}
              />
              <p className='text-sm text-muted-foreground'>
                {text('schemaTypeHint')}
              </p>
              {directCalendar && (
                <Field className='min-w-0 max-w-sm gap-1'>
                  <FieldLabel htmlFor={calendarTimeId}>
                    {text('schemaCalendarTime')}
                  </FieldLabel>
                  <Input
                    id={calendarTimeId}
                    type='time'
                    className='min-h-11'
                    value={calendarTime}
                    disabled={!editing}
                    aria-describedby={`${calendarTimeId}-hint`}
                    onChange={(event) => {
                      revise();
                      setCalendarTime(event.target.value);
                    }}
                  />
                  <p
                    id={`${calendarTimeId}-hint`}
                    className='text-sm text-muted-foreground'
                  >
                    {text(
                      calendarTarget === 'Datum'
                        ? 'schemaCalendarTakingTime'
                        : 'schemaCalendarAddingTime',
                    )}
                  </p>
                </Field>
              )}
              {textChoice && (
                <Field className='min-w-0 max-w-lg gap-1'>
                  <FieldLabel htmlFor={textChoicesId}>
                    {text('schemaTextChoices')}
                  </FieldLabel>
                  <Textarea
                    id={textChoicesId}
                    rows={4}
                    maxLength={1000}
                    value={textChoices}
                    disabled={!editing}
                    aria-describedby={`${textChoicesId}-hint`}
                    onChange={(event) => {
                      revise();
                      setSelectionFixes(undefined);
                      setTextChoices(event.target.value);
                    }}
                  />
                  <p
                    id={`${textChoicesId}-hint`}
                    className='text-sm text-muted-foreground'
                  >
                    {text('schemaTextChoicesHint')}
                  </p>
                </Field>
              )}
              {((field.type === 'Text' &&
                selectedType &&
                businessBooleanType(selectedType)) ||
                (selectedType === 'Text' &&
                  businessBooleanType(field.type))) && (
                <p className='text-sm text-muted-foreground'>
                  {text('schemaBooleanHint')}
                </p>
              )}
              {stableSelection && selectedType === 'Text' && (
                <p className='text-sm text-muted-foreground'>
                  {text('schemaSelectionTextHint')}
                </p>
              )}
              {field.unit && (
                <p className='text-sm text-muted-foreground'>
                  {text('schemaMeasuredHint').replace('{unit}', field.unit)}
                </p>
              )}
            </>
          ))}
        {field && undo && (
          <p className='text-sm text-muted-foreground'>
            {text('schemaUndoHint')}
          </p>
        )}
        {error && (
          <p role='alert' className='wrap-anywhere text-destructive'>
            {text(submission.pending ? 'unknown' : error)}
          </p>
        )}
        {submission.pending && !reviewed && !error && (
          <p role='status'>{text('unknown')}</p>
        )}
        {reviewed && (
          <div className='grid min-w-0 gap-3 wrap-anywhere'>
            {reviewedType && field && (
              <p>
                {text('schemaTypeComparison')
                  .replace('{from}', () => typeLabel(field.type))
                  .replace('{to}', () => typeLabel(reviewedType))}
              </p>
            )}
            <div className='grid gap-1' role='status'>
              <p>
                {text('schemaAffected').replace(
                  '{count}',
                  String(reviewed.data.affected),
                )}
              </p>
              <p>
                {text('schemaConflicts').replace(
                  '{count}',
                  String(reviewed.data.conflicts),
                )}
              </p>
            </div>
            {reviewed.data.booleanRepairs && (
              <p>
                {text(
                  undo
                    ? 'schemaRestoredBooleanRepairs'
                    : 'schemaReviewedBooleanRepairs',
                ).replace('{count}', String(reviewed.data.booleanRepairs))}
              </p>
            )}
            {reviewed.data.scalarRepairs && (
              <p>
                {text(
                  undo
                    ? 'schemaRestoredScalarRepairs'
                    : 'schemaReviewedScalarRepairs',
                ).replace('{count}', String(reviewed.data.scalarRepairs))}
              </p>
            )}
            {!undo && typedFixes?.size ? (
              <SchemaRepairSummary
                data-office-cluster='panel'
                corrections={[...typedFixes.values()].map(
                  ({ id, recordName, value }) => ({
                    id,
                    recordName,
                    target:
                      typeof value === 'boolean'
                        ? text(value ? 'yes' : 'no')
                        : value,
                  }),
                )}
                disabled={!editing}
                text={text}
                onRemove={(id) => {
                  setTypedFixes((draft) => {
                    const next = new Map(draft);
                    next.delete(id);
                    return next;
                  });
                  reviseAfterRemovingCorrection();
                }}
              />
            ) : null}
            {reviewed.data.exactUndo && (
              <>
                {reviewed.data.exactUndo.changedRecords > 0 && (
                  <p>
                    {text(
                      reviewed.data.exactUndo.changedRecords === 1
                        ? 'schemaChangedSinceTypeChangeOne'
                        : 'schemaChangedSinceTypeChange',
                    ).replace(
                      '{count}',
                      String(reviewed.data.exactUndo.changedRecords),
                    )}
                  </p>
                )}
                {reviewed.data.exactUndo.changedDefaults && (
                  <p>{text('schemaChangedDefaultsSinceTypeChange')}</p>
                )}
                {reviewed.data.exactUndo.missingHistory && (
                  <p>{text('schemaMissingTypeHistory')}</p>
                )}
                {reviewed.data.exactUndo.newRecords > 0 && (
                  <p>
                    {text(
                      reviewed.data.exactUndo.newRecords === 1
                        ? 'schemaNewSinceTypeChangeOne'
                        : 'schemaNewSinceTypeChange',
                    ).replace(
                      '{count}',
                      String(reviewed.data.exactUndo.newRecords),
                    )}
                  </p>
                )}
              </>
            )}
            {reviewed.data.calendar && (
              <p>
                {text('schemaCalendarConfirmedTime').replace(
                  '{time}',
                  reviewed.data.calendar.time,
                )}
              </p>
            )}
            {reviewed.data.selection && (
              <>
                <p>
                  {text(
                    reviewed.data.selection.restoring
                      ? 'schemaLegacySelectionReturn'
                      : 'schemaLegacySelectionCount',
                  ).replace('{count}', String(reviewed.data.selection.choices))}
                </p>
                {Boolean(reviewed.data.selection.defaults) && (
                  <p>
                    {text('schemaSelectionDefaults').replace(
                      '{count}',
                      String(reviewed.data.selection.defaults),
                    )}
                  </p>
                )}
              </>
            )}
            {reviewed.data.selectionText?.restoring && (
              <p>{text('schemaSelectionTextReturn')}</p>
            )}
            {reviewed.data.selectionText?.newRecords && (
              <p>
                {text('schemaSelectionTextNewRecords').replace(
                  '{count}',
                  String(reviewed.data.selectionText.newRecords),
                )}
              </p>
            )}
            {reviewed.data.textSelection?.profileDefaultsBlocked && (
              <p>{text('schemaTextDefaultConflict')}</p>
            )}
            {Boolean(reviewed.data.textSelection?.newRecords) && (
              <p>
                {text('schemaTextSelectionNewRecords').replace(
                  '{count}',
                  String(reviewed.data.textSelection?.newRecords),
                )}
              </p>
            )}
            {Boolean(choiceReview?.corrected) && (
              <p>
                {text('schemaSelectionCorrected').replace(
                  '{count}',
                  String(choiceReview?.corrected),
                )}
              </p>
            )}
            {reviewed.data.relationRecords && (
              <>
                {Boolean(reviewed.data.relationRecords.corrected) && (
                  <p>
                    {text(
                      undo
                        ? 'schemaRelationRestoreRepairs'
                        : 'schemaRelationConfirmedRepairs',
                    ).replace(
                      '{count}',
                      String(reviewed.data.relationRecords.corrected),
                    )}
                  </p>
                )}
                {reviewed.data.relationRecords.normalized > 0 && (
                  <p>
                    {text(
                      reviewed.data.relationRecords.normalized === 1
                        ? undo
                          ? 'schemaRestoredRelationSpellingOne'
                          : 'schemaNormalizedRelationRecordsOne'
                        : undo
                          ? 'schemaRestoredRelationSpelling'
                          : 'schemaNormalizedRelationRecords',
                    ).replace(
                      '{count}',
                      String(reviewed.data.relationRecords.normalized),
                    )}
                  </p>
                )}
                {reviewed.data.relationRecords.changed > 0 && (
                  <p>
                    {text(
                      reviewed.data.relationRecords.changed === 1
                        ? 'schemaChangedSinceTypeChangeOne'
                        : 'schemaChangedSinceTypeChange',
                    ).replace(
                      '{count}',
                      String(reviewed.data.relationRecords.changed),
                    )}
                  </p>
                )}
                {reviewed.data.relationRecords.added > 0 && (
                  <p>
                    {text(
                      reviewed.data.relationRecords.added === 1
                        ? 'schemaNewRelationRecordsOne'
                        : 'schemaNewRelationRecords',
                    ).replace(
                      '{count}',
                      String(reviewed.data.relationRecords.added),
                    )}
                  </p>
                )}
              </>
            )}
            {!undo && options && relationFixes?.size ? (
              <SchemaRepairSummary
                data-office-cluster='panel'
                corrections={relationRepairLabels(
                  relationFixes,
                  options.targets,
                )}
                disabled={!editing}
                text={text}
                onRemove={(id) => {
                  setRelationFixes((draft) => {
                    const next = new Map(draft);
                    next.delete(id);
                    return next;
                  });
                  reviseAfterRemovingCorrection();
                }}
              />
            ) : null}
            {reviewed.data.relationDefaults && (
              <p>
                {text('mappingDefaults').replace(
                  '{count}',
                  String(reviewed.data.relationDefaults.count),
                )}
              </p>
            )}
            {reviewed.data.currency && (
              <div className='grid min-w-0 gap-1 wrap-anywhere'>
                <p>
                  1 {reviewed.data.currency.rate.from} ={' '}
                  {reviewed.data.currency.rate.rate}{' '}
                  {reviewed.data.currency.rate.to}
                </p>
                <p>
                  {reviewed.data.currency.rate.source} ·{' '}
                  <time dateTime={reviewed.data.currency.rate.asOf}>
                    {reviewed.data.currency.rate.asOf}
                  </time>
                </p>
                <p>
                  {text(
                    reviewed.data.currency.restoring
                      ? 'schemaCurrencyExactReturn'
                      : 'schemaCurrencyRounded',
                  ).replace('{count}', String(reviewed.data.currency.rounded))}
                </p>
                {Boolean(reviewed.data.currency.defaults) && (
                  <p>
                    {text('schemaCurrencyDefaults').replace(
                      '{count}',
                      String(reviewed.data.currency.defaults),
                    )}
                  </p>
                )}
                {reviewed.data.currency.examples.length > 0 && (
                  <ul
                    aria-label={text('schemaCurrencyExamples')}
                    className='grid gap-1 tabular-nums'
                  >
                    {reviewed.data.currency.examples.map(
                      ({ before, after }, index, examples) => {
                        const occurrence = examples
                          .slice(0, index)
                          .filter(
                            (item) =>
                              item.before === before && item.after === after,
                          ).length;
                        const { rate, restoring } = reviewed.data.currency!;
                        return (
                          <li key={JSON.stringify([before, after, occurrence])}>
                            {before} {restoring ? rate.to : rate.from} → {after}{' '}
                            {restoring ? rate.from : rate.to}
                          </li>
                        );
                      },
                    )}
                  </ul>
                )}
              </div>
            )}
            {reviewed.data.blockedRows?.length ? (
              <ul
                ref={conflictList}
                tabIndex={-1}
                aria-label={text('schemaBlockedRows')}
                className='divide-y divide-border'
              >
                {reviewed.data.blockedRows.map((row) => (
                  <li
                    key={row.id}
                    className='grid min-w-0 justify-items-start gap-1 py-1'
                  >
                    <Link
                      to={recordLink(row.id)}
                      className={recordLinkClass}
                      onClick={(event) => {
                        if (
                          !event.defaultPrevented &&
                          event.button === 0 &&
                          !event.altKey &&
                          !event.ctrlKey &&
                          !event.metaKey &&
                          !event.shiftKey
                        )
                          remember?.({
                            fieldId,
                            undo,
                            type,
                            targetTableId,
                            ...(textChoice && { textChoices }),
                          });
                      }}
                    >
                      {row.name}
                    </Link>
                    {row.boolean && (
                      <div
                        data-office-cluster='field'
                        className='grid w-full min-w-0 max-w-sm gap-2'
                      >
                        <p className='text-sm whitespace-pre-wrap wrap-anywhere'>
                          {text('schemaSelectionFormerValue').replace(
                            '{value}',
                            () => row.boolean?.before || text('noValue'),
                          )}
                        </p>
                        <OfficeSelect
                          label={text('schemaBooleanRepairLabel').replace(
                            '{name}',
                            () => row.name,
                          )}
                          placeholder={text('schemaBooleanRepairPlaceholder')}
                          value={
                            typedFixes?.has(row.id)
                              ? String(typedFixes.get(row.id)?.value)
                              : ''
                          }
                          options={[
                            { id: 'true', name: text('yes') },
                            { id: 'false', name: text('no') },
                          ]}
                          disabled={!editing}
                          onChange={(value) => {
                            const evidence = row.boolean;
                            if (!evidence) return;
                            setTypedFixes((prior) => {
                              const next = new Map(prior);
                              if (value)
                                next.set(row.id, {
                                  id: row.id,
                                  recordName: row.name,
                                  value: value === 'true',
                                  reference: evidence.reference,
                                  revision: evidence.revision,
                                });
                              else next.delete(row.id);
                              return next;
                            });
                          }}
                        />
                      </div>
                    )}
                    {row.scalar && selectedType && (
                      <ScalarRepair
                        data-office-cluster='field'
                        name={row.name}
                        source={row.scalar.before}
                        type={selectedType}
                        value={String(typedFixes?.get(row.id)?.value ?? '')}
                        disabled={!editing}
                        text={text}
                        onChange={(value) => {
                          const evidence = row.scalar;
                          if (!evidence) return;
                          setTypedFixes((prior) => {
                            const next = new Map(prior);
                            if (value)
                              next.set(row.id, {
                                id: row.id,
                                recordName: row.name,
                                value,
                                reference: evidence.reference,
                                revision: evidence.revision,
                              });
                            else next.delete(row.id);
                            return next;
                          });
                        }}
                      />
                    )}
                    {row.relation && options?.targets.length ? (
                      <BusinessRelationCorrection
                        data-office-cluster='field'
                        targets={options.targets}
                        value={relationFixes?.get(row.id)?.to}
                        disabled={!editing}
                        text={text}
                        onChange={(to) => {
                          const reference = row.relation;
                          if (!reference) return;
                          setRelationFixes((prior) => {
                            const next = new Map(prior);
                            if (to)
                              next.set(row.id, {
                                id: row.id,
                                to,
                                ...reference,
                                recordName: row.name,
                              });
                            else next.delete(row.id);
                            return next;
                          });
                        }}
                      />
                    ) : null}
                    {row.selection && choiceReview?.options && (
                      <LegacyChoiceCorrection
                        data-office-cluster='field'
                        source={{ id: row.id, ...row.selection }}
                        name={row.name}
                        options={choiceReview.options}
                        value={selectionFixes?.get(row.id)?.choices ?? []}
                        multiple={
                          field?.type === 'Mehrfachauswahl' ||
                          textChoice === 'Mehrfachauswahl'
                        }
                        disabled={!editing}
                        text={text}
                        onChange={(fix) => {
                          setSelectionFixes((draft) => {
                            const next = new Map(draft);
                            if (fix.choices.length) next.set(fix.id, fix);
                            else next.delete(fix.id);
                            return next;
                          });
                        }}
                      />
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
            {reviewed.data.page && (
              <PageControls
                current={reviewed.data.page.index}
                last={
                  Math.ceil(reviewed.data.page.count / conflictPageSize) - 1
                }
                size={conflictPageSize}
                count={reviewed.data.page.count}
                text={text}
                onPage={(index) => void preview(index)}
              />
            )}
            {reviewed.data.legacyRelation ? (
              <p ref={legacyNotice} tabIndex={-1}>
                {text('schemaLegacyRelation')}
              </p>
            ) : reviewed.data.conflicts > 0 ? (
              <p>
                {text(reviewedType ? 'schemaTypeBlocked' : 'schemaBlocked')}
              </p>
            ) : null}
          </div>
        )}
        {field && (
          <div className='flex flex-wrap gap-2'>
            <PendingButton
              ref={previewButton}
              type='button'
              variant={reviewed?.data.proof ? 'outline' : 'default'}
              className='min-h-11 max-w-full whitespace-normal'
              disabled={
                !mayPreview || submission.submitting || submission.pending
              }
              busy={previewing}
              pendingLabel={text('schemaPreviewing')}
              onClick={() => void preview()}
            >
              {text('schemaPreview')}
            </PendingButton>
            {reviewed?.data.proof && !reviewed.data.conflicts && (
              <PendingButton
                type='button'
                className='min-h-11 max-w-full whitespace-normal'
                disabled={previewing}
                busy={submission.submitting}
                pendingLabel={text('saving')}
                longWaitLabel={text('wait')}
                onClick={() => void apply()}
              >
                {text(undo ? 'schemaConfirmUndo' : 'schemaConfirm')}
              </PendingButton>
            )}
          </div>
        )}
      </CollapsibleContent>
    </Disclosure>
  );
}

function relationRepairLabels(
  corrections: ReadonlyMap<string, RelationDraft>,
  targets: RelationOptions['targets'],
) {
  const labels = new Map(targets.map(({ id, name }) => [id, name]));
  const nameCounts = new Map<string, number>();
  for (const { name } of targets)
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  return [...corrections.values()].map(({ id, recordName, to }) => {
    const name = labels.get(to) ?? to;
    return {
      id,
      recordName,
      target: (nameCounts.get(name) ?? 0) > 1 ? name + ' · ' + to : name,
    };
  });
}
function SchemaRepairSummary({
  corrections,
  disabled,
  text,
  onRemove,
}: {
  corrections: { id: string; recordName: string; target: string }[];
  disabled: boolean;
  text: ReturnType<typeof officeBusinessRecordText>;
  onRemove: (id: string) => void;
}) {
  const [page, setPage] = useState(0);
  const last = Math.max(
    0,
    Math.ceil(corrections.length / conflictPageSize) - 1,
  );
  const current = Math.min(page, last);
  const visible = corrections.slice(
    current * conflictPageSize,
    (current + 1) * conflictPageSize,
  );
  return (
    <Disclosure
      className='min-w-0 rounded-lg border border-border p-3'
      data-office-cluster='panel'
    >
      <CollapsibleTrigger className='r-row flex min-h-11 w-full items-center justify-between gap-2 text-start'>
        <span>
          {text('schemaRelationReviewRepairs').replace(
            '{count}',
            String(corrections.length),
          )}
        </span>
        <ChevronDown className='shrink-0' aria-hidden='true' />
      </CollapsibleTrigger>
      <CollapsibleContent className='grid min-w-0 gap-3 pt-3'>
        <ul className='divide-y divide-border'>
          {visible.map(({ id, recordName, target }) => (
            <li
              key={id}
              className='flex min-w-0 flex-wrap items-start justify-between gap-3 py-3'
            >
              <span className='min-w-0 flex-[1_1_15rem] wrap-anywhere'>
                {recordName} → {target}
              </span>
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='min-h-11 max-w-full whitespace-normal'
                disabled={disabled}
                aria-label={text('schemaRelationRemoveRepair').replace(
                  '{name}',
                  () => recordName,
                )}
                onClick={() => onRemove(id)}
              >
                {text('schemaRelationRemove')}
              </Button>
            </li>
          ))}
        </ul>
        {last > 0 && (
          <PageControls
            current={current}
            last={last}
            size={conflictPageSize}
            count={corrections.length}
            onPage={setPage}
            text={text}
          />
        )}
      </CollapsibleContent>
    </Disclosure>
  );
}

function ScalarRepair({
  name,
  source,
  type,
  value,
  disabled,
  text,
  onChange,
}: {
  'data-office-cluster': 'field';
  name: string;
  source: string;
  type: BusinessMigrationType;
  value: string;
  disabled: boolean;
  text: ReturnType<typeof officeBusinessRecordText>;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const format = businessTextRepairType(type);
  const invalid = Boolean(value) && !validBusinessTextRepair(type, value);
  return (
    <div
      data-office-cluster='field'
      className='grid w-full min-w-0 max-w-sm gap-2'
    >
      <p className='text-sm whitespace-pre-wrap wrap-anywhere'>
        {text('schemaSelectionFormerValue').replace(
          '{value}',
          () => source || text('noValue'),
        )}
      </p>
      <FieldLabel htmlFor={id}>
        {text('schemaScalarRepairLabel').replace('{name}', () => name)}
      </FieldLabel>
      <Input
        id={id}
        className='min-h-11'
        value={value}
        maxLength={500}
        inputMode={format === 'number' ? 'decimal' : 'text'}
        aria-invalid={invalid}
        aria-describedby={id + '-format'}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      <p
        id={id + '-format'}
        className='text-sm text-muted-foreground wrap-anywhere'
      >
        {text(
          format === 'date'
            ? 'schemaScalarDateFormat'
            : format === 'dateTime'
              ? 'schemaScalarDateTimeFormat'
              : 'schemaScalarNumberFormat',
        )}
      </p>
    </div>
  );
}

function LegacyChoiceCorrection({
  source,
  name,
  options,
  value,
  multiple,
  disabled,
  text,
  onChange,
}: {
  'data-office-cluster': 'field';
  source: Omit<SelectionFix, 'choices'>;
  name: string;
  options: { id: string; label: string }[];
  value: string[];
  multiple: boolean;
  disabled: boolean;
  text: ReturnType<typeof officeBusinessRecordText>;
  onChange: (fix: SelectionFix) => void;
}) {
  const label = text('schemaSelectionReplacement').replace(
    '{name}',
    () => name,
  );
  return (
    <div
      data-office-cluster='field'
      className='grid w-full min-w-0 max-w-sm gap-1'
    >
      <p data-office-cluster='info' className='text-sm wrap-anywhere'>
        {text('schemaSelectionFormerValue').replace(
          '{value}',
          () => source.before || text('noValue'),
        )}
      </p>
      {multiple ? (
        <MultiChoice
          label={label}
          value={value}
          choices={options.map(({ id, label }) => ({ value: id, label }))}
          onChange={(choices) => onChange({ ...source, choices })}
          disabled={disabled}
          searchable
        />
      ) : (
        <OfficeSelect
          label={label}
          value={value[0] ?? ''}
          placeholder={text('schemaSelectionChooseReplacement')}
          options={options.map(({ id, label }) => ({ id, name: label }))}
          onChange={(choice) =>
            onChange({ ...source, choices: choice ? [choice] : [] })
          }
          disabled={disabled}
        />
      )}
    </div>
  );
}
