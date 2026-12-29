import { createUuid } from '@nocobase/app-client';
import type { useCrmApi } from '../../components/crm/api.js';

type Api = ReturnType<typeof useCrmApi>;
type Account = {
  id: string;
  address: string;
  provider: { type?: string; name?: string } | string;
};
export async function demoInbox(api: Api) {
  if (location.origin !== 'http://127.0.0.1:13914')
    throw Error('Local test instance required');
  const { user } = await api<{ user: { id: string; email: string } }>(
    'auth/get-session',
  );
  if (user.email !== 'admin@r14.invalid') throw Error('Local fixture required');
  const { data: accounts } = await api<{ data: Account[] }>('mail/accounts');
  const account = accounts.find(
    (a) =>
      a.address.endsWith('@demo.example') &&
      (typeof a.provider === 'string'
        ? a.provider === 'crm-demo'
        : a.provider.type === 'crm-demo' || a.provider.name === 'crm-demo'),
  );
  if (!account) throw Error('Demo mailbox required');
  const { data: messages } = await api<{
    data: {
      id: string;
      from?: { address: string };
      subject: string;
      draft: boolean;
    }[];
  }>('mail/messages?accountId=' + encodeURIComponent(account.id));
  return {
    ownerId: user.id,
    accountId: account.id,
    messages: messages.filter(
      (m) => !m.draft && m.from?.address.endsWith('.example') && m.subject,
    ),
  };
}
export type Inbox = Awaited<ReturnType<typeof demoInbox>>;
export async function writeDemoResult(
  api: Api,
  inbox: Inbox,
  name: string,
  output: { goal: string; channel: string; text: string },
  dueAt: string,
) {
  const { ownerId, accountId } = inbox;
  if (output.goal === 'O5') {
    const { data } = await api<{ data: { id: string } }>('tasks', 'POST', {
      ownerId,
      name,
      status: 'open',
      description: output.text,
      ...(dueAt && { dueAt: new Date(dueAt).toISOString() }),
    });
    return { id: data.id, label: output.channel };
  }
  if (output.goal === 'O4') {
    const { data } = await api<{ data: { id: string }[] }>(
      'mail/accounts/' + encodeURIComponent(accountId) + '/identities',
    );
    if (!data.length) throw Error('Demo identity missing');
    const draft = await api<{ data: { id: string } }>(
      'mail/messages/saveDraft',
      'POST',
      {
        accountId,
        identityId: data[0].id,
        idempotencyKey: createUuid(),
        subject: name,
        text: output.text,
        to: [],
      },
    );
    return { id: draft.data.id, label: 'E-Mail-Entwurf' };
  }
  throw Error('Unsupported output');
}
