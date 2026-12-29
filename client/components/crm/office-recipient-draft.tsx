import { createUuid } from '@nocobase/app-client';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { PendingButton } from '#components/pending-button';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { Field, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { mailChoiceTrigger } from './mail-choice-dialog.js';
import { Textarea } from '#components/ui/textarea';
import type {
  RecipientDraftRequest,
  RecipientDraftResponse,
} from '../../../server/providers/crm/office-recipient-draft.js';
import { recipientDraftText } from '../../locales/office-recipient-draft.js';
import {
  errorCode,
  useCrmApi,
  useCrmText,
  useLiveSessionUserId,
} from './api.js';

type Preview = Extract<RecipientDraftRequest, { type: 'preview' }>;
type Options = Extract<RecipientDraftResponse, { type: 'options' }>;
type Decision = Exclude<RecipientDraftResponse, Options>;
type Skipped = Decision['skipped'][number];
export type OfficeRecipientDraftPanelProps = Pick<
  Preview['selection'],
  'entry' | 'mandateId' | 'contactIds'
> & { initialIndustries?: string[] };

const senderKey = ({ accountId, identityId }: Preview['sender']) =>
  [accountId, identityId].join('/');

export function OfficeRecipientDraftPanel(
  props: OfficeRecipientDraftPanelProps,
) {
  const user = useLiveSessionUserId();
  return user ? (
    <RecipientDraftForm key={JSON.stringify([user, props])} {...props} />
  ) : null;
}

function RecipientDraftForm({
  entry,
  mandateId,
  contactIds,
  initialIndustries = [],
}: OfficeRecipientDraftPanelProps) {
  const api = useCrmApi();
  const { text: crmText, language } = useCrmText();
  const officeText = recipientDraftText(language);
  const fields = useId();
  const held = useRef(false);
  const previewAttempt = useRef<{ input: string; id: string }>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string>();
  const [options, setOptions] = useState<Options>();
  const [industries, setIndustries] = useState(initialIndustries);
  const [senderId, setSenderId] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [decision, setDecision] = useState<Decision>();
  const [excluded, setExcluded] = useState<Skipped[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [unresolved, setUnresolved] = useState<string>();
  const [changed, setChanged] = useState(false);
  const sender = options?.senders.find((item) => senderKey(item) === senderId);

  async function submit(command: RecipientDraftRequest) {
    if (held.current) return;
    held.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const { data } = await api<{ data: RecipientDraftResponse }>(
        'officeRecipients/workspace',
        'POST',
        command,
      );
      setUnresolved(undefined);
      if (data.type === 'options') {
        setOptions(data);
      } else {
        if (command.type === 'preview' && data.type === 'review') {
          setExcluded(data.skipped);
          setNames(
            Object.fromEntries(data.eligible.map(({ id, name }) => [id, name])),
          );
        }
        setChanged(command.type !== 'preview' && data.type === 'review');
        setDecision(data);
      }
    } catch (failure) {
      if (command.type === 'confirm' || command.type === 'review') {
        setUnresolved(command.planId);
        setError(officeText('unverified'));
        return;
      }
      const { code, field } = errorCode(failure);
      setError(
        code === 'invalidInput' && field === 'selection'
          ? crmText('errors.invalidInput') + ' ' + officeText('industries')
          : crmText('errors.' + code),
      );
    } finally {
      held.current = false;
      setBusy(false);
    }
  }

  // The dialog mounts only after an explicit click. Fetch choices, never a draft.
  const optionError = useEffectEvent((failure: unknown) =>
    crmText('errors.' + errorCode(failure).code),
  );
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void api<{ data: Options }>(
      'officeRecipients/workspace',
      'POST',
      { type: 'options' },
      undefined,
      signal,
    ).then(
      ({ data }) => {
        if (signal.aborted) return;
        setOptions(data);
        setBusy(false);
      },
      (failure: unknown) => {
        if (signal.aborted) return;
        setError(optionError(failure));
        setBusy(false);
      },
    );
    return () => controller.abort();
  }, [api]);

  const skipped = [
    ...new Map(
      [...excluded, ...(decision?.skipped ?? [])].map((item) => [
        item.id,
        item,
      ]),
    ).values(),
  ];

  return (
    <div className='grid gap-4'>
      {error && (
        <p role='alert' className='text-sm text-destructive'>
          {error}
        </p>
      )}
      {!options && (
        <PendingButton
          className='justify-self-start'
          busy={busy}
          onClick={() => void submit({ type: 'options' })}
        >
          {busy ? crmText('loading') : officeText('open')}
        </PendingButton>
      )}
      {unresolved && (
        <PendingButton
          busy={busy}
          className='justify-self-start'
          onClick={() => void submit({ type: 'review', planId: unresolved })}
        >
          {officeText('retry')}
        </PendingButton>
      )}
      {options && !decision && (
        <>
          <fieldset disabled={busy} className='min-w-0'>
            <legend className='mb-2 text-sm font-medium'>
              {officeText('industries')}
            </legend>
            <div className='grid max-h-44 gap-2 overflow-auto sm:grid-cols-2'>
              {options.industries.map((industry, index) => {
                const id = fields + '-industry-' + index;
                return (
                  <div className='flex items-center gap-2' key={industry}>
                    <Checkbox
                      id={id}
                      checked={industries.includes(industry)}
                      onCheckedChange={(checked) =>
                        setIndustries((values) =>
                          checked
                            ? [...values, industry]
                            : values.filter((value) => value !== industry),
                        )
                      }
                    />
                    <FieldLabel htmlFor={id}>
                      {crmText('options.' + industry)}
                    </FieldLabel>
                  </div>
                );
              })}
            </div>
          </fieldset>
          <OfficeSelect
            label={officeText('sender')}
            triggerClassName={mailChoiceTrigger}
            placeholder={officeText(
              options.senders.length ? 'chooseSender' : 'noSender',
            )}
            options={options.senders.map((item) => ({
              id: senderKey(item),
              name:
                item.address === item.mailbox
                  ? item.address
                  : item.address + ' (' + item.mailbox + ')',
            }))}
            id={fields + '-sender'}
            value={senderId}
            disabled={busy || !options.senders.length}
            onChange={(next) => setSenderId(next)}
          />
          <Field>
            <FieldLabel htmlFor={fields + '-subject'}>
              {officeText('subject')}
            </FieldLabel>
            <Input
              id={fields + '-subject'}
              value={subject}
              disabled={busy}
              maxLength={255}
              onChange={(event) => setSubject(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={fields + '-message'}>
              {officeText('text')}
            </FieldLabel>
            <Textarea
              id={fields + '-message'}
              value={message}
              disabled={busy}
              maxLength={100000}
              onChange={(event) => setMessage(event.target.value)}
            />
          </Field>
          <PendingButton
            className='justify-self-start'
            busy={busy}
            disabled={
              !sender ||
              !industries.length ||
              !subject.trim() ||
              !message.trim()
            }
            onClick={() => {
              if (!sender) return;
              const input = {
                selection: { entry, mandateId, contactIds, industries },
                sender: {
                  accountId: sender.accountId,
                  identityId: sender.identityId,
                },
                subject,
                text: message,
              };
              const fingerprint = JSON.stringify(input);
              if (previewAttempt.current?.input !== fingerprint)
                previewAttempt.current = {
                  input: fingerprint,
                  id: createUuid(),
                };
              const requestId = previewAttempt.current.id;
              void submit({ type: 'preview', requestId, ...input });
            }}
          >
            {officeText('preview')}
          </PendingButton>
        </>
      )}
      {!unresolved && decision?.type === 'review' && (
        <>
          {changed && (
            <p role='status' className='text-sm'>
              {officeText('reconfirm')}
            </p>
          )}
          {decision.eligible.length ? (
            <>
              <p className='break-words text-sm'>
                {officeText('sender')} · {decision.from}
              </p>
              <p className='break-words font-medium'>{decision.subject}</p>
              <p className='max-h-44 overflow-auto whitespace-pre-wrap break-words text-sm'>
                {decision.text}
              </p>
              <ul className='space-y-1 break-words text-sm'>
                {decision.eligible.map(({ id, name, address }) => (
                  <li key={id}>
                    {name} · {address}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className='text-sm'>{officeText('empty')}</p>
          )}
        </>
      )}
      {!unresolved && decision?.type === 'receipt' && (
        <p role='status' className='text-sm'>
          {decision.status === 'executed'
            ? officeText('saved') + ' · ' + decision.drafts.length
            : officeText('notSaved')}
        </p>
      )}
      {!unresolved && skipped.length > 0 && (
        <div className='space-y-1 break-words text-sm'>
          <p className='font-medium'>{officeText('skipped')}</p>
          <ul>
            {skipped.map(({ id, reason }) => (
              <li key={id}>
                {names[id] ? names[id] + ' · ' : ''}
                {officeText(reason)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!unresolved && decision && (
        <div className='flex flex-wrap gap-2'>
          {decision.type === 'review' &&
            decision.planId &&
            decision.approval && (
              <PendingButton
                busy={busy}
                onClick={() => {
                  if (decision.planId && decision.approval)
                    void submit({
                      type: 'confirm',
                      planId: decision.planId,
                      approval: decision.approval,
                      confirmed: true,
                    });
                }}
              >
                {officeText('confirm')}
              </PendingButton>
            )}
          {decision.type === 'receipt' && decision.drafts.length > 0 && (
            <Button variant='outline' render={<Link to='/mail' />}>
              {officeText('mailbox')}
            </Button>
          )}
          {decision.type === 'receipt' &&
            (decision.status === 'executing' ||
              decision.skipped.some(
                ({ reason }) => reason === 'unverified',
              )) && (
              <PendingButton
                busy={busy}
                variant='outline'
                onClick={() =>
                  void submit({ type: 'review', planId: decision.planId })
                }
              >
                {officeText('retry')}
              </PendingButton>
            )}
          <Button
            type='button'
            variant='outline'
            disabled={busy}
            onClick={() => {
              previewAttempt.current = null;
              setOptions(undefined);
              setSenderId('');
              setDecision(undefined);
              setExcluded([]);
              setNames({});
              setChanged(false);
              void submit({ type: 'options' });
            }}
          >
            {officeText('newSelection')}
          </Button>
        </div>
      )}
    </div>
  );
}
