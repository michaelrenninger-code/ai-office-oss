import { createUuid } from '@nocobase/app-client';
import { useId, useState, type ReactNode } from 'react';
import { ChevronDownIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { Disclosure } from '#components/office/disclosure';
import { Button } from '#components/ui/button';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { Field, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#components/ui/select';
import { Switch } from '#components/ui/switch';
import { Textarea } from '#components/ui/textarea';
import {
  processFields,
  stepKinds,
  stepSources,
  stepTargets,
  stepTriggers,
  type ProjectKnowledge,
  type ProjectProcess,
  type ProjectSkill,
  type ProjectStep,
} from './project-definition.js';
import type { acquisitionProjectText } from './project-text.js';

type Copy = ReturnType<typeof acquisitionProjectText>;
const initialKnowledge: ProjectKnowledge = {
  name: '',
  content: '',
  source: '',
  validUntil: '',
  active: true,
};
const initialSkill: ProjectSkill = { name: '', instruction: '', active: true };
const initialStep: ProjectStep = {
  name: '',
  kind: 'workflow',
  skill: '',
  source: 'companies',
  target: 'assessment',
  trigger: 'manual',
  active: false,
};

export function ProjectProcessFields({
  process,
  change,
  text,
  disabled,
  transfer,
}: {
  process: ProjectProcess;
  change: (process: ProjectProcess) => void;
  text: Copy;
  disabled: boolean;
  transfer?: ReactNode;
}) {
  return (
    <div className='grid min-w-0 gap-2'>
      <ProjectSection label={text.offerScope} hint={text.offerScopeHint}>
        <fieldset disabled={disabled} className='grid gap-3 sm:grid-cols-2'>
          {processFields.map((field) => (
            <TextEntry
              key={field}
              label={text[field === 'roles' ? 'targetRoles' : field]}
              value={process[field]}
              multiline={field === 'offer' || field === 'limits'}
              change={(value) => change({ ...process, [field]: value })}
            />
          ))}
        </fieldset>
      </ProjectSection>
      <ProjectSection
        label={text.knowledge}
        hint={text.knowledgeHint}
        count={process.knowledge.length}
      >
        <EntryList
          entries={process.knowledge}
          blank={initialKnowledge}
          change={(knowledge) => change({ ...process, knowledge })}
          label={text.knowledgeEntry}
          add={text.addKnowledge}
          disabled={disabled}
          text={text}
        >
          {(entry, update) => (
            <>
              <TextEntry
                label={text.entryName}
                value={entry.name}
                name
                change={(name) => update({ name })}
              />
              <TextEntry
                label={text.knowledgeSource}
                value={entry.source}
                required
                change={(source) => update({ source })}
              />
              <TextEntry
                label={text.validUntil}
                value={entry.validUntil}
                date
                change={(validUntil) => update({ validUntil })}
              />
              <div className='sm:col-span-2'>
                <TextEntry
                  label={text.knowledgeContent}
                  value={entry.content}
                  multiline
                  required
                  change={(content) => update({ content })}
                />
              </div>
            </>
          )}
        </EntryList>
      </ProjectSection>
      <ProjectSection
        label={text.skills}
        hint={text.skillsHint}
        count={process.skills.length}
      >
        <EntryList
          entries={process.skills}
          blank={initialSkill}
          change={(skills) => change({ ...process, skills })}
          label={text.skillEntry}
          add={text.addSkill}
          disabled={disabled}
          text={text}
        >
          {(entry, update) => (
            <>
              <TextEntry
                label={text.entryName}
                value={entry.name}
                name
                change={(name) => update({ name })}
              />
              <div className='sm:col-span-2'>
                <TextEntry
                  label={text.skillInstruction}
                  value={entry.instruction}
                  hint={text.skillInstructionHint}
                  multiline
                  required
                  change={(instruction) => update({ instruction })}
                />
              </div>
            </>
          )}
        </EntryList>
      </ProjectSection>
      <ProjectSection
        label={text.steps}
        hint={text.stepsHint}
        count={process.steps.length}
      >
        <EntryList
          entries={process.steps}
          blank={initialStep}
          change={(steps) => change({ ...process, steps })}
          label={text.stepEntry}
          add={text.addStep}
          disabled={disabled}
          text={text}
        >
          {(entry, update) => (
            <>
              <TextEntry
                label={text.entryName}
                value={entry.name}
                name
                change={(name) => update({ name })}
              />
              <ProjectChoice
                disabled={disabled}
                label={text.stepKind}
                values={stepKinds}
                value={entry.kind}
                display={(item) => text[item]}
                change={(kind) =>
                  update({
                    kind,
                    trigger: kind === 'automation' ? entry.trigger : 'manual',
                    after: kind === 'automation' ? entry.after : undefined,
                    ...(kind === 'chat'
                      ? { source: 'events', target: 'replyBrief' }
                      : {}),
                  })
                }
              />
              <ProjectChoice
                disabled={disabled}
                label={text.stepSkill}
                values={[
                  ...new Set(
                    process.skills.map(({ name }) => name).filter(Boolean),
                  ),
                ]}
                value={entry.skill}
                display={(item) => item}
                blank={text.chooseSkill}
                unavailable={text.unavailableResource}
                change={(skill) => update({ skill })}
              />
              <ProjectChoice
                disabled={disabled}
                label={text.stepSource}
                values={entry.kind === 'chat' ? ['events'] : stepSources}
                value={entry.source}
                display={(item) => text[item]}
                change={(source) => update({ source })}
              />
              <ProjectChoice
                disabled={disabled}
                label={text.stepTarget}
                values={entry.kind === 'chat' ? ['replyBrief'] : stepTargets}
                value={entry.target}
                display={(item) => text[item]}
                change={(target) => update({ target })}
              />
              <ProjectChoice
                disabled={disabled}
                label={text.stepTrigger}
                values={entry.kind === 'automation' ? stepTriggers : ['manual']}
                value={entry.trigger}
                display={(item) => text[item]}
                change={(trigger) =>
                  update({
                    trigger,
                    after: trigger === 'onReview' ? entry.after : undefined,
                  })
                }
              />
              {entry.trigger === 'onReview' && (
                <ReviewPredecessor
                  entry={entry}
                  steps={process.steps}
                  disabled={disabled}
                  text={text}
                  change={(after) => update({ after: after || undefined })}
                />
              )}
            </>
          )}
        </EntryList>
        {transfer}
      </ProjectSection>
    </div>
  );
}

function ReviewPredecessor({
  entry,
  steps,
  disabled,
  text,
  change,
}: {
  entry: ProjectStep;
  steps: ProjectStep[];
  disabled: boolean;
  text: Copy;
  change: (name: string) => void;
}) {
  const values = [
    ...new Set(
      steps
        .filter(
          (step) =>
            step.active &&
            step.kind !== 'chat' &&
            step.trigger === 'manual' &&
            step.source === entry.source &&
            step.name.trim(),
        )
        .map(({ name }) => name),
    ),
  ];
  return (
    <ProjectChoice
      label={text.stepPredecessor}
      value={entry.after ?? ''}
      values={values}
      display={(item) => item}
      blank={values.length === 1 ? text.onePredecessor : text.choosePredecessor}
      unavailable={text.unavailableResource}
      disabled={disabled}
      change={change}
    />
  );
}

export function ProjectSection({
  children,
  label,
  hint,
  count,
  defaultOpen,
}: {
  children: ReactNode;
  label: string;
  hint: string;
  count?: number;
  defaultOpen?: boolean;
}) {
  return (
    <Disclosure
      defaultOpen={defaultOpen}
      className='min-w-0 rounded-lg border bg-background/70'
    >
      <CollapsibleTrigger
        render={
          <Button
            type='button'
            variant='ghost'
            data-project-section-trigger=''
            className='group w-full min-w-0 justify-start gap-2 px-3 text-left hover:bg-muted/70'
          />
        }
      >
        <ChevronDownIcon
          aria-hidden
          className='-rotate-90 text-muted-foreground transition-transform group-aria-expanded:rotate-0'
        />
        <span className='min-w-0 truncate' title={label}>
          {label}
        </span>
        {count !== undefined && (
          <span className='ml-auto tabular-nums text-muted-foreground'>
            {count}
          </span>
        )}
      </CollapsibleTrigger>
      <CollapsibleContent className='grid min-w-0 gap-3 border-t px-3 py-3'>
        <p className='text-sm text-muted-foreground'>{hint}</p>
        {children}
      </CollapsibleContent>
    </Disclosure>
  );
}

function EntryList<T extends { name: string; active: boolean }>({
  entries,
  blank,
  change,
  label,
  add,
  disabled,
  text,
  children,
}: {
  entries: T[];
  blank: T;
  change: (entries: T[]) => void;
  label: string;
  add: string;
  disabled: boolean;
  text: Copy;
  children: (entry: T, update: (patch: Partial<T>) => void) => ReactNode;
}) {
  const [rowKeys, setRowKeys] = useState(() => entries.map(() => createUuid()));
  if (rowKeys.length !== entries.length) {
    setRowKeys([
      ...rowKeys.slice(0, entries.length),
      ...entries.slice(rowKeys.length).map(() => createUuid()),
    ]);
  }

  return (
    <div className='grid min-w-0 gap-2'>
      {entries.map((entry, index) => (
        <EntryCard
          key={rowKeys[index]}
          entry={entry}
          label={label}
          disabled={disabled}
          text={text}
          change={(patch) =>
            change(
              entries.map((item, current) =>
                current === index ? { ...item, ...patch } : item,
              ),
            )
          }
          remove={() => {
            setRowKeys(rowKeys.filter((_, current) => current !== index));
            change(entries.filter((_, current) => current !== index));
          }}
        >
          {children}
        </EntryCard>
      ))}
      {!entries.length && (
        <p className='text-sm text-muted-foreground'>{text.noEntries}</p>
      )}
      {!disabled && (
        <Button
          type='button'
          variant='outline'
          size='sm'
          className='justify-self-start'
          disabled={entries.length >= 20}
          onClick={() => {
            setRowKeys([...rowKeys, createUuid()]);
            change([...entries, { ...blank }]);
          }}
        >
          <PlusIcon aria-hidden />
          {add}
        </Button>
      )}
    </div>
  );
}

function EntryCard<T extends { name: string; active: boolean }>({
  entry,
  label,
  disabled,
  text,
  change,
  remove,
  children,
}: {
  entry: T;
  label: string;
  disabled: boolean;
  text: Copy;
  change: (patch: Partial<T>) => void;
  remove: () => void;
  children: (entry: T, update: (patch: Partial<T>) => void) => ReactNode;
}) {
  const titleId = useId();
  const activeId = useId();
  const displayName = entry.name.trim() || label;
  return (
    <section
      aria-labelledby={titleId}
      className='grid min-w-0 gap-3 rounded-lg border bg-muted/30 p-3'
    >
      <div className='flex min-w-0 items-center gap-3'>
        <h4
          id={titleId}
          className='min-w-0 flex-1 truncate text-sm font-medium'
          title={displayName}
        >
          {displayName}
        </h4>
        <Field orientation='horizontal' className='w-auto items-center gap-2'>
          <FieldLabel htmlFor={activeId} className='text-xs'>
            {text.active}
          </FieldLabel>
          <Switch
            id={activeId}
            checked={entry.active}
            disabled={disabled}
            size='sm'
            onCheckedChange={(active) => change({ ...entry, active })}
          />
        </Field>
        {!disabled && (
          <Button
            type='button'
            size='icon-sm'
            variant='ghost'
            aria-label={text.removeEntry + ' · ' + displayName}
            title={text.removeEntry}
            onClick={remove}
          >
            <Trash2Icon aria-hidden />
          </Button>
        )}
      </div>
      <fieldset
        disabled={disabled}
        className='grid min-w-0 gap-3 sm:grid-cols-2'
      >
        {children(entry, change)}
      </fieldset>
    </section>
  );
}

function TextEntry({
  label,
  value,
  change,
  multiline,
  name,
  date,
  required,
  hint,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  multiline?: boolean;
  name?: boolean;
  date?: boolean;
  required?: boolean;
  hint?: string;
}) {
  const id = useId();
  const Control = multiline ? Textarea : Input;
  return (
    <Field className='min-w-0 gap-1'>
      <FieldLabel htmlFor={id}>
        {label}
        {(name || required) && (
          <span aria-hidden className='text-destructive'>
            *
          </span>
        )}
      </FieldLabel>
      <Control
        id={id}
        type={date ? 'date' : undefined}
        value={value}
        aria-required={name || required || undefined}
        aria-describedby={hint ? id + '-hint' : undefined}
        maxLength={name ? 100 : 2000}
        className={multiline ? 'min-h-16' : undefined}
        onChange={(event) => change(event.currentTarget.value)}
      />
      {hint && (
        <p id={id + '-hint'} className='text-xs text-muted-foreground'>
          {hint}
        </p>
      )}
    </Field>
  );
}

export function ProjectChoice<T extends string>({
  label,
  value,
  values,
  display,
  change,
  blank,
  unavailable,
  disabled,
}: {
  label: string;
  value: T;
  values: readonly T[];
  display: (value: T) => string;
  change: (value: T) => void;
  blank?: string;
  unavailable?: string;
  disabled: boolean;
}) {
  const id = useId();
  const choiceLabel = value ? display(value) : blank;
  const unavailableLabel =
    value && unavailable && !values.includes(value)
      ? unavailable + ' · ' + choiceLabel
      : undefined;
  return (
    <Field className='min-w-0 gap-1'>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select<T>
        disabled={disabled}
        value={value}
        items={values.map((item) => ({ value: item, label: display(item) }))}
        onValueChange={(chosen) => {
          if (
            chosen !== null &&
            (values.includes(chosen) || (!chosen && blank))
          ) {
            change(chosen);
          }
        }}
      >
        <SelectTrigger id={id} className='w-full'>
          <SelectValue>{unavailableLabel ?? choiceLabel}</SelectValue>
        </SelectTrigger>
        <SelectContent data-acquisition-project-select=''>
          {blank && <SelectItem value=''>{blank}</SelectItem>}
          {values.map((item) => (
            <SelectItem key={item} value={item}>
              {display(item)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
