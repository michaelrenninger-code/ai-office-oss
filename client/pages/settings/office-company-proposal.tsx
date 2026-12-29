import { registeredAction } from '../../../server/providers/crm/office-action-registry.js';
import { OfficeInstructionReview } from './office-instruction-review.js';
import { OfficeModelReadinessPanel } from './office-model-readiness.js';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Textarea } from '#components/ui/textarea';
import { createUuid, useSubmission } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { z } from 'zod';
import type {
  manualProposalRequest,
  proposalPreview,
  reviewBlock,
  manualCharge,
} from '../../../server/providers/crm/office-manual-proposal.js';
import {
  useCrmAccessRevision,
  useCrmApi,
  useLiveSessionUserId,
} from '../../components/crm/api.js';
import { companyProposalText } from '../../locales/office-company-proposal.js';
import type { Version } from './office-draft.js';
import {
  companyRecovery,
  type CompanyRetry,
} from './office-company-recovery.js';
import { useTrialAccess } from './office-trial-access.js';
import { CompanyKnowledgeSources } from './office-company-proposal-knowledge.js';
import {
  hasReviewedKnowledge,
  revalidateCompanyKnowledge,
  type ReviewedCompanyProposal,
} from './office-company-proposal-review.js';

const base = 'systemSettings/officeFlows/manual';
const previewPath = base + '/preview';
const knowledgeRecheckMs = 5000;
type Preview = z.infer<typeof proposalPreview>;
type Props = { userId: string; companyId: string; assistant?: boolean };
function candidate(v: Version, assistant: boolean) {
  // The proposal is a direct text workflow. Its optional evidence is bound
  // separately by the server, never inherited from a PDF or agent flow.
  const d = v.definition,
    s = d.sourceSettings;
  const manual = d.kind === 'automation' && d.start === 'manual';
  const dialog = d.kind === 'chat' && d.start === 'dialog';
  return (
    !!registeredAction(v, assistant ? 16 : 9) &&
    (!s?.formulaFields?.length ||
      (assistant
        ? (manual || dialog) &&
          s.formulaFields.every(({ recordId }) => !!recordId)
        : manual)) &&
    (!assistant || s?.akChat) &&
    d.goals.length === 1 &&
    d.goals[0] === 'O1' &&
    d.instructions.trim() &&
    !d.steps &&
    !d.agent &&
    !d.agentStamp &&
    !d.recipe &&
    !d.ruleIds?.length &&
    !d.ruleStamp &&
    !d.documentSkill &&
    !d.knowledgeStamp &&
    s?.akView === '9' &&
    s.view === 'Auswahl' &&
    ['Kunde', 'Tabelle', 'Bericht'].includes(s.origin) &&
    !s.filter &&
    !s.except &&
    s.conditions.every((c) => c === 'Profil passt') &&
    !s.secondary &&
    s.depth === 1 &&
    !s.parts.length &&
    !s.fileSource &&
    s.readTables.includes('crm:crmCompanies') &&
    s.readTables.every((t) =>
      ['crm:crmCompanies', 'crm:crmContacts'].includes(t),
    )
  );
}
function command(
  v: Version,
  companyId: string,
  payload: string,
  city: boolean,
  assistant: boolean,
): z.infer<typeof manualProposalRequest>['request'] {
  const action = registeredAction(v, assistant ? 16 : 9);
  if (!action) throw Error();
  const { trigger, ...reference } = action;
  return {
    ...reference,
    start: trigger,
    context: { entity: 'companies', id: companyId },
    goals: ['O1'],
    fields: city ? ['name', 'city'] : ['name'],
    selection: { mode: 'marked', ids: [companyId] },
    payload,
    operationId: createUuid(),
  };
}
type Prepared = ReviewedCompanyProposal;
type Block = z.infer<typeof reviewBlock>;
type Notice =
  | Block['reason']
  | 'empty'
  | 'reconciled'
  | 'restoreFailed'
  | 'failure'
  | 'uncertain'
  | 'blocked'
  | 'knowledgeUnavailable'
  | 'cancelled'
  | 'replay';

export function CompanyProposal(props: Props) {
  const user = useLiveSessionUserId();
  return user === props.userId ? (
    <CompanyRequest
      key={JSON.stringify([user, props.companyId, props.assistant])}
      {...props}
    />
  ) : null;
}
export function CompanyRequest({
  userId,
  companyId,
  assistant = false,
}: Props) {
  const api = useCrmApi();
  const { i18n } = useTranslation();
  const officeText = companyProposalText(i18n.language);
  const scope = JSON.stringify([
    assistant ? 'office-company-chat' : 'office-company',
    userId,
    companyId,
  ]);
  const submission = useSubmission({ scope });
  const pointer = companyRecovery(scope);
  const [restoring, setRestoring] = useState<CompanyRetry>();
  const [flows, setFlows] = useState<Version[]>(),
    [chosen, setChosen] = useState(''),
    [payload, setPayload] = useState(''),
    [city, setCity] = useState(false);
  const [includeKnowledge, setIncludeKnowledge] = useState(false);
  const [prepared, setPrepared] = useState<Prepared>(),
    [notice, setNotice] = useState<Notice>(),
    [result, setResult] = useState<string>();
  const [knowledgeResult, setKnowledgeResult] = useState<{
    reviewed: Prepared;
    text: string;
  }>();
  const [checkingKnowledge, setCheckingKnowledge] = useState(false);
  const [opening, setOpening] = useState<ReturnType<typeof command>>();
  const [reviewCommand, setReviewCommand] =
    useState<Omit<Prepared, 'preview'>>();
  const [lookup, setLookup] = useState<Omit<Prepared, 'preview'>>();
  const [charge, setCharge] = useState<z.infer<typeof manualCharge> | null>();
  const [busy, setBusy] = useState<'waiting' | 'running'>();
  const pending = useRef<AbortController | null>(null);
  const flow = flows?.find((v) => v.flowId === chosen);
  const formulaCount =
    flow?.definition.sourceSettings?.formulaFields?.length ?? 0;
  const formulaProfileId = formulaCount
    ? flow?.definition.profileId
    : undefined;
  const formulaAccess = useCrmAccessRevision(
    Boolean(formulaProfileId),
    formulaProfileId,
  );
  const scopeBefore = useRef<{ profileId?: string; scope?: string }>({});
  const formulaScope = formulaAccess.stamp?.scope;

  const reset = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    setRestoring(undefined);
    setOpening(undefined);
    setReviewCommand(undefined);
    setLookup(undefined);
    setCharge(undefined);
    setFlows(undefined);
    setChosen('');
    setPayload('');
    setCity(false);
    setIncludeKnowledge(false);
    setCheckingKnowledge(false);
    setKnowledgeResult(undefined);
    setPrepared(undefined);
    setResult(undefined);
    setNotice(undefined);
    setBusy(undefined);
  }, []);
  useTrialAccess(flow?.definition.profileId ?? '', reset);
  useLayoutEffect(() => {
    const previous = scopeBefore.current;
    scopeBefore.current = { profileId: formulaProfileId, scope: formulaScope };
    if (
      formulaProfileId &&
      previous.profileId === formulaProfileId &&
      ((previous.scope && previous.scope !== formulaScope) ||
        formulaAccess.error)
    )
      reset();
  }, [formulaAccess.error, formulaProfileId, formulaScope, reset]);

  useLayoutEffect(() => () => pending.current?.abort(), []);
  const invalidateKnowledge = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    setBusy(undefined);
    setPrepared(undefined);
    setPayload('');
    setKnowledgeResult(undefined);
    setCheckingKnowledge(false);
    setNotice('knowledgeUnavailable');
  }, []);
  const displayedReview = prepared?.preview.knowledge
    ? prepared
    : knowledgeResult?.reviewed;
  useEffect(() => {
    if (!displayedReview) return;
    let active: AbortController | undefined;
    const recheck = () => {
      if (active || document.hidden) return;
      const controller = new AbortController();
      active = controller;
      setCheckingKnowledge(true);
      void revalidateCompanyKnowledge(
        api,
        previewPath,
        displayedReview,
        controller.signal,
      ).then((current) => {
        if (controller.signal.aborted) return;
        active = undefined;
        if (current) setCheckingKnowledge(false);
        else invalidateKnowledge();
      });
    };
    window.addEventListener('focus', recheck);
    const interval = window.setInterval(recheck, knowledgeRecheckMs);
    return () => {
      active?.abort();
      window.removeEventListener('focus', recheck);
      window.clearInterval(interval);
    };
  }, [api, displayedReview, invalidateKnowledge]);
  async function act(
    action: 'restore' | 'load' | 'preview' | 'cancel' | 'propose' | 'charge',
  ) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const signal = controller.signal;
    setBusy(action === 'propose' ? 'running' : 'waiting');
    if (action !== 'charge') setNotice(undefined);
    if (action !== 'charge') setReviewCommand(undefined);
    try {
      if (action === 'restore') {
        const saved = pointer.read();
        if (!submission.pending || !saved) {
          setNotice('restoreFailed');
          return;
        }
        if (saved.step === 'cancel') {
          const cancel = {
            action: 'cancel',
            operationId: saved.operationId,
            expectedRevision: saved.expectedRevision,
          };
          const response = await submission.run(
            cancel,
            (key, stop, input, recovering) => {
              if (!recovering) throw Error();
              return api<{ data: { receipt: { status: string } } }>(
                base,
                'POST',
                input,
                key,
                AbortSignal.any([signal, stop]),
              );
            },
          );
          if (signal.aborted) return;
          if (response?.data.receipt.status !== 'cancelled') throw Error();
          pointer.clear();
          setNotice('cancelled');
          return;
        }
        setRestoring(saved);
        action = 'load';
      }
      if (action === 'charge') {
        if (!lookup) return;
        setCharge(undefined);
        const response = await api<{
          data: z.infer<typeof manualCharge> | null;
        }>(base + '/charge', 'POST', lookup, undefined, signal);
        if (signal.aborted) return;
        const receipt = response.data;
        if (
          receipt?.status === 'settled' &&
          typeof receipt.charged === 'string' &&
          /^\d+$/.test(receipt.charged) &&
          notice === 'uncertain'
        ) {
          if (submission.pending) {
            submission.acknowledgeOutcome('committed');
            pointer.clear();
          }
          setNotice('reconciled');
        }
        setCharge(receipt);
        return;
      }
      if (action === 'load') {
        const response = await api<{ data: Version[] }>(
          'systemSettings/officeFlows',
          'GET',
          undefined,
          undefined,
          signal,
        );
        if (signal.aborted) return;
        const options = response.data.filter((v) => candidate(v, assistant));
        setFlows(options);
        if (!options.length) setNotice('empty');
        return;
      }
      if (action === 'preview' && flow && payload.trim()) {
        const initial =
          submission.pending && opening
            ? opening
            : command(flow, companyId, payload.trim(), city, assistant);
        const request =
          restoring && submission.pending
            ? { ...initial, operationId: restoring.operationId }
            : initial;
        if (restoring && submission.pending) {
          if (restoring.step === 'charge') {
            const { runId, expectedRevision, reviewId, includeKnowledge } =
              restoring;
            const original = {
              action: 'propose' as const,
              request,
              runId,
              expectedRevision,
              ...(includeKnowledge ? { includeKnowledge } : {}),
            };
            // The controller verifies the exact original digest before this
            // read. Never retry a paid action in order to retrieve its result.
            const receipt = await submission.run(
              { ...original, confirm: true, reviewId },
              async (_key, stop, _snapshot, recovering) => {
                if (!recovering) throw Error();
                const response = await api<{
                  data: z.infer<typeof manualCharge> | null;
                }>(
                  base + '/charge',
                  'POST',
                  original,
                  undefined,
                  AbortSignal.any([signal, stop]),
                );
                const value = response.data;
                if (
                  !value ||
                  value.status !== 'settled' ||
                  typeof value.charged !== 'string' ||
                  !/^\d+$/.test(value.charged)
                ) {
                  if (!signal.aborted) {
                    setRestoring(undefined);
                    setLookup(original);
                    setCharge(value);
                    setPayload('');
                    setNotice('uncertain');
                  }
                  throw new UnsettledCharge();
                }
                return value;
              },
            );
            if (!receipt || signal.aborted) return;
            pointer.clear();
            setRestoring(undefined);
            setPayload('');
            setLookup(original);
            setCharge(receipt);
            setNotice('reconciled');
            return;
          }
        }
        if (!restoring) setOpening(request);
        const started = await submission.run(
          { action: 'start', request },
          (key, stop, input) => {
            pointer.save({
              step: 'start',
              operationId: input.request.operationId,
            });
            return api<{
              data: { receipt: { runId: string; revision: number } };
            }>(base, 'POST', input, key, AbortSignal.any([signal, stop]));
          },
        );
        if (!started || signal.aborted) return;
        pointer.clear();
        setRestoring(undefined);
        setOpening(undefined);
        const { runId, revision } = started.data.receipt;
        const check = {
          action: 'propose' as const,
          request,
          runId,
          expectedRevision: revision,
          ...(!assistant && includeKnowledge
            ? { includeKnowledge: true as const }
            : {}),
        };
        if (!check.includeKnowledge) setReviewCommand(check);
        const { data } = await api<{ data: Preview | Block | null }>(
          previewPath,
          'POST',
          { ...check, explain: true },
          undefined,
          signal,
        );
        if (signal.aborted) return;
        if (!data || 'reason' in data) {
          setNotice(
            data?.reason ??
              (check.includeKnowledge ? 'knowledgeUnavailable' : 'blocked'),
          );
          return;
        }
        if ((data.formulaInputs?.length ?? 0) !== formulaCount) {
          setNotice('blocked');
          return;
        }
        if (
          check.includeKnowledge
            ? !hasReviewedKnowledge(check, data)
            : !!data.knowledge
        ) {
          setNotice('knowledgeUnavailable');
          return;
        }
        const reviewed = { ...check, preview: data };
        if (
          data.knowledge &&
          !(await revalidateCompanyKnowledge(
            api,
            previewPath,
            reviewed,
            signal,
          ))
        ) {
          if (!signal.aborted) invalidateKnowledge();
          return;
        }
        if (!signal.aborted) setPrepared(reviewed);
        return;
      }
      if (!prepared) return;
      const { preview, ...check } = prepared;
      if (action === 'cancel') {
        const response = await submission.run(
          {
            action: 'cancel',
            operationId: check.request.operationId,
            expectedRevision: check.expectedRevision,
          },
          (key, stop, input) => {
            pointer.save({
              step: 'cancel',
              operationId: input.operationId,
              expectedRevision: input.expectedRevision,
            });
            return api<{ data: { receipt: { status: string } } }>(
              base,
              'POST',
              input,
              key,
              AbortSignal.any([stop, signal]),
            );
          },
        );
        if (signal.aborted) return;
        pointer.clear();
        if (response?.data.receipt.status !== 'cancelled') throw Error();
        setNotice('cancelled');
        setPrepared(undefined);
        setPayload('');
        return;
      }
      if (action !== 'propose') return;
      if (
        preview.knowledge &&
        !(await revalidateCompanyKnowledge(api, previewPath, prepared, signal))
      ) {
        if (!signal.aborted) invalidateKnowledge();
        return;
      }
      if (signal.aborted) return;
      setLookup(check);
      const answer = await submission.run(
        { ...check, confirm: true, reviewId: preview.reviewId },
        (key, stop, input) => {
          pointer.save({
            step: 'charge',
            operationId: input.request.operationId,
            expectedRevision: input.expectedRevision,
            runId: input.runId,
            reviewId: input.reviewId,
            ...(input.includeKnowledge
              ? { includeKnowledge: input.includeKnowledge }
              : {}),
          });
          return api<{ data: { status: string; text?: string } }>(
            base + '/proposal',
            'POST',
            input,
            key,
            AbortSignal.any([signal, stop]),
          );
        },
      );
      if (signal.aborted) return;
      pointer.clear();
      const data = answer?.data;
      if (data?.status === 'ready' && data.text && preview.knowledge) {
        const current = await revalidateCompanyKnowledge(
          api,
          previewPath,
          prepared,
          signal,
        );
        if (signal.aborted) return;
        if (current)
          setKnowledgeResult({ reviewed: prepared, text: data.text });
        else {
          invalidateKnowledge();
          return;
        }
      } else if (data?.status === 'ready' && data.text) setResult(data.text);
      else
        setNotice(
          data?.status === 'blocked'
            ? 'blocked'
            : data?.status === 'replay'
              ? 'replay'
              : 'uncertain',
        );
      setPrepared(undefined);
      setPayload('');
    } catch (error) {
      if (!signal.aborted) {
        if (error instanceof UnsettledCharge) return;
        if (restoring || action === 'restore') {
          setNotice('restoreFailed');
          return;
        }
        if (action === 'charge') {
          setCharge(null);
          return;
        }
        if (action === 'preview' || action === 'cancel') {
          setNotice('failure');
          return;
        }
        setPrepared(undefined);
        setPayload('');
        setNotice(action === 'propose' ? 'uncertain' : 'failure');
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(undefined);
      }
    }
  }
  const recovery = !busy && submission.pending;
  // Keep the receipt lookup available while the server outcome is unknown.
  // Privacy invalidation still clears the entire panel unconditionally.
  const unresolved =
    !!lookup &&
    (busy === 'running' ||
      (notice === 'uncertain' && charge?.status !== 'settled'));
  const done =
    lookup ||
    result ||
    knowledgeResult ||
    notice === 'uncertain' ||
    notice === 'replay';
  return (
    <section className='space-y-3 rounded-lg border bg-card p-3'>
      <h3 className='font-semibold'>{officeText('title')}</h3>
      {assistant && (
        <p className='text-sm text-muted-foreground'>
          {officeText('chatBoundary')}
        </p>
      )}
      {recovery && !lookup && (
        <p role='status'>
          {officeText(
            restoring
              ? 'reenter'
              : opening || prepared
                ? 'retryHint'
                : 'priorPending',
          )}
        </p>
      )}
      {recovery && !lookup && !opening && !prepared && !flows && (
        <Button
          type='button'
          variant='outline'
          onClick={() => void act('restore')}
        >
          {officeText('recover')}
        </Button>
      )}
      {!flows && !busy && !recovery && (
        <Button
          type='button'
          variant='outline'
          onClick={() => void act('load')}
        >
          {officeText('load')}
        </Button>
      )}
      {!!flows?.length && !done && (
        <>
          <OfficeSelect
            label={officeText('choose')}
            options={flows.map((v) => ({
              id: v.flowId,
              name: [
                v.definition.profileName,
                v.definition.name,
                'V ' + v.revision,
              ].join(' · '),
            }))}
            placeholder={officeText('choose')}
            value={chosen}
            disabled={!!busy || !!prepared || (recovery && !restoring)}
            onChange={(next) => {
              setReviewCommand(undefined);
              setChosen(next);
              setNotice(undefined);
              setPayload('');
              setCity(false);
              setIncludeKnowledge(false);
            }}
          />
          {flow && !prepared && (
            <>
              <label className='flex items-center gap-2 text-sm'>
                <Checkbox
                  disabled={!!busy || (recovery && !restoring)}
                  checked={city}
                  onCheckedChange={(v) => {
                    setReviewCommand(undefined);
                    setCity(v === true);
                  }}
                />
                {officeText('city')}
              </label>
              {!assistant && !recovery && (
                <label className='flex items-center gap-2 text-sm'>
                  <Checkbox
                    disabled={!!busy}
                    checked={includeKnowledge}
                    onCheckedChange={(value) => {
                      setReviewCommand(undefined);
                      setNotice(undefined);
                      setIncludeKnowledge(value === true);
                    }}
                  />
                  {officeText('optInKnowledge')}
                </label>
              )}
              <label className='grid gap-1 text-sm'>
                {officeText('task')}
                <Textarea
                  disabled={!!busy || (recovery && !restoring)}
                  value={payload}
                  maxLength={16000}
                  onChange={(e) => {
                    setReviewCommand(undefined);
                    setPayload(e.target.value);
                  }}
                />
              </label>
              <Button
                type='button'
                disabled={
                  !!busy ||
                  !payload.trim() ||
                  Boolean(formulaProfileId && !formulaScope)
                }
                onClick={() => void act('preview')}
              >
                {officeText(
                  restoring?.step === 'charge'
                    ? 'checkCharge'
                    : recovery
                      ? 'retryOpen'
                      : 'prepare',
                )}
              </Button>
            </>
          )}
          {prepared && (
            <>
              <dl className='grid gap-2 rounded-md bg-muted p-3 text-sm'>
                {(
                  [
                    [
                      'record',
                      [prepared.preview.name, prepared.preview.city]
                        .filter(Boolean)
                        .join(' · '),
                    ],
                    ['instruction', prepared.preview.instruction],
                    ['task', prepared.request.payload],
                    [
                      'model',
                      prepared.preview.model + ' · ' + prepared.preview.tariff,
                    ],
                    [
                      'destination',
                      prepared.preview.provider +
                        ' · ' +
                        prepared.preview.region,
                    ],
                    ['ceiling', prepared.preview.ceiling],
                  ] as const
                ).map(([k, value]) => (
                  <div key={k}>
                    <dt className='font-medium'>{officeText(k)}</dt>
                    <dd className='whitespace-pre-wrap break-words'>{value}</dd>
                  </div>
                ))}
                {!!prepared.preview.formulaInputs?.length && (
                  <div>
                    <dt className='font-medium'>
                      {officeText('reviewedFormulas')}
                    </dt>
                    <dd>
                      <ul className='grid gap-1'>
                        {prepared.preview.formulaInputs.map((input) => (
                          <li key={input.reference} className='wrap-anywhere'>
                            <span>{input.name}</span>
                            {' · '}
                            <span className='tabular-nums'>
                              {input.numerator}/{input.denominator} {input.unit}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </dd>
                  </div>
                )}
              </dl>
              {prepared.preview.localReview &&
                prepared.preview.localReview.rules.length > 0 && (
                  <>
                    <p className='text-sm text-muted-foreground'>
                      {officeText(
                        prepared.preview.knowledge
                          ? 'localRulesWithKnowledge'
                          : 'localRules',
                      )}
                    </p>
                    <OfficeInstructionReview
                      result={prepared.preview.localReview}
                      selection={{
                        companyId,
                        profileId: prepared.request.profileId,
                        flowId: prepared.request.flowId,
                        revision: prepared.request.revision,
                        sequence: prepared.request.sequence,
                        runId: prepared.runId,
                        runRevision: prepared.expectedRevision,
                      }}
                    />
                  </>
                )}
              {prepared.preview.knowledge && !checkingKnowledge && (
                <>
                  <p>{officeText('citationLimit')}</p>
                  <CompanyKnowledgeSources
                    knowledge={prepared.preview.knowledge}
                    t={officeText}
                  />
                </>
              )}
              <div className='flex flex-wrap gap-2'>
                <Button
                  type='button'
                  disabled={!!busy || recovery || checkingKnowledge}
                  onClick={() => void act('propose')}
                >
                  {officeText(
                    prepared.preview.knowledge ? 'knowledgeConfirm' : 'ask',
                  )}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  disabled={!!busy}
                  onClick={() => void act('cancel')}
                >
                  {officeText(recovery ? 'retryCancel' : 'cancel')}
                </Button>
              </div>
            </>
          )}
          <p className='text-sm text-muted-foreground'>{officeText('hint')}</p>
        </>
      )}
      {busy && <p role='status'>{officeText(busy)}</p>}
      {reviewCommand && !busy && !recovery && !done && (
        <OfficeModelReadinessPanel userId={userId} command={reviewCommand} />
      )}
      {notice && !(notice === 'failure' && recovery) && (
        <p role='status'>{officeText(notice)}</p>
      )}
      {checkingKnowledge && (
        <p role='status'>{officeText('checkingKnowledge')}</p>
      )}
      {(result || (knowledgeResult && !checkingKnowledge)) && (
        <div role='status'>
          <h4 className='font-medium'>
            {officeText(knowledgeResult ? 'checkedFacts' : 'result')}
          </h4>
          <p className='whitespace-pre-wrap break-words'>
            {result ?? knowledgeResult?.text}
          </p>
        </div>
      )}
      {lookup && !prepared && (
        <>
          <Button
            type='button'
            variant='outline'
            disabled={!!busy}
            onClick={() => void act('charge')}
          >
            {officeText('checkCharge')}
          </Button>
          {charge === null && <p role='status'>{officeText('noReceipt')}</p>}
          {charge && (
            <p role='status'>
              {charge.status === 'settled'
                ? officeText('charged')
                : officeText('held')}{' '}
              · {charge.charged ?? charge.maximum} · {charge.priceVersion}
            </p>
          )}
        </>
      )}
      {(flows || busy || notice) && (
        <Button
          type='button'
          variant='ghost'
          disabled={unresolved || !!busy || recovery}
          onClick={reset}
        >
          {officeText('close')}
        </Button>
      )}
    </section>
  );
}

class UnsettledCharge extends Error {}
