import { createUuid } from '@nocobase/app-client';
import {
  useAuthorizationRevision,
  useCan,
} from '@nocobase/app-plugin-authorization/client';
import { useLocale } from '@nocobase/i18n/client';
import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { z } from 'zod';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { ChevronDown } from 'lucide-react';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { Dialog, DialogClose, DialogTrigger } from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import { MailChoiceDialog, mailChoiceTrigger } from './mail-choice-dialog.js';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { mailTransferText } from '../../locales/crm/mail-transfer.js';
import { useCrmApi, useLiveSessionUserId } from './api.js';
import { useMailboxSessionKey } from './mail-session-client.js';

const path = 'officeMail/privateTransfer';
const permission = {
  resource: { type: 'page', id: 'mail.workspace' },
  action: 'access',
} as const;
const limits = { files: 500, bytes: 512 * 1024 };
const retryDuration = 10 * 60 * 1000;
const clockNow = () => Date.now();
const shortText = z.string().min(1).max(256);
const direction = z.enum(['inbound', 'sent']);
const positive = z.int().positive();
const counter = z.int().nonnegative();
const sourceList = z.strictObject({
  profiles: z.array(
    z.strictObject({
      id: z.uuid(),
      name: shortText,
      revision: positive,
      accounts: z.array(z.strictObject({ id: shortText, address: shortText })),
    }),
  ),
});
const selection = z.strictObject({
  profileId: z.uuid(),
  revision: positive,
  accountId: shortText,
  source: z.literal('local'),
  folder: shortText,
  direction,
  year: z.int().min(1900).max(2100),
  purpose: z.literal('private-archive'),
  processing: z.literal('inventory-and-isolated-dry-run'),
  confirm: z.literal(true),
});
const previewReply = z.object({
  runId: z.uuid(),
  b: shortText,
  preview: z.object({
    owner: shortText,
    request: selection,
    profile: shortText,
    runId: z.uuid(),
    readers: z.array(shortText),
    labels: z.array(
      z.object({ id: shortText, name: shortText, active: z.boolean() }),
    ),
    model: z.literal('original-eml-with-origins'),
    views: z.tuple([z.literal('year'), z.literal('direction')]),
    storage: z.literal('local-only'),
    filter: z.literal('none'),
    providerChanges: z.literal(false),
    count: positive,
    bytes: positive,
    distinct: positive,
    coverage: z.literal('unverified'),
  }),
});
const balance = z.strictObject({
  new: counter,
  exactDuplicates: counter,
  conflicts: counter,
  unreadable: counter,
  outstanding: counter,
});
const assessmentReply = z.object({
  c: shortText,
  recovery: z.object({ restored: z.boolean(), previous: z.uuid().nullable() }),
  assessment: z.object({
    reconciled: z.boolean(),
    report: z.object({
      countsMatch: z.boolean(),
      found: counter,
      distinctPayloads: counter,
      payloadBytes: counter,
      unresolvedOrigins: counter,
      totals: z.array(
        z.object({
          source: z.literal('local'),
          year: z.string(),
          direction,
          found: counter,
          balance,
          attachments: counter,
          missing: counter,
          spam: counter,
          relevant: counter,
          unassigned: counter,
        }),
      ),
    }),
  }),
});
const receiptReply = z.strictObject({
  runId: z.uuid(),
  previous: z.uuid().nullable(),
});
type SourceList = z.infer<typeof sourceList>['profiles'];
type Selection = z.infer<typeof selection>;
type Preview = z.infer<typeof previewReply>;
type Assessment = z.infer<typeof assessmentReply>;
type Request = 'sources' | 'preview' | 'approveB' | 'approveC';
type Approval = {
  action: 'approveB' | 'approveC';
  runId: string;
  token: string;
  key: string;
  expires: number;
};
type Stage =
  | { kind: 'draft' }
  | { kind: 'preview'; plan: Preview; address: string; expires: number }
  | {
      kind: 'assessed';
      plan: Preview;
      address: string;
      result: Assessment;
      expires: number;
    }
  | { kind: 'done'; receipt: z.infer<typeof receiptReply> };

function fileValid(file: File) {
  return (
    file.size > 0 &&
    file.name.length <= 256 &&
    file.name === file.name.trim() &&
    /^[^/\\\p{Cc}]+\.eml$/iu.test(file.name)
  );
}

function localLabel(value: string) {
  const clean = value.trim();
  return clean && clean !== '.' && clean !== '..' && !/[/\\\p{Cc}]/u.test(clean)
    ? clean
    : undefined;
}

function readEml(file: File, signal: AbortSignal) {
  return new Promise<{ name: string; base64: string }>((resolve, reject) => {
    signal.throwIfAborted();
    const reader = new FileReader();
    const abort = () => reader.abort();
    signal.addEventListener('abort', abort, { once: true });
    reader.onloadend = () => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted || typeof reader.result !== 'string') {
        reject(reader.error ?? Error());
      } else {
        resolve({
          name: file.name,
          base64: reader.result.slice(reader.result.indexOf(',') + 1),
        });
      }
    };
    reader.readAsDataURL(file);
  });
}

function reconciled(plan: Preview, checked: Assessment) {
  const { assessment, recovery } = checked;
  const { report } = assessment;
  const expected = plan.preview;
  return (
    recovery.restored &&
    assessment.reconciled &&
    report.countsMatch &&
    report.unresolvedOrigins === 0 &&
    report.found === expected.count &&
    report.distinctPayloads === expected.distinct &&
    report.payloadBytes > 0 &&
    report.payloadBytes <= expected.bytes &&
    report.totals.length === 1 &&
    report.totals.every(
      (row) =>
        row.year === String(expected.request.year) &&
        row.direction === expected.request.direction &&
        row.found === expected.count &&
        row.balance.new === expected.distinct &&
        row.balance.exactDuplicates === row.found - row.balance.new &&
        row.balance.conflicts === 0 &&
        row.balance.unreadable === 0 &&
        row.balance.outstanding === 0,
    )
  );
}

export function MailTransfer() {
  const owner = useLiveSessionUserId();
  const session = useMailboxSessionKey();
  const revision = useAuthorizationRevision();
  const { can, isPending, error } = useCan(permission);
  return owner && session && can && !isPending && !error ? (
    <TransferEntry
      data-office-cluster='dialog'
      key={JSON.stringify([owner, session, revision])}
      owner={owner}
    />
  ) : null;
}

function TransferEntry({ owner }: { owner: string }) {
  const [open, setOpen] = useState(false);
  const lockedRef = useRef(false);
  const setActivationPending = useCallback((pending: boolean) => {
    lockedRef.current = pending;
  }, []);
  const { locale } = useLocale();
  const t = mailTransferText(locale);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!lockedRef.current) setOpen(next);
      }}
    >
      <DialogTrigger
        render={
          <Button
            type='button'
            variant='outline'
            className='h-auto min-h-(--office-touch-target) max-w-full whitespace-normal'
          />
        }
      >
        {t('title')}
      </DialogTrigger>
      {open && (
        <TransferForm
          data-office-cluster='dialog'
          owner={owner}
          locale={locale}
          setActivationPending={setActivationPending}
        />
      )}
    </Dialog>
  );
}

function TransferForm({
  owner,
  locale,
  setActivationPending,
}: {
  owner: string;
  locale: string;
  setActivationPending: (pending: boolean) => void;
}) {
  const api = useCrmApi();
  const t = mailTransferText(locale);
  const id = useId();
  const active = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(
    () => () => {
      active.current?.abort();
      setActivationPending(false);
    },
    [setActivationPending],
  );
  const [sources, setSources] = useState<SourceList>();
  const [profileId, setProfileId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [folder, setFolder] = useState('');
  const [yearText, setYearText] = useState('');
  const [way, setWay] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [consent, setConsent] = useState(false);
  const [stage, setStage] = useState<Stage>({ kind: 'draft' });
  const [busy, setBusy] = useState<Request>();
  const [error, setError] = useState<
    | 'blocked'
    | 'failed'
    | 'unknown'
    | 'previewUnknown'
    | 'expired'
    | 'expiredUnknown'
  >();
  const [retry, setRetry] = useState<Approval>();
  const [previewAttempt, setPreviewAttempt] = useState<{
    key: string;
    expires: number;
  }>();
  const retryFocus = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (error === 'previewUnknown' && !busy) retryFocus.current?.focus();
  }, [busy, error]);
  useLayoutEffect(() => {
    if (stage.kind !== 'draft') heading.current?.focus();
  }, [stage.kind]);
  const profile = sources?.find(({ id }) => id === profileId);
  const account = profile?.accounts.find(({ id }) => id === accountId);
  const cleanFolder = localLabel(folder);
  const year = /^\d{4}$/u.test(yearText) ? Number(yearText) : 0;
  const size = files.reduce((total, file) => total + file.size, 0);
  const fileProblem =
    files.length > limits.files ||
    size > limits.bytes ||
    files.some((file) => !fileValid(file)) ||
    new Set(files.map(({ name }) => name)).size !== files.length;
  const canPreview = !!(
    profile &&
    account &&
    cleanFolder &&
    year >= 1900 &&
    year <= 2100 &&
    (way === 'inbound' || way === 'sent') &&
    files.length &&
    !fileProblem &&
    consent
  );
  const number = new Intl.NumberFormat(locale);
  const bytes = new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'byte',
    unitDisplay: 'short',
  });

  // Local originals belong to the selected source. Never carry a file
  // selection to a different archive or a renewed authorization.
  function resetSource() {
    if (fileInput.current) fileInput.current.value = '';
    setFiles([]);
    setFolder('');
    setYearText('');
    setWay('');
    setConsent(false);
  }

  function reconsider() {
    setStage({ kind: 'draft' });
    setConsent(false);
    setRetry(undefined);
    setPreviewAttempt(undefined);
    setError(undefined);
  }

  async function send<T extends z.ZodType>(
    action: Request,
    key: string,
    prepare: (signal: AbortSignal) => Promise<object> | object,
    schema: T,
    receive: (result: z.output<T>) => void,
    approval?: Approval,
  ) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setActivationPending(action === 'approveC');
    setError(undefined);
    setBusy(action);
    try {
      const body = await prepare(controller.signal);
      controller.signal.throwIfAborted();
      const { data } = await api<{ data: unknown }>(
        path,
        'POST',
        { ...body, action, expectedUserId: owner },
        key,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      receive(schema.parse(data));
      setRetry(undefined);
      if (action === 'preview') setPreviewAttempt(undefined);
    } catch (reason) {
      if (controller.signal.aborted) return;
      const status =
        typeof reason === 'object' && reason && 'status' in reason
          ? reason.status
          : undefined;
      const uncertain = typeof status !== 'number' || status >= 500;
      if (approval && uncertain) {
        setRetry(approval);
        setError('unknown');
      } else if (action === 'preview' && uncertain) {
        setError('previewUnknown');
      } else {
        reconsider();
        if (
          status === 401 ||
          status === 403 ||
          status === 404 ||
          status === 409
        ) {
          setSources(undefined);
          setProfileId('');
          setAccountId('');
          resetSource();
          setError('blocked');
        } else setError('failed');
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setActivationPending(false);
        setBusy(undefined);
      }
    }
  }

  function preparePreview() {
    if (
      !canPreview ||
      !profile ||
      !account ||
      !cleanFolder ||
      (way !== 'inbound' && way !== 'sent')
    )
      return;
    const request: Selection = {
      profileId: profile.id,
      revision: profile.revision,
      accountId: account.id,
      source: 'local',
      folder: cleanFolder,
      direction: way,
      year,
      purpose: 'private-archive',
      processing: 'inventory-and-isolated-dry-run',
      confirm: true,
    };
    const attempt = previewAttempt ?? {
      key: createUuid(),
      expires: clockNow() + retryDuration,
    };
    if (clockNow() >= attempt.expires) {
      reconsider();
      setError('expired');
      return;
    }
    setPreviewAttempt(attempt);
    void send(
      'preview',
      attempt.key,
      async (signal) => {
        const encoded: Awaited<ReturnType<typeof readEml>>[] = [];
        for (const file of files) encoded.push(await readEml(file, signal));
        return { selection: request, files: encoded };
      },
      previewReply,
      (plan) => {
        if (
          plan.runId !== plan.preview.runId ||
          plan.preview.owner !== owner ||
          plan.preview.profile !== profile.name ||
          plan.preview.readers.length !== 1 ||
          plan.preview.readers[0] !== owner ||
          plan.preview.count !== files.length ||
          plan.preview.bytes !== size ||
          plan.preview.distinct > files.length ||
          Object.entries(request).some(
            ([key, value]) =>
              plan.preview.request[key as keyof Selection] !== value,
          )
        )
          throw Error();
        setConsent(false);
        setStage({
          kind: 'preview',
          plan,
          address: account.address,
          expires: attempt.expires,
        });
      },
    );
  }

  function approve(approval: Approval) {
    if (clockNow() >= approval.expires) {
      setRetry(undefined);
      setError(retry ? 'expiredUnknown' : 'expired');
      return;
    }
    if (
      approval.action === 'approveB' &&
      stage.kind === 'preview' &&
      stage.plan.runId === approval.runId
    ) {
      const { plan, address, expires } = stage;
      void send(
        'approveB',
        approval.key,
        () => ({ runId: approval.runId, b: approval.token, confirm: true }),
        assessmentReply,
        (result) => {
          setConsent(false);
          setStage({ kind: 'assessed', plan, address, expires, result });
        },
        approval,
      );
    }
    if (
      approval.action === 'approveC' &&
      stage.kind === 'assessed' &&
      stage.plan.runId === approval.runId &&
      reconciled(stage.plan, stage.result)
    ) {
      void send(
        'approveC',
        approval.key,
        () => ({ runId: approval.runId, c: approval.token, confirm: true }),
        receiptReply,
        (receipt) => {
          if (
            receipt.runId !== approval.runId ||
            receipt.previous !== stage.result.recovery.previous
          )
            throw Error('Archive receipt changed');
          setFiles([]);
          setConsent(false);
          setStage({ kind: 'done', receipt });
        },
        approval,
      );
    }
  }

  const noApproval =
    !!busy || !!retry || error === 'expired' || error === 'expiredUnknown';
  return (
    <MailChoiceDialog
      title={t('title')}
      description={t('intro')}
      actions={
        <>
          <DialogClose
            render={
              <Button
                type='button'
                variant='outline'
                disabled={busy === 'approveC'}
              />
            }
          >
            {t('close')}
          </DialogClose>
        </>
      }
    >
      {error && (
        <p role='alert' className='rounded-lg bg-muted p-3 font-medium'>
          {t(error)}
        </p>
      )}
      {busy && <p role='status'>{t('loading')}</p>}
      {!sources?.length && (
        <Button
          type='button'
          disabled={!!busy}
          className='h-auto min-h-(--office-touch-target) w-full whitespace-normal sm:w-fit'
          onClick={() =>
            void send(
              'sources',
              createUuid(),
              () => ({}),
              sourceList,
              ({ profiles }) => {
                if (
                  new Set(profiles.map(({ id }) => id)).size !==
                    profiles.length ||
                  profiles.some(
                    ({ accounts }) =>
                      new Set(accounts.map(({ id }) => id)).size !==
                      accounts.length,
                  )
                )
                  throw Error('Ambiguous transfer sources');
                setSources(profiles.filter((item) => item.accounts.length > 0));
              },
            )
          }
        >
          {t('choose')}
        </Button>
      )}
      {sources?.length === 0 && !error && !busy && (
        <p role='status' className='rounded-lg bg-muted/50 p-3'>
          {t('empty')}
        </p>
      )}
      {!!sources?.length && stage.kind === 'draft' && (
        <fieldset
          disabled={!!busy || !!previewAttempt}
          className='grid min-w-0 gap-3'
        >
          <OfficeSelect
            triggerClassName={mailChoiceTrigger}
            label={t('profile')}
            options={sources}
            placeholder={t('pick')}

            value={profileId}
            onChange={(next) => {
              if (next === profileId) return;
              setProfileId(next);
              setAccountId('');
              resetSource();
            }}
          />
          <OfficeSelect
            triggerClassName={mailChoiceTrigger}
            label={t('account')}
            options={
              profile?.accounts.map((item) => ({
                id: item.id,
                name: item.address,
              })) ?? []
            }
            placeholder={t('pick')}

            disabled={!profile}
            value={accountId}
            onChange={(next) => {
              if (next === accountId) return;
              setAccountId(next);
              resetSource();
            }}
          />
          <label className='grid gap-1'>
            {t('folder')}
            <Input
              value={folder}
              maxLength={256}
              aria-describedby={`${id}-folder`}
              aria-invalid={Boolean(folder && !cleanFolder)}
              onChange={(event) => {
                setFolder(event.currentTarget.value);
                setConsent(false);
              }}
            />
          </label>
          <p id={`${id}-folder`} className='text-muted-foreground'>
            {t('folderHint')}
          </p>
          <div className='grid min-w-0 gap-2 sm:grid-cols-2'>
            <div className='grid content-start gap-1'>
              <label className='grid gap-1'>
                {t('year')}
                <Input
                  inputMode='numeric'
                  value={yearText}
                  placeholder={t('yearHint')}
                  aria-invalid={Boolean(
                    yearText && (year < 1900 || year > 2100),
                  )}
                  aria-describedby={`${id}-year`}
                  onChange={(event) => {
                    setYearText(event.currentTarget.value);
                    setConsent(false);
                  }}
                />
              </label>
              <span
                id={`${id}-year`}
                className={
                  yearText && (year < 1900 || year > 2100)
                    ? 'text-xs text-destructive'
                    : 'sr-only'
                }
              >
                {t('yearHint')}
              </span>
            </div>
            <OfficeSelect
              triggerClassName={mailChoiceTrigger}
              label={t('direction')}
              options={[
                { id: 'inbound', name: t('inbound') },
                { id: 'sent', name: t('sent') },
              ]}
              placeholder={t('pick')}

              value={way}
              onChange={(next) => {
                setWay(next);
                setConsent(false);
              }}
            />
          </div>
          <label className='grid min-w-0 gap-1'>
            {t('files')}
            <Input
              ref={fileInput}
              type='file'
              accept='.eml,message/rfc822'
              multiple
              aria-invalid={fileProblem}
              aria-describedby={
                fileProblem ? `${id}-files ${id}-file-error` : `${id}-files`
              }
              onChange={(event) => {
                setFiles(Array.from(event.currentTarget.files ?? []));
                setConsent(false);
              }}
            />
          </label>
          <p id={`${id}-files`} className='text-muted-foreground'>
            {t('filesHint')}
          </p>
          {fileProblem && (
            <p
              id={`${id}-file-error`}
              role='alert'
              className='text-sm font-medium text-destructive'
            >
              {t('filesInvalid')}
            </p>
          )}
          {!!files.length && (
            <div className='flex min-w-0 flex-wrap items-center gap-2'>
              <p>
                {t('found')} {number.format(files.length)} ·{' '}
                {bytes.format(size)}
              </p>
              <Button
                type='button'
                variant='outline'
                onClick={() => {
                  if (fileInput.current) fileInput.current.value = '';
                  setFiles([]);
                  setConsent(false);
                }}
              >
                {t('forget')}
              </Button>
            </div>
          )}
          <div className='flex min-w-0 items-start gap-2'>
            <Checkbox
              id={`${id}-consent`}
              checked={consent}
              onCheckedChange={setConsent}
            />
            <Label htmlFor={`${id}-consent`} className='min-w-0 leading-snug'>
              {t('consent')}
            </Label>
          </div>
          <Button
            type='button'
            disabled={!canPreview}
            className='h-auto min-h-(--office-touch-target) w-full whitespace-normal sm:w-fit'
            onClick={preparePreview}
          >
            {t('prepare')}
          </Button>
        </fieldset>
      )}
      {previewAttempt && stage.kind === 'draft' && (
        <div className='flex flex-wrap gap-2'>
          <Button
            ref={retryFocus}
            type='button'
            disabled={!!busy}
            onClick={preparePreview}
          >
            {t('retryPreview')}
          </Button>
          <Button
            type='button'
            variant='outline'
            disabled={!!busy}
            onClick={reconsider}
          >
            {t('back')}
          </Button>
        </div>
      )}
      {(stage.kind === 'preview' || stage.kind === 'assessed') && (
        <section
          aria-labelledby={`${id}-review`}
          className='grid min-w-0 gap-3'
        >
          <h3
            ref={heading}
            id={`${id}-review`}
            tabIndex={-1}
            className='text-base font-semibold leading-snug'
          >
            {t(stage.kind === 'preview' ? 'preview' : 'assessment')}
          </h3>
          <dl className='grid min-w-0 gap-x-4 gap-y-3 rounded-lg bg-muted/50 p-3 sm:grid-cols-2 [&_dt]:text-xs [&_dt]:text-muted-foreground [&_dd]:font-medium [&_dd]:tabular-nums'>
            <div>
              <dt>{t('profile')}</dt>
              <dd>{stage.plan.preview.profile}</dd>
            </div>
            <div>
              <dt>{t('account')}</dt>
              <dd>{stage.address}</dd>
            </div>
            <div>
              <dt>{t('folder')}</dt>
              <dd>{stage.plan.preview.request.folder}</dd>
            </div>
            <div>
              <dt>
                {t('year')} · {t('direction')}
              </dt>
              <dd>
                {stage.plan.preview.request.year} ·{' '}
                {t(stage.plan.preview.request.direction)}
              </dd>
            </div>
            <div>
              <dt>{t('found')}</dt>
              <dd>{number.format(stage.plan.preview.count)}</dd>
            </div>
            <div>
              <dt>{t('bytes')}</dt>
              <dd>{bytes.format(stage.plan.preview.bytes)}</dd>
            </div>
            <div>
              <dt>{t('distinct')}</dt>
              <dd>{number.format(stage.plan.preview.distinct)}</dd>
            </div>
          </dl>
          {stage.kind === 'preview' ? (
            <>
              <p>{t('model')}</p>
              <div className='grid min-w-0 gap-1'>
                <h4 className='font-medium'>{t('profileLabels')}</h4>
                {stage.plan.preview.labels.length ? (
                  <ul className='list-disc ps-4'>
                    {stage.plan.preview.labels.map((label) => (
                      <li key={label.id}>
                        {label.name} ·{' '}
                        {t(label.active ? 'activeLabel' : 'inactiveLabel')}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{t('noLabels')}</p>
                )}
              </div>
              <dl>
                <dt>{t('readAccess')}</dt>
                <dd>{t('ownerOnly')}</dd>
              </dl>
              <p>{t('unverified')}</p>
              <p>{t('local')}</p>
              <p>{t('validity')}</p>
              <Button
                type='button'
                className='h-auto min-h-(--office-touch-target) w-full whitespace-normal sm:w-fit'
                disabled={noApproval}
                onClick={() =>
                  approve({
                    action: 'approveB',
                    runId: stage.plan.runId,
                    token: stage.plan.b,
                    key: createUuid(),
                    expires: stage.expires,
                  })
                }
              >
                {t('approveB')}
              </Button>
            </>
          ) : (
            <>
              <p role='status' className='font-medium'>
                {stage.result.recovery.restored ? t('restore') : t('imbalance')}
              </p>
              {stage.result.recovery.restored &&
                stage.result.recovery.previous && <p>{t('previous')}</p>}
              <ReportTotals
                data-office-cluster='panel'
                assessment={stage.result}
                locale={locale}
              />
              <p>{t('unverified')}</p>
              {reconciled(stage.plan, stage.result) ? (
                <>
                  <div className='flex items-start gap-2'>
                    <Checkbox
                      id={`${id}-publish`}
                      checked={consent}
                      disabled={noApproval}
                      onCheckedChange={setConsent}
                    />
                    <Label
                      htmlFor={`${id}-publish`}
                      className='min-w-0 leading-snug'
                    >
                      {t('consentC')}
                    </Label>
                  </div>
                  <Button
                    type='button'
                    className='h-auto min-h-(--office-touch-target) w-full whitespace-normal sm:w-fit'
                    disabled={noApproval || !consent}
                    onClick={() =>
                      approve({
                        action: 'approveC',
                        runId: stage.plan.runId,
                        token: stage.result.c,
                        key: createUuid(),
                        expires: stage.expires,
                      })
                    }
                  >
                    {t('approveC')}
                  </Button>
                </>
              ) : (
                <p role='alert'>{t('imbalance')}</p>
              )}
            </>
          )}
          {retry && (
            <Button
              type='button'
              variant='outline'
              className='h-auto min-h-(--office-touch-target) w-full whitespace-normal sm:w-fit'
              disabled={!!busy}
              onClick={() => approve(retry)}
            >
              {t('retry')}
            </Button>
          )}
          <Button
            type='button'
            variant='outline'
            className='h-auto min-h-(--office-touch-target) w-full whitespace-normal sm:w-fit'
            disabled={!!busy}
            onClick={reconsider}
          >
            {t('back')}
          </Button>
        </section>
      )}
      {stage.kind === 'done' && (
        <section aria-labelledby={`${id}-done`} className='grid min-w-0 gap-3'>
          <h3
            ref={heading}
            id={`${id}-done`}
            tabIndex={-1}
            className='text-base font-semibold leading-snug'
          >
            {t('success')}
          </h3>
          <p role='status'>
            {t('receipt')}{' '}
            <span className='mt-1 block rounded-md bg-muted/50 px-3 py-2 font-mono text-xs'>
              {stage.receipt.runId}
            </span>
          </p>
        </section>
      )}
    </MailChoiceDialog>
  );
}

function ReportTotals({
  assessment,
  locale,
}: {
  assessment: Assessment;
  locale: string;
}) {
  const t = mailTransferText(locale);
  const number = new Intl.NumberFormat(locale);
  const bytes = new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'byte',
    unitDisplay: 'short',
  });
  const report = assessment.assessment.report;
  return (
    <div data-office-cluster='panel' className='grid min-w-0 gap-2'>
      {report.totals.map((row) => (
        <div key={`${row.source}/${row.year}/${row.direction}`}>
          <dl className='grid min-w-0 gap-x-5 gap-y-2 rounded-lg bg-muted/50 p-3 sm:grid-cols-2 [&>div]:flex [&>div]:items-baseline [&>div]:justify-between [&>div]:gap-3 [&_dt]:text-muted-foreground [&_dd]:font-semibold [&_dd]:tabular-nums'>
            {(
              [
                'new',
                'exactDuplicates',
                'conflicts',
                'unreadable',
                'outstanding',
              ] as const
            ).map((key) => (
              <div key={key}>
                <dt>{t(key)}</dt>
                <dd>{number.format(row.balance[key])}</dd>
              </div>
            ))}
          </dl>
          <Collapsible>
            <CollapsibleTrigger className='group flex w-full items-center justify-between gap-2 min-h-(--office-touch-target) text-start text-sm font-medium'>
              {t('details')}
              <ChevronDown
                aria-hidden
                className='size-4 group-aria-expanded:rotate-180'
              />
            </CollapsibleTrigger>
            <CollapsibleContent className='grid gap-2 pb-2'>
              <p className='text-xs text-muted-foreground'>
                {t('distinctBytes')} · {bytes.format(report.payloadBytes)}
              </p>
              <dl className='grid min-w-0 gap-x-5 gap-y-2 sm:grid-cols-2 [&>div]:flex [&>div]:items-baseline [&>div]:justify-between [&>div]:gap-3 [&_dt]:text-muted-foreground [&_dd]:font-medium [&_dd]:tabular-nums'>
                {(
                  [
                    'attachments',
                    'missing',
                    'spam',
                    'relevant',
                    'unassigned',
                  ] as const
                ).map((key) => (
                  <div key={key}>
                    <dt>{t(key)}</dt>
                    <dd>{number.format(row[key])}</dd>
                  </div>
                ))}
              </dl>
            </CollapsibleContent>
          </Collapsible>
        </div>
      ))}
    </div>
  );
}
