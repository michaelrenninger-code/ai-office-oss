import { useSubmission } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { format, parseISO } from 'date-fns';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { AcquisitionLink } from '#components/crm/acquisition-link';
import {
  errorCode,
  useCrmApi,
  useLiveSessionUserId,
} from '#components/crm/api';
import { dayPickerLocale } from '#components/crm/date-locale';
import { DatePicker } from '#components/date-picker';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { Button } from '#components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#components/ui/card';
import { Field, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import type {
  CampaignRequest,
  CampaignResponse,
} from '../../../server/providers/crm/office-campaign.js';
import { campaignText } from '../../locales/office-campaign.js';
import { CampaignResults } from './office-return-campaign-report.js';

type List = Extract<CampaignResponse, { type: 'list' }>;
type Contacts = Extract<CampaignResponse, { type: 'contacts' }>;
type Originals = Extract<CampaignResponse, { type: 'originals' }>;
type Campaign = Extract<CampaignResponse, { type: 'campaign' }>;
type Decision = Extract<CampaignResponse, { type: 'target' }>;
type Action = Extract<CampaignRequest, { type: 'target' }>['action'];
type Feedback = Extract<Action, { type: 'feedback' }>['response'];
type Choice = Contacts['contacts'][number] & {
  original: Originals['originals'][number];
};

const contactFeedback = [
  'personalReply',
  'optOut',
  'away',
  'employerChange',
  'ambiguous',
  'interest',
  'inquiry',
] as const;
const providerFeedback = [
  'temporaryFailure',
  'permanentFailure',
  'delivered',
] as const;
type FeedbackKind = Feedback['kind'];

function Pages({
  page,
  more,
  busy,
  change,
  t,
}: {
  page: number;
  more: boolean;
  busy: boolean;
  change: (page: number) => void;
  t: (key: string) => string;
}) {
  if (page === 1 && !more) return null;
  return (
    <div className='flex flex-wrap gap-2'>
      <Button
        type='button'
        variant='outline'
        disabled={busy || page === 1}
        onClick={() => change(page - 1)}
      >
        {t('previous')}
      </Button>
      <Button
        type='button'
        variant='outline'
        disabled={busy || !more}
        onClick={() => change(page + 1)}
      >
        {t('next')}
      </Button>
    </div>
  );
}

export function OfficeCampaignPanel({
  userId,
  projectId,
  profileId,
}: {
  userId: string;
  projectId?: string;
  profileId?: string;
}) {
  const { i18n } = useTranslation('crm');
  const t = campaignText(i18n.language);
  const api = useCrmApi();
  const held = useRef(false);
  const fields = useId();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [search, setSearch] = useState('');
  const [contacts, setContacts] = useState<Contacts>();
  const [contactPage, setContactPage] = useState(1);
  const [contactId, setContactId] = useState('');
  const [originals, setOriginals] = useState<Originals>();
  const [originalPage, setOriginalPage] = useState(1);
  const [originalId, setOriginalId] = useState('');
  const [choices, setChoices] = useState<Choice[]>([]);
  const [list, setList] = useState<List>();
  const [listPage, setListPage] = useState(1);
  const [campaign, setCampaign] = useState<Campaign>();
  const [targetId, setTargetId] = useState('');
  const [review, setReview] = useState<Decision>();
  const [proofId, setProofId] = useState('');
  const [kind, setKind] = useState<FeedbackKind>('personalReply');
  const [returnOn, setReturnOn] = useState('');
  const [stopping, setStopping] = useState(false);
  const [reportRevision, setReportRevision] = useState(0);
  const scope =
    userId + ':office-campaign' + (projectId ? ':' + projectId : '');
  const saveSubmission = useSubmission({ scope: scope + ':selection' });
  const campaignScope = scope + ':' + (campaign?.campaign.id ?? '');
  const stopSubmission = useSubmission({ scope: campaignScope + ':stop' });
  const handoffSubmission = useSubmission({
    scope: campaignScope + ':' + targetId + ':handoff',
  });
  const feedbackSubmission = useSubmission({
    scope: campaignScope + ':' + targetId + ':feedback',
  });

  const request = async (command: CampaignRequest, signal?: AbortSignal) =>
    (
      await api<{ data: CampaignResponse }>(
        'officeCampaigns/workspace',
        'POST',
        projectId ? { ...command, projectId, profileId } : command,
        undefined,
        signal,
      )
    ).data;
  const locked =
    busy ||
    saveSubmission.submitting ||
    stopSubmission.submitting ||
    handoffSubmission.submitting ||
    feedbackSubmission.submitting;
  const date = (value: string | number) =>
    new Date(value).toLocaleString(i18n.language);
  const contact = contacts?.contacts.find(({ id }) => id === contactId);
  const original = originals?.originals.find(({ id }) => id === originalId);
  const proof = review?.evidence.find(({ id }) => id === proofId);
  const relationshipChanged = review?.outcome.reason === 'relationshipChanged';
  const feedbackKinds = relationshipChanged
    ? proof?.fromContact
      ? (['optOut', 'permanentFailure'] as const)
      : (['permanentFailure'] as const)
    : proof && !proof.exact
      ? (['ambiguous'] as const)
      : proof?.fromContact
        ? [...contactFeedback, ...providerFeedback]
        : providerFeedback;
  const showProof = (item: Decision['evidence'][number]) =>
    item.exact || (!relationshipChanged && item.fromContact);

  async function perform(work: () => Promise<void>) {
    if (held.current) return;
    held.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (failure) {
      const { code } = errorCode(failure);
      const denied =
        code === 'forbidden' ||
        code === 'unauthorized' ||
        code === 'sessionExpired';
      if (code === 'conflict' || denied || code === 'notFound') {
        setReview(undefined);
        if (denied) {
          setContacts(undefined);
          setOriginals(undefined);
          setChoices([]);
          setContactId('');
          setOriginalId('');
          setList(undefined);
          setCampaign(undefined);
          setTargetId('');
          setProofId('');
        }
        setError(code === 'conflict' ? 'conflict' : 'forbidden');
      } else setError('error');
    } finally {
      held.current = false;
      setBusy(false);
    }
  }

  function showCampaign(data: Campaign) {
    setCampaign(data);
    setTargetId(data.targets.length === 1 ? data.targets[0].id : '');
    setReview(undefined);
    setProofId('');
    setStopping(false);
  }

  function loadList(page: number) {
    void perform(async () => {
      const data = await request({ type: 'list', page });
      if (data.type !== 'list') return;
      setList(data);
      setListPage(page);
    });
  }

  function findContacts(page: number) {
    void perform(async () => {
      const data = await request({ type: 'contacts', search, page });
      if (data.type !== 'contacts') return;
      setContacts(data);
      setContactPage(page);
      setContactId('');
      setOriginals(undefined);
      setOriginalId('');
    });
  }

  function findOriginals(page: number) {
    if (!contact) return;
    void perform(async () => {
      const data = await request({
        type: 'originals',
        contactId: contact.id,
        page,
      });
      if (data.type !== 'originals') return;
      setOriginals(data);
      setOriginalPage(page);
      setOriginalId('');
    });
  }

  function save() {
    void perform(async () => {
      const data = await saveSubmission.run(
        {
          title,
          targets: choices.map((choice) => ({
            contactId: choice.id,
            originalId: choice.original.id,
          })),
        },
        (key, signal, input) =>
          request({ type: 'save', id: key.slice(-36), ...input }, signal),
      );
      if (data?.type !== 'campaign') return;
      showCampaign(data);
      setTitle('');
      setChoices([]);
      setNotice('saved');
      // Keep the new campaign in the picker even before the next list refresh.
      setList((current) => ({
        type: 'list',
        more: current?.more ?? false,
        campaigns: [
          data.campaign,
          ...(current?.campaigns.filter(({ id }) => id !== data.campaign.id) ??
            []),
        ],
      }));
    });
  }

  function open(id: string) {
    if (!id) {
      setCampaign(undefined);
      setReview(undefined);
      setProofId('');
      return;
    }
    void perform(async () => {
      const data = await request({ type: 'read', id });
      if (data.type === 'campaign') showCampaign(data);
    });
  }

  const refreshDue = useEffectEvent(() => {
    if (!campaign || held.current || locked || stopping || proofId) return;
    void perform(async () => {
      const fresh = await request({ type: 'read', id: campaign.campaign.id });
      if (fresh.type !== 'campaign') return;
      setCampaign(fresh);
      if (!fresh.targets.some((row) => row.id === targetId)) setTargetId('');
      setReview(undefined);
    });
  });
  const nextDue = Math.min(
    ...(campaign?.targets.map((item) =>
      item.followUp?.due ? Date.parse(item.followUp.due) : Infinity,
    ) ?? []),
  );
  useEffect(() => {
    if (!Number.isFinite(nextDue) || locked || proofId || stopping || error)
      return;
    // Keep an open editor undisturbed. Recheck elapsed timers after sleep,
    // and cap long waits below the signed 32-bit browser timer limit.
    let timer: number;
    function schedule() {
      const remaining = nextDue - Date.now();
      timer = window.setTimeout(
        () => {
          if (Date.now() < nextDue) schedule();
          else refreshDue();
        },
        Math.max(500, Math.min(remaining, 86400000)),
      );
    }
    schedule();
    return () => window.clearTimeout(timer);
  }, [nextDue, locked, proofId, stopping, error]);
  function decide(action: Action, contactId = targetId) {
    if (!campaign || !contactId) return;
    const command: CampaignRequest = {
      type: 'target',
      id: campaign.campaign.id,
      contactId,
      action,
    };
    void perform(async () => {
      const data =
        action.type === 'preview' || action.type === 'receipt'
          ? await request(command)
          : await (
              action.type === 'handoff' ? handoffSubmission : feedbackSubmission
            ).run(command, (_key, signal, input) => request(input, signal));
      if (data?.type !== 'target') return;
      if (data.outcome.state === 'recorded') {
        setReview(undefined);
        setProofId('');
        setNotice('recorded');
        setReportRevision((revision) => revision + 1);
        setCampaign({
          ...campaign,
          targets: campaign.targets.map(({ followUp: _, ...target }) => target),
        });
        const refreshed = await request({
          type: 'read',
          id: campaign.campaign.id,
        });
        if (refreshed.type === 'campaign') {
          setCampaign(refreshed);
          if (!refreshed.targets.some((item) => item.id === contactId))
            setTargetId('');
        }
      } else {
        setReview(data);
        setProofId(data.original?.id ?? '');
        if (action.type !== 'receipt') {
          setCampaign({
            ...campaign,
            targets: campaign.targets.map((item) =>
              item.id === contactId
                ? { ...item, followUp: data.followUp }
                : item,
            ),
          });
        }
      }
    });
  }

  function stop() {
    if (!campaign) return;
    void perform(async () => {
      const data = await stopSubmission.run(
        {
          type: 'stop',
          id: campaign.campaign.id,
          confirmed: true,
        } satisfies CampaignRequest,
        (_key, signal, input) => request(input, signal),
      );
      if (data?.type === 'campaign') {
        showCampaign(data);
        setNotice('campaignStopped');
      }
    });
  }

  const decision = review?.outcome;
  const actions =
    campaign?.targets
      .filter(
        (item) =>
          item.followUp &&
          !['held', 'completed'].includes(item.followUp.action),
      )
      .slice(0, 3) ?? [];
  const linkedReply = review?.evidence.find(
    (item) => item.id === review.followUp?.messageId,
  );
  const reportPath =
    projectId && campaign
      ? 'officeCampaigns/outcomes?' +
        new URLSearchParams({
          campaignId: campaign.campaign.id,
          projectId,
          ...(profileId ? { profileId } : {}),
        }).toString()
      : undefined;
  return (
    <div className='grid min-w-0 gap-4'>
      {error && (
        <p role='alert' className='text-destructive'>
          {t(error)}
        </p>
      )}
      {(notice || locked) && <p role='status'>{t(locked ? 'busy' : notice)}</p>}
      <Card>
        <CardHeader>
          <CardTitle>{t('newSelection')}</CardTitle>
        </CardHeader>
        <CardContent className='grid min-w-0 gap-3'>
          <Field>
            <FieldLabel htmlFor={fields + '-title'}>{t('name')}</FieldLabel>
            <Input
              id={fields + '-title'}
              maxLength={120}
              value={title}
              disabled={locked}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          <form
            className='flex flex-wrap items-end gap-2'
            onSubmit={(event) => {
              event.preventDefault();
              findContacts(1);
            }}
          >
            <Field className='min-w-0 flex-1'>
              <FieldLabel htmlFor={fields + '-search'}>
                {t('findContact')}
              </FieldLabel>
              <Input
                id={fields + '-search'}
                value={search}
                maxLength={120}
                disabled={locked}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setContacts(undefined);
                  setContactId('');
                  setOriginals(undefined);
                  setOriginalId('');
                }}
              />
            </Field>
            <Button type='submit' variant='outline' disabled={locked}>
              {t('search')}
            </Button>
          </form>
          {contacts && (
            <>
              <OfficeSelect
                label={t('contact')}
                options={contacts.contacts.map((item) => ({
                  id: item.id,
                  name: item.name + ' · ' + item.company,
                }))}
                placeholder={t('choose')}

                id={fields + '-contact'}
                disabled={locked}
                value={contactId}
                onChange={(next) => {
                  setContactId(next);
                  setOriginals(undefined);
                  setOriginalId('');
                }}
              />
              {!contacts.contacts.length && <p>{t('none')}</p>}
              <Pages
                page={contactPage}
                busy={locked}
                more={contacts.more}
                change={findContacts}
                t={t}
              />
            </>
          )}
          {contact && (
            <div>
              <Button
                type='button'
                variant='outline'
                disabled={locked}
                onClick={() => findOriginals(1)}
              >
                {t('findOriginal')}
              </Button>
            </div>
          )}
          {originals && (
            <>
              <OfficeSelect
                label={t('original')}
                options={originals.originals.map((item) => ({
                  id: item.id,
                  name: [
                    item.subject || t('noSubject'),
                    date(item.sentAt),
                    item.mailbox,
                  ].join(' · '),
                }))}
                placeholder={t('choose')}

                id={fields + '-original'}
                disabled={locked}
                value={originalId}
                onChange={(next) => setOriginalId(next)}
              />
              {!originals.originals.length && <p>{t('none')}</p>}
              <Pages
                page={originalPage}
                busy={locked}
                more={originals.more}
                change={findOriginals}
                t={t}
              />
            </>
          )}
          <div>
            <Button
              type='button'
              variant='outline'
              disabled={
                locked ||
                !contact ||
                !original ||
                choices.length >= 50 ||
                choices.some((item) => item.id === contactId)
              }
              onClick={() => {
                if (contact && original)
                  setChoices([...choices, { ...contact, original }]);
              }}
            >
              {t('add')}
            </Button>
          </div>
          {!!choices.length && (
            <ul className='grid gap-2'>
              {choices.map((item) => (
                <li
                  key={item.id}
                  className='flex flex-wrap items-center justify-between gap-2'
                >
                  <span className='min-w-0 break-words'>
                    {item.name} · {item.company} ·{' '}
                    {item.original.subject || t('noSubject')}
                  </span>
                  <Button
                    type='button'
                    variant='ghost'
                    disabled={locked}
                    onClick={() =>
                      setChoices(choices.filter(({ id }) => id !== item.id))
                    }
                  >
                    {t('remove')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <p className='text-sm text-muted-foreground'>{t('policy')}</p>
          <div>
            <Button
              type='button'
              disabled={locked || !title.trim() || !choices.length}
              onClick={save}
            >
              {t('save')}
            </Button>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('existing')}</CardTitle>
        </CardHeader>
        <CardContent className='grid min-w-0 gap-3'>
          <div>
            <Button
              type='button'
              variant='outline'
              disabled={locked}
              onClick={() => loadList(1)}
            >
              {t('load')}
            </Button>
          </div>
          {list && (
            <>
              <OfficeSelect
                options={list.campaigns
                  .map((item) => ({ id: item.id, name: item.title }))
                  .concat(
                    campaign &&
                      !list.campaigns.some(
                        ({ id }) => id === campaign.campaign.id,
                      )
                      ? [
                          {
                            id: campaign.campaign.id,
                            name: campaign.campaign.title,
                          },
                        ]
                      : [],
                  )}
                placeholder={t('choose')}

                hideLabel
                label={t('existing')}
                disabled={locked}
                value={campaign?.campaign.id ?? ''}
                onChange={(next) => open(next)}
              />
              {!list.campaigns.length && <p>{t('emptyCampaigns')}</p>}
              <Pages
                page={listPage}
                busy={locked}
                more={list.more}
                change={loadList}
                t={t}
              />
            </>
          )}
          {campaign && (
            <>
              <p className='text-sm text-muted-foreground break-all'>
                {t('campaignId')} · {campaign.campaign.id}
              </p>
              {campaign.campaign.stopped ? (
                <p>{t('campaignStopped')}</p>
              ) : (
                <div className='flex flex-wrap gap-2'>
                  {stopping ? (
                    <>
                      <Button
                        type='button'
                        variant='outline'
                        disabled={locked}
                        onClick={stop}
                      >
                        {t('stopConfirm')}
                      </Button>
                      <Button
                        type='button'
                        variant='ghost'
                        disabled={locked}
                        onClick={() => setStopping(false)}
                      >
                        {t('cancel')}
                      </Button>
                    </>
                  ) : (
                    <Button
                      type='button'
                      variant='outline'
                      disabled={locked}
                      onClick={() => setStopping(true)}
                    >
                      {t('stop')}
                    </Button>
                  )}
                </div>
              )}
              {!campaign.campaign.stopped && (
                <section className='grid min-w-0 gap-2'>
                  <header className='flex flex-wrap items-center justify-between gap-2'>
                    <h3 className='font-medium'>{t('priorities')}</h3>
                    <Button
                      type='button'
                      variant='ghost'
                      disabled={locked}
                      onClick={() => open(campaign.campaign.id)}
                    >
                      {t('refreshQueue')}
                    </Button>
                  </header>
                  {actions.map(
                    (item) =>
                      item.followUp && (
                        <div
                          key={item.id}
                          className='flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2'
                        >
                          <div className='grid min-w-0 gap-1 break-words'>
                            <strong className='text-sm'>
                              {item.company} · {item.name}
                            </strong>
                            {item.followUp.due && (
                              <time
                                className='text-sm text-muted-foreground'
                                dateTime={item.followUp.due}
                              >
                                {date(item.followUp.due)}
                              </time>
                            )}
                          </div>
                          <Button
                            type='button'
                            variant='outline'
                            disabled={locked}
                            onClick={() => {
                              setReview(undefined);
                              setProofId('');
                              setTargetId(item.id);
                              decide({ type: 'preview' }, item.id);
                            }}
                          >
                            {t(item.followUp.action)}
                          </Button>
                        </div>
                      ),
                  )}
                </section>
              )}
              <OfficeSelect
                label={t('contact')}
                options={campaign.targets.map((item) => ({
                  id: item.id,
                  name: [
                    item.name,
                    item.company,
                    item.followUp ? t(item.followUp.action) : '',
                    date(item.sentAt),
                    item.subject,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                }))}
                placeholder={t('choose')}

                id={fields + '-target'}
                disabled={locked}
                value={targetId}
                onChange={(next) => {
                  setTargetId(next);
                  setReview(undefined);
                  setProofId('');
                }}
              />
              {!campaign.targets.length && <p>{t('none')}</p>}
              <div className='flex flex-wrap gap-2'>
                <Button
                  type='button'
                  variant='outline'
                  disabled={locked || !targetId}
                  onClick={() => decide({ type: 'preview' })}
                >
                  {t(campaign.campaign.stopped ? 'reviewFeedback' : 'review')}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  disabled={locked || !targetId}
                  onClick={() => decide({ type: 'receipt' })}
                >
                  {t('readReceipt')}
                </Button>
                {decision?.approval && (
                  <Button
                    type='button'
                    disabled={locked}
                    onClick={() => {
                      if (decision.approval)
                        decide({
                          type: 'handoff',
                          approval: decision.approval,
                          confirmed: true,
                        });
                    }}
                  >
                    {t('confirm')}
                  </Button>
                )}
              </div>
              {decision && (
                <p role='status' className='min-w-0 break-words'>
                  {t(
                    decision.reason ??
                      (decision.state === 'prepared'
                        ? 'receipt'
                        : decision.state),
                  )}
                  {decision.until && <> · {date(decision.until)}</>}
                  {decision.receiptAt && <> · {date(decision.receiptAt)}</>}
                  {decision.receipt && (
                    <>
                      {' '}
                      · <span className='break-all'>{decision.receipt}</span>
                    </>
                  )}
                </p>
              )}
              {review?.evidence.some(
                (item) => item.exact || item.fromContact,
              ) && (
                <>
                  {linkedReply && (
                    <p className='min-w-0 break-words text-sm'>
                      <strong>{t('linkedReply')}</strong> ·{' '}
                      {linkedReply.subject || t('noSubject')} ·{' '}
                      {date(linkedReply.at)}
                    </p>
                  )}
                  <p className='text-sm text-muted-foreground'>
                    <AcquisitionLink className='underline' to='/mail'>
                      {t('markInMail')}
                    </AcquisitionLink>
                  </p>
                  <OfficeSelect
                    label={t('proof')}
                    options={review.evidence
                      .filter(({ exact, fromContact }) => exact || fromContact)
                      .map((item) => ({
                        id: item.id,
                        name: [
                          item.subject || t('noSubject'),
                          date(item.at),
                          item.kind ? t(item.kind) : '',
                        ]
                          .filter(Boolean)
                          .join(' · '),
                      }))}
                    placeholder={t('choose')}

                    id={fields + '-proof'}
                    disabled={locked}
                    value={proofId}
                    onChange={(next) => {
                      const item = review.evidence.find(
                        ({ id }) => id === next,
                      );
                      setProofId(next);
                      setReturnOn('');
                      setKind(
                        relationshipChanged
                          ? item?.fromContact
                            ? 'optOut'
                            : 'permanentFailure'
                          : item && !item.exact
                            ? 'ambiguous'
                            : item?.fromContact
                              ? 'personalReply'
                              : 'temporaryFailure',
                      );
                    }}
                  />
                </>
              )}
              {proof && showProof(proof) && (
                <>
                  {proof.exact &&
                    proof.fromContact &&
                    !relationshipChanged &&
                    (review?.original?.id === proof.id ? (
                      <section className='grid min-w-0 gap-2 rounded-lg bg-muted/50 p-3'>
                        <strong className='text-sm'>
                          {proof.subject || t('noSubject')}
                        </strong>
                        <p className='max-h-60 overflow-auto whitespace-pre-wrap break-words text-sm'>
                          {review.original.text}
                        </p>
                        {review.original.truncated && (
                          <p className='text-sm text-muted-foreground'>
                            {t('truncated')}
                          </p>
                        )}
                      </section>
                    ) : (
                      <Button
                        variant='outline'
                        type='button'
                        disabled={locked}
                        onClick={() =>
                          decide({ type: 'preview', messageId: proof.id })
                        }
                      >
                        {t('readOriginal')}
                      </Button>
                    ))}
                  <OfficeSelect
                    label={t('classify')}
                    clearable={false}
                    options={feedbackKinds.map((id) => ({ id, name: t(id) }))}
                    placeholder={''}

                    id={fields + '-kind'}
                    disabled={locked}
                    value={kind}
                    onChange={(next) => {
                      const value = feedbackKinds.find((item) => item === next);
                      if (value) setKind(value);
                    }}
                  />
                  {kind === 'away' && (
                    <Field>
                      <FieldLabel htmlFor={fields + '-return'}>
                        {t('returnOn')}
                      </FieldLabel>
                      <DatePicker
                        id={fields + '-return'}
                        placeholder={t('choose')}
                        locale={dayPickerLocale(i18n.language)}
                        disabled={locked}
                        value={returnOn ? parseISO(returnOn) : undefined}
                        onChange={(picked) =>
                          setReturnOn(
                            picked ? format(picked, 'yyyy-MM-dd') : '',
                          )
                        }
                      />
                    </Field>
                  )}
                  <div>
                    <Button
                      type='button'
                      variant='outline'
                      disabled={locked || (kind === 'away' && !returnOn)}
                      onClick={() =>
                        decide({
                          type: 'feedback',
                          messageId: proof.id,
                          revision:
                            review?.original?.id === proof.id
                              ? review.original.revision
                              : undefined,
                          confirmed: true,
                          response:
                            kind === 'away' ? { kind, returnOn } : { kind },
                        })
                      }
                    >
                      {t('feedbackConfirm')}
                    </Button>
                  </div>
                </>
              )}
              {reportPath && (
                <CampaignResults path={reportPath} revision={reportRevision} />
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function OfficeCampaign() {
  const { i18n } = useTranslation('crm');
  const t = campaignText(i18n.language);
  const userId = useLiveSessionUserId();
  return (
    <PageContainer>
      <PageHeader title={t('title')} description={t('boundary')} />
      {userId && <OfficeCampaignPanel key={userId} userId={userId} />}
    </PageContainer>
  );
}
