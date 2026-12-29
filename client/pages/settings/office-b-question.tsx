import { Scene } from '../profile-preview/EditorScene.js';
import { officeHover, useOfficeDialogText } from './office-b-editor.js';
import { RadioGroup, RadioGroupItem } from '#components/ui/radio-group';
import { Checkbox } from '#components/ui/checkbox';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  CircleAlert,
  CircleHelp,
  Clock3,
  MessageCircleQuestion,
  MessageSquarePlus,
  ShieldCheck,
  Sparkles,
  Target,
} from 'lucide-react';
import type { z } from 'zod';
import {
  questionSchema,
  type optionSchema,
} from '../../../server/providers/crm/office-b-question.js';
import { createUuid } from '@nocobase/app-client';

import { Button } from '#components/ui/button';
import { Textarea } from '#components/ui/textarea';

export function OfficeQuestionFrame({
  prompt,
  headingLabel,
  description,
  busy,
  children,
}: {
  prompt: string;
  headingLabel?: string;
  description: string;
  busy: boolean;
  children: ReactNode;
}) {
  const promptId = useId();
  const descriptionId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const officeText = useOfficeDialogText();
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section
      onPointerMove={officeHover}
      aria-labelledby={promptId}
      aria-describedby={descriptionId}
      aria-busy={busy}
      className='profile-desk guide-question min-w-0 space-y-3'
    >
      <div className='guide-hero'>
        <span className='desk-art'>
          <Scene n={0} />
        </span>
        <div className='guide-kicker'>
          <Sparkles aria-hidden='true' size={18} />
          {headingLabel ??
            officeText('Entwickleragent · Rückfrage', 'Developer agent · Question')}
        </div>
        <h3
          id={promptId}
          ref={heading}
          tabIndex={-1}
          className='[overflow-wrap:anywhere] font-semibold'
        >
          {prompt}
        </h3>
        <p id={descriptionId} className='text-sm [overflow-wrap:anywhere]'>
          {description}
        </p>
      </div>
      {children}
    </section>
  );
}

export function OfficeDirectOption({
  label,
  detail,
  disabled,
  selected = false,
  choose,
}: {
  label: string;
  detail?: ReactNode;
  disabled: boolean;
  selected?: boolean;
  choose: () => void;
}) {
  return (
    <Button
      type='button'
      aria-disabled={disabled}
      aria-current={selected || undefined}
      data-selected={selected}
      onClick={() => {
        if (!disabled) choose();
      }}
      variant='ghost'
      className='guide-option office-decision-choice office-decision-direct'
    >
      <Target aria-hidden='true' className='office-decision-option-icon' />
      <span className='office-decision-option-copy'>
        <strong>{label}</strong>
        {detail}
      </span>
      {selected ? (
        <Check aria-hidden='true' />
      ) : (
        <ArrowRight aria-hidden='true' />
      )}
    </Button>
  );
}

type QuestionContext = {
  profileId: string;
  subject: 'draft' | 'run';
  subjectId: string;
  stepId: string;
};

export type QuestionAnswer = QuestionContext & {
  questionId: string;
  revision: number;
  answerId: string;
  optionIds: readonly string[];
  text?: string;
};

type QuestionReceipt = 'accepted' | 'rejected' | 'unknown';
type SubmitAnswer = (answer: QuestionAnswer) => Promise<QuestionReceipt>;
type Submission = {
  answer: QuestionAnswer;
  state: QuestionReceipt | 'pending';
  operation: 'submit' | 'check';
};
type Draft = {
  optionIds: string[];
  text: string;
  submission?: Submission;
};
type Conversation = (intent: 'supplement' | 'clarification') => void;
const emptyDraft: Draft = { optionIds: [], text: '' };
const textLimit = 2000;

export function OfficeQuestion({
  data,
  context,
  allowedOptionIds,
  sendAnswer,
  checkAnswer,
  openConversation,
  checking = false,
}: {
  data: unknown;
  context: QuestionContext;
  /** Option IDs of the current bound question obtained from the server. */
  allowedOptionIds: ReadonlySet<string>;
  sendAnswer: SubmitAnswer;
  /** Read the receipt for the original answer ID after an uncertain result. */
  checkAnswer?: SubmitAnswer;
  openConversation?: Conversation;
  checking?: boolean;
}) {
  const officeText = useOfficeDialogText();
  const groupId = useId();
  const inputId = useId();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const pending = useRef(new Set<string>());
  const result = questionSchema.safeParse(data);
  if (
    !result.success ||
    (result.data.mode !== 'open' &&
      result.data.options.some((option) => !allowedOptionIds.has(option.id)))
  ) {
    return (
      <div className='profile-desk office-decision'>
        <p
          role='alert'
          className='office-decision-status'
          data-tone='attention'
        >
          <CircleAlert aria-hidden='true' />
          {openConversation
            ? officeText(
                'Diese Frage konnte nicht geprüft werden. Du kannst im Gespräch weiter klären.',
                'This question could not be verified. You can continue clarifying in the conversation.',
              )
            : officeText(
                'Diese Frage konnte nicht geprüft werden.',
                'This question could not be verified.',
              )}
        </p>
        {openConversation && <DecisionConversation open={openConversation} />}
      </div>
    );
  }

  const question = result.data;
  const key = JSON.stringify([
    context.profileId,
    context.subject,
    context.subjectId,
    context.stepId,
    question.id,
    question.revision,
  ]);
  const draft = drafts[key] ?? emptyDraft;
  const submission = draft.submission;
  const locked = !!submission || checking;
  const busy = submission?.state === 'pending';
  const text = draft.text.trim();
  const textAllowed =
    question.mode === 'open' ||
    (question.mode === 'selection' && question.optionalText);
  const selection = question.mode === 'selection' ? question : undefined;
  const selectedIds =
    question.mode === 'open'
      ? []
      : draft.optionIds.filter((id) =>
          question.options.some((option) => option.id === id),
        );
  const ready = selection
    ? selectedIds.length >= selection.min && selectedIds.length <= selection.max
    : question.mode === 'open' && !!text;

  function update(patch: Partial<Draft>) {
    setDrafts((previous) => ({
      ...previous,
      [key]: { ...(previous[key] ?? emptyDraft), ...patch },
    }));
  }

  async function transmit(
    answer: QuestionAnswer,
    request: SubmitAnswer,
    operation: Submission['operation'],
  ) {
    if (pending.current.has(key)) return;
    pending.current.add(key);
    update({ submission: { answer, state: 'pending', operation } });
    try {
      update({
        submission: { answer, state: await request(answer), operation },
      });
    } catch {
      update({ submission: { answer, state: 'unknown', operation } });
    } finally {
      pending.current.delete(key);
    }
  }

  function submit(optionIds: string[], answerText?: string) {
    if (locked || pending.current.has(key)) return;
    void transmit(
      {
        ...context,
        questionId: question.id,
        revision: question.revision,
        answerId: createUuid(),
        optionIds,
        ...(answerText && { text: answerText }),
      },
      sendAnswer,
      'submit',
    );
  }

  function select(id: string) {
    if (!selection || locked) return;
    const multiple = selection.max > 1;
    const next = selectedIds.includes(id)
      ? selectedIds.filter((selected) => selected !== id)
      : multiple
        ? [...selectedIds, id]
        : [id];
    if (next.length <= selection.max) update({ optionIds: next });
  }

  function optionDetails(option: z.infer<typeof optionSchema>) {
    return (
      <>
        <span className='office-decision-consequence'>
          <b>{officeText('Folge', 'Effect')} · </b>
          {option.consequence}
        </span>
        {option.recommendation && (
          <span className='office-decision-recommendation'>
            {officeText('Empfehlung', 'Recommendation')} · {option.recommendation}
          </span>
        )}
      </>
    );
  }

  const choices =
    selection &&
    selection.options.map((option) => {
      const checked = selectedIds.includes(option.id);
      return (
        <label
          key={option.id}
          className='office-decision-choice office-decision-pick'
          data-selected={checked}
          data-disabled={
            locked ||
            (!checked &&
              selectedIds.length === selection.max &&
              selection.max > 1)
          }
        >
          <Target aria-hidden='true' className='office-decision-option-icon' />
          <span className='office-decision-option-copy'>
            <strong>{option.label}</strong>
            {optionDetails(option)}
          </span>
          {selection.max === 1 ? (
            <RadioGroupItem value={option.id} disabled={locked} />
          ) : (
            <Checkbox
              checked={checked}
              disabled={
                locked || (!checked && selectedIds.length === selection.max)
              }
              onCheckedChange={() => select(option.id)}
            />
          )}
        </label>
      );
    });

  return (
    <div className='profile-desk office-decision'>
      <OfficeQuestionFrame
        key={key}
        headingLabel={
          context.subject === 'run'
            ? officeText('Auftrag · Rückfrage', 'Job · Question')
            : undefined
        }
        prompt={question.prompt}
        description={question.reason}
        busy={busy || checking}
      >
        {question.mode === 'direct' && (
          <>
            <p className='office-decision-hint'>
              {officeText(
                'Eine Auswahl antwortet sofort.',
                'Choosing an option answers immediately.',
              )}
            </p>
            <div className='office-decision-options'>
              {question.options.map((option) => (
                <OfficeDirectOption
                  key={option.id}
                  label={option.label}
                  detail={optionDetails(option)}
                  disabled={locked}
                  selected={submission?.answer.optionIds.includes(option.id)}
                  choose={() => submit([option.id])}
                />
              ))}
            </div>
          </>
        )}
        {question.mode !== 'direct' && (
          <form
            className='office-decision-form'
            onSubmit={(event) => {
              event.preventDefault();
              if (ready) submit(selectedIds, textAllowed ? text : undefined);
            }}
          >
            {selection && (
              <fieldset className='office-decision-options' disabled={locked}>
                <legend className='office-decision-hint'>
                  {selection.max === 1
                    ? officeText('Eine Option auswählen', 'Select one option')
                    : officeText(
                        `Optionen auswählen (${selection.min}–${selection.max})`,
                        `Select options (${selection.min}–${selection.max})`,
                      )}
                </legend>
                {selection.max === 1 ? (
                  <RadioGroup
                    name={groupId}
                    value={selectedIds[0] ?? ''}
                    onValueChange={(value) => {
                      if (typeof value === 'string' && value !== selectedIds[0])
                        select(value);
                    }}
                  >
                    {choices}
                  </RadioGroup>
                ) : (
                  choices
                )}
              </fieldset>
            )}
            {textAllowed && (
              <div className='office-decision-writing'>
                <label htmlFor={inputId}>
                  {question.mode === 'open'
                    ? officeText('Deine Antwort', 'Your answer')
                    : officeText(
                        'Ergänzung (optional)',
                        'Additional context (optional)',
                      )}
                </label>
                {selection && (
                  <p id={inputId + '-hint'}>
                    {officeText(
                      'Diese Ergänzung wird mit deiner Auswahl übernommen.',
                      'This context is included with your selection.',
                    )}
                  </p>
                )}
                <Textarea
                  id={inputId}
                  aria-describedby={selection ? inputId + '-hint' : undefined}
                  rows={3}
                  value={draft.text}
                  maxLength={textLimit}
                  readOnly={locked}
                  onChange={(event) => update({ text: event.target.value })}
                />
              </div>
            )}
            <div className='office-decision-actions'>
              <Button type='submit' disabled={!ready || locked}>
                {officeText('Antwort senden', 'Send answer')}
                <ArrowRight aria-hidden='true' />
              </Button>
            </div>
          </form>
        )}
      </OfficeQuestionFrame>
      {submission && (
        <DecisionReceipt
          submission={submission}
          disabled={checking}
          check={
            checkAnswer
              ? () => void transmit(submission.answer, checkAnswer, 'check')
              : undefined
          }
        />
      )}
      {openConversation && <DecisionConversation open={openConversation} />}
    </div>
  );
}

function DecisionReceipt({
  submission,
  disabled,
  check,
}: {
  submission: Submission;
  disabled: boolean;
  check?: () => void;
}) {
  const officeText = useOfficeDialogText();
  const { state, operation, answer } = submission;
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (state !== 'pending') notice.current?.focus();
  }, [state]);
  const Icon = {
    accepted: CheckCircle2,
    rejected: CircleAlert,
    unknown: CircleHelp,
    pending: Clock3,
  }[state];
  const text = {
    accepted:
      officeText('Antwort angenommen', 'Answer accepted') + ' · V' + answer.revision,
    rejected: officeText(
      'Die Antwort wurde abgelehnt. Öffne den aktuellen Stand.',
      'The answer was rejected. Open the current state.',
    ),
    unknown: officeText(
      'Der Empfang ist unklar. Deine Eingabe ist erhalten.',
      'Receipt is uncertain. Your input is retained.',
    ),
    pending:
      operation === 'check'
        ? officeText('Empfang wird geprüft …', 'Checking receipt …')
        : officeText('Antwort wird geprüft …', 'Checking your answer …'),
  }[state];
  const attention = state === 'unknown' || state === 'rejected';
  return (
    <div
      className='office-decision-status'
      data-tone={attention ? 'attention' : state}
    >
      <Icon aria-hidden='true' />
      <div className='min-w-0'>
        <p ref={notice} tabIndex={-1} role={attention ? 'alert' : 'status'}>
          {text}
        </p>
        {state === 'unknown' && check && (
          <Button
            type='button'
            variant='outline'
            disabled={disabled}
            onClick={check}
          >
            <ShieldCheck aria-hidden='true' />{' '}
            {officeText('Empfang prüfen', 'Check receipt')}
          </Button>
        )}
      </div>
    </div>
  );
}

function DecisionConversation({ open }: { open: Conversation }) {
  const officeText = useOfficeDialogText();
  const heading = useId();
  return (
    <section className='office-decision-conversation' aria-labelledby={heading}>
      <div>
        <h4 id={heading}>
          {officeText('Im Gespräch weiterklären', 'Continue in the conversation')}
        </h4>
        <p>
          {officeText(
            'Gesprächsbeiträge laufen getrennt von deiner Antwort auf diese Rückfrage.',
            'Conversation messages are separate from your answer to this question.',
          )}
        </p>
      </div>
      <div className='office-decision-actions'>
        <Button
          type='button'
          variant='ghost'
          onClick={() => open('supplement')}
        >
          <MessageSquarePlus aria-hidden='true' />{' '}
          {officeText('Nur ergänzen', 'Add context only')}
        </Button>
        <Button
          type='button'
          variant='ghost'
          onClick={() => open('clarification')}
        >
          <MessageCircleQuestion aria-hidden='true' />{' '}
          {officeText('Rückfrage', 'Ask a question')}
        </Button>
      </div>
    </section>
  );
}
