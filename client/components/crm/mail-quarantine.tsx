import {
  useAuthorizationRevision,
  useCan,
} from '@nocobase/app-plugin-authorization/client';
import type { MailMessageAsideProps } from '@nocobase/app-plugin-mail/client';
import { useTranslation } from '@nocobase/i18n/client';
import { useLayoutEffect, useRef, useState } from 'react';
import { mailQuarantineCopy } from '../../locales/crm/mail-quarantine.js';
import type {
  MailQuarantineRequest,
  MailQuarantineResult,
} from '../../../server/providers/crm/mail-quarantine-contract.js';
import { Button } from '../ui/button.js';
import { useCrmApi } from './api.js';
import { useMailboxSessionKey } from './mail-session-client.js';

const MAIL_WORKSPACE = {
  resource: { type: 'page', id: 'mail.workspace' },
  action: 'access',
} as const;

export function MailQuarantineAside({ message }: MailMessageAsideProps) {
  const session = useMailboxSessionKey();
  const revision = useAuthorizationRevision();
  const access = useCan(MAIL_WORKSPACE);
  if (!session || !access.can || message.draft || message.scheduledSend)
    return null;
  return (
    <QuarantineMessage
      key={JSON.stringify([
        session,
        revision,
        message.accountId,
        message.id,
        message.updatedAt,
      ])}
      accountId={message.accountId}
      messageId={message.id}
    />
  );
}

function QuarantineMessage(
  target: Pick<MailQuarantineRequest, 'accountId' | 'messageId'>,
) {
  const api = useCrmApi();
  const { t, i18n } = useTranslation('crm');
  const language = i18n.language.split('-')[0];
  const copy =
    language === 'de'
      ? mailQuarantineCopy.de
      : language === 'zh'
        ? mailQuarantineCopy.zh
        : mailQuarantineCopy.en;
  const text = (key: keyof typeof copy) =>
    t('mailQuarantine.' + key, { defaultValue: copy[key] });
  const active = useRef<AbortController | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<MailQuarantineResult>();
  const [failed, setFailed] = useState(false);
  const [needsCheck, setNeedsCheck] = useState(false);
  useLayoutEffect(
    () => () => {
      active.current?.abort();
      active.current = undefined;
    },
    [],
  );

  async function run(action: MailQuarantineRequest['action']) {
    if (active.current) return;
    const confirms = action !== 'preview' && action !== 'reconcile';
    const input: MailQuarantineRequest | undefined = confirms
      ? result?.status === 'ready'
        ? { ...target, action, ticket: result.ticket }
        : undefined
      : { ...target, action };
    if (!input) return;
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setFailed(false);
    if (action !== 'reconcile') setResult(undefined);
    try {
      const { data } = await api<{ data: MailQuarantineResult }>(
        'officeMail/quarantine',
        'POST',
        input,
        undefined,
        request.signal,
      );
      if (active.current === request) {
        setResult(data);
        setNeedsCheck(false);
      }
    } catch {
      if (active.current === request) {
        setFailed(true);
        if (confirms) setNeedsCheck(true);
      }
    } finally {
      if (active.current === request) {
        active.current = undefined;
        setBusy(false);
      }
    }
  }

  return (
    <div className='space-y-2'>
      {result?.status === 'ready' ? (
        <>
          <dl className='grid gap-1 text-sm'>
            {(
              [
                ['mailbox', result.mailbox],
                ['sender', result.sender],
                ['recipient', result.recipient],
                ['subject', result.subject],
                ['fromFolder', result.fromFolder],
                ['toFolder', result.toFolder],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className='flex flex-wrap gap-x-2'>
                <dt className='text-muted-foreground'>{text(label)}</dt>
                <dd className='min-w-0 break-all'>{value}</dd>
              </div>
            ))}
          </dl>
          <div className='flex flex-wrap gap-2'>
            <Button size='sm' onClick={() => void run(result.action)}>
              {text(result.action)}
            </Button>
            {result.action === 'quarantine' && (
              <Button
                size='sm'
                variant='outline'
                onClick={() => void run('except')}
              >
                {text('except')}
              </Button>
            )}
            <Button
              size='sm'
              variant='ghost'
              onClick={() => setResult(undefined)}
            >
              {text('cancel')}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className='flex flex-wrap gap-2'>
            {!needsCheck && result?.status !== 'pending' && (
              <Button
                size='sm'
                variant='outline'
                disabled={busy}
                onClick={() => void run('preview')}
              >
                {text('preview')}
              </Button>
            )}
            <Button
              size='sm'
              variant='outline'
              disabled={busy}
              onClick={() => void run('reconcile')}
            >
              {text('reconcile')}
            </Button>
          </div>
          {busy && (
            <p role='status' className='text-sm'>
              {text('waiting')}
            </p>
          )}
          {failed && (
            <p role='alert' className='text-sm text-destructive'>
              {text(needsCheck ? 'confirmationUnverified' : 'failed')}
            </p>
          )}
          {result && !busy && (
            <p role='status' className='text-sm'>
              {text(result.status)}
            </p>
          )}
        </>
      )}
    </div>
  );
}
