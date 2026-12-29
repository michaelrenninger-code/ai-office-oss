import { createUuid } from '@nocobase/app-client';
import { APP_NS, useTranslation } from '@nocobase/i18n/client';
import { useTrialAccess } from './office-trial-access.js';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Textarea } from '#components/ui/textarea';
import { Button } from '#components/ui/button';
import { ReviewDisclosure } from './office-preview-check.js';
import { useCrmApi } from '#components/crm/api';
import { developmentText } from '../../locales/office-development.js';
import { flowDifferences } from './office-flow-changes.js';
import { DeveloperPreparation } from './office-developer-preparation.js';
import { DeveloperStages } from './office-developer-stages.js';
import { OfficeModelRecommendation } from '#components/crm/office-model-recommendation';
import type {
  Version,
  Definition,
  FlowProposalResult,
  FlowProposalInput,
} from './office-draft.js';

type Question = {
  local?: boolean;
  id: string;
  text: string;
  reason: string;
  recommendation: string;
  choices: { id: string; label: string; consequence: string }[];
};
export type DeveloperResult = {
  version: 1;
  context: string;
  options: {
    id: string;
    type: string;
    label: string;
    purpose: string;
    operations: string[];
    requires: string;
    source: string;
    blocked: string | null;
    binding?: {
      revision: number;
      storage: string;
      plannerKey: string | null;
      review: string;
      save: string;
      effect: 'draft';
    };
  }[];
  suggestedResource?: 'agent' | 'field';
  available?: { field: boolean; agent: boolean };
  configured: string[];
  effective: string[];
  status: 'catalog' | 'question' | 'preview' | 'blocked' | 'deferred';
  reason?: string;
  clarification?: {
    id: string;
    kind: string;
    previous?: { criterion: string; answer: string }[];
  };
  question?: Question;
  changes?: FlowProposalInput['changes'];
  review?: FlowProposalResult;
};
const proposal = 'systemSettings/officeFlows/proposal';
export function DeveloperRequest({
  version,
  goal,
  apply,
  refresh,
}: {
  version: Version;
  goal: string;
  apply: (d: Definition) => void;
  refresh: () => void;
}) {
  const { i18n, t: translate } = useTranslation();
  const officeText = developmentText(i18n.language);
  const api = useCrmApi();
  // A changed request, draft or revision invalidates the question and proof.
  // Never put prompt content into a DOM attribute or React key.
  const { flowId, revision, definition } = version;
  const [basis, setBasis] = useState({ goal, flowId, revision, definition });
  const [result, setResult] = useState<DeveloperResult>();
  const [reply, setReply] = useState('');
  const [followUp, setFollowUp] = useState<{
    prompt: DeveloperResult;
    earlier: { prompt: DeveloperResult; reply: string }[];
    reader?: { questionId: string; optionId: string };
  }>();
  const [history, setHistory] = useState<
    { result: DeveloperResult; label: string }[]
  >([]);
  const previous = history.at(-1);
  const [notice, setNotice] = useState<{
    role: 'status' | 'alert';
    text: string;
  }>();
  const [preparing, setPreparing] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const nextControl = useRef<HTMLElement | null>(null);
  const requestButton = useRef<HTMLButtonElement>(null);
  const noticeRegion = useRef<HTMLParagraphElement>(null);
  const restoreRequest = useRef(false);
  useLayoutEffect(() => {
    if (!result && !busy && restoreRequest.current) {
      restoreRequest.current = false;
      requestButton.current?.focus();
    }
  }, [busy, result]);
  useLayoutEffect(() => {
    if (
      notice?.role === 'alert' &&
      !result &&
      document.activeElement === document.body
    )
      noticeRegion.current?.focus();
  }, [notice, result]);
  useLayoutEffect(() => {
    if (result) nextControl.current?.focus();
  }, [result]);
  useLayoutEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [goal, flowId, revision, definition],
  );
  const cancel = useCallback(() => {
    setPreparing(false);
    pending.current?.abort();
    pending.current = null;
    setFollowUp(undefined);
    setReply('');
    setResult(undefined);
    setHistory([]);
    setBusy(false);
    setNotice(undefined);
  }, [
    setPreparing,
    setFollowUp,
    setReply,
    setResult,
    setHistory,
    setNotice,
    setBusy,
  ]);
  if (
    basis.goal !== goal ||
    basis.flowId !== flowId ||
    basis.revision !== revision ||
    basis.definition !== definition
  ) {
    setBasis({ goal, flowId, revision, definition });
    setPreparing(false);
    setFollowUp(undefined);
    setReply('');
    setResult(undefined);
    setHistory([]);
    setNotice(undefined);
    setBusy(false);
  }
  const base = {
    flowId,
    expectedRevision: revision,
    definition,
  };
  const question = result?.status === 'question' ? result.question : undefined;
  // Deferring closes the entire answer chain, including earlier corrections.
  const deferQuestion = history[0]?.result.question ?? question;
  const review = result?.status === 'preview' ? result.review : undefined;
  const diff = review
    ? flowDifferences(version.definition, review.definition)
    : [];
  // Drop the rights-dependent catalog, questions and proof together. The
  // parent retains the user's request and the unchanged flow definition.
  useTrialAccess(definition.profileId, cancel);
  async function request(
    action: 'catalog' | 'resolve' | 'develop' | 'defer' | 'apply' | 'stage',
    optionId?: string,
    advance?: () => void,
  ) {
    if (pending.current || !goal.trim() || goal.length > 8000) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setNotice(undefined);
    const { signal } = controller;
    try {
      if (action === 'apply' || action === 'stage') {
        if (
          !review?.proof ||
          !review.preview.ok ||
          !result?.changes ||
          !diff.length
        )
          return;
        // Recheck the same proposal without a model call. The normal editor still
        // owns the independent full draft audit, save receipt and later approval.
        const { data } = await api<{ data: FlowProposalResult }>(
          proposal,
          'POST',
          { ...base, changes: result.changes },
          undefined,
          signal,
        );
        if (signal.aborted) return;
        if (
          !data.preview.ok ||
          data.proof !== review.proof ||
          flowDifferences(data.definition, review.definition).length
        ) {
          setFollowUp(undefined);
          setReply('');
          setResult(undefined);
          setHistory([]);
          setNotice({ role: 'alert', text: officeText('stale') });
          refresh();
          return;
        }
        if (action === 'stage') {
          advance?.();
          return;
        }
        setFollowUp(undefined);
        setReply('');
        setResult(undefined);
        setHistory([]);
        apply(data.definition);
        setNotice({ role: 'status', text: officeText('applied') });
        return;
      }
      const asked = action === 'defer' ? deferQuestion : question;
      const selected = action === 'defer' ? 'later' : optionId;
      const answer =
        action === 'resolve'
          ? followUp?.reader
          : asked && selected
            ? { questionId: asked.id, optionId: selected }
            : undefined;
      if (action === 'defer' && !answer) return;
      const input =
        action === 'catalog'
          ? base
          : {
              ...base,
              goal: goal.trim(),
              context: result?.context,
              operationId: createUuid(),
              ...(answer ? { answer } : {}),
              ...(followUp?.prompt.clarification && {
                resolution: {
                  ...followUp.prompt.clarification,
                  text: reply.trim(),
                },
              }),
            };
      const { data } = await api<{ data: DeveloperResult }>(
        proposal + '/develop',
        'POST',
        input,
        undefined,
        signal,
      );
      if (signal.aborted) return;
      const d = data.review?.definition;
      if (
        data.version !== 1 ||
        !data.context ||
        (action === 'catalog'
          ? data.status !== 'catalog'
          : data.context !== result?.context) ||
        (data.status === 'preview' && (!data.review || !data.changes)) ||
        (data.status === 'question' && !data.question) ||
        (d &&
          (d.kind !== version.definition.kind ||
            d.profileId !== version.definition.profileId))
      )
        throw Error();
      if (action === 'defer') {
        if (data.status !== 'deferred') throw Error();
        setFollowUp(undefined);
        setReply('');
        setResult(undefined);
        setHistory([]);
        setNotice({ role: 'status', text: officeText('deferred') });
        return;
      }
      if (data.status === 'deferred') throw Error();
      if (data.status === 'blocked' && data.clarification) {
        setFollowUp({
          prompt: data,
          reader: answer,
          earlier:
            followUp && action === 'resolve'
              ? [
                  ...followUp.earlier,
                  { prompt: followUp.prompt, reply: reply.trim() },
                ]
              : [],
        });
        setReply('');
        setHistory([]);
      }
      if (question && result && question.local !== false) {
        const label =
          question.choices.find((c) => c.id === optionId)?.label ?? '';
        setHistory((old) => [...old, { result, label }]);
      }
      setResult(data);
    } catch (error) {
      if (signal.aborted) return;
      const stale = [401, 403, 409].includes(
        (error as { status?: number } | null)?.status ?? 0,
      );
      setNotice({
        role: 'alert',
        text: officeText(stale ? 'stale' : 'failed'),
      });
      if (stale) {
        setFollowUp(undefined);
        setReply('');
        setResult(undefined);
        setHistory([]);
        refresh();
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <div
      data-office-cluster='assistant'
      className='grid min-w-0 gap-3 wrap-anywhere'
      aria-busy={busy}
    >
      {!result && !busy && (
        <Button
          ref={requestButton}
          type='button'
          variant='outline'
          className='h-auto min-h-11 max-w-full whitespace-normal'
          disabled={!goal.trim() || goal.length > 8000}
          onClick={() => void request('catalog')}
        >
          {officeText('request')}
        </Button>
      )}
      {goal.length > 8000 && <p>{officeText('long')}</p>}
      {busy && <p role='status'>{officeText('loading')}</p>}
      {notice && (
        <p
          ref={noticeRegion}
          tabIndex={-1}
          role={notice.role}
          className='min-w-0 rounded-md border border-border bg-muted/40 p-3 focus-visible:outline-2 focus-visible:outline-ring'
        >
          {notice.text}
        </p>
      )}
      {result && (
        <>
          <ReviewDisclosure
            data-office-cluster='panel'
            label={officeText('catalog') + ' · ' + result.options.length}
          >
            <dl className='grid min-w-0 gap-3'>
              {result.options.map((option) => (
                <div
                  key={option.type + ':' + option.id}
                  className='grid min-w-0 gap-1 border-b border-border pb-3'
                >
                  <dt className='font-medium text-foreground'>
                    {option.label}
                  </dt>
                  <dd>
                    {[
                      option.purpose,
                      option.source,
                      option.requires,
                      option.blocked || option.operations.join(' · '),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    {option.binding && (
                      <p className='mt-1 wrap-anywhere'>
                        {option.binding.plannerKey
                          ? officeText('planField') +
                            ' · ' +
                            option.binding.plannerKey
                          : officeText('guidedField')}
                        {' · '}
                        {officeText('storageField')} {option.binding.revision}
                        {' · '}
                        <code>{option.binding.storage}</code>
                      </p>
                    )}
                  </dd>
                </div>
              ))}
              <div className='grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3'>
                <div className='min-w-0'>
                  <dt className='font-medium text-foreground'>
                    {officeText('configured')}
                  </dt>
                  <dd>{result.configured.join(' · ') || officeText('none')}</dd>
                </div>
                <div className='min-w-0'>
                  <dt className='font-medium text-foreground'>
                    {officeText('effective')}
                  </dt>
                  <dd>{result.effective.join(' · ') || officeText('none')}</dd>
                </div>
              </div>
            </dl>
          </ReviewDisclosure>
          {followUp?.earlier.map(({ prompt, reply: priorReply }, index) => (
            <div
              className='grid gap-1 wrap-anywhere'
              key={prompt.clarification?.id}
            >
              <p>{prompt.reason}</p>
              <p>
                {officeText('clarificationReply')} · {priorReply}
              </p>
              <Button
                type='button'
                variant='outline'
                disabled={busy}
                onClick={() => {
                  setFollowUp({
                    ...followUp,
                    prompt,
                    earlier: followUp.earlier.slice(0, index),
                  });
                  setReply(priorReply);
                  setResult(prompt);
                  setHistory([]);
                  setNotice(undefined);
                }}
              >
                {officeText('clarificationEdit')} {index + 1}
              </Button>
            </div>
          ))}
          {result.reason && <p role='status'>{result.reason}</p>}
          {result.status === 'blocked' && !result.reason && (
            <p role='alert'>{officeText('blocked')}</p>
          )}
          {result.clarification && followUp && (
            <>
              <label className='grid gap-1'>
                {officeText('clarificationReply')}
                <Textarea
                  ref={(element) => {
                    nextControl.current = element;
                  }}
                  rows={2}
                  value={reply}
                  disabled={busy}
                  maxLength={Math.max(
                    0,
                    Math.min(
                      1200,
                      8000 -
                        goal.trim().length -
                        followUp.earlier.reduce(
                          (n, r) => n + r.reply.length,
                          0,
                        ),
                    ),
                  )}
                  onChange={(event) => setReply(event.target.value)}
                />
              </label>
              <p>{officeText('consent')}</p>
              {goal.trim().length >= 8000 && (
                <p role='alert'>{officeText('long')}</p>
              )}
              <Button
                type='button'
                variant='outline'
                disabled={busy || !reply.trim()}
                onClick={() => void request('resolve')}
              >
                {officeText('clarificationSend')}
              </Button>
            </>
          )}
          {!result.clarification && followUp && (
            <>
              <p>{followUp.prompt.reason}</p>
              <p>
                {officeText('clarificationReply')} · {reply}
              </p>
              <Button
                type='button'
                variant='outline'
                disabled={busy}
                onClick={() => {
                  setResult(followUp.prompt);
                  setHistory([]);
                  setNotice(undefined);
                }}
              >
                {officeText('clarificationEdit')}
              </Button>
            </>
          )}
          {!result.clarification &&
            (result.status === 'catalog' || result.status === 'blocked') &&
            result.available &&
            (result.available.field || result.available.agent) && (
              <DeveloperPreparation
                key={result.context}
                version={version}
                goal={goal}
                context={result.context}
                available={result.available}
                suggested={
                  result.status === 'blocked'
                    ? result.suggestedResource
                    : undefined
                }
                busy={busy}
                onOpen={setPreparing}
              />
            )}
          {!preparing && result.status === 'catalog' && (
            <OfficeModelRecommendation
              purpose={
                version.definition.kind === 'automation' ? 'design' : 'both'
              }
            />
          )}
          {!!history.length && (
            <ol className='grid gap-1'>
              {history.map(({ result: prior, label }) => (
                <li key={prior.question?.id}>
                  {prior.question?.text} <strong>{label}</strong>
                </li>
              ))}
            </ol>
          )}
          {!preparing && (result.status === 'catalog' || question) && (
            <p>{officeText(question?.local ? 'noModel' : 'consent')}</p>
          )}
          {!preparing && result.status === 'catalog' && (
            <Button
              type='button'
              disabled={busy}
              onClick={() => void request('develop')}
              ref={(element) => {
                nextControl.current = element;
              }}
            >
              {officeText('send')}
            </Button>
          )}
          {question && (
            <div className='grid gap-2' aria-live='polite'>
              <strong
                ref={(element) => {
                  nextControl.current = element;
                }}
                tabIndex={-1}
              >
                {question.text}
              </strong>
              <p>{question.reason}</p>
              <p>
                {officeText('recommend')} · {question.recommendation}
              </p>
              {question.choices
                .filter((choice) => choice.id !== 'later')
                .map((choice) => (
                  <div key={choice.id} className='grid gap-1'>
                    <p>{choice.consequence}</p>
                    <Button
                      type='button'
                      variant='outline'
                      className='h-auto whitespace-normal'
                      disabled={busy}
                      onClick={() => void request('develop', choice.id)}
                    >
                      {officeText(question.local ? 'choose' : 'send')} ·{' '}
                      {choice.label}
                    </Button>
                  </div>
                ))}
            </div>
          )}
          {review && (
            <>
              <DeveloperStages
                key={review.proof ?? result.context}
                recheck={(next) => void request('stage', undefined, next)}
                goals={result.options.filter((o) => o.type === 'goal')}
                goal={goal}
                review={review}
                diff={diff}
                busy={busy}
              >
                <Button
                  type='button'
                  className='h-auto min-h-11 whitespace-normal'
                  disabled={
                    busy ||
                    !diff.length ||
                    !review.preview.ok ||
                    !review.proof ||
                    !result.changes
                  }
                  onClick={() => void request('apply')}
                >
                  {officeText('apply')}
                </Button>
              </DeveloperStages>
            </>
          )}
          {!preparing && previous && (
            <Button
              type='button'
              variant='outline'
              disabled={busy}
              onClick={() => {
                setResult(previous.result);
                setHistory(history.slice(0, -1));
              }}
            >
              {officeText('correct')}
            </Button>
          )}
        </>
      )}
      {!preparing && (result || busy) && (
        <Button
          type='button'
          variant='ghost'
          disabled={!!deferQuestion && busy}
          className='h-auto min-h-11 max-w-full whitespace-normal'
          onClick={
            deferQuestion
              ? () => void request('defer')
              : () => {
                  restoreRequest.current = true;
                  cancel();
                }
          }
        >
          {deferQuestion
            ? officeText('later')
            : translate('actions.cancel', { ns: APP_NS })}
        </Button>
      )}
    </div>
  );
}
