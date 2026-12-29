import { deliveryResult } from '../../../server/providers/crm/mail-delivery.js';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';
import {
  plainTextToMailHtml,
  useMailClient,
} from '@nocobase/app-plugin-mail/client';
import { useToaster, copyText } from '@nocobase/app-client';
import { Copy, Mail, SquarePen } from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Button } from '../ui/button.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select.js';
import { Spinner } from '../ui/spinner.js';
import { toText, useCrmApi, useCrmText, type Data } from './api.js';
import { useMailComposer, useMailSetup } from './mail.js';
import { ErrorNotice } from './common.js';

// An AI follow-up whose next step is an email (lead-evaluation.tsx): the
// draft laid out to be read and changed on the card, with whom it goes to
// and whom it copies, and sent from there through the Mail plugin as the
// person, from their own mailbox. The fields ticked on the card are
// written first (`beforeSend`), so a send the provider refuses loses none
// of them; sending is what accepts the card (`onSent`). Nothing is sent but by the person pressing Send; without a
// mailbox to send from, the draft is copied instead.
//
// Who it goes to: a lead's own address; on a deal, its primary contact (else
// its first with an address), the others on it copied, as the AI was told
// to address it.

interface Person {
  readonly name: string;
  readonly address: string;
}

// "Name <address>" pairs typed as a list, back into addresses.
const parse = (value: string): { address: string; name?: string }[] =>
  value
    .split(/[,;，；\n]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const match = /^(.*?)<([^>]+)>$/.exec(part);
      return match
        ? {
            address: match[2].trim(),
            ...(match[1].trim() ? { name: match[1].trim() } : {}),
          }
        : { address: part };
    });
const format = (people: readonly Person[]): string =>
  people
    .map((p) => (p.name ? `${p.name} <${p.address}>` : p.address))
    .join(', ');
const valid = (address: string): boolean =>
  /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address);

// The people the email goes to and copies, read from the record.
async function recipientsOf(
  api: ReturnType<typeof useCrmApi>,
  entity: 'leads' | 'opportunities',
  recordId: string,
): Promise<{ to: Person[]; cc: Person[] }> {
  const record = (
    await api<{ data: { record: Data } }>(`${entity}/${recordId}`)
  ).data.record;
  if (entity === 'leads')
    return {
      to: record.email
        ? [{ name: toText(record.name), address: toText(record.email) }]
        : [],
      cc: [],
    };
  const rows = (
    Array.isArray(record.contacts) ? record.contacts : []
  ) as Data[];
  // The primary contact first, the rest in their order.
  const ordered = [
    ...rows.filter((row) => row.primary),
    ...rows.filter((row) => !row.primary),
  ];
  const people = (
    await Promise.allSettled(
      ordered.map((row) =>
        api<{ data: { record: Data } }>(`contacts/${toText(row.contactId)}`),
      ),
    )
  )
    .flatMap((result) =>
      result.status === 'fulfilled' ? [result.value.data.record] : [],
    )
    .filter((contact) => contact.email)
    .map((contact) => ({
      name: toText(contact.name),
      address: toText(contact.email),
    }));
  return { to: people.slice(0, 1), cc: people.slice(1) };
}

// Keep only the handoff state. Neither recipients nor draft contents
// belong in browser storage. The native operation key also survives a
// reload when storage is disabled.
function heldStatus(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
function rememberStatus(key: string, value: string | null) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    // The mounted guard and native idempotency still apply.
  }
}

export function EmailStep({
  userId,
  evaluationId,
  entity,
  recordId,
  draft,
  editable,
  beforeSend,
  onSent,
  sendRef,
  heading,
}: {
  userId: string;
  evaluationId: string;
  entity: 'leads' | 'opportunities';
  recordId: string;
  draft: { subject: string; body: string };
  // A waiting card the reader may decide: changed and sent here. Otherwise
  // the draft as it was, to read.
  editable: boolean;
  // Before the message goes as part of accepting the whole card: what else
  // the card writes. Sent from the box itself, it goes alone.
  beforeSend?: () => Promise<void>;
  // Once the provider took it: the card is accepted, with the rest of what
  // it proposes when `all`, else as the email alone.
  onSent: (all: boolean) => Promise<void>;
  // The card's own "accept all" sends through this, as the draft stands.
  sendRef?: { current: ((all: boolean) => Promise<void>) | null };
  // What the box is, atop it.
  heading?: ReactNode;
}): ReactElement {
  const { text } = useCrmText();
  const api = useCrmApi();
  const mail = useMailClient();
  const toaster = useToaster();
  const { senders } = useMailSetup();
  const composer = useMailComposer();
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  // The copy line shows once it holds someone or is asked for.
  const [ccShown, setCcShown] = useState(false);
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [choice, setChoice] = useState<{ id: string; address: string }>();
  // Select a sole initial mailbox once. A later account list change must
  // never turn a different sender into the approved one.
  if (!choice && senders.length === 1)
    setChoice({ id: senders[0].id, address: senders[0].address });
  const sending = useRef(false);
  const idempotencyKey = 'crm-followup:' + evaluationId;
  const marker = JSON.stringify(['crm.mail', userId, evaluationId]);
  const [held, setHeld] = useState(() => Boolean(heldStatus(marker)));
  const live = useRef(true);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [copied, setCopied] = useState(false);
  // The recipients, read once from the record.
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!editable) return;
    let active = true;
    void recipientsOf(api, entity, recordId)
      .then((people) => {
        if (!active) return;
        setTo(format(people.to));
        setCc(format(people.cc));
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
    return () => {
      active = false;
    };
  }, [api, editable, entity, recordId]);
  // The body grows with what is written, up to half the screen.
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const box = bodyRef.current;
    if (!box) return;
    // A long draft scrolls within a third of the screen, so the card
    // around it stays one view.
    const limit = Math.round(Math.min(window.innerHeight / 3, 320));
    box.style.height = 'auto';
    box.style.height = `${String(Math.min(box.scrollHeight, limit))}px`;
    box.style.overflowY = box.scrollHeight > limit ? 'auto' : 'hidden';
  }, [body]);
  const sender = senders.find(
    (a) => a.id === choice?.id && a.address === choice.address,
  );
  const currentSender = useRef(sender);
  useLayoutEffect(() => {
    currentSender.current = sender;
  }, [sender]);
  const toList = parse(to);
  const ccList = parse(cc);
  const ready =
    loaded &&
    toList.length > 0 &&
    !/[\r\n]/u.test(subject) &&
    new Set([...toList, ...ccList].map((p) => p.address.toLowerCase())).size ===
      toList.length + ccList.length &&
    [...toList, ...ccList].every((p) => valid(p.address)) &&
    subject.trim() !== '' &&
    body.trim() !== '';
  // The whole composer; sending there accepts the card as the email alone.
  const openComposer = (): void => {
    if (heldStatus(marker)) {
      setHeld(true);
      return;
    }
    setError(undefined);
    composer.compose(
      {
        // The composer takes bare addresses; a name with one
        // would be sent as part of the address, which the
        // provider refuses.
        to: toList.map((p) => p.address).join(', '),
        cc: ccList.map((p) => p.address).join(', '),
        subject,
        text: body,
        html: plainTextToMailHtml(body),
      },
      async (sent) => {
        if (sent) await onSent(false);
      },
      sender?.id,
    );
  };
  // From the box, the email alone; from the card's "accept all", with what
  // else it writes first.
  const send = async (all = false): Promise<void> => {
    if (sending.current || held || !editable) return;
    if (heldStatus(marker)) {
      setHeld(true);
      return;
    }
    if (!sender || !ready) {
      if (all) setError(new Error(toText(text('emailStep.notReady'))));
      return;
    }
    sending.current = true;
    setBusy(true);
    setError(undefined);
    let handedOff = false;
    let received = false;
    try {
      const resolveIdentity = async () => {
        const identities = (await mail.listIdentities(sender.id)).filter(
          (i) =>
            i.accountId === sender.id &&
            i.canSend &&
            i.address === sender.address,
        );
        if (
          identities.length !== 1 ||
          !live.current ||
          currentSender.current?.id !== sender.id ||
          currentSender.current.address !== sender.address
        )
          throw new Error(toText(text('emailStep.noIdentity')));
        return identities[0];
      };
      const identity = await resolveIdentity();
      if (all && beforeSend) {
        await beforeSend();
        if ((await resolveIdentity()).id !== identity.id)
          throw new Error(toText(text('emailStep.noIdentity')));
      }
      if (heldStatus(marker)) {
        setHeld(true);
        return;
      }
      rememberStatus(marker, 'unknown');
      handedOff = true;
      const submission = await mail.sendMessage({
        accountId: sender.id,
        identityId: identity.id,
        to: toList,
        cc: ccList,
        subject: subject.trim(),
        text: body,
        html: plainTextToMailHtml(body),
        idempotencyKey,
      });
      if (!live.current) return;
      if (!submission.id || submission.accountId !== sender.id)
        throw new Error(toText(text('mail.unknown')));
      if (['failed', 'cancelled'].includes(submission.status)) {
        rememberStatus(marker, null);
        handedOff = false;
        throw new Error(toText(text('mail.failed')));
      }
      const delivery = deliveryResult(
        {
          to: toList.map((p) => p.address),
          cc: ccList.map((p) => p.address),
        },
        submission,
      );
      if (delivery.delivery === 'unknown')
        throw new Error(toText(text('mail.unknown')));
      rememberStatus(marker, delivery.delivery);
      received = true;
      setHeld(true);
      await api('mailTimeline/sync', 'POST', {}).catch(() => undefined);
      if (!live.current) return;
      if (delivery.delivery === 'partial') {
        setError(
          new Error(
            toText(
              text('mail.partial', {
                recipients: delivery.rejected?.join(', '),
              }),
            ),
          ),
        );
        return;
      }
      await onSent(all);
      const accepted = delivery.delivery === 'accepted';
      toaster.show({
        type: accepted ? 'success' : 'info',
        title: toText(text(accepted ? 'emailStep.sent' : 'plans.mail.pending')),
      });
    } catch (cause) {
      if (!live.current) return;
      if (handedOff) setHeld(true);
      setError(
        handedOff
          ? new Error(
              toText(text(received ? 'mail.logFailed' : 'mail.unknown')),
            )
          : cause,
      );
    } finally {
      if (!handedOff) sending.current = false;
      setBusy(false);
    }
  };
  // The card's "accept all" reaches the send as the draft now stands.
  useEffect(() => {
    if (!sendRef) return;
    sendRef.current = send;
    return () => {
      sendRef.current = null;
    };
  });
  const field =
    'w-full rounded-md border bg-background px-2 py-1 text-sm outline-none focus-visible:border-ring/50 focus-visible:ring-2 focus-visible:ring-ring/20 disabled:opacity-60';
  // Decided, or the reader may not act: the draft as written.
  if (!editable)
    return (
      <div className='grid gap-1.5 rounded-lg border border-border bg-background/60 p-3'>
        {heading}
        <p className='font-medium'>{draft.subject}</p>
        <p className='break-words whitespace-pre-wrap'>{draft.body}</p>
      </div>
    );
  // The whole composer, for attachments, a signature or formatting;
  // sending there accepts the card too. Then sending it as it stands.
  const sendActions = (
    <>
      <Button
        size='xs'
        variant='ghost'
        disabled={busy || held || !sender}
        onClick={openComposer}
      >
        <SquarePen />
        {text('emailStep.openComposer')}
      </Button>
      {/* As the field updates' write: a plain button in the AI's colour,
          the card's own "accept all" being the filled one. */}
      <Button
        size='xs'
        variant='outline'
        className='border-primary/40 bg-card font-medium text-primary hover:bg-primary/10 hover:text-primary'
        disabled={busy || held || !sender || !ready}
        onClick={() => void send()}
      >
        {busy ? <Spinner /> : <Mail />}
        {text('emailStep.send')}
      </Button>
    </>
  );
  const label = (key: string) => (
    <span className='pt-1 text-xs text-muted-foreground'>{text(key)}</span>
  );
  return (
    <div className='grid gap-2 rounded-lg border border-border bg-background/60 p-3'>
      {heading}
      <div className='grid grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-x-2 gap-y-1.5'>
        {senders.length > 0 && (
          <>
            {label('emailStep.from')}
            {senders.length > 1 || !sender ? (
              <Select
                items={senders.map((account) => ({
                  value: account.id,
                  label: account.address,
                }))}
                value={sender?.id ?? ''}
                disabled={busy}
                onValueChange={(next: string | null) => {
                  const selected = senders.find(
                    (account) => account.id === next,
                  );
                  if (selected)
                    setChoice({ id: selected.id, address: selected.address });
                }}
              >
                <SelectTrigger
                  size='sm'
                  className='w-full'
                  aria-label={toText(text('emailStep.from'))}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {senders.map((account) => (
                    <SelectItem key={account.id} value={account.id}>
                      {account.address}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <span className='truncate py-1'>{sender?.address}</span>
            )}
          </>
        )}
        {label('emailStep.to')}
        <span className='flex min-w-0 items-center gap-1'>
          <Input
            className={field}
            value={to}
            disabled={busy}
            placeholder={loaded ? toText(text('emailStep.toPlaceholder')) : ''}
            onChange={(e) => setTo(e.target.value)}
            aria-label={toText(text('emailStep.to'))}
          />
          {/* An empty copy line is asked for, not drawn. */}
          {!cc && !ccShown ? (
            <Button
              size='xs'
              variant='ghost'
              className='shrink-0 text-muted-foreground'
              disabled={busy}
              onClick={() => setCcShown(true)}
            >
              {text('emailStep.addCc')}
            </Button>
          ) : null}
        </span>
        {cc || ccShown ? (
          <>
            {label('emailStep.cc')}
            <Input
              className={field}
              value={cc}
              disabled={busy}
              autoFocus={ccShown && !cc}
              onChange={(e) => setCc(e.target.value)}
              aria-label={toText(text('emailStep.cc'))}
            />
          </>
        ) : null}
        {label('emailStep.subject')}
        <Input
          className={`${field} font-medium`}
          value={subject}
          disabled={busy}
          onChange={(e) => setSubject(e.target.value)}
          aria-label={toText(text('emailStep.subject'))}
        />
      </div>
      <Textarea
        ref={bodyRef}
        rows={6}
        className={`${field} resize-none leading-relaxed`}
        value={body}
        disabled={busy}
        onChange={(e) => setBody(e.target.value)}
        aria-label={toText(text('emailStep.body'))}
      />
      {held && !error ? (
        <p role='alert'>
          {text(
            heldStatus(marker) === 'accepted'
              ? 'emailStep.sent'
              : ['pending', 'queued', 'submitting'].includes(
                    heldStatus(marker) ?? '',
                  )
                ? 'plans.mail.pending'
                : 'mail.unknown',
          )}
        </p>
      ) : null}
      <ErrorNotice error={error} />
      <div className='flex flex-wrap items-center justify-end gap-2'>
        {senders.length ? (
          sendActions
        ) : (
          <>
            <span className='mr-auto text-xs text-muted-foreground'>
              {text('emailStep.noMailbox')}
            </span>
            <Button
              size='sm'
              variant='outline'
              onClick={() => {
                void copyText(`${subject}\n\n${body}`).then((copied) => {
                  if (copied) setCopied(true);
                });
              }}
            >
              <Copy />
              {text(copied ? 'evaluation.copied' : 'evaluation.copy')}
            </Button>
          </>
        )}
      </div>
      {composer.composer}
    </div>
  );
}
