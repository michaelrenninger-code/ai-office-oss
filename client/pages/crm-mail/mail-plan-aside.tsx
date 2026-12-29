import { Workplace } from '../settings/office-workplace.js';
import { MailSupport } from './mail-support-dialog.js';
import { ApiClientError, useSubmission } from '@nocobase/app-client';
import {
  useAuthorizationRevision,
  useCan,
} from '@nocobase/app-plugin-authorization/client';
import type { MailMessageAsideProps } from '@nocobase/app-plugin-mail/client';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Forward, Reply, ShieldAlert } from 'lucide-react';
import { z } from 'zod';
import type { MailPlanPreview } from '../../../server/routes/schemas/plans.js';
import {
  useMetadata,
  useCrmApi,
  useCrmText,
} from '../../components/crm/api.js';
import { useMailboxSessionKey } from '../../components/crm/mail-session-client.js';
import { PlanCard } from '../../components/crm/plan-card.js';
import { useMailSetup } from '../../components/crm/mail.js';
import type { PlanView } from '../../components/crm/plans.js';
import { Button } from '../../components/ui/button.js';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog.js';
import { Input } from '../../components/ui/input.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select.js';
import { Textarea } from '../../components/ui/textarea.js';
import { mailPlanLabel } from '../../locales/crm/mail-plan.js';

const mailAccess = {
  resource: { type: 'page', id: 'mail.workspace' },
  action: 'access',
} as const;
type Kind = 'reply' | 'forward';
type Preview = z.infer<typeof MailPlanPreview>;
type SendingIdentity = Preview['identities'][number];
type Message = MailMessageAsideProps['message'];

export function MailPlanAside({ message }: MailMessageAsideProps) {
  const session = useMailboxSessionKey();
  const revision = useAuthorizationRevision();
  const { can, isPending, error } = useCan(mailAccess);
  const setup = useMailSetup();
  const account = setup.accounts.find(
    (entry) => entry.id === message.accountId,
  );
  if (
    !session ||
    !can ||
    isPending ||
    error ||
    !setup.can ||
    setup.loading ||
    !account ||
    account.status !== 'active' ||
    message.draft ||
    message.scheduledSend ||
    (message.contentStatus && message.contentStatus !== 'complete')
  )
    return null;
  return (
    <MailPlanEntry
      key={JSON.stringify([
        session,
        revision,
        setup.readScope,
        account.address,
        account.provider.type,
        account.provider.name,
        message.accountId,
        message.id,
        message.updatedAt,
      ])}
      session={session}
      message={message}
    />
  );
}

function MailPlanEntry({
  message,
  session,
}: {
  message: Message;
  session: string;
}) {
  const { data: meta } = useMetadata();
  const api = useCrmApi();
  const { language } = useCrmText();
  const [kind, setKind] = useState<Kind>();
  const [visible, setVisible] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<Preview>();
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController>(undefined);
  useLayoutEffect(() => () => request.current?.abort(), []);
  const { accountId, id: messageId, updatedAt } = message;

  async function open(kind: Kind) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPreview(undefined);
    setFailed(false);
    setKind(kind);
    setVisible(true);
    try {
      const { data } = await api<{ data: Preview }>(
        'plans/mailDraftPreview',
        'POST',
        { kind, accountId, messageId, updatedAt },
        undefined,
        controller.signal,
      );
      if (!controller.signal.aborted) setPreview(data);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    }
  }

  return (
    <>
      <div className='flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2'>
        {meta?.settingsAccess && (
          <div
            role='group'
            aria-label={mailPlanLabel(language, 'sourceActions')}
            className='min-w-0 max-w-full empty:hidden'
          >
            <Workplace
              place='mail'
              anchor={{ mail: { accountId, messageId } }}
            />
          </div>
        )}
        <div
          role='group'
          aria-label={mailPlanLabel(language, 'draftActions')}
          className='flex min-w-0 max-w-full flex-wrap gap-1'
        >
          {(['reply', 'forward'] as const).map((kind) => (
            <Button
              key={kind}
              type='button'
              size='sm'
              variant='ghost'
              className='h-auto min-h-11 max-w-full gap-2 whitespace-normal text-start md:min-h-8'
              onClick={(event) => {
                trigger.current = event.currentTarget;
                void open(kind);
              }}
            >
              {kind === 'reply' ? (
                <Reply aria-hidden='true' />
              ) : (
                <Forward aria-hidden='true' />
              )}
              <span className='min-w-0 wrap-anywhere'>
                {mailPlanLabel(language, kind)}
              </span>
            </Button>
          ))}
        </div>
        <MailSupport account={accountId} session={session} />
      </div>
      {kind && (
        <MailPlanDialog
          key={kind}
          kind={kind}
          open={visible}
          retry={() => void open(kind)}
          close={() => {
            request.current?.abort();
            setVisible(false);
            const previous = trigger.current;
            requestAnimationFrame(() => {
              if (previous?.isConnected)
                previous.focus({ preventScroll: true });
            });
          }}
          scope={JSON.stringify([
            'crm.mailDraftPlan',
            session,
            accountId,
            messageId,
            kind,
          ])}
          accountId={accountId}
          messageId={messageId}
          original={message.subject}
          preview={preview}
          failed={failed}
        />
      )}
    </>
  );
}

function MailPlanDialog({
  kind,
  open,
  retry,
  close,
  scope,
  accountId,
  messageId,
  original,
  preview,
  failed,
}: {
  kind: Kind;
  open: boolean;
  retry: () => void;
  close: () => void;
  scope: string;
  accountId: string;
  messageId: string;
  original: string;
  preview?: Preview;
  failed: boolean;
}) {
  const api = useCrmApi();
  const { text, language } = useCrmText();
  const copy = (key: Parameters<typeof mailPlanLabel>[1]) =>
    mailPlanLabel(language, key);
  const submission = useSubmission({ scope });
  const formId = useId();
  const sourceId = useId();
  const active = useRef<AbortController>(undefined);
  useLayoutEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    active.current = controller;
    return () => controller.abort();
  }, [open]);
  const [defaultAlias, setDefaultAlias] = useState<SendingIdentity | null>();
  const [alias, setAlias] = useState<SendingIdentity | null>();
  if (preview && defaultAlias === undefined)
    setDefaultAlias(
      preview.identities.length === 1 ? preview.identities[0] : null,
    );
  const preferred = alias === undefined ? defaultAlias : alias;
  const identity = preview?.identities.find(
    ({ id, address }) => preferred?.id === id && preferred.address === address,
  );
  const rechecking = useRef(false);
  const identityInput = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (!preview || !rechecking.current) return;
    rechecking.current = false;
    if (!identity) identityInput.current?.focus();
  }, [identity, preview]);
  const [recipients, setRecipients] = useState('');
  const [body, setBody] = useState('');
  const [subjectEdit, setSubjectEdit] = useState<string>();
  const [problem, setProblem] = useState(false);
  const [stale, setStale] = useState(false);
  const [plan, setPlan] = useState<PlanView>();
  const sourceSubject = preview?.subject ?? original;
  const subject =
    subjectEdit ??
    ((kind === 'reply' ? /^re:/iu : /^fwd?:/iu).test(sourceSubject.trim())
      ? sourceSubject
      : (kind === 'reply' ? 'Re: ' : 'Fwd: ') + sourceSubject);
  const to = recipients.split(',').map((entry) => entry.trim());
  const forwardBlocked = kind === 'forward' && preview?.canForward === false;
  const ready =
    preview &&
    !stale &&
    !forwardBlocked &&
    identity &&
    subject.trim() &&
    body.trim() &&
    (kind === 'reply' ||
      to.every((entry) => z.email().safeParse(entry).success));

  async function submit() {
    const controller = active.current;
    if (
      !ready ||
      !preview ||
      !identity ||
      !controller ||
      controller.signal.aborted
    )
      return;
    setProblem(false);
    const input = {
      accountId,
      messageId,
      kind,
      stamp: preview.stamp,
      identityId: identity.id,
      from: identity.address,
      ...(kind === 'forward' ? { to } : {}),
      subject: subject.trim(),
      text: body.trim(),
    };
    try {
      const response = await submission.run(input, (key, signal, snapshot) =>
        api<{ data: PlanView }>(
          'plans/mailDraft',
          'POST',
          snapshot,
          key,
          AbortSignal.any([signal, controller.signal]),
        ),
      );
      if (!controller.signal.aborted && response) setPlan(response.data);
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (
        !submission.pending &&
        reason instanceof ApiClientError &&
        reason.status === 409 &&
        ![
          'OPERATION_EXPIRED',
          'OPERATION_CONFLICT',
          'REQUEST_TIMEOUT',
        ].includes(reason.reason ?? '')
      ) {
        setStale(true);
      }
      setProblem(true);
    }
  }

  function reviewSource() {
    rechecking.current = true;
    setStale(false);
    setProblem(false);
    retry();
  }

  function dismiss() {
    setPlan(undefined);
    setProblem(false);
    setStale(false);
    close();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !submission.submitting) dismiss();
      }}
    >
      <DialogContent
        showCloseButton={false}
        initialFocus={heading}
        finalFocus={false}
        className='grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0'
      >
        <DialogHeader className='px-4 pt-4 pb-2 sm:px-6'>
          <DialogTitle ref={heading} tabIndex={-1}>
            {copy(kind)}
          </DialogTitle>
          <DialogDescription id={sourceId}>{copy('source')}</DialogDescription>
        </DialogHeader>
        <div
          role='region'
          aria-labelledby={sourceId}
          tabIndex={0}
          className='min-h-0 min-w-0 space-y-3 overflow-y-auto px-4 pt-1 pb-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-6'
        >
          {sourceSubject && (
            <p className='font-medium wrap-anywhere'>
              <bdi>{sourceSubject}</bdi>
            </p>
          )}
          {plan ? (
            <PlanCard plan={plan} />
          ) : !preview ? (
            <p role={failed ? 'alert' : 'status'}>
              {copy(failed ? 'unavailable' : 'loading')}
            </p>
          ) : forwardBlocked ? (
            <p
              role='status'
              className='flex items-start gap-2 rounded-lg border bg-muted/30 p-3 wrap-anywhere'
            >
              <ShieldAlert
                className='mt-0.5 size-4 shrink-0 text-muted-foreground'
                aria-hidden='true'
              />
              <span className='min-w-0'>{copy('htmlOnly')}</span>
            </p>
          ) : (
            <form
              id={formId}
              className='space-y-3'
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              <div className='space-y-1'>
                <span id={formId + '-from'}>{text('plans.mail.from')}</span>
                <Select
                  value={identity?.id ?? null}
                  items={preview.identities.map(({ id, address }) => ({
                    value: id,
                    label: address,
                  }))}
                  disabled={
                    submission.submitting ||
                    (preview.identities.length === 1 && !!identity)
                  }
                  onValueChange={(id) =>
                    setAlias(
                      preview.identities.find((item) => item.id === id) ?? null,
                    )
                  }
                >
                  <SelectTrigger
                    ref={identityInput}
                    aria-labelledby={formId + '-from'}
                    className='max-w-full'
                  >
                    <SelectValue
                      placeholder={copy('chooseAlias')}
                      className='min-w-0 wrap-anywhere'
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {preview.identities.map(({ id, address }) => (
                      <SelectItem
                        key={id}
                        value={id}
                        className='min-w-0 wrap-anywhere whitespace-normal'
                      >
                        {address}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {kind === 'reply' ? (
                <div className='grid min-w-0 gap-1 wrap-anywhere'>
                  <span className='text-muted-foreground'>
                    {text('plans.mail.to')}
                  </span>
                  <span>{preview.replyRecipients.join(', ')}</span>
                </div>
              ) : (
                <label className='block space-y-1'>
                  <span>{copy('recipients')}</span>
                  <Input
                    value={recipients}
                    onChange={(event) =>
                      setRecipients(event.currentTarget.value)
                    }
                    disabled={submission.submitting}
                    aria-required='true'
                    autoComplete='off'
                  />
                </label>
              )}
              <label className='block space-y-1'>
                <span>{text('plans.mail.subject')}</span>
                <Input
                  value={subject}
                  onChange={(event) =>
                    setSubjectEdit(event.currentTarget.value)
                  }
                  maxLength={998}
                  disabled={submission.submitting}
                  aria-required='true'
                />
              </label>
              <label className='block space-y-1'>
                <span>{copy('body')}</span>
                <Textarea
                  value={body}
                  onChange={(event) => setBody(event.currentTarget.value)}
                  maxLength={100000}
                  disabled={submission.submitting}
                  aria-required='true'
                />
              </label>
              {preview.attachmentCount > 0 && (
                <p className='text-muted-foreground'>{copy('attachments')}</p>
              )}
              {(problem || (submission.pending && !submission.submitting)) && (
                <p role='alert'>
                  {copy(
                    stale
                      ? 'sourceChanged'
                      : submission.pending
                        ? 'uncertain'
                        : 'failed',
                  )}
                </p>
              )}
            </form>
          )}
        </div>
        <DialogFooter className='mx-0 mb-0 flex-row flex-wrap items-center justify-end gap-2 px-4 py-3 sm:px-6 [&_button]:min-h-11'>
          <Button
            type='button'
            variant='outline'
            disabled={submission.submitting}
            className='min-h-11'
            onClick={dismiss}
          >
            {copy('close')}
          </Button>
          {stale && (
            <Button type='button' onClick={reviewSource}>
              {copy('reviewSource')}
            </Button>
          )}
          {failed && (
            <Button type='button' onClick={reviewSource}>
              {copy('retry')}
            </Button>
          )}
          {!plan && !stale && preview?.lastPlan && (
            <Button
              type='button'
              variant='outline'
              disabled={submission.submitting}
              onClick={() => setPlan(preview.lastPlan ?? undefined)}
            >
              {copy('lastPlan')}
            </Button>
          )}
          {!plan && preview && !forwardBlocked && !stale && (
            <Button
              type='submit'
              form={formId}
              className='h-auto min-h-11 max-w-full whitespace-normal text-start'
              disabled={!ready || submission.submitting}
            >
              {copy(
                submission.pending && !submission.submitting
                  ? 'retry'
                  : 'review',
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
