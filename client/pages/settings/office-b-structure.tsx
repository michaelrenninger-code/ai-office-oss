import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleTrigger,
  CollapsibleContent,
} from '#components/ui/collapsible';
import { ChevronRight as ExpandIcon } from 'lucide-react';
import { FieldError } from '#components/ui/field';
import { resultRules as ruleSchema } from '../../../server/providers/crm/office-result-rules.js';
import { ResultSettings } from './office-result-settings.js';
import {
  processPlan,
  assignAgents,
  processAdditions,
  type PlanRow,
} from './office-process-plan.js';
import { officeSkills } from '../../../server/providers/crm/office-steps.js';
import { reviewChains } from './office-review-chains.js';
import { PlanTracker } from './office-plan-tracker.js';
import { PlanTarget } from './office-plan-target.js';
import { useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Textarea } from '#components/ui/textarea';
import { ShieldCheck } from 'lucide-react';
import type { Setting } from '../../../server/providers/crm/office-b-settings.js';
import {
  triggerConfig,
  triggerIssue,
} from '../../../server/providers/crm/office-trigger.js';
import { useOfficeDialogText } from './office-b-editor.js';
import {
  sourceDefaults,
  step,
  type Definition,
  type FlowProposalInput,
  type FlowProposalResult,
} from './office-draft.js';
import {
  TriggerSettings,
  type TriggerSource,
} from './office-trigger-settings.js';

type Action = NonNullable<Setting['structured']>;
type Changes = NonNullable<FlowProposalInput['changes']>;
type Choice = FlowProposalResult['sources'][number];
type ReadChoices = (
  query: string,
  search: string,
  offset: number,
  receive: (choices: Choice[], next: number | null) => void,
) => void;
type Props = {
  blueprint?: import('./office-b-conversation.js').OfficeBlueprint;
  chain?: boolean;
  brief?: string;
  reviewing?: boolean;
  action: Action;
  definition: Definition;
  busy: boolean;
  language: string;
  read: ReadChoices;
  propose: (value: unknown) => void;
};

export function OfficeStructure(props: Props) {
  switch (props.action.kind) {
    case 'addSteps':
      return props.chain ? (
        <ReviewChain {...props} />
      ) : (
        <StepStructure {...props} action={props.action} />
      );
    case 'moveSteps':
      return <StepStructure {...props} action={props.action} />;
    case 'mapping':
      return <MappingStructure {...props} action={props.action} />;
    case 'trigger':
      return <TriggerStructure {...props} action={props.action} />;
  }
}

function StepStructure({
  action,
  definition: d,
  busy,
  read,
  propose,
}: Props & { action: Extract<Action, { kind: 'addSteps' | 'moveSteps' }> }) {
  const officeText = useOfficeDialogText();
  const [type, setType] = useState('');
  const [id, setId] = useState('');
  const [anchor, setAnchor] = useState('');
  const [instruction, setInstruction] = useState('');
  const [agent, setAgent] = useState<Choice>();
  const steps = d.steps ?? [];
  const initial = steps.length === 0;
  const firstAgent = steps.find((s) => s.type === 'Agent');
  const sourceFor = firstAgent ? 'steps.' + firstAgent.id + '.agent' : 'agent';
  const after = steps[steps.findIndex((s) => s.id === id) + 1]?.id;
  const anchors = action.anchors.filter((candidate) =>
    action.kind === 'moveSteps'
      ? candidate !== id && candidate !== after
      : true,
  );
  const types =
    action.kind === 'addSteps'
      ? action.types.filter(
          (value) =>
            value !== 'Zielaktion' &&
            (!initial || d.kind === 'automation' || value === 'Agent'),
        )
      : [];
  function label({
    id,
    type,
    instruction,
  }: NonNullable<Definition['steps']>[number]) {
    return (
      steps.findIndex((item) => item.id === id) +
      1 +
      ' · ' +
      (instruction || type)
    );
  }
  let value: Changes['addSteps'] | Changes['moveSteps'];
  if (
    action.kind === 'moveSteps' &&
    action.ids.includes(id) &&
    anchors.includes(anchor)
  ) {
    value = [{ id, beforeId: anchor }];
  }
  function submit() {
    if (busy) return;
    if (action.kind === 'moveSteps') {
      if (value) propose(value);
      return;
    }
    const selected = step(type, instruction.trim());
    const additions: Changes['addSteps'] = [
      {
        id: selected.id,
        ...(anchor && { beforeId: anchor }),
        changes: {
          type: type as NonNullable<
            Changes['addSteps']
          >[number]['changes']['type'],
          instruction: selected.instruction,
          ...(type === 'Agent' && {
            agent: agent?.id,
            action: d.goals.every((goal) => goal === 'O1')
              ? 'Lesen'
              : 'Vorschlag',
          }),
        },
      },
    ];
    if (initial) {
      const target = step(
        'Zielaktion',
        officeText('Ergebnisse zur Prüfung vorlegen', 'Present results for review'),
      );
      additions.push({
        id: target.id,
        changes: { type: 'Zielaktion', instruction: target.instruction },
      });
    }
    propose(additions);
  }
  const enabled =
    action.kind === 'moveSteps'
      ? !!value
      : types.includes(type) &&
        (initial || anchors.includes(anchor)) &&
        !!instruction.trim() &&
        (type !== 'Agent' || !!agent);
  return (
    <form
      className='guide-answer'
      onSubmit={(event) => {
        event.preventDefault();
        if (enabled) submit();
      }}
    >
      {action.kind === 'addSteps' ? (
        <>
          <OfficeSelect
            label={officeText('Schrittart', 'Step type')}
            placeholder={officeText('Auswählen', 'Select')}
            value={type}
            options={types.map((name) => ({ id: name, name }))}
            onChange={setType}
            disabled={busy}
          />
          <label>
            {officeText('Auftrag', 'Task')}
            <Textarea
              value={instruction}
              maxLength={8000}
              disabled={busy}
              onChange={(event) => setInstruction(event.target.value)}
            />
          </label>
          {type === 'Agent' && (
            <StructureChoices
              label={officeText('Fachagent', 'Agent')}
              query={sourceFor}
              value={agent}
              read={read}
              disabled={busy}
              select={setAgent}
            />
          )}
        </>
      ) : (
        <OfficeSelect
          label={officeText('Schritt verschieben', 'Move step')}
          placeholder={officeText('Auswählen', 'Select')}
          value={id}
          options={steps
            .filter((step) => action.ids.includes(step.id))
            .map((step) => ({ id: step.id, name: label(step) }))}
          onChange={(id) => {
            setId(id);
            setAnchor('');
          }}
          disabled={busy}
        />
      )}
      {!initial ? (
        <OfficeSelect
          label={officeText('Vor diesem Schritt', 'Before this step')}
          placeholder={officeText('Auswählen', 'Select')}
          value={anchor}
          options={steps
            .filter((step) => anchors.includes(step.id))
            .map((step) => ({ id: step.id, name: label(step) }))}
          onChange={setAnchor}
          disabled={busy || (action.kind === 'moveSteps' && !id)}
        />
      ) : (
        <p>
          {officeText(
            'Der erste Ablauf erhält auch eine abschließende Zielaktion.',
            'The first sequence also gets a final output step.',
          )}
        </p>
      )}
      <CheckProposal disabled={busy || !enabled} />
    </form>
  );
}

function MappingStructure({
  action,
  definition,
  busy,
  read,
  propose,
}: Props & { action: Extract<Action, { kind: 'mapping' }> }) {
  const officeText = useOfficeDialogText();
  const [previousTargetId, setPreviousTargetId] = useState(
    action.targets[0] ?? '',
  );
  const [source, setSource] = useState<Choice>();
  const [target, setTarget] = useState<Choice>();
  const sourceId = source?.id;
  const targetId = target?.id === previousTargetId ? undefined : target?.id;
  const enabled = previousTargetId
    ? !!(sourceId || targetId)
    : !!(sourceId && targetId);
  return (
    <form
      className='guide-answer'
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && enabled)
          propose([
            {
              ...(previousTargetId && { previousTargetId }),
              ...(sourceId && { sourceId }),
              ...(targetId && { targetId }),
            },
          ]);
      }}
    >
      <OfficeSelect
        label={officeText('Zuordnung', 'Mapping')}
        placeholder={officeText('Zuordnung hinzufügen', 'Add mapping')}
        value={previousTargetId}
        options={action.targets.map((id) => {
          const row = definition.mapping.find(
            (m) =>
              m.binding &&
              'profile:' + m.binding.table + ':' + m.binding.field === id,
          );
          return { id, name: row ? row.table + ' · ' + row.field : id };
        })}
        onChange={(id) => {
          setPreviousTargetId(id);
          setSource(undefined);
          setTarget(undefined);
        }}
        disabled={busy}
      />
      <StructureChoices
        label={officeText('Quellfeld', 'Source field')}
        query={action.sourceQuery}
        value={source}
        read={read}
        disabled={busy}
        select={setSource}
      />
      <StructureChoices
        label={officeText('Zielfeld', 'Target field')}
        query={action.targetQuery}
        value={target}
        read={read}
        disabled={busy}
        select={setTarget}
      />
      {previousTargetId && (
        <small>
          {officeText(
            'Nicht ausgewählte Felder behalten ihren bisherigen Wert.',
            'Fields left unselected keep their current value.',
          )}
        </small>
      )}
      {action.goals && (
        <p>
          {officeText(
            action.goals.length > 1
              ? 'Die erste Zuordnung ergänzt das Ergebnisziel „Tabellenänderung“.'
              : 'Die erste Zuordnung stellt das Ergebnisziel auf „Tabellenänderung“ um.',
            action.goals.length > 1
              ? 'The first mapping adds table update to the existing goals.'
              : 'The first mapping switches the output goal to table update.',
          )}
        </p>
      )}
      <CheckProposal disabled={busy || !enabled} />
    </form>
  );
}

function TriggerStructure({
  action,
  definition,
  busy,
  language,
  propose,
}: Props & { action: Extract<Action, { kind: 'trigger' }> }) {
  const officeText = useOfficeDialogText();
  const [source, setSource] = useState<TriggerSource>(
    definition.sourceSettings ?? sourceDefaults,
  );
  const parsed = triggerConfig.safeParse(source.trigger);
  const original: TriggerSource = definition.sourceSettings ?? sourceDefaults;
  const removing = action.removable && !!original.trigger && !source.trigger;
  const value = removing
    ? null
    : parsed.success && !triggerIssue(parsed.data, original)
      ? parsed.data
      : undefined;
  return (
    <form
      className='guide-answer'
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && value !== undefined) propose(value);
      }}
    >
      <fieldset disabled={busy}>
        <TriggerSettings
          event={definition.event}
          source={source}
          onChange={({ trigger }) => setSource({ ...original, trigger })}
          language={language}
        />
      </fieldset>
      {removing && (
        <p role='status'>
          {officeText(
            'Die Startkonfiguration wird aus dem Entwurf entfernt.',
            'The trigger configuration will be removed from the draft.',
          )}
        </p>
      )}
      <CheckProposal disabled={busy || value === undefined} />
    </form>
  );
}

function StructureChoices({
  label,
  query,
  value,
  read,
  disabled,
  select,
}: {
  label: string;
  query: string;
  value: Choice | undefined;
  read: ReadChoices;
  disabled: boolean;
  select: (choice?: Choice) => void;
}) {
  const officeText = useOfficeDialogText();
  const [search, setSearch] = useState('');
  const [listed, setListed] = useState<{
    query: string;
    choices: Choice[];
    next: number | null;
  }>();
  const current = listed?.query === search ? listed : undefined;
  function load(offset = 0) {
    read(query, search, offset, (choices, next) =>
      setListed((old) => ({
        query: search,
        choices:
          offset && old?.query === search
            ? [...old.choices, ...choices]
            : choices,
        next,
      })),
    );
  }
  return (
    <fieldset className='guide-reference' disabled={disabled}>
      <legend>{label}</legend>
      <Input
        value={search}
        maxLength={200}
        aria-label={officeText('Suchen', 'Search') + ' · ' + label}
        onChange={(event) => setSearch(event.target.value)}
      />
      <Button type='button' variant='outline' onClick={() => load()}>
        {officeText('Auswahl laden', 'Load choices')}
      </Button>
      <OfficeSelect
        label={label}
        placeholder={officeText('Auswählen', 'Select')}
        value={value?.id ?? ''}
        options={[
          ...(value &&
          !current?.choices.some((choice) => choice.id === value.id)
            ? [{ id: value.id, name: value.label, disabled: true }]
            : []),
          ...(current?.choices ?? []).map(({ id, label }) => ({
            id,
            name: label,
          })),
        ]}
        onChange={(id) =>
          select(current?.choices.find((choice) => choice.id === id))
        }
        hideLabel
      />
      {current?.choices.length === 0 && (
        <p role='status'>
          {officeText(
            'Keine freigegebene Auswahl gefunden.',
            'No permitted choices found.',
          )}
        </p>
      )}
      {current?.next != null && (
        <Button
          type='button'
          variant='ghost'
          onClick={() => load(current.next ?? 0)}
        >
          {officeText('Weitere anzeigen', 'Show more')}
        </Button>
      )}
    </fieldset>
  );
}

function CheckProposal({ disabled }: { disabled: boolean }) {
  const officeText = useOfficeDialogText();
  return (
    <Button type='submit' disabled={disabled}>
      <ShieldCheck />
      {officeText('Vorschlag prüfen', 'Check proposal')}
    </Button>
  );
}

function ReviewChain({
  brief,
  reviewing,
  busy,
  read,
  propose,
  definition,
  action,
  blueprint,
}: Props) {
  const officeText = useOfficeDialogText();
  const record = useContext(PlanTarget)?.record;
  const [expanded, setExpanded] = useState(false);
  const presets = definition.kind === 'workflow' ? reviewChains(officeText) : [];
  const prefix = useId();
  const [description, setDescription] = useState(
    [blueprint?.intent ?? definition.instructions, brief]
      .filter(Boolean)
      .join('\n'),
  );
  const [target, setTarget] = useState(
    blueprint?.target ??
      officeText('Ergebnis mit Quellen anzeigen', 'Show result with sources'),
  );
  const [issue, setIssue] = useState('');
  const [plan, setPlan] = useState<PlanRow[]>([]);
  const [options, setOptions] = useState<Choice[]>([]);
  function build() {
    const result = processPlan(
      description,
      definition.kind,
      definition.profileName,
      officeText,
    );
    if (typeof result === 'string') {
      setIssue(result);
      return;
    }
    if (
      action.kind !== 'addSteps' ||
      result.some((row) => !action.types.includes(row.type))
    ) {
      setIssue(officeText('Schritttyp nicht verfügbar.', 'Step type unavailable.'));
      return;
    }
    setIssue('');
    setExpanded(false);
    record?.(officeText('Schritte erkannt', 'Steps detected'), String(result.length));
    if (!result.some((r) => r.type === 'Agent')) {
      setPlan(result);
      return;
    }
    function loadPage(rows: Choice[], offset: number) {
      read('reviewAgents', '', offset, (page, next) => {
        const all = [...rows, ...page];
        if (next !== null) {
          queueMicrotask(() => loadPage(all, next));
          return;
        }
        setOptions(all);
        setPlan(assignAgents(result as PlanRow[], all));
      });
    }
    loadPage([], 0);
  }
  function patch(row: PlanRow, values: Partial<PlanRow>) {
    setPlan((old) =>
      old.map((r) => (r.id === row.id ? { ...r, ...values } : r)),
    );
  }
  const [steps, setSteps] = useState<
    { id: string; instruction: string; agent?: Choice }[]
  >([]);
  const [index, setIndex] = useState(0);
  const item = steps[index];
  const questionRef = useRef<HTMLDivElement>(null);
  const nextId = plan.find((row) => row.type === 'Agent' && !row.agent)?.id;
  useLayoutEffect(() => {
    const question = questionRef.current;
    if (!question || expanded || reviewing) return;
    question.focus({ preventScroll: true });
    question.scrollIntoView?.({ block: 'center', behavior: 'instant' });
  }, [nextId, expanded, reviewing]);
  if (plan.length) {
    const rows = plan.map((row) => {
      const agent = options.find(
        (o) => o.id === row.agent && row.skill && o.skills?.includes(row.skill),
      );
      const pending = !row.task.trim()
        ? officeText('Auftrag ergänzen', 'Add task')
        : row.resultRules && !ruleSchema.safeParse(row.resultRules).success
          ? officeText('Ergebnisvorgaben prüfen', 'Check result rules')
          : row.type === 'Agent' && !agent
            ? officeText('Fachagent fehlt', 'Agent required')
            : row.type === 'Warten' &&
                (!Number.isInteger(row.days) ||
                  row.days! < 1 ||
                  row.days! > 3650)
              ? officeText('Wartezeit korrigieren', 'Correct delay')
              : '';
      return { row, pending, agent: agent?.label };
    });
    const index = rows.findIndex(
      ({ row, agent }) => row.type === 'Agent' && !agent,
    );
    const open = plan[index];
    const available = options.filter(
      (o) => open?.skill && o.skills?.includes(open.skill),
    );
    const ready = !!target.trim() && rows.every((r) => !r.pending);
    return (
      <form
        className='guide-answer'
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !busy)
            propose(processAdditions(plan, target.trim(), definition.kind));
        }}
      >
        <PlanTracker
          rows={rows}
          reveal={() => setExpanded(true)}
          prefix={prefix}
          reviewing={reviewing}
          busy={busy}
        />
        {open && available.length ? (
          <div
            ref={questionRef}
            tabIndex={-1}
            className='assignment-question'
            key={open.id}
          >
            <div role='status'>
              <b>
                {officeText('Wer übernimmt Schritt ', 'Who handles step ')}
                {index + 1}?
              </b>
              <p>{open.task}</p>
            </div>
            {available.map((choice, j) => (
              <Button
                type='button'
                disabled={busy}
                key={choice.id}
                variant='outline'
                onClick={() => {
                  record?.(
                    officeText('Schritt ', 'Step ') + (index + 1) + ' · ' + open.skill,
                    choice.label,
                  );
                  patch(open, { agent: choice.id });
                }}
              >
                <span>{j + 1}</span>
                {choice.label}
                <ExpandIcon aria-hidden='true' />
              </Button>
            ))}
          </div>
        ) : (
          <p role='status'>
            {ready
              ? officeText(
                  'Alle Schritte sind zugeordnet. Bitte prüfe den Vorschlag.',
                  'All steps assigned. Review the proposal.',
                )
              : officeText(
                  'Bitte offene Zuweisungen und Eingaben ergänzen.',
                  'Resolve missing assignments and inputs.',
                )}
          </p>
        )}
        <div className='plan-controls'>
          <Button
            type='button'
            variant='ghost'
            disabled={busy}
            onClick={() => setPlan([])}
          >
            {officeText('Beschreibung ändern', 'Edit description')}
          </Button>
          <CheckProposal disabled={busy || !ready} />
        </div>
        <p>
          {officeText(
            'Nur Anzeige. Kein Versand, keine Buchung und kein Hintergrundstart.',
            'Display only. No sending, posting or background start.',
          )}
        </p>
        <Disclosure
          open={expanded || (!!open && !available.length)}
          onOpenChange={setExpanded}
        >
          <CollapsibleTrigger type='button' className='brief-toggle'>
            <ExpandIcon aria-hidden='true' />
            {officeText('Schritte anpassen', 'Adjust steps')} · {plan.length}
          </CollapsibleTrigger>
          <CollapsibleContent>
            {plan.map((row, i) => {
              const matches = options.filter(
                (o) => row.skill && o.skills?.includes(row.skill),
              );
              const branch =
                row.path === 'yes'
                  ? officeText('Ein Treffer', 'One match')
                  : row.path === 'no'
                    ? officeText('Kein Treffer', 'No matches')
                    : row.path === 'many'
                      ? officeText('Mehrere Treffer', 'Multiple matches')
                      : '';
              return (
                <fieldset
                  data-agent={row.type === 'Agent'}
                  data-ready={!rows[i].pending}
                  id={prefix + i}
                  key={row.id}
                  disabled={busy}
                  className='guide-answer'
                >
                  <legend>
                    {i + 1} · {branch || row.type}
                  </legend>
                  <Textarea
                    aria-label={officeText('Auftrag ', 'Task ') + (i + 1)}
                    value={row.task}
                    maxLength={8000}
                    rows={2}
                    onChange={(e) => patch(row, { task: e.target.value })}
                  />
                  {row.type === 'Agent' && (
                    <>
                      <OfficeSelect
                        label={officeText('Fähigkeit', 'Skill')}
                        placeholder='—'
                        value={row.skill ?? ''}
                        options={officeSkills.map((name) => ({
                          id: name,
                          name,
                        }))}
                        onChange={(id) => {
                          const skill = officeSkills.find((key) => key === id);
                          patch(
                            row,
                            assignAgents([{ ...row, skill }], options)[0],
                          );
                        }}
                        required
                      />
                      <OfficeSelect
                        label={officeText('Fachagent', 'Agent')}
                        placeholder={officeText('Auswählen', 'Select')}
                        value={row.agent ?? ''}
                        options={matches.map(({ id, label }) => ({
                          id,
                          name: label,
                        }))}
                        onChange={(agent) => {
                          record?.(
                            officeText('Schritt ', 'Step ') + (i + 1),
                            matches.find((option) => option.id === agent)
                              ?.label ?? officeText('Offen', 'Open'),
                          );
                          patch(row, { agent });
                        }}
                        data-plan-agent=''
                      />
                      <ResultSettings
                        value={row.resultRules}
                        change={(resultRules) => patch(row, { resultRules })}
                      />
                      {!matches.length && (
                        <p>
                          {officeText(
                            'Kein freigegebener Fachagent für diese Fähigkeit. Prüfe das Profil oder ändere die Fähigkeit.',
                            'No authorized agent. Check the profile or change the skill.',
                          )}
                        </p>
                      )}
                    </>
                  )}
                  {row.type === 'Warten' && (
                    <label>
                      {officeText('Tage bis zur Fortsetzung', 'Days until continuation')}
                      <Input
                        type='number'
                        aria-invalid={
                          !Number.isInteger(row.days) ||
                          row.days! < 1 ||
                          row.days! > 3650
                        }
                        aria-describedby={row.id + '-days-error'}
                        value={row.days || ''}
                        onChange={(e) =>
                          patch(row, { days: Number(e.target.value) })
                        }
                      />
                      {(!Number.isInteger(row.days) ||
                        row.days! < 1 ||
                        row.days! > 3650) && (
                        <FieldError id={row.id + '-days-error'}>
                          {officeText(
                            'Bitte 1 bis 3650 ganze Tage angeben.',
                            'Enter 1 to 3650 whole days.',
                          )}
                        </FieldError>
                      )}
                    </label>
                  )}
                </fieldset>
              );
            })}
          </CollapsibleContent>
        </Disclosure>
      </form>
    );
  }
  if (!item)
    return (
      <div className='guide-library'>
        <label>
          {officeText('Eigenen Ablauf beschreiben', 'Describe your process')}
          <Textarea
            value={description}
            rows={5}
            maxLength={16000}
            disabled={busy}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={officeText(
              'Lies die Angaben aus dem Beleg.\nPrüfe die Vollständigkeit.\nZeige die fehlenden Angaben.',
              'Read the source.\nCheck completeness.\nShow missing information.',
            )}
          />
        </label>
        <Disclosure className='plan-help'>
          <CollapsibleTrigger type='button' className='brief-toggle'>
            <ExpandIcon aria-hidden='true' />
            {officeText('So beschreibst du die Schritte', 'How to describe your steps')}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <p>
              {officeText(
                'Ein Auftrag je Zeile. Trenne aufeinanderfolgende Schritte alternativ mit einem Pfeil →.',
                'One task per line. You can also separate steps with →.',
              )}
            </p>
            {definition.kind !== 'automation' && (
              <p>
                {officeText(
                  'Ergänze unter einem Agentenauftrag eigene Zeilen für „Arbeitsweise:“, „Ausgabehinweis:“, „Kategorien:“ oder „Pflichtfelder:“.',
                  'Add lines below an agent task for “Method:”, “Output note:”, “Categories:” or “Required fields:”.',
                )}
              </p>
            )}
            {definition.kind === 'workflow' && (
              <p>
                {officeText(
                  'Für getrennte Wege beginne drei Zeilen mit „Kein Treffer:“, „Ein Treffer:“ und „Mehrere Treffer:“. Danach laufen die Wege wieder zusammen.',
                  'Begin three lines with “No matches:”, “One match:” and “Multiple matches:” to branch and rejoin.',
                )}
              </p>
            )}
          </CollapsibleContent>
        </Disclosure>
        <label>
          {officeText('Ergebnisauftrag', 'Output instruction')}
          <Textarea
            value={target}
            rows={2}
            maxLength={8000}
            disabled={busy}
            onChange={(e) => setTarget(e.target.value)}
          />
        </label>
        {issue && <p role='alert'>{issue}</p>}
        <Button
          type='button'
          disabled={busy || !description.trim() || !target.trim()}
          className='build-chain'
          onClick={build}
        >
          {officeText('Ablauf zusammenstellen', 'Build process')}
        </Button>
        {presets.length > 0 && (
          <p>
            {officeText(
              'Was sollen die Fachagenten prüfen?',
              'What should the agents review?',
            )}
          </p>
        )}
        {presets.map((preset) => (
          <Button
            type='button'
            className='guide-command'
            variant='ghost'
            disabled={busy}
            key={preset.title}
            onClick={() =>
              setSteps(
                preset.tasks.map((instruction) => ({
                  id: step('Agent', instruction).id,
                  instruction,
                })),
              )
            }
          >
            <ShieldCheck />
            <span>{preset.title}</span>
          </Button>
        ))}
      </div>
    );
  const last = index === steps.length - 1;
  function change(patch: Partial<typeof item>) {
    setSteps((current) =>
      current.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  }
  const ready = !!item.agent && !!item.instruction.trim();
  return (
    <form
      className='guide-answer'
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready || busy) return;
        if (!last) {
          setIndex(index + 1);
          return;
        }
        if (steps.some((row) => !row.agent || !row.instruction.trim())) return;
        const additions: NonNullable<Changes['addSteps']> = steps.map(
          (row, i) => ({
            id: row.id,
            changes: {
              type: 'Agent',
              agent: row.agent!.id,
              action: 'Lesen',
              scope: [i === 0 ? 'Beleg' : 'Wert'],
              skills: [i === 0 ? 'Extraktion' : 'Abgleich'],
              instruction: row.instruction.trim(),
            },
          }),
        );
        const target = step(
          'Zielaktion',
          officeText(
            'Prüfergebnis mit Quellen anzeigen',
            'Show review result with citations',
          ),
        );
        additions.push({
          id: target.id,
          changes: { type: 'Zielaktion', instruction: target.instruction },
        });
        propose(additions);
      }}
    >
      <p role='status'>
        {index + 1} / {steps.length} ·{' '}
        {index === 0
          ? officeText('Extraktion aus dem Beleg', 'Extract from evidence')
          : officeText(
              'Abgleich nur mit dem vorigen Ergebnis',
              'Compare only the preceding result',
            )}
      </p>
      <label>
        {officeText('Prüfauftrag', 'Review instructions')}
        <Textarea
          key={item.id}
          rows={6}
          maxLength={8000}
          disabled={busy}
          value={item.instruction}
          onChange={(event) => change({ instruction: event.target.value })}
        />
      </label>
      <StructureChoices
        key={item.id}
        label={officeText('Fachagent', 'Agent')}
        query='agent'
        value={item.agent}
        read={read}
        disabled={busy}
        select={(agent) => change({ agent })}
      />
      <p>
        {officeText(
          'Nur Leseprobe. Keine automatische Überwachung, Buchung, Datenänderung oder Sendung.',
          'Read-only trial. No monitoring, booking, data changes or sending.',
        )}
      </p>
      <Button
        type='button'
        variant='outline'
        disabled={busy}
        onClick={() => {
          if (index) setIndex(index - 1);
          else setSteps([]);
        }}
      >
        {index
          ? officeText('Voriger Auftrag', 'Previous task')
          : officeText('Andere Prüfkette', 'Change review chain')}
      </Button>
      {last ? (
        <CheckProposal disabled={busy || !ready} />
      ) : (
        <Button type='submit' disabled={!ready || busy}>
          {officeText('Nächster Auftrag', 'Next task')}
        </Button>
      )}
    </form>
  );
}
