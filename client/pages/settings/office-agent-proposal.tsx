import { OfficeProgress } from './office-b-progress.js';
import { useOfficeDialogText, officeHover } from './office-b-editor.js';
import {
  ArrowLeft,
  ArrowRight,
  Layers3,
  MessageSquare,
  Sparkles,
} from 'lucide-react';
import { Scene } from '../profile-preview/EditorScene.js';
import { ApiClientError, createUuid } from '@nocobase/app-client';
import { errorCode } from '../../components/crm/api.js';
import { useTrialAccess } from './office-trial-access.js';
import { OfficeAgentBuilder } from './office-b-agent-builder.js';
import {
  originalAgentAnswer,
  type AgentAnswers,
} from './office-agent-answers.js';
import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { Button } from '#components/ui/button';
import { Textarea } from '#components/ui/textarea';
import { OfficeDraftDifference } from './office-b-dialog.js';
import {
  agentDraftView,
  officeAgentDraftView,
  officeAgentProposalChanges,
  type OfficeAgentDraftView,
} from '../../../server/providers/crm/office-editor-store-agent-definition.js';
import type {
  OfficeAgentProposalInput,
  OfficeAgentProposalResult,
} from '../../../server/providers/crm/office-editor-store-agent-proposal.js';

type Subject = OfficeAgentProposalInput['subject'];
type Description = Extract<
  OfficeAgentProposalResult,
  { status: 'description' }
>;
type Review = Extract<
  OfficeAgentProposalResult,
  { status: 'review' | 'conflict' }
>;
type Changes = z.infer<typeof officeAgentProposalChanges>;

export type OfficeAgentProposalCopy = {
  title: string;
  request: string;
  preview: string;
  apply: string;
  before: string;
  after: string;
  unavailable: string;
  failed: string;
  changed: string;
  manual: string;
  field: (name: string) => string;
};

type Props = {
  subject: Subject;
  value: Record<string, string>;
  disabled?: boolean;
  profileName?: string;
  copy: OfficeAgentProposalCopy;
  send: (
    input: OfficeAgentProposalInput,
    signal: AbortSignal,
  ) => Promise<OfficeAgentProposalResult>;
  propose?: (
    request: string,
    description: Description,
    signal: AbortSignal,
  ) => Promise<unknown>;
  // The host checks that this subject and the full form draft are still current
  // and merges the patch atomically into its existing in-memory form state.
  apply: (
    subject: Subject,
    base: Record<string, string>,
    patch: OfficeAgentDraftView,
  ) => boolean;
  manual: (field?: string) => void;
};

export function OfficeAgentProposal(props: Props) {
  // A different owner, revision or unsaved form draft abandons the old review.
  return (
    <ProposalReview
      key={JSON.stringify([props.subject, props.value, props.disabled])}
      {...props}
    />
  );
}

function ProposalReview({
  subject,
  value,
  disabled,
  profileName,
  copy,
  send,
  propose,
  apply,
  manual,
}: Props) {
  const officeText = useOfficeDialogText();
  const title = useId();
  const requestId = useId();
  const pending = useRef<AbortController | null>(null);
  const guided = profileName !== undefined;

  const [request, setRequest] = useState('');
  const [developed, setDeveloped] =
    useState<Extract<OfficeAgentProposalResult, { status: 'developed' }>>();
  const [description, setDescription] = useState<Description>();
  const [answers, setAnswers] = useState<AgentAnswers>({});
  const reviewTitle = useRef<HTMLHeadingElement>(null);
  const choiceTitle = useRef<HTMLHeadingElement>(null);
  const requestField = useRef<HTMLTextAreaElement>(null);
  const returnFocus = useRef(false);
  const [failedField, setFailedField] = useState<string>();
  const [changes, setChanges] = useState<Changes>();
  const [review, setReview] = useState<Review>();
  const [notice, setNotice] = useState<'failed' | 'changed' | 'forbidden'>();
  const [task, setTask] = useState<'catalog' | 'preview' | 'accept'>();
  const busy = !!task;
  useLayoutEffect(() => () => pending.current?.abort(), []);

  useLayoutEffect(() => {
    if (!guided) return;
    if (review) {
      reviewTitle.current?.focus();
    } else if (developed) {
      choiceTitle.current?.focus();
    } else if (returnFocus.current) {
      requestField.current?.focus();
    }
    returnFocus.current = false;
  }, [developed, guided, review]);

  function handoff(field?: string) {
    pending.current?.abort();
    pending.current = null;
    setTask(undefined);
    manual(field);
  }

  const discard = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    setTask(undefined);

    setDeveloped(undefined);
    setRequest('');
    setAnswers({});
    setDescription(undefined);
    setChanges(undefined);
    setReview(undefined);
    setNotice(undefined);
    setFailedField(undefined);
  }, []);
  useTrialAccess(subject.profileId, discard);

  function showConflict(conflict: Extract<Review, { status: 'conflict' }>) {
    setDescription(undefined);
    setAnswers({});
    setDeveloped(undefined);
    setChanges(undefined);
    setReview(conflict);
    setNotice('changed');
  }

  async function run(action: 'describe' | 'preview' | 'accept' | 'develop') {
    if (disabled || pending.current || (!guided && !propose)) return;
    if (action === 'accept' && (review?.status !== 'review' || !changes))
      return;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setTask(
      action === 'accept' ? 'accept' : description ? 'preview' : 'catalog',
    );
    setNotice(undefined);
    setFailedField(undefined);
    let knownDescription = description;
    try {
      const draft = agentDraftView(value);
      if (action !== 'accept') {
        setReview(undefined);
        setChanges(undefined);
        const details =
          description ??
          (await send({ action: 'describe', subject, draft }, signal));
        signal.throwIfAborted();
        if (details.status === 'conflict') {
          showConflict(details);
          return;
        }
        if (
          details.status !== 'description' ||
          details.expected !== subject.expected
        )
          throw Error();
        if (guided && details.modelStamp !== subject.modelStamp) {
          setDescription(undefined);
          setAnswers({});
          setNotice('changed');
          return;
        }
        knownDescription = details;
        if (guided) setDescription(details);
        if (action === 'describe') return;
        setTask('preview');
        const text = request.trim();
        if (action === 'develop') {
          if (!text) return;
          const result = await send(
            {
              action,
              subject,
              draft,
              goal: text,
              operationId: createUuid(),
              ...(Object.keys(answers).length && {
                fixed: officeAgentProposalChanges.parse(answers),
              }),
            },
            signal,
          );
          signal.throwIfAborted();
          if (result.status === 'conflict') {
            showConflict(result);
            return;
          }
          if (result.status !== 'developed' || !result.choices.length)
            throw Error();
          setDeveloped(result);
          if (result.choices.length === 1) {
            setChanges(result.choices[0].changes);
            setReview(result.choices[0].review);
          }
          return;
        }
        const fromText =
          text && propose ? await propose(text, details, signal) : {};
        const proposed = officeAgentProposalChanges.parse(
          guided ? { ...answers, ...(fromText as AgentAnswers) } : fromText,
        );
        signal.throwIfAborted();
        const result = await send(
          { action, subject, draft, changes: proposed },
          signal,
        );
        signal.throwIfAborted();
        if (result.status !== 'review' && result.status !== 'conflict')
          throw Error();
        if (result.status === 'conflict') {
          showConflict(result);
        } else {
          setChanges(proposed);
          setReview(result);
        }
      } else if (review?.status === 'review' && changes) {
        const result = await send(
          {
            action,
            subject,
            draft,
            changes,
            reviewId: review.reviewId,
            confirm: true,
            ...(developed && { context: developed.context }),
          },
          signal,
        );
        signal.throwIfAborted();
        if (result.status === 'conflict') {
          showConflict(result);
          return;
        }
        if (
          result.status !== 'accepted' ||
          result.reviewId !== review.reviewId ||
          JSON.stringify(result.diff) !== JSON.stringify(review.diff)
        )
          throw Error();
        const patch = officeAgentDraftView.parse(result.patch);
        if (
          Object.keys(patch).length !== review.diff.length ||
          new Set(review.diff.map(({ field }) => field)).size !==
            review.diff.length ||
          review.diff.some(
            ({ field, before, after }) =>
              !Object.hasOwn(patch, field) ||
              (draft[field as keyof OfficeAgentDraftView] ?? null) !== before ||
              patch[field as keyof OfficeAgentDraftView] !== after,
          )
        )
          throw Error();
        if (apply(subject, value, patch)) {
          setDeveloped(undefined);
          setReview(undefined);
        } else {
          backToChanges();
          setDeveloped(undefined);
          setDescription(undefined);
          setAnswers({});
          setNotice('changed');
        }
      }
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ApiClientError && error.status === 409) {
        discard();
        setNotice('changed');
        return;
      }
      if (
        error instanceof ApiClientError &&
        [401, 403, 404].includes(error.status)
      ) {
        discard();
        setNotice('forbidden');
      } else {
        const { field } = errorCode(error);
        setFailedField(
          field &&
            knownDescription?.fields.some((entry) => entry.field === field)
            ? field
            : undefined,
        );
        setNotice('failed');
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        if (!signal.aborted) setTask(undefined);
      }
    }
  }

  function backToChanges() {
    returnFocus.current = true;
    if (developed?.choices.length === 1) setDeveloped(undefined);
    setReview(undefined);
    setChanges(undefined);
    setNotice(undefined);
    setFailedField(undefined);
  }

  if (guided)
    return (
      <section
        onPointerMove={officeHover}
        className='office-island office-settings profile-desk office-agent-workspace'
        aria-labelledby={title}
        aria-busy={busy}
      >
        <div className='guide-hero office-agent-hero'>
          <span className='desk-art'>
            <Scene n={0} />
          </span>
          <div className='guide-kicker'>
            <Sparkles aria-hidden='true' />
            {officeText('Entwicklerdialog', 'Developer conversation')}
          </div>
          <h3 id={title}>
            {officeText('Fachagent gestalten', 'Shape your specialist agent')}
          </h3>
          <p>
            {[
              value.Name &&
              (profileName === value.Name ||
                profileName?.endsWith(' · ' + value.Name))
                ? undefined
                : profileName,
              value.Name ||
                officeText('Neuer Fachagent', 'New specialist agent'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <OfficeProgress
          task={task}
          step={
            review || task === 'preview'
              ? 2
              : description || task === 'catalog'
                ? 1
                : 0
          }
          blocked={!!notice}
        />
        <div className='office-agent-content'>
          {developed && !review ? (
            <section className='space-y-3'>
              <h4 ref={choiceTitle} tabIndex={-1}>
                {developed.question}
              </h4>
              <p>{developed.reason}</p>
              {developed.choices.map(
                ({ label, consequence, changes, review }, index) => (
                  <div key={review.reviewId}>
                    <p>{consequence}</p>
                    <Button
                      type='button'
                      variant='outline'
                      className='h-auto whitespace-normal'
                      disabled={disabled || busy}
                      onClick={() => {
                        setChanges(changes);
                        setReview(review);
                      }}
                    >
                      {label}
                      {index === developed.recommended
                        ? ' · ' + officeText('Empfohlen', 'Recommended')
                        : ''}
                    </Button>
                  </div>
                ),
              )}
              <Button
                type='button'
                variant='ghost'
                disabled={busy}
                onClick={() => {
                  returnFocus.current = true;
                  setDeveloped(undefined);
                }}
              >
                {officeText('Später entscheiden', 'Decide later')}
              </Button>
            </section>
          ) : review ? (
            <section
              aria-label={officeText('Änderungsvergleich', 'Change comparison')}
              className='space-y-3'
            >
              <h4 ref={reviewTitle} tabIndex={-1}>
                {review.status === 'review'
                  ? officeText('Vorschlag prüfen', 'Review the proposal')
                  : officeText(
                      'Aktuellen Stand vergleichen',
                      'Compare the current version',
                    )}
              </h4>
              <dl className='space-y-3'>
                {review.diff.map(({ field, before, after }) => (
                  <OfficeDraftDifference
                    key={field}
                    field={copy.field(field)}
                    before={before ?? ''}
                    after={after ?? ''}
                    beforeLabel={copy.before}
                    afterLabel={
                      review.status === 'review'
                        ? copy.after
                        : officeText('Aktueller Stand', 'Current version')
                    }
                  />
                ))}
              </dl>
              {review.status === 'review' && (
                <p>
                  {officeText(
                    'Anschließend im Formular speichern.',
                    'Then save in the form.',
                  )}
                </p>
              )}
            </section>
          ) : (
            <div className='office-agent-options'>
              <section className='office-agent-conversation'>
                <h4>
                  <MessageSquare aria-hidden='true' />{' '}
                  {officeText('Änderung beschreiben', 'Describe a change')}
                </h4>
                <label htmlFor={requestId} className='sr-only'>
                  {officeText('Änderungswunsch', 'Requested change')}
                </label>
                <Textarea
                  id={requestId}
                  ref={requestField}
                  value={request}
                  placeholder={officeText(
                    'Setze die Aufgabe auf „Termine abgleichen“.',
                    'Set the task to “Reconcile appointments”.',
                  )}
                  maxLength={4000}
                  rows={3}
                  disabled={disabled || busy}
                  aria-describedby={requestId + '-hint'}
                  onChange={(event) => {
                    setRequest(event.target.value);
                    setNotice(undefined);
                  }}
                />
                <p id={requestId + '-hint'} className='office-agent-hint'>
                  {officeText(
                    'Eine Änderung pro Zeile, mehrere Werte mit Kommas.',
                    'One change per line, multiple choices separated by commas.',
                  )}
                  {!!request.trim() && !!Object.keys(answers).length && (
                    <>
                      {' '}
                      {officeText(
                        'Bei der KI-Planung bleiben deine Bausteine erhalten. Bei einer direkten Feldzuweisung hat der Text Vorrang.',
                        'AI planning keeps your selections. Direct assignments in the text take priority during local review.',
                      )}
                    </>
                  )}
                </p>
                {request.trim() && (
                  <>
                    <p>
                      {officeText(
                        'Das freigegebene Modell erhält deinen Wunsch und die zulässigen Optionen. Der Aufruf kann Kosten verursachen.',
                        'The approved model receives your request and available options. Charges may apply.',
                      )}
                    </p>
                    <Button
                      type='button'
                      variant='outline'
                      disabled={disabled || busy || notice === 'forbidden'}
                      onClick={() => void run('develop')}
                    >
                      {officeText('Mit KI planen', 'Plan with AI')}
                    </Button>
                  </>
                )}
              </section>
              {description ? (
                <OfficeAgentBuilder
                  fields={description.fields}
                  value={value}
                  answers={answers}
                  busy={!!disabled || busy}
                  editManual={handoff}
                  change={(field, answer) => {
                    setAnswers((previous) => {
                      const next = { ...previous };
                      if (
                        JSON.stringify(originalAgentAnswer(field, value)) ===
                        JSON.stringify(answer)
                      )
                        delete next[field.id];
                      else next[field.id] = answer;
                      return next;
                    });
                    setNotice(undefined);
                  }}
                />
              ) : (
                <section className='office-agent-builder'>
                  <h4>
                    <Layers3 aria-hidden='true' />{' '}
                    {officeText(
                      'Bausteine auswählen',
                      'Choose building blocks',
                    )}
                  </h4>
                  <Button
                    type='button'
                    variant='outline'
                    className='office-agent-open'
                    disabled={disabled || busy || notice === 'forbidden'}
                    onClick={() => void run('describe')}
                  >
                    {officeText('Bausteine öffnen', 'Open building blocks')}{' '}
                    <ArrowRight aria-hidden='true' />
                  </Button>
                </section>
              )}
            </div>
          )}

          {notice && (
            <div role='alert'>
              {notice === 'forbidden'
                ? officeText(
                    'Dein Zugriff auf den Agentendialog hat sich geändert.',
                    'Your access to the agent conversation changed.',
                  )
                : copy[notice]}
              {failedField && (
                <Button
                  type='button'
                  variant='link'
                  onClick={() => handoff(failedField)}
                >
                  {officeText('Im Formular prüfen', 'Check in the form')} ·{' '}
                  {copy.field(failedField)}
                </Button>
              )}
            </div>
          )}
          <div className='office-agent-actions'>
            {!review && !developed && (
              <Button
                type='button'
                className='office-agent-primary'
                disabled={
                  disabled ||
                  busy ||
                  notice === 'forbidden' ||
                  (!request.trim() && !Object.keys(answers).length)
                }
                onClick={() => void run('preview')}
              >
                {copy.preview} <ArrowRight aria-hidden='true' />
              </Button>
            )}
            {review?.status === 'review' && (
              <>
                <Button
                  type='button'
                  className='office-agent-primary'
                  disabled={disabled || busy}
                  onClick={() => void run('accept')}
                >
                  {copy.apply} <ArrowRight aria-hidden='true' />
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  onClick={backToChanges}
                  disabled={busy}
                >
                  <ArrowLeft aria-hidden='true' />{' '}
                  {officeText('Zu den Änderungen', 'Back to changes')}
                </Button>
              </>
            )}
            {(request || description || busy || review || notice) && (
              <Button type='button' variant='ghost' onClick={discard}>
                {officeText('Vorschlag verwerfen', 'Discard proposal')}
              </Button>
            )}
            <Button type='button' variant='outline' onClick={() => handoff()}>
              <ArrowLeft aria-hidden='true' /> {copy.manual}
            </Button>
          </div>
        </div>
      </section>
    );

  return (
    <section
      aria-labelledby={title}
      className='profile-desk desk-intro space-y-3 p-4'
    >
      <h3 id={title} className='guide-kicker'>
        <Sparkles aria-hidden='true' />
        {copy.title}
      </h3>
      {propose ? (
        <div className='space-y-2'>
          <label htmlFor={requestId}>{copy.request}</label>
          <Textarea
            id={requestId}
            value={request}
            maxLength={4000}
            disabled={disabled || busy}
            onChange={(event) => {
              setRequest(event.target.value);
              setChanges(undefined);
              setReview(undefined);
              setNotice(undefined);
            }}
          />
        </div>
      ) : (
        <p>{copy.unavailable}</p>
      )}
      {review && (
        <dl className='space-y-2 break-words whitespace-pre-wrap'>
          {review.diff.map(({ field, before, after }) => (
            <OfficeDraftDifference
              key={field}
              field={copy.field(field)}
              before={before ?? ''}
              after={after ?? ''}
              beforeLabel={copy.before}
              afterLabel={copy.after}
            />
          ))}
        </dl>
      )}
      {notice && (
        <p role='alert'>
          {notice === 'forbidden' ? copy.unavailable : copy[notice]}
        </p>
      )}
      <div className='flex flex-wrap gap-2'>
        {propose && (
          <Button
            type='button'
            disabled={disabled || busy || !request.trim()}
            onClick={() => void run('preview')}
          >
            {copy.preview}
          </Button>
        )}
        {review?.status === 'review' && (
          <Button
            type='button'
            disabled={disabled || busy || !!notice}
            onClick={() => void run('accept')}
          >
            {copy.apply}
          </Button>
        )}
        {review?.status === 'review' &&
          review.diff.map(({ field }) => (
            <Button
              type='button'
              key={field}
              variant='outline'
              onClick={() => handoff(field)}
            >
              {officeText('Anpassen', 'Adjust')} · {copy.field(field)}
            </Button>
          ))}
        {(request || busy || review || notice) && (
          <Button type='button' variant='ghost' onClick={discard}>
            {officeText('Vorschlag verwerfen', 'Discard proposal')}
          </Button>
        )}
        <Button type='button' variant='outline' onClick={() => handoff()}>
          {copy.manual}
        </Button>
      </div>
    </section>
  );
}
