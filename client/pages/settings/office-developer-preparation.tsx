import { createUuid, useSubmission } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { OfficeAgentBuilder } from './office-b-agent-builder.js';
import { Options } from './office-table-draft.js';
import type { Column } from './use-office-profile.js';
import { FormulaField } from './office-formula-field.js';
import {
  draftFormula,
  formulaOptions,
  formulaUnitName,
  readyFormula,
} from './office-formula-model.js';
import {
  compatibleOperandUnits,
  type Formula,
} from '../../../server/providers/crm/office-formula.js';
import { MeasureOptions } from './office-measurement.js';
import type { Measure } from '../../../server/providers/crm/office-measure.js';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { useCrmApi, useSessionUserId } from '#components/crm/api';
import type {
  PreparationCommand,
  PreparationResult,
} from '../../../server/providers/crm/office-developer-preparation.js';
import { developmentText } from '../../locales/office-development.js';
import { officeFormulaText } from '../../locales/office-formula.js';
import type { Version } from './office-draft.js';

type Question = Extract<PreparationResult, { phase: 'question' }>;
type Review = Extract<PreparationResult, { phase: 'preview' | 'accepted' }>;
type Step = Partial<Record<Question['kind'], Review>> & { optionId?: string };
type Props = {
  version: Version;
  goal: string;
  context: string;
  suggested?: 'field' | 'agent';
  available: { field: boolean; agent: boolean };
  busy: boolean;
  onOpen: (open: boolean) => void;
};

export function DeveloperPreparation({
  version,
  goal,
  context,
  available,
  suggested,
  busy,
  onOpen,
}: Props) {
  const { i18n } = useTranslation();
  const officeText = developmentText(i18n.language);
  const formulaText = officeFormulaText(i18n.language);
  const api = useCrmApi();
  const [older, setOlder] = useState(false);
  const [question, setQuestion] = useState<Question>();
  const [review, setReview] = useState<Review>();
  const [steps, setSteps] = useState<Step[]>([]);
  const [index, setIndex] = useState(0);
  const selected: Step = steps[index] ?? {};
  function updateStep(next: Step) {
    const updated = steps.slice();
    if (next.agent || next.field) updated[index] = next;
    else updated.splice(index, 1);
    setSteps(updated);
    setIndex(Math.min(index, Math.max(0, updated.length - 1)));
    setPlan(undefined);
  }
  const [plan, setPlan] =
    useState<Extract<PreparationResult, { phase: 'checked' }>>();
  const [name, setName] = useState('');
  const [fieldEN, setFieldEN] = useState('');
  const [defaults, setDefaults] = useState<string[]>([]);
  const [target, setTarget] = useState('');
  const [choice, setChoice] = useState('');
  const [details, setDetails] = useState('');
  const [extra, setExtra] = useState<string[]>([]);
  const [measure, setMeasure] = useState<Measure>();
  const [column, setColumn] = useState<Column>();
  const [formulaRule, setFormulaRule] = useState<Formula>();
  const manual = useRef<HTMLDivElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const planHeading = useRef<HTMLHeadingElement>(null);
  const notices = useRef<HTMLParagraphElement>(null);
  const start = useRef<HTMLDivElement>(null);
  const returnKind = useRef<Question['kind']>(undefined);
  const focus = useRef<
    'editor' | 'review' | 'plan' | 'return' | 'notice' | undefined
  >(undefined);
  function resetChoice(value: string) {
    setColumn(undefined);
    setDefaults([]);
    setChoice(value);
    setDetails('');
    setExtra([]);
    setMeasure(undefined);
    setFormulaRule(undefined);
  }
  const [criteria, setCriteria] = useState('');
  const [operationId, setOperationId] = useState(createUuid);
  const user = useSessionUserId();
  const submission = useSubmission({
    scope: user
      ? JSON.stringify([
          user,
          'officeFlows.prepareInactive',
          version.definition.profileId,
          version.flowId,
          context,
          operationId,
        ])
      : undefined,
  });
  const [waiting, setWaiting] = useState(false);
  const [message, setMessage] = useState<'failed' | 'deferred' | 'stale'>();
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(
    () => () => {
      pending.current?.abort();
    },
    [],
  );
  const locked = waiting || busy || submission.submitting;
  useLayoutEffect(() => {
    if (locked || !focus.current) return;
    const requested = focus.current;
    focus.current = undefined;
    if (requested === 'editor') manual.current?.querySelector('input')?.focus();
    if (requested === 'review') reviewHeading.current?.focus();
    if (requested === 'plan') planHeading.current?.focus();
    if (requested === 'notice') notices.current?.focus();
    if (requested === 'return') {
      const buttons = Array.from(
        start.current?.querySelectorAll<HTMLButtonElement>(
          '[data-preparation-kind]',
        ) ?? [],
      );
      const sameKind = buttons.find(
        (button) =>
          button.dataset.preparationKind === returnKind.current &&
          !button.disabled,
      );
      (
        sameKind ??
        buttons.find((button) => !button.disabled) ??
        notices.current
      )?.focus();
    }
  }, [locked, question, review, plan, message]);
  function clearDraft() {
    setQuestion(undefined);
    setReview(undefined);
    setSteps([]);
    setIndex(0);
    setName('');
    setFieldEN('');
    setCriteria('');
    setTarget('');
    resetChoice('');
    setOlder(false);
    onOpen(false);
  }

  async function send(command: PreparationCommand, source = review) {
    if (pending.current || busy) return;
    const controller = new AbortController();
    pending.current = controller;
    setWaiting(true);
    setMessage(undefined);
    setPlan(undefined);
    if (command.action !== 'check') onOpen(true);
    try {
      const nextId = command.action === 'resume' ? createUuid() : operationId;
      const body = {
        flowId: version.flowId,
        expectedRevision: version.revision,
        definition: version.definition,
        goal: goal.trim(),
        operationId: nextId,
        context,
        prepare: command,
      };
      const post = (snapshot: unknown, signal: AbortSignal, key?: string) =>
        api<{
          data: {
            version: number;
            context: string;
            status: string;
            preparation?: PreparationResult;
          };
        }>(
          'systemSettings/officeFlows/proposal/develop',
          'POST',
          snapshot,
          key,
          signal,
        );
      const response =
        command.action === 'accept'
          ? await submission.run(body, (key, signal, snapshot) =>
              post(snapshot, signal, key),
            )
          : await post(body, controller.signal);
      if (controller.signal.aborted) return;
      if (!response) throw Error();
      const { data } = response;
      const result = data.preparation;
      if (
        data.version !== 1 ||
        data.context !== context ||
        data.status !== 'catalog' ||
        !result
      )
        throw Error();
      if (command.action === 'check') {
        if (
          result.phase !== 'checked' ||
          result.profileId !== version.definition.profileId ||
          result.goal !== goal.trim() ||
          result.flowRevision !== version.revision ||
          result.additional?.length !== command.additional?.length ||
          [result, ...(result.additional ?? [])].some((step, i) => {
            const expected = i ? command.additional?.[i - 1] : command;
            const chosen = steps[i];
            const field = chosen?.field?.draft;
            return (
              !expected ||
              (field?.kind === 'field' &&
                (step.source?.table.id !== field.table.id ||
                  step.source?.fieldId !== field.field.id)) ||
              step.source?.origin.proof !== expected.field?.proof ||
              step.source?.origin.revision !== expected.field?.revision ||
              step.specialist?.origin.proof !== expected.agent?.proof ||
              step.specialist?.origin.revision !== expected.agent?.revision ||
              step.source?.example?.id !== expected.optionId ||
              (step.specialist &&
                step.specialist.proposedInput !== step.source?.fieldId)
            );
          }) ||
          result.active !== false ||
          result.destination !== 'preview'
        )
          throw Error();
        focus.current = 'plan';
        setPlan(result);
      } else if (command.action === 'resume') {
        if (
          result.phase !== 'question' ||
          result.kind !== command.kind ||
          !result.seed ||
          result.seed.origin.proof !== command.origin.proof ||
          result.seed.origin.revision !== command.origin.revision ||
          result.seed.changes.kind !== command.kind ||
          source?.phase !== 'accepted'
        )
          throw Error();
        const c = result.seed.changes;
        if (c.kind === 'field' && source.draft.kind === 'field') {
          setColumn(source.draft.field);
          setFieldEN(c.fieldEN ?? '');
          setDefaults(source.draft.field.options?.selection?.initialIds ?? []);
          setChoice(c.type);
          setTarget(c.table);
          setDetails(c.labels?.join('\n') ?? c.relation ?? c.currency ?? '');
          setMeasure(c.measure);
          setFormulaRule(c.formula);
        } else if (c.kind === 'agent' && source.draft.kind === 'agent') {
          setTarget(c.model);
          setChoice(c.skill);
          setExtra(c.additionalSkills ?? []);
        } else throw Error();
        // The saved list can be opened from another pair. A correction belongs
        // to the selected parent receipt, never to the list's opening position.
        const original = steps.findIndex((step) => {
          const item = step[command.kind];
          return (
            item?.proof === command.origin.proof &&
            item.receipt?.revision === command.origin.revision
          );
        });
        if (original >= 0) setIndex(original);
        setOperationId(nextId);
        focus.current = 'editor';
        setName(c.name);
        setCriteria(c.criteria);
        setQuestion(result);
        setReview(undefined);
      } else if (command.action === 'ask') {
        if (result.phase !== 'question' || result.kind !== command.kind)
          throw Error();
        const paging =
          question?.kind === command.kind &&
          !question.seed &&
          (older || command.beforeRevision !== undefined);
        if (paging && result.questionId !== question.questionId)
          throw Object.assign(new Error(), { status: 409 });
        setOlder(command.beforeRevision !== undefined);
        setQuestion(result);
        setReview(undefined);
        if (paging) return;
        returnKind.current = command.kind;
        focus.current = 'editor';
        setName('');
        setFieldEN('');
        setCriteria('');
        setTarget(result.targets.length === 1 ? result.targets[0].id : '');
        resetChoice(result.choices.length === 1 ? result.choices[0].id : '');
      } else if (command.action === 'open') {
        if (
          result.phase !== 'accepted' ||
          result.active !== false ||
          result.profileId !== version.definition.profileId ||
          result.draft.kind !== command.kind ||
          (result.receipt && result.receipt.revision !== command.revision)
        )
          throw Error();
        focus.current = 'review';
        setReview(result);
      } else if (command.action === 'later') {
        if (result.phase !== 'deferred') throw Error();
        setQuestion(undefined);
        setReview(undefined);
        focus.current = 'return';
        setMessage('deferred');
        setOperationId(createUuid());
        onOpen(false);
      } else {
        if (
          result.phase === 'checked' ||
          result.phase === 'deferred' ||
          result.phase === 'question' ||
          result.active !== false ||
          result.profileId !== version.definition.profileId ||
          result.questionId !== command.questionId ||
          result.draft.kind !== command.changes.kind ||
          result.goal !== goal.trim() ||
          result.criteria !== criteria.trim() ||
          result.parent?.revision !== command.origin?.revision ||
          result.parent?.proof !== command.origin?.proof ||
          (result.draft.kind === 'field' &&
            command.changes.kind === 'field' &&
            (result.draft.table.id !== command.changes.table ||
              result.draft.field.type !== command.changes.type))
        )
          throw Error();
        if (
          command.action === 'accept'
            ? result.phase !== 'accepted' || result.proof !== command.proof
            : result.phase !== 'preview'
        )
          throw Error();
        focus.current = 'review';
        setReview(result);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const stale = [401, 403, 409].includes(
        (error as { status?: number })?.status ?? 0,
      );
      focus.current = 'notice';
      setMessage(stale ? 'stale' : 'failed');
      if (stale) clearDraft();
      else if (!question) onOpen(false);
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setWaiting(false);
      }
    }
  }
  const feedback = message && (
    <p
      ref={notices}
      tabIndex={-1}
      role={message === 'deferred' ? 'status' : 'alert'}
      className='min-w-0 rounded-lg border border-border bg-muted/40 p-3 wrap-anywhere focus-visible:outline-2 focus-visible:outline-ring'
    >
      {officeText(message)}
    </p>
  );
  const receipt = review?.receipt;
  const resume =
    review?.phase === 'accepted' &&
    receipt &&
    receipt.originalFlow &&
    receipt.flowRevision === version.revision &&
    review.goal === goal.trim() ? (
      <Button
        type='button'
        variant='outline'
        disabled={locked}
        onClick={() =>
          void send({
            action: 'resume',
            kind: review.draft.kind,
            origin: {
              revision: receipt.revision,
              proof: review.proof,
            },
          })
        }
      >
        {officeText('resumeResource')}
      </Button>
    ) : null;
  if (!question) {
    const recommendation =
      (suggested === 'agent' || suggested === 'field') &&
      available[suggested] &&
      !message
        ? suggested
        : undefined;
    const kinds: ('field' | 'agent')[] =
      recommendation === 'field' ? ['field', 'agent'] : ['agent', 'field'];
    return (
      <div
        ref={start}
        className='grid min-w-0 gap-4 wrap-anywhere [&_button[data-slot=button]]:min-h-11'
        data-office-cluster='assistant'
      >
        {steps.length > 0 && (
          <OfficeSelect
            label={officeText('reviewStep')}
            placeholder={officeText('reviewStep')}
            disabled={locked}
            required
            value={String(index)}
            onChange={(id) => setIndex(Number(id))}
            options={[
              ...steps.map((step, i) => ({
                id: String(i),
                name: `${i + 1} · ${[step.field, step.agent]
                  .flatMap((item) =>
                    item
                      ? [
                          item.draft.kind === 'field'
                            ? item.draft.field.name
                            : item.draft.value.Name,
                        ]
                      : [],
                  )
                  .join(' → ')}`,
              })),
              ...(steps.length < 8
                ? [{ id: String(steps.length), name: officeText('newStep') }]
                : []),
            ]}
          />
        )}
        {kinds.map((kind) => {
          const item = selected[kind];
          if (!item?.receipt) return null;
          const d = item.draft;
          const label = d.kind === 'field' ? d.field.name : d.value.Name;
          const ref = { revision: item.receipt.revision, proof: item.proof };
          return (
            <div
              key={kind}
              className='grid min-w-0 gap-2 rounded-lg border border-border bg-card p-3 wrap-anywhere'
            >
              <p>
                {officeText('inactiveResource')} · {label} #{ref.revision}
              </p>
              <Button
                type='button'
                variant='outline'
                disabled={locked}
                data-preparation-kind={kind}
                onClick={() => {
                  returnKind.current = kind;
                  void send({ action: 'resume', kind, origin: ref }, item);
                }}
              >
                {officeText('resumeResource')}
                {selected.field && selected.agent ? ' · ' + label : ''}
              </Button>
              <Button
                type='button'
                variant='ghost'
                disabled={locked}
                onClick={() => {
                  updateStep({
                    ...selected,
                    [kind]: undefined,
                    optionId: kind === 'field' ? undefined : selected.optionId,
                  });
                }}
              >
                {officeText('omitDraft')} · {label}
              </Button>
              {d.kind === 'field' && d.field.options?.selection && (
                <OfficeSelect
                  label={officeText('sampleOption')}
                  placeholder='—'
                  disabled={locked}
                  value={selected.optionId ?? ''}
                  onChange={(id) => updateStep({ ...selected, optionId: id })}
                  options={d.field.options.selection.items.map(
                    ({ id, label }) => ({ id, name: label }),
                  )}
                />
              )}
            </div>
          );
        })}
        {steps.length > 0 && (
          <Button
            type='button'
            disabled={locked}
            onClick={() => {
              const ref = (item?: Review) =>
                item?.receipt && {
                  revision: item.receipt.revision,
                  proof: item.proof,
                };
              const [first, ...additional] = steps.map((step) => ({
                field: ref(step.field),
                agent: ref(step.agent),
                optionId: step.optionId || undefined,
              }));
              void send({
                action: 'check',
                ...first,
                ...(additional.length && { additional }),
              });
            }}
          >
            {officeText('checkPlan')}
          </Button>
        )}
        {plan && (
          <section
            className='grid min-w-0 gap-3 rounded-lg border border-border bg-card p-4 wrap-anywhere'
            aria-label={officeText('checkPlan')}
          >
            <h4
              ref={planHeading}
              tabIndex={-1}
              className='font-semibold focus-visible:outline-2 focus-visible:outline-ring'
            >
              {version.definition.profileName} · {version.definition.name} V
              {plan.flowRevision}
            </h4>
            <p>{plan.goal}</p>
            <ol className='grid min-w-0 gap-3'>
              {[plan, ...(plan.additional ?? [])].map((step) => (
                <li
                  className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3 border-t border-border pt-3'
                  key={
                    step.source?.origin.proof ?? step.specialist?.origin.proof
                  }
                >
                  {step.source && (
                    <div>
                      {officeText('planSource')} · {step.source.table.label} ·{' '}
                      {step.source.name} #{step.source.origin.revision} ·{' '}
                      {step.source.type}
                      {step.source.example && ' · ' + step.source.example.label}
                      <p>{step.source.criteria}</p>
                    </div>
                  )}
                  {step.specialist && (
                    <div>
                      {officeText('planAgent')} · {step.specialist.name} #
                      {step.specialist.origin.revision} ·{' '}
                      {step.specialist.skills}
                      {step.source && (
                        <p>
                          {step.source.name} → {step.specialist.name} ·{' '}
                          {officeText('unbound')}
                        </p>
                      )}
                      <p>{step.specialist.criteria}</p>
                    </div>
                  )}
                </li>
              ))}
            </ol>
            <p role='status'>{officeText('planLimits')}</p>
          </section>
        )}
        {!steps.length && recommendation && (
          <p role='status'>
            {officeText(recommendation === 'field' ? 'needField' : 'needAgent')}
          </p>
        )}
        {kinds
          .filter((kind) => available[kind])
          .map((kind) => (
            <Button
              key={kind}
              data-preparation-kind={kind}
              type='button'
              className='h-auto min-h-11 max-w-full whitespace-normal'
              variant={kind === recommendation ? 'default' : 'outline'}
              disabled={
                locked ||
                !!selected[kind] ||
                (kind === 'agent' && goal.trim().length > 2000)
              }
              onClick={() => void send({ action: 'ask', kind })}
            >
              {officeText(kind === 'field' ? 'newColumn' : 'newSpecialist')}
            </Button>
          ))}
        {feedback}
      </div>
    );
  }
  const isField = question.kind === 'field';
  const { questionId, seed } = question;
  const origin = seed?.origin;

  const selection =
    isField && ['Auswahlliste', 'Mehrfachauswahl'].includes(choice);
  const related = isField && choice === 'Beziehung';
  const currency = isField && choice === 'Währung';
  const numeric =
    isField && ['Ganzzahl', 'Dezimalzahl', 'Zahl'].includes(choice);
  const isFormula = isField && choice === 'Formel';
  const formulaTables = question.formulaTables ?? [];
  const formulaTable = isField && formulaTables.find(({ id }) => id === target);
  const formulaFields = formulaTable ? formulaTable.fields : [];
  const nativeFormulaOperands = formulaTable ? formulaTable.native : undefined;
  const proposedFormula =
    isFormula && formulaTable
      ? {
          id: operationId,
          name,
          type: 'Formel',
          read: true,
          write: false,
          options: formulaOptions(undefined, formulaRule ?? draftFormula),
        }
      : undefined;
  const formulaColumns = proposedFormula
    ? [...formulaFields, proposedFormula]
    : formulaFields;
  const operandUnit = (id: string): Formula['unit'] | 'native' | undefined => {
    if (nativeFormulaOperands?.some((operand) => operand === id))
      return 'native';
    const operand = formulaFields.find((field) => field.id === id);
    if (operand)
      return (
        operand.options?.formula?.unit ??
        operand.options?.measure?.original ??
        'scalar'
      );
  };
  const leftUnit = formulaRule && operandUnit(formulaRule.left);
  const rightUnit = formulaRule && operandUnit(formulaRule.right);
  const incompatibleUnits =
    formulaRule &&
    leftUnit &&
    rightUnit &&
    !compatibleOperandUnits(formulaRule, leftUnit, rightUnit);
  const invalidFormula =
    isFormula &&
    (incompatibleUnits ||
      !proposedFormula ||
      !readyFormula(proposedFormula, formulaColumns, nativeFormulaOperands));
  const choices = isField
    ? [
        ...question.choices.filter(({ id }) => id !== 'Formel'),
        ...(formulaTable
          ? [{ id: 'Formel', label: formulaText('title') }]
          : []),
      ]
    : question.choices;
  function chooseTarget(next: string) {
    if (next === target) return;
    setTarget(next);
    if (!isFormula) return;
    setFormulaRule(undefined);
    if (!formulaTables.some(({ id }) => id === next)) resetChoice('');
  }
  const nativeOptions =
    column?.options && (selection || related || currency || numeric);
  const labels =
    column?.options?.selection?.items.map((i) => i.label.trim()) ??
    details.split(/[,\n]/u).map((label) => label.trim());
  const reserved = isField && /^case\./iu.test(fieldEN.trim());
  // Native renames and reordering must follow the original option ID.
  const items = labels.map((label, i) => ({
    label,
    key: column?.options?.selection?.items[i].id ?? label,
  }));
  const initialLabels = items
    .filter((i) => defaults.includes(i.key))
    .map((i) => i.label);
  const invalidDetail =
    invalidFormula ||
    (currency && !/^[A-Za-z]{3}$/u.test(details)) ||
    (related && !question.targets.some(({ id }) => id === details)) ||
    (selection &&
      (labels.length > 120 ||
        labels.join(', ').length > 1000 ||
        labels.some(
          (label) => !label || label.length > 500 || /[,\p{Cc}]/u.test(label),
        ) ||
        new Set(labels.map((label) => label.toLowerCase())).size !==
          labels.length));
  const availableTarget = question.targets.some(({ id }) => id === target);
  const availableChoice = choices.some(({ id }) => id === choice);
  const invalidSkills =
    !isField &&
    (extra.length > 3 ||
      extra.includes(choice) ||
      extra.some((id) => !choices.some((option) => option.id === id)));
  const options =
    review?.draft.kind === 'field' ? review.draft.field.options : undefined;
  const reviewedRule = options?.formula;
  const reviewedTableId =
    review?.draft.kind === 'field' ? review.draft.table.id : undefined;
  const reviewedTable = formulaTables.find(({ id }) => id === reviewedTableId);
  const operandName = (id: string) => {
    const native = reviewedTable?.native?.find((operand) => operand === id);
    if (native) return formulaText(native);
    return (
      reviewedTable?.fields.find(
        (field) =>
          field.id === id && field.read && !field.protected && !field.archived,
      )?.name ?? formulaText('unavailableOperand')
    );
  };
  const changes = isField
    ? {
        kind: 'field' as const,
        name,
        criteria,
        table: target,
        ...(fieldEN.trim() && { fieldEN: fieldEN.trim() }),
        ...(selection && initialLabels.length && { initialLabels }),
        ...(selection && { labels }),
        ...(related && { relation: details }),
        ...(currency && { currency: details }),
        ...(numeric && measure && { measure }),
        ...(isFormula && formulaRule && { formula: formulaRule }),
        type: choice as Extract<
          Review['draft'],
          { kind: 'field' }
        >['field']['type'],
      }
    : {
        kind: 'agent' as const,
        name,
        criteria,
        skill: choice,
        model: target,
        ...(extra.length && { additionalSkills: extra }),
      };
  const select = (
    title: string,
    value: string,
    set: (next: string) => void,
    items: Question['targets'],
  ) => (
    <OfficeSelect
      label={title}
      placeholder='—'
      disabled={locked}
      value={value}
      onChange={set}
      options={items.map(({ id, label }) => ({ id, name: label }))}
    />
  );
  return (
    <section
      className='grid min-w-0 gap-3 wrap-anywhere [&_button[data-slot=button]]:min-h-11'
      data-office-cluster='assistant'
    >
      <h3 className='font-semibold'>
        {version.definition.profileName} · {version.definition.name}
      </h3>
      <p>{review?.goal ?? goal}</p>
      <p>{officeText(isField ? 'columnReason' : 'agentReason')}</p>
      {(review?.parent ?? origin) && (
        <p>
          {officeText('resourceSource')} #{(review?.parent ?? origin)?.revision}{' '}
          · {version.definition.name} V{version.revision}
        </p>
      )}
      {review ? (
        <div className='grid min-w-0 gap-3 rounded-lg border border-border bg-card p-4'>
          <h4
            ref={reviewHeading}
            tabIndex={-1}
            className='font-semibold focus-visible:outline-2 focus-visible:outline-ring'
          >
            {officeText(
              review.phase === 'accepted'
                ? 'inactiveResource'
                : 'resourceReview',
            )}{' '}
            · V{review.revision}
          </h4>
          <p>
            {review.draft.kind === 'field'
              ? [
                  review.draft.table.label,
                  review.draft.field.name,
                  review.draft.field.type,
                ].join(' · ')
              : [
                  review.draft.value.Name,
                  review.draft.value.Skills,
                  review.draft.value.Modell,
                ].join(' · ')}
          </p>
          {options && (
            <p>
              {[
                options.fieldEN &&
                  officeText('resourceEnglish') + ' · ' + options.fieldEN,
                options.initial &&
                  officeText('resourceDefault') + ' · ' + options.initial,
                options.currency,
                options.choices,
                options.relation,
                options.measure &&
                  [
                    options.measure.original,
                    options.measure.display,
                    options.measure.precision,
                  ].join(' → '),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          {reviewedRule && (
            <dl
              aria-label={formulaText('title')}
              className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3 rounded-md bg-muted/40 p-3 wrap-anywhere'
            >
              <div>
                <dt>{formulaText('left')}</dt>
                <dd>{operandName(reviewedRule.left)}</dd>
              </div>
              <div>
                <dt>{formulaText('right')}</dt>
                <dd>{operandName(reviewedRule.right)}</dd>
              </div>
              <div>
                <dt>{formulaText('operator')}</dt>
                <dd>{formulaText(reviewedRule.operator)}</dd>
              </div>
              <div>
                <dt>{formulaText('unit')}</dt>
                <dd>{formulaUnitName(reviewedRule.unit, formulaText)}</dd>
              </div>
              <div>
                <dt>{formulaText('precision')}</dt>
                <dd>{reviewedRule.precision}</dd>
              </div>
            </dl>
          )}
          <p>{review.criteria}</p>
          {review.phase === 'preview' ? (
            <div
              className='flex flex-wrap'
              data-office-region='actions'
              data-office-cluster='toolbar'
            >
              <Button
                type='button'
                disabled={locked || !user || invalidFormula}
                onClick={() =>
                  void send({
                    action: 'accept',
                    origin,
                    questionId,
                    proof: review.proof,
                    changes,
                    confirm: true,
                  })
                }
              >
                {officeText('acceptResource')}
              </Button>
              <Button
                type='button'
                variant='outline'
                disabled={locked}
                onClick={() => {
                  focus.current = 'editor';
                  setReview(undefined);
                }}
              >
                {officeText('correct')}
              </Button>
            </div>
          ) : (
            <>
              <p role='status'>{officeText('resourceSaved')}</p>
              {resume ?? <p>{officeText('resourceReadOnly')}</p>}
            </>
          )}
        </div>
      ) : (
        <>
          {seed && <p>{officeText('resourceCopy')}</p>}
          {seed?.changes.kind === 'agent' && seed.fields && (
            <OfficeAgentBuilder
              fields={seed.fields}
              value={{
                Name: seed.changes.name,
                Anweisung: seed.changes.criteria,
              }}
              answers={{
                name,
                model: target,
                skills: [choice, ...extra].filter(Boolean),
                instruction: criteria,
              }}
              busy={locked}
              change={(field, value) => {
                if (field.id === 'name') setName(String(value));
                if (field.id === 'instruction') setCriteria(String(value));
                if (field.id === 'model') setTarget(String(value));
                if (field.id === 'skills' && Array.isArray(value)) {
                  setChoice(value[0] ?? '');
                  setExtra(value.slice(1));
                }
              }}
              editManual={() => manual.current?.querySelector('input')?.focus()}
            />
          )}
          {question.saved.map((item) => (
            <Button
              type='button'
              key={item.revision}
              variant='outline'
              disabled={locked}
              onClick={() =>
                void send({
                  action: 'open',
                  kind: question.kind,
                  revision: item.revision,
                })
              }
            >
              {officeText('openResource')} · {item.name} · {item.revision}
            </Button>
          ))}
          {!question.seed && question.nextBefore && (
            <Button
              type='button'
              variant='outline'
              disabled={locked}
              onClick={() =>
                void send({
                  action: 'ask',
                  kind: question.kind,
                  beforeRevision: question.nextBefore,
                })
              }
            >
              {officeText('olderDrafts')}
            </Button>
          )}
          {!question.seed && older && (
            <Button
              type='button'
              variant='outline'
              disabled={locked}
              onClick={() => void send({ action: 'ask', kind: question.kind })}
            >
              {officeText('latestDrafts')}
            </Button>
          )}
          <div
            className='grid min-w-0 gap-3 rounded-lg border border-border bg-card p-3'
            ref={manual}
          >
            <div
              className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3'
              data-office-cluster='field'
            >
              <label className='grid min-w-0 gap-1'>
                {officeText('resourceName')}
                <Input
                  disabled={locked}
                  maxLength={isField ? 64 : 140}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              {isField && (
                <label className='grid min-w-0 gap-1'>
                  {officeText('resourceEnglish')}
                  <Input
                    disabled={locked}
                    maxLength={64}
                    value={fieldEN}
                    onChange={(event) => setFieldEN(event.target.value)}
                  />
                </label>
              )}
              {reserved && (
                <p role='alert' className='col-span-full'>
                  {officeText('resourceReserved')}
                </p>
              )}
              {select(
                officeText(isField ? 'destinationTable' : 'modelPreset'),
                target,
                chooseTarget,
                question.targets,
              )}
              {select(
                officeText(isField ? 'columnType' : 'resourceSkill'),
                choice,
                isField
                  ? resetChoice
                  : (id) => {
                      setChoice(id);
                      setExtra((previous) =>
                        previous.filter((skill) => skill !== id),
                      );
                    },
                choices,
              )}
            </div>
            {proposedFormula && (
              <FormulaField
                field={proposedFormula}
                columns={formulaColumns}
                native={nativeFormulaOperands}
                locale={i18n.language}
                disabled={locked}
                change={setFormulaRule}
              />
            )}
            {incompatibleUnits && (
              <p role='alert'>{formulaText('unitMismatch')}</p>
            )}
            {nativeOptions && column && (
              <fieldset className='min-w-0' disabled={locked}>
                <Options
                  preparation
                  field={column}
                  relationTargets={question.targets.map((t) => ({
                    id: t.id.slice('profile:'.length),
                    name: t.label,
                  }))}
                  change={(next) => {
                    setColumn({ ...column, options: next });
                    if (next.selection)
                      setDefaults((old) =>
                        old.filter((id) =>
                          next.selection?.items.some((item) => item.id === id),
                        ),
                      );
                    if (related)
                      setDetails(
                        next.relationTableId
                          ? 'profile:' + next.relationTableId
                          : '',
                      );
                    if (currency) setDetails(next.currency);
                    if (numeric) setMeasure(next.measure);
                  }}
                />
              </fieldset>
            )}
            {!nativeOptions &&
              related &&
              select(
                officeText('relatedTable'),
                details,
                setDetails,
                question.targets,
              )}
            {!nativeOptions && currency && (
              <label>
                {officeText('resourceCurrency')}
                <Input
                  disabled={locked}
                  maxLength={3}
                  value={details}
                  onChange={(event) => setDetails(event.target.value)}
                />
              </label>
            )}
            {!nativeOptions && selection && (
              <label>
                {officeText('resourceOptions')}
                <Textarea
                  disabled={locked}
                  maxLength={1000}
                  value={details}
                  onChange={(event) => {
                    const value = event.target.value;
                    setDetails(value);
                    const remaining = value
                      .split(/[,\n]/u)
                      .map((label) => label.trim());
                    setDefaults((old) =>
                      old.filter((label) => remaining.includes(label)),
                    );
                  }}
                />
              </label>
            )}
            {selection && !invalidDetail && (
              <fieldset disabled={locked} className='grid min-w-0 gap-1'>
                <legend>{officeText('resourceDefault')}</legend>
                {items.map(({ label, key }) => (
                  <label key={key} className='flex items-center gap-2'>
                    <Checkbox
                      checked={defaults.includes(key)}
                      onCheckedChange={(checked) =>
                        setDefaults((old) =>
                          checked === true
                            ? choice === 'Auswahlliste'
                              ? [key]
                              : [...old, key]
                            : old.filter((v) => v !== key),
                        )
                      }
                    />
                    {label}
                  </label>
                ))}
              </fieldset>
            )}
            {!nativeOptions && numeric && (
              <fieldset disabled={locked}>
                <MeasureOptions
                  type={choice}
                  originalLocked={false}
                  options={{
                    measure,
                    initial: '',
                    recordValue: '',
                    mandatory: false,
                    choices: '',
                    relation: '',
                    legacy: false,
                    fieldEN: '',
                    currency: '',
                    visible: [],
                  }}
                  change={(next) => setMeasure(next.measure)}
                />
              </fieldset>
            )}
            {invalidDetail && details && (
              <p role='alert'>{officeText('invalidResourceDetail')}</p>
            )}
            {!isField && choice && question.choices.length > 1 && (
              <fieldset className='grid gap-1'>
                <legend>{officeText('moreSkills')}</legend>
                {question.choices
                  .filter((o) => o.id !== choice)
                  .map((o) => (
                    <label key={o.id} className='flex items-center gap-2'>
                      <Checkbox
                        disabled={
                          locked || (extra.length >= 3 && !extra.includes(o.id))
                        }
                        checked={extra.includes(o.id)}
                        onCheckedChange={(checked) =>
                          setExtra((old) =>
                            checked === true
                              ? [...old, o.id]
                              : old.filter((id) => id !== o.id),
                          )
                        }
                      />
                      {o.label}
                    </label>
                  ))}
              </fieldset>
            )}
            {!isField &&
              question.existing?.some(
                (item) => item.choice === choice || extra.includes(item.choice),
              ) && (
                <p role='status'>
                  {officeText('existingSpecialist')} ·{' '}
                  {question.existing
                    .filter(
                      (item) =>
                        item.choice === choice || extra.includes(item.choice),
                    )
                    .map((item) => item.label)
                    .join(', ')}
                </p>
              )}
            <label className='grid min-w-0 gap-1'>
              {officeText('resourceCriteria')}
              <Textarea
                disabled={locked}
                maxLength={2000}
                value={criteria}
                onChange={(e) => setCriteria(e.target.value)}
              />
            </label>
          </div>
          <Button
            type='button'
            disabled={
              locked ||
              invalidDetail ||
              reserved ||
              initialLabels.join(', ').length > 500 ||
              !name.trim() ||
              !availableTarget ||
              !availableChoice ||
              invalidSkills ||
              !criteria.trim()
            }
            onClick={() =>
              void send({ action: 'preview', questionId, changes, origin })
            }
          >
            {officeText('reviewResource')}
          </Button>
        </>
      )}
      {feedback}
      {review?.phase === 'accepted' || message === 'stale' ? (
        <Button
          type='button'
          variant='outline'
          disabled={locked}
          onClick={() => {
            focus.current = 'return';
            returnKind.current = question.kind;
            setQuestion(undefined);
            if (resume && review) {
              const kind = review.draft.kind;
              const existing = steps.findIndex(
                (step) => step[kind]?.proof === review.proof,
              );
              if (existing >= 0) setIndex(existing);
              else
                updateStep({
                  ...selected,
                  [kind]: review,
                  optionId: kind === 'field' ? undefined : selected.optionId,
                });
            }
            setReview(undefined);
            setName('');
            setCriteria('');
            setOperationId(createUuid());
            setMessage(undefined);
            onOpen(false);
          }}
        >
          {officeText('closeResource')}
        </Button>
      ) : (
        <Button
          type='button'
          variant='ghost'
          disabled={locked}
          onClick={() =>
            void send({
              action: 'later',
              kind: question.kind,
              questionId,
              origin,
            })
          }
        >
          {officeText('later')}
        </Button>
      )}
    </section>
  );
}
