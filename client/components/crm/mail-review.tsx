import { SenderTrial, SenderVote } from './sender-vote.js';
import { LocalMailDecisions } from './local-mail-decisions.js';
import { localMailText } from '../../locales/crm/local-mail-decisions.js';
import { announceDataChange } from '../../hooks/use-data-changes.js';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleTrigger,
  CollapsibleContent,
} from '#components/ui/collapsible';
import { ApiClientError, ClientApplicationContext } from '@nocobase/app-client';
import { mailClientToken } from '@nocobase/app-plugin-mail/client';
import { useContext } from 'react';
import {
  useAuthorizationRevision,
  useCan,
} from '@nocobase/app-plugin-authorization/client';
import { useMailClient } from '@nocobase/app-plugin-mail/client';
import { useTranslation } from '@nocobase/i18n/client';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '#components/ui/alert-dialog';
import {
  ListChecks,
  MailSearch,
  Inbox,
  Send,
  CircleDashed,
  ChevronDown,
  Search,
  ShieldCheck,
  Undo2,
  BookmarkPlus,
  BookmarkCheck,
  ChartColumn,
  Save,
  FilterX,
  CalendarDays,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import { StatusBadge } from '#components/status-badge';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { mailChoiceTrigger } from './mail-choice-dialog.js';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '#components/ui/dialog';
import { useCrmApi, useLiveSessionUserId } from './api.js';
import { useMailboxSessionKey } from './mail-session-client.js';
import { usePreferenceWrite } from '../../pages/settings/office-preference-write.js';
import { mailReviewCopy } from '../../locales/crm/mail-review.js';
import type { ReviewResult } from '../../../server/providers/crm/mail-review.js';

type Selection = Record<string, string>;
const permission = {
  resource: { type: 'page', id: 'mail.workspace' },
  action: 'access',
} as const;
function useReviewText() {
  const { i18n } = useTranslation();
  const copy = i18n.language.startsWith('de')
    ? mailReviewCopy.de
    : i18n.language.startsWith('zh')
      ? mailReviewCopy.zh
      : mailReviewCopy.en;
  return (key: keyof typeof copy) => copy[key];
}
type Accounts = {
  allowed?: string[];
  profileId?: string;
  profileRevision?: number;
  spamEntry?: boolean;
  disabled?: boolean;
};
// Standalone profile previews intentionally have no connected mail service.
export function ProfileMailReview(props: Accounts & { allowed: string[] }) {
  const app = useContext(ClientApplicationContext);
  return app?.services.has(mailClientToken) ? <MailReview {...props} /> : null;
}
export function MailReview({
  allowed,
  profileId,
  profileRevision,
  spamEntry,
  disabled,
}: Accounts) {
  const owner = useLiveSessionUserId();
  const session = useMailboxSessionKey();
  const revision = useAuthorizationRevision();
  const { can, isPending, error } = useCan(permission);
  return owner && session && can && !isPending && !error ? (
    <ReviewEntry
      key={JSON.stringify([
        owner,
        session,
        revision,
        allowed,
        profileId,
        profileRevision,
      ])}
      profileId={profileId}
      profileRevision={profileRevision}
      allowed={allowed}
      owner={owner}
      spamEntry={spamEntry}
      disabled={disabled}
    />
  ) : null;
}
function ReviewEntry({
  owner,
  allowed,
  profileId,
  profileRevision,
  spamEntry,
  disabled,
}: { owner: string } & Accounts) {
  const [open, setOpen] = useState(false);
  const text = useReviewText();
  const { i18n } = useTranslation();
  return (
    <>
      <Button
        variant='outline'
        type='button'
        disabled={disabled}
        title={text('intro')}
        onClick={() => setOpen(true)}
      >
        <ListChecks data-icon='inline-start' />
        {spamEntry ? localMailText(i18n.language)('entry') : text('title')}
      </Button>
      {open && (
        <ReviewDialog
          profileId={profileId}
          profileRevision={profileRevision}
          allowed={allowed}
          owner={owner}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}
function ReviewDialog({
  owner,
  close,
  allowed,
  profileId,
  profileRevision,
}: { owner: string; close: () => void } & Accounts) {
  const initialAccounts = useRef(allowed);
  const text = useReviewText();
  const mail = useMailClient();
  const api = useCrmApi();
  const [boxes, setBoxes] = useState<{ id: string; address: string }[]>();
  const [account, setAccount] = useState('');
  const [accountAttempt, setAccountAttempt] = useState(0);
  const accountFocus = useRef<HTMLButtonElement>(null);
  const retryFocus = useRef<HTMLButtonElement>(null);
  const [result, setResult] = useState<ReviewResult>();
  const [expected, setExpected] = useState<Selection | null>(null);
  const [selection, setSelection] = useState<Selection>({});
  const [phase, setPhase] = useState<
    'ready' | 'busy' | 'failed' | 'saving' | 'saved' | 'local'
  >('ready');
  const [trial, setTrial] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [localError, setLocalError] = useState(false);
  const { i18n } = useTranslation();
  const active = useRef<AbortController | null>(null);
  const write = usePreferenceWrite(owner, result?.key ?? '');
  const dirty = JSON.stringify(expected ?? {}) !== JSON.stringify(selection);
  useEffect(() => {
    const permitted = initialAccounts.current;
    let alive = true;
    void mail
      .listAccounts()
      .then((items) => {
        if (!alive) return;
        const eligible = items.filter(
          (a) =>
            (!permitted || permitted.includes(a.id)) &&
            a.userId === owner &&
            a.status === 'active' &&
            a.provider.type !== 'office-gmail',
        );
        const known = new Set<string>();
        const repeated = new Set<string>();
        for (const { id } of eligible) {
          if (known.has(id)) repeated.add(id);
          known.add(id);
        }
        const unique = eligible
          .filter(({ id }) => !repeated.has(id))
          .map(({ id, address }) => ({ id, address }));
        setBoxes(unique);
        setAccount(unique.length === 1 ? unique[0].id : '');
      })
      .catch(() => {
        if (alive) setPhase('failed');
      });
    return () => {
      alive = false;
      active.current?.abort();
    };
  }, [accountAttempt, mail, owner]);
  useEffect(() => {
    if (phase === 'failed' && !boxes) retryFocus.current?.focus();
  }, [boxes, phase]);
  useEffect(() => {
    if (accountAttempt > 0 && boxes?.length) accountFocus.current?.focus();
  }, [accountAttempt, boxes]);

  function reloadAccounts() {
    setBoxes(undefined);
    setAccount('');
    setPhase('ready');
    setAccountAttempt((count) => count + 1);
  }

  const [checked, setChecked] = useState<Record<string, boolean>>({});
  async function scan(
    senderId?: string,
    personal = false,
    complete: 'ready' | 'saved' = 'ready',
  ) {
    if (!account || active.current || (senderId && !result?.specialist)) return;
    const controller = new AbortController();
    active.current = controller;
    setPhase('busy');
    try {
      const { data } = await api<{ data: ReviewResult }>(
        'officeMail/review',
        'POST',
        {
          expectedUserId: owner,
          accountId: account,
          ...(profileId && { profileId }),
          ...(profileId &&
            profileRevision !== undefined && { profileRevision }),
          ...(senderId && {
            individual: { senderId, revision: result?.specialist?.revision },
          }),
        },
        undefined,
        controller.signal,
      );
      if (
        data.accountId !== account ||
        !boxes?.some((a) => a.id === account && a.address === data.address)
      )
        throw Error('Mailbox changed');
      if (controller.signal.aborted) return;
      if (senderId) {
        const decision = data.specialist?.checked;
        if (
          !decision ||
          decision.senderId !== senderId ||
          data.specialist?.revision !== result?.specialist?.revision ||
          data.key !== result?.key
        )
          throw Error('Stale sender preview');
        if (personal && decision.eligible === true)
          setSelection((prior) => ({ ...prior, [senderId]: 'propose' }));
        setChecked((prior) => ({
          ...prior,
          [senderId]: decision.eligible === true,
        }));
        setPhase('ready');
        return;
      }
      setChecked({});
      const base = data.specialist
        ? Object.fromEntries(
            Object.entries(data.selection ?? {}).filter(
              ([, v]) => v === 'keep',
            ),
          )
        : (data.selection ?? null);
      setExpected(base);
      setSelection(base ?? {});
      setResult(data);
      setPhase(complete);
    } catch (reason) {
      if (!controller.signal.aborted) {
        if (
          reason instanceof ApiClientError &&
          [401, 403, 404].includes(reason.status)
        ) {
          setBoxes(undefined);
          setAccount('');
        }
        setChecked({});
        setResult(undefined);
        setSelection({});
        setExpected(null);
        setPhase('failed');
      }
    } finally {
      active.current = null;
    }
  }
  async function save() {
    if (result?.specialist || !dirty || phase === 'saving') return;
    setPhase('saving');
    try {
      const saved = await write(expected, selection);
      setExpected(saved);
      if (result?.local) {
        announceDataChange({ scopes: ['workspace/profileDesk/mails'] });
        await scan(undefined, false, 'saved');
      } else setPhase('saved');
    } catch {
      setPhase('failed');
    }
  }
  function requestClose() {
    if (phase === 'saving' || phase === 'local') return;
    if (dirty) setConfirm(true);
    else close();
  }
  if (trial)
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogContent className='min-w-0 p-4 sm:max-w-2xl sm:p-6'>
          <DialogHeader>
            <DialogTitle>{text('title')}</DialogTitle>
            <DialogDescription>{text('trial')}</DialogDescription>
          </DialogHeader>
          <SenderTrial text={text} />
        </DialogContent>
      </Dialog>
    );
  const over = Object.keys(selection).length > 5000;
  const busy = phase === 'busy' || phase === 'saving' || phase === 'local';
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      <DialogContent
        data-mail-review=''
        data-office-desk=''
        data-office-cluster='dialog'
        className={
          result
            ? 'min-w-0 max-w-[calc(100%-1rem)] gap-0 p-0 sm:max-w-5xl'
            : 'min-w-0 gap-4 p-5 sm:max-w-lg sm:p-6'
        }
      >
        <DialogHeader
          className={
            result
              ? 'mx-4 flex-row items-center gap-3 border-b py-3 sm:mx-6 sm:py-4'
              : 'gap-3'
          }
        >
          <span className='hidden size-10 shrink-0 place-items-center rounded-lg bg-accent text-primary sm:grid'>
            <MailSearch aria-hidden className='size-5' />
          </span>
          <div className='min-w-0'>
            <DialogTitle data-office-cluster='heading'>
              {text('title')}
            </DialogTitle>
            <DialogDescription className={result ? '' : 'mt-2'}>
              {result?.address ?? text('summaryIntro')}
            </DialogDescription>
          </div>
        </DialogHeader>
        {!result ? (
          <>
            <Button
              type='button'
              variant='outline'
              disabled={phase === 'busy'}
              onClick={() => setTrial(true)}
            >
              {text('samples')}
            </Button>
            {phase === 'failed' && (
              <p role='alert'>{text(boxes ? 'failed' : 'accountsFailed')}</p>
            )}
            {!boxes || !boxes.length ? (
              <>
                {!boxes && phase !== 'failed' && (
                  <p role='status'>{text('loading')}</p>
                )}
                {boxes && (
                  <div>
                    <p>{text('none')}</p>
                    <p>{text('guide')}</p>
                  </div>
                )}
                {(boxes || phase === 'failed') && (
                  <Button
                    ref={retryFocus}
                    type='button'
                    variant='outline'
                    className='justify-self-start'
                    onClick={reloadAccounts}
                  >
                    {text('refreshAccounts')}
                  </Button>
                )}
              </>
            ) : (
              <>
                <Disclosure className='min-w-0'>
                  <CollapsibleTrigger className='group flex w-full min-h-(--office-touch-target) items-center justify-between gap-2 text-start font-medium'>
                    {text('scope')}
                    <ChevronDown aria-hidden className='size-4 group-aria-expanded:rotate-180' />
                  </CollapsibleTrigger>
                  <CollapsibleContent className='space-y-2 rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground'>
                    <p>{text('intro')}</p>
                    <p>{text('guide')}</p>
                  </CollapsibleContent>
                </Disclosure>
                <OfficeSelect
                  placeholder={text('account')}
                  triggerClassName={mailChoiceTrigger}
                  triggerRef={accountFocus}
                  options={boxes.map((box) => ({
                    id: box.id,
                    name: box.address,
                  }))}

                  label={text('account')}
                  disabled={phase === 'busy'}
                  value={account}
                  onChange={(next) => setAccount(next)}
                />
                <DialogFooter className='-mx-5 -mb-5 px-5 sm:-mx-6 sm:-mb-6 sm:px-6'>
                  <Button variant='outline' onClick={close}>
                    {text('close')}
                  </Button>
                  <Button
                    disabled={!account || phase === 'busy'}
                    onClick={() => void scan()}
                  >
                    {text(phase === 'busy' ? 'busy' : 'start')}
                  </Button>
                </DialogFooter>
              </>
            )}
          </>
        ) : (
          <>
            <Results
              result={result}
              selection={selection}
              busy={busy}
              checked={checked}
              inspect={(id, personal) => void scan(id, personal)}
              update={(value) => {
                setLocalError(false);
                setPhase('ready');
                setSelection(value);
              }}
            />
            {localError && (
              <p role='alert' className='px-4 text-sm text-destructive sm:px-6'>
                {localMailText(i18n.language)('failed')}
              </p>
            )}
            {result.local && (
              <LocalMailDecisions
                key={account}
                data-office-cluster='panel'
                accountId={account}
                owner={owner}
                review={result.local}
                profile={
                  profileId && profileRevision !== undefined
                    ? { id: profileId, revision: profileRevision }
                    : undefined
                }
                busy={busy || phase === 'failed'}
                dirty={dirty}
                onStart={() => {
                  setLocalError(false);
                  setPhase('local');
                }}
                onSettled={async (accepted) => {
                  setLocalError(!accepted);
                  await scan();
                }}
              />
            )}
            <DialogFooter className='sticky bottom-0 z-10 bg-popover mx-0 mb-0 grid min-w-0 grid-cols-2 items-center gap-2 px-3 py-3 sm:grid-cols-[1fr_auto_auto] sm:px-6'>
              <div className='col-span-2 flex flex-wrap items-center justify-between gap-x-3 text-xs sm:col-span-1 sm:grid'>
                <strong className='tabular-nums'>
                  {text('decisions')} · {Object.keys(selection).length} / 5000
                </strong>
                {over || phase === 'failed' ? (
                  <p role='alert' className='text-destructive'>
                    {text(over ? 'limit' : 'failed')}
                  </p>
                ) : (
                  <p role='status' className='text-muted-foreground'>
                    {text(
                      result.specialist
                        ? 'previewOnly'
                        : phase === 'saved'
                          ? 'saved'
                          : 'voteDraft',
                    )}
                  </p>
                )}
              </div>
              <Button
                variant='outline'
                disabled={dirty || busy}
                onClick={() => {
                  setResult(undefined);
                  setLocalError(false);
                  setPhase('ready');
                }}
              >
                {text('change')}
              </Button>
              {!result.specialist && (
                <Button
                  onClick={() => void save()}
                  disabled={!dirty || over || busy}
                >
                  <Save aria-hidden className='hidden sm:block' />
                  {text(phase === 'saving' ? 'saving' : 'sendVotes')}
                </Button>
              )}
            </DialogFooter>
            <AlertDialog open={confirm} onOpenChange={setConfirm}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{text('pending')}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {result.address}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{text('cancel')}</AlertDialogCancel>
                  <AlertDialogAction variant='destructive' onClick={close}>
                    {text('discard')}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
function Results({
  result,
  selection,
  update,
  checked,
  inspect,
  busy,
}: {
  result: ReviewResult;
  checked: Record<string, boolean>;
  inspect: (id: string, personal?: boolean) => void;
  selection: Selection;
  update: (value: Selection) => void;
  busy: boolean;
}) {
  const text = useReviewText();
  // Ignored suggestions belong to this dialog only, never to the draft.
  const [ignored, setIgnored] = useState(new Set<string>());
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');

  const byId = new Map(result.rows.map((row) => [row.id, row]));
  const proposals = Object.keys(selection).filter(
    (id) => selection[id] === 'propose',
  );
  const locked = (id: string) => {
    const original = byId.get(id);
    return (
      !original ||
      original.category === 'protected' ||
      original.category === 'legitimate' ||
      original.sentCount > 0 ||
      original.reasons.includes('manual')
    );
  };
  const spamVotes = Object.keys(selection).filter(
    (id) => selection[id] === 'spam',
  );
  const absent = new Set(
    [...proposals, ...spamVotes].filter((id) => !byId.has(id)),
  );
  // Legacy drafts have no evidence revision. Never infer a current approval.
  const paused = result.specialist
    ? proposals.filter((id) => byId.get(id)?.rule !== 'address')
    : [...proposals, ...spamVotes.filter(locked)];
  const kept = Object.keys(selection).filter((id) => selection[id] === 'keep');
  const displayed = result.rows.map((row) =>
    selection[row.id] === 'keep'
      ? {
          ...row,
          rule: 'none' as const,
          category: 'protected' as const,
          candidates: 0,
          exceptions: row.count,
          confidence: 'high' as const,
          reasons: ['manual', ...row.reasons],
        }
      : row,
  );
  const categories = new Map<string, number>();
  for (const row of displayed)
    if (!ignored.has(row.id))
      categories.set(row.category, (categories.get(row.category) ?? 0) + 1);
  const pausedIds = new Set(paused);
  const rows = displayed.filter(
    (row) =>
      ignored.has(row.id) === (filter === 'ignored') &&
      (filter === 'ignored' ||
        filter === 'all' ||
        (filter === 'recheck'
          ? pausedIds.has(row.id)
          : filter === 'keptCount'
            ? selection[row.id] === 'keep'
            : filter === 'proposedCount'
              ? (selection[row.id] === 'spam' && !pausedIds.has(row.id)) ||
                (result.specialist &&
                  selection[row.id] === 'propose' &&
                  row.rule === 'address')
              : filter === 'selected'
                ? selection[row.id]
                : filter === 'suggestions'
                  ? row.candidates > 0
                  : row.category === filter)) &&
      row.address.toLowerCase().includes(query.trim().toLowerCase()),
  );
  function choose(id: string, value: string) {
    if (result.specialist && value === 'propose') {
      if (checked[id] === true) inspect(id, true);
      return;
    }
    const next = { ...selection };
    if (value) next[id] = value;
    else delete next[id];
    update(next);
  }

  const { i18n } = useTranslation('crm');
  const fmt = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  });
  const date = (v: string | null) =>
    v && Number.isFinite(Date.parse(v)) ? (
      <time dateTime={v}>{fmt.format(new Date(v))}</time>
    ) : (
      text('noDate')
    );
  const metrics = { incoming: Inbox, sent: Send, skipped: CircleDashed };
  // The service compresses multi-month gaps into a range, not a single date.
  const monthFormat = new Intl.DateTimeFormat(i18n.language, {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const monthLabel = (period: string) =>
    period
      .split(' – ')
      .map((key) => {
        const value = Date.parse(key + '-01T00:00:00Z');
        return Number.isFinite(value) ? monthFormat.format(value) : key;
      })
      .join(' – ');
  const recent = result.months.slice(0, 4);
  const maxVolume = recent.reduce(
    (n, m) => Math.max(n, m.sent + m.incoming),
    1,
  );
  return (
    <div className='grid min-w-0 md:grid-cols-[17rem_minmax(0,1fr)]'>
      <aside
        data-office-cluster='panel'
        className='min-w-0 border-b px-4 py-2 md:max-h-[min(60dvh,36rem)] md:overflow-auto md:border-r md:border-b-0 md:p-5'
      >
        <h3 className='mb-3 hidden items-center gap-2 font-semibold md:flex'>
          <ChartColumn aria-hidden className='size-4 text-primary' />
          {text('history')}
        </h3>
        <dl
          aria-label={text('synced')}
          className='grid grid-cols-3 gap-1 md:grid-cols-1 md:gap-2'
        >
          {(['incoming', 'sent', 'skipped'] as const).map((k) => {
            const Icon = metrics[k];
            return (
              <div
                key={k}
                className='flex flex-col-reverse items-center gap-x-2 md:flex-row'
              >
                <dt className='flex items-center gap-2 text-xs text-muted-foreground md:text-sm'>
                  <Icon
                    data-office-cluster='muted'
                    aria-hidden
                    className='hidden size-4 md:block'
                  />
                  {text(k)}
                </dt>
                <dd className='text-lg font-semibold tabular-nums md:ml-auto'>
                  {result[k]}
                </dd>
              </div>
            );
          })}
        </dl>
        <div className='mt-2 flex flex-wrap items-center justify-between gap-x-2 md:mt-3 md:block md:border-t md:pt-3'>
          <div className='text-xs text-muted-foreground'>
            <p className='flex flex-wrap items-center gap-x-1'>
              <CalendarDays
                className='mr-1 hidden size-4 md:block'
                aria-hidden
              />
              {date(result.first)} – {date(result.last)}
            </p>
            <p className='mt-1'>{text('coverage')}</p>
          </div>
          {result.months.length > 0 && (
            <Disclosure className='min-w-0 text-xs md:mt-3'>
              <div className='mb-2 hidden gap-1.5 tabular-nums md:grid'>
                <span className='mb-1 font-medium'>{text('synced')}</span>
                {recent.map((m) => (
                  <div
                    className='grid grid-cols-[5.25rem_1fr_2.75rem] items-center gap-1'
                    key={m.period}
                  >
                    <span>{monthLabel(m.period)}</span>
                    <div className='h-1.5 rounded-full bg-muted' aria-hidden>
                      <div
                        className='h-full rounded-full bg-primary'
                        style={{
                          width:
                            (100 * (m.incoming + m.sent)) / maxVolume + '%',
                        }}
                      />
                    </div>
                    <span className='text-right'>{m.sent + m.incoming}</span>
                  </div>
                ))}
              </div>
              <CollapsibleTrigger
                data-office-cluster='control'
                className='flex items-center gap-2 rounded-md text-left font-medium text-primary'
              >
                {text('months')}
                <ChevronDown className='size-4' aria-hidden />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className='max-h-40 overflow-auto'>
                  <table className='w-full text-right tabular-nums'>
                    <thead>
                      <tr>
                        <th scope='col' className='text-left'>
                          UTC
                        </th>
                        <th scope='col'>{text('incoming')}</th>
                        <th scope='col'>{text('sent')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.months.map((m) => (
                        <tr
                          key={m.period}
                          className={m.sent + m.incoming ? '' : 'bg-muted'}
                        >
                          <th
                            scope='row'
                            className='py-1 text-left font-medium'
                          >
                            {m.period}
                          </th>
                          <td>{m.incoming}</td>
                          <td>{m.sent}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className='my-1'>{text('zero')}</p>
              </CollapsibleContent>
            </Disclosure>
          )}
        </div>
        <p
          data-office-cluster='muted'
          className='mt-3 hidden border-t pt-3 md:block'
        >
          {text('draft')}
        </p>
      </aside>
      <section className='grid min-w-0 grid-rows-[auto_1fr] md:h-[min(60dvh,36rem)]'>
        <div
          data-office-cluster='toolbar'
          className='grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 sm:grid-cols-[auto_minmax(0,1fr)_auto] lg:grid-cols-[7.5rem_auto_minmax(0,1fr)_auto] sm:px-5 sm:py-4'
        >
          <h3
            aria-live='polite'
            className='sr-only font-semibold tabular-nums lg:not-sr-only'
          >
            {text('addresses')} · {rows.length}
          </h3>
          <OfficeSelect
            className='w-full sm:w-auto'
            placeholder=''
            clearable={false}
            options={(
              [
                'all',
                'suggestions',
                'selected',
                'proposedCount',
                'keptCount',
                'recheck',
                'ignored',
                'unclear',
                'protected',
                'legitimate',
                'spam',
                'advertising',
              ] as const
            ).map((id) => ({
              id,
              name:
                text(
                  id === 'proposedCount' && !result.specialist
                    ? 'voteSpam'
                    : id,
                ) +
                ([
                  'spam',
                  'advertising',
                  'legitimate',
                  'protected',
                  'unclear',
                ].includes(id)
                  ? ' · ' + (categories.get(id) ?? 0)
                  : ''),
            }))}

            hideLabel
            label={text('all')}
            value={filter}
            onChange={(next) => {
              setFilter(next);
            }}
          />
          <div className='relative col-span-2 min-w-0 sm:col-span-1'>
            <Search
              className='pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground'
              aria-hidden
            />
            <Input
              type='search'
              className='min-w-0 pl-8'
              aria-label={text('search')}
              placeholder={text('search')}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
              }}
            />
          </div>
          <Button
            variant='ghost'
            size='icon'
            className='col-start-2 row-start-1 sm:col-start-auto sm:row-start-auto'
            aria-label={text('clear')}
            title={text('clear')}
            disabled={!query && filter === 'all'}
            onClick={() => {
              setQuery('');
              setFilter('all');
            }}
          >
            <FilterX aria-hidden />
          </Button>
        </div>
        <div
          data-review-list=''
          className='min-h-0 min-w-0 divide-y overflow-y-auto overscroll-contain max-md:h-[max(16rem,calc(100dvh-30rem))]'
          key={filter + query}
        >
          <div className='p-3 text-xs text-muted-foreground'>
            <p aria-live='polite'>
              {text(result.specialist ? 'proposedCount' : 'voteSpam')} ·{' '}
              {spamVotes.length + proposals.length - paused.length} ·{' '}
              {text('keptCount')} · {kept.length} · {text('recheck')} ·{' '}
              {paused.length}
            </p>
            {absent.size > 0 && (
              <p>
                {text('absent')} · {absent.size}{' '}
                <Button
                  size='sm'
                  variant='outline'
                  disabled={busy}
                  onClick={() =>
                    update(
                      Object.fromEntries(
                        Object.entries(selection).filter(
                          ([id]) => !absent.has(id),
                        ),
                      ),
                    )
                  }
                >
                  {text('clearAbsent')}
                </Button>
              </p>
            )}
          </div>
          {ignored.size > 0 && (
            <p role='status' className='p-3 text-xs text-muted-foreground'>
              {text('ignoredHint')} {text('ignored')} · {ignored.size}
            </p>
          )}
          {!rows.length && (
            <p role='status' className='p-6 text-center text-muted-foreground'>
              {text('empty')}
            </p>
          )}
          {rows.map((row) => {
            const choice = selection[row.id];
            return (
              <article
                key={row.id}
                data-office-item=''
                data-selected={Boolean(choice)}
                className={
                  'grid min-w-0 gap-2 px-4 py-3 sm:px-5 [content-visibility:auto] [contain-intrinsic-size:auto_7rem] ' +
                  (result.specialist
                    ? ''
                    : 'lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center')
                }
                aria-label={row.address}
              >
                <div className='grid min-w-0 gap-1'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <strong className='min-w-0 font-semibold wrap-anywhere'>
                      {row.address}
                    </strong>
                    <StatusBadge tone={row.candidates ? 'warning' : 'neutral'}>
                      {text(row.category)}
                    </StatusBadge>
                  </div>
                  <Disclosure className='text-xs'>
                    <CollapsibleTrigger
                      data-office-cluster='control'
                      className='flex items-center gap-1.5 rounded-md text-left font-medium text-primary'
                    >
                      {text('details')} · {text(row.confidence)}{' '}
                      <ChevronDown aria-hidden className='size-4' />
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <div
                        data-office-cluster='panel'
                        className='my-1 grid min-w-0 gap-2 rounded-lg bg-muted/50 p-3 leading-relaxed'
                      >
                        <p
                          data-office-cluster='muted'
                          className='flex flex-wrap gap-x-4'
                        >
                          <span>
                            {text('incoming')} {row.count} · {text('sent')}{' '}
                            {row.sentCount}
                          </span>
                          <span className='inline-flex items-center gap-1'>
                            <CalendarDays aria-hidden className='size-3.5' />
                            {date(row.first)} – {date(row.last)}
                          </span>
                        </p>
                        <p>
                          {text(
                            row.rule === 'address'
                              ? 'addressSuggestion'
                              : row.rule === 'message'
                                ? 'onlyIndividual'
                                : 'noSuggestion',
                          )}
                        </p>
                        <p className='font-medium'>
                          {row.reasons
                            .map((r) =>
                              text(
                                Object.hasOwn(mailReviewCopy.en, r)
                                  ? (r as keyof typeof mailReviewCopy.en)
                                  : 'unknown',
                              ),
                            )
                            .join(' · ')}
                        </p>
                        <p className='text-xs'>
                          {text('hits')} {row.candidates} · {text('exceptions')}{' '}
                          {row.exceptions}
                        </p>
                        {!ignored.has(row.id) &&
                          !choice &&
                          row.candidates > 0 && (
                            <Button
                              size='sm'
                              variant='ghost'
                              disabled={busy}
                              onClick={() =>
                                setIgnored(new Set(ignored).add(row.id))
                              }
                            >
                              {text('ignore')}
                            </Button>
                          )}
                      </div>
                    </CollapsibleContent>
                  </Disclosure>
                  {pausedIds.has(row.id) && (
                    <Button
                      size='sm'
                      variant='outline'
                      disabled={busy}
                      className='h-auto min-h-(--office-touch-target) min-w-0 max-w-full whitespace-normal wrap-anywhere'
                      onClick={() => choose(row.id, '')}
                    >
                      {text('pausedVote')} · {text('remove')}
                    </Button>
                  )}
                </div>
                <div className='flex flex-wrap gap-2 [&>div]:w-full'>
                  {ignored.has(row.id) ? (
                    <Button
                      size='sm'
                      variant='outline'
                      disabled={busy}
                      onClick={() => {
                        const next = new Set(ignored);
                        next.delete(row.id);
                        setIgnored(next);
                        setFilter('all');
                      }}
                    >
                      {text('restore')}
                    </Button>
                  ) : (
                    <>
                      {result.specialist &&
                        row.rule === 'address' &&
                        !Object.hasOwn(checked, row.id) && (
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            disabled={busy}
                            onClick={() => inspect(row.id)}
                          >
                            {text('individual')}
                          </Button>
                        )}
                      {result.specialist &&
                        row.rule === 'address' &&
                        checked[row.id] === false && (
                          <p role='status'>{text('notEligible')}</p>
                        )}
                      {!result.specialist ? (
                        <SenderVote
                          text={text}
                          value={pausedIds.has(row.id) ? undefined : choice}
                          suggestion={
                            row.category === 'spam' &&
                            row.rule === 'address' &&
                            row.confidence !== 'low' &&
                            row.reasons.includes('spamFlag') &&
                            row.reasons.includes('spamPattern') &&
                            row.exceptions === 0 &&
                            row.count >= 2 &&
                            row.candidates === row.count
                          }
                          busy={busy}
                          locked={locked(row.id)}
                          change={(v) => choose(row.id, v)}
                        />
                      ) : (
                        <>
                          {((row.rule === 'address' &&
                            (!result.specialist || checked[row.id] === true)) ||
                            choice === 'propose') && (
                            <Button
                              size='sm'
                              disabled={busy}
                              data-office-cluster='control'
                              className='h-auto max-w-full py-2 whitespace-normal'
                              variant='outline'
                              aria-pressed={choice === 'propose'}
                              onClick={() =>
                                choose(
                                  row.id,
                                  choice === 'propose' ? '' : 'propose',
                                )
                              }
                            >
                              {choice === 'propose' ? (
                                <BookmarkCheck aria-hidden />
                              ) : (
                                <BookmarkPlus aria-hidden />
                              )}
                              {text(
                                choice === 'propose'
                                  ? 'remove'
                                  : result.specialist
                                    ? 'personal'
                                    : 'propose',
                              )}
                            </Button>
                          )}
                          <Button
                            size='sm'
                            disabled={busy}
                            data-office-cluster='control'
                            variant='ghost'
                            aria-pressed={choice === 'keep'}
                            onClick={() =>
                              choose(row.id, choice === 'keep' ? '' : 'keep')
                            }
                          >
                            {choice === 'keep' ? (
                              <Undo2 aria-hidden />
                            ) : (
                              <ShieldCheck aria-hidden />
                            )}
                            {text(choice === 'keep' ? 'reset' : 'keep')}
                          </Button>
                        </>
                      )}
                    </>
                  )}
                </div>
              </article>
            );
          })}
          <p data-office-cluster='muted' className='p-3 md:hidden'>
            {text('draft')}
          </p>
        </div>
      </section>
    </div>
  );
}
