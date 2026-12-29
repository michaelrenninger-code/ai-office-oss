import {
  ClientApplicationContext,
  type ClientApplication,
} from '@nocobase/app-client';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import {
  mailClientToken,
  type MailAccountView,
  type MailComposeInput,
  type MailMessage,
  type MailProviderView,
} from '@nocobase/app-plugin-mail/client';
import {
  EMPTY_MAIL_COMPOSER,
  MailWorkspaceComposer,
  type MailComposerRequest,
} from '@nocobase/app-plugin-mail/client/components';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { MailSessionClient } from '../../client/components/crm/mail-session-scope.js';

vi.mock('@nocobase/i18n/client', async (original) => {
  const t = (key: string, options?: { defaultValue?: string }) =>
    options?.defaultValue ?? key;
  return {
    ...(await original<typeof import('@nocobase/i18n/client')>()),
    useTranslation: () => ({ t }),
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  sessionStorage.clear();
});

it.each(['reply', 'forward'] as const)(
  'R22 native composer · keeps a pending %s and attachment with its mailbox through an account switch, late acknowledgement and reopen',
  async (mode) => {
    vi.useFakeTimers();
    const provider = {
      name: 'fixture',
      type: 'fixture',
      capabilities: { send: true },
    } as MailProviderView;
    const accounts = ['personal', 'shared'].map<MailAccountView>((id) => ({
      id,
      userId: 'reader',
      scopes: [],
      status: 'active',
      address: id + '@example.test',
      provider,
    }));
    const identity = (accountId: string, id: string, isPrimary = false) => ({
      accountId,
      id,
      canSend: true,
      isPrimary,
      address: id + '@example.test',
    });
    const main = identity('personal', 'personal', true);
    const alias = identity('personal', 'reply-alias');
    const shared = identity('shared', 'shared', true);
    let aliasAllowed = true;
    const firstSave = Promise.withResolvers<MailMessage>();
    const sharedSave = Promise.withResolvers<MailMessage>();
    const savedByAccount = new Map<string, MailMessage>();
    const source =
      mode === 'reply'
        ? { replyToMessageId: 'original' }
        : { forwardOfMessageId: 'original' };
    const mail = {
      listAccounts: async () => accounts,
      listIdentities: vi.fn(async (accountId: string) =>
        accountId === 'shared'
          ? [shared]
          : aliasAllowed
            ? [main, alias]
            : [main],
      ),
      listTemplates: async () => [],
      listSignatures: async () => [],
      getMessage: async (accountId: string, id: string) => {
        const draft = savedByAccount.get(accountId);
        return draft?.id === id ? draft : undefined;
      },
      saveDraft: vi.fn((draft: MailComposeInput) => {
        const prior = savedByAccount.get(draft.accountId);
        const id = prior?.id ?? draft.accountId + '-draft';
        const retained =
          prior?.attachments.filter((file) =>
            draft.retainedAttachmentIds?.includes(file.id),
          ) ?? [];
        const ack: MailMessage = {
          id,
          accountId: draft.accountId,
          draft: true,
          draftRevision: draft.draftRevision,
          providerMessageId:
            prior?.providerMessageId ?? 'local-draft:' + draft.draftKey,
          from: { address: draft.identityId + '@example.test' },
          to: draft.to,
          cc: draft.cc ?? [],
          bcc: draft.bcc ?? [],
          read: true,
          starred: false,
          todo: false,
          hasAttachments: Boolean(
            retained.length || draft.attachmentIds?.length,
          ),
          folderIds: ['drafts'],
          labelIds: [],
          replyTo: [],
          references: [],
          subject: draft.subject,
          text: draft.text,
          html: draft.html,
          draftSource: draft.accountId === 'personal' ? source : undefined,
          attachments: [
            ...retained,
            ...(draft.attachmentIds ?? []).map((attachmentId) => ({
              id: id + ':' + attachmentId,
              messageId: id,
              providerAttachmentId: attachmentId,
              outboundAttachmentId: attachmentId,
              fileName: 'attached.txt',
              contentType: 'text/plain',
              size: 3,
              inline: false,
            })),
          ],
        };
        savedByAccount.set(draft.accountId, ack);
        if (prior) return Promise.resolve(ack);
        return (draft.accountId === 'personal' ? firstSave : sharedSave)
          .promise;
      }),
      sendMessage: vi.fn(),
    };
    const auth = {
      useSession: {
        subscribe: () => () => {},
        get: () => ({
          data: { user: { id: 'reader' }, session: { id: 'session' } },
        }),
      },
    };
    const services = {
      resolve(token: unknown) {
        if (token === authenticationClientToken) return auth;
        if (token === mailClientToken) return mail;
        throw new Error('Unexpected fixture service');
      },
      has(token: unknown) {
        return token === authenticationClientToken || token === mailClientToken;
      },
      resolveIfCreated(token: unknown) {
        return this.has(token) ? this.resolve(token) : undefined;
      },
    };
    const providers = [provider];
    function open(request: MailComposerRequest) {
      return render(
        <ClientApplicationContext.Provider
          value={{ services } as unknown as ClientApplication}
        >
          <MailSessionClient>
            <MailWorkspaceComposer
              request={request}
              accounts={accounts}
              providers={providers}
              onSelectAccount={() => undefined}
              onClose={() => undefined}
              onComplete={() => undefined}
            />
          </MailSessionClient>
        </ClientApplicationContext.Provider>,
      );
    }
    const original = open({
      accountId: 'personal',
      value: {
        ...EMPTY_MAIL_COMPOSER,
        mode,
        relatedMessageId: 'original',
        fromAddress: alias.address,
        subject: 'List from personal mailbox',
        to: 'recipient@example.test',
        text: 'Personal body',
      },
      attachments: [],
      uploads: [
        {
          id: 'personal-upload',
          expiresAt: '2027-01-02T00:00:00.000Z',
          fileName: 'attached.txt',
          contentType: 'text/plain',
          size: 3,
        },
      ],
    });
    const tick = (ms = 0) => act(async () => vi.advanceTimersByTimeAsync(ms));
    const subject = () => screen.getByRole('textbox', { name: 'Subject' });
    await tick();
    await tick(2_100);
    expect(mail.saveDraft).toHaveBeenCalledTimes(1);
    expect(mail.saveDraft.mock.calls[0]?.[0]).toMatchObject({
      accountId: 'personal',
      identityId: alias.id,
      attachmentIds: ['personal-upload'],
      ...(mode === 'reply'
        ? { inReplyToMessageId: 'original' }
        : { forwardOfMessageId: 'original' }),
    });

    fireEvent.change(screen.getByLabelText('From address'), {
      target: { value: JSON.stringify(['shared', shared.id]) },
    });
    await tick();
    expect(subject()).toHaveValue('');
    fireEvent.change(subject(), { target: { value: 'Shared mailbox draft' } });
    await tick(2_100);
    expect(mail.saveDraft).toHaveBeenCalledTimes(2);
    expect(mail.saveDraft.mock.calls[1]?.[0]).toMatchObject({
      accountId: 'shared',
      identityId: shared.id,
      attachmentIds: [],
    });
    expect(
      mail.saveDraft.mock.calls[1]?.[0].inReplyToMessageId,
    ).toBeUndefined();
    expect(
      mail.saveDraft.mock.calls[1]?.[0].forwardOfMessageId,
    ).toBeUndefined();

    aliasAllowed = false;
    await act(async () => firstSave.resolve(savedByAccount.get('personal')!));
    expect(subject()).toHaveValue('Shared mailbox draft');
    expect(savedByAccount.get('shared')?.attachments).toEqual([]);

    fireEvent.change(screen.getByLabelText('From address'), {
      target: { value: JSON.stringify(['personal', alias.id]) },
    });
    await tick();
    expect(subject()).toHaveValue('List from personal mailbox');
    expect(screen.getByText('attached.txt')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Draft not saved');
    await act(async () => sharedSave.resolve(savedByAccount.get('shared')!));
    expect(subject()).toHaveValue('List from personal mailbox');
    expect(screen.getByRole('status')).toHaveTextContent('Draft not saved');

    const stored = savedByAccount.get('personal')!;
    const edit = {
      accountId: 'personal',
      value: {
        ...EMPTY_MAIL_COMPOSER,
        mode: 'edit' as const,
        draftMessageId: stored.id,
        draftRevision: stored.draftRevision,
        draftSource: stored.draftSource,
        fromAddress: stored.from?.address,
        to: 'recipient@example.test',
        subject: stored.subject,
        text: stored.text ?? '',
      },
      attachments: stored.attachments,
    };
    original.unmount();
    const reopened = open(edit);
    await tick();
    expect(subject()).toHaveValue('List from personal mailbox');
    expect(screen.getByText('attached.txt')).toBeVisible();
    fireEvent.change(subject(), {
      target: { value: 'Blocked alias substitution' },
    });
    await tick(2_100);
    expect(mail.saveDraft).toHaveBeenCalledTimes(2);
    expect(savedByAccount.get('personal')?.from?.address).toBe(alias.address);

    reopened.unmount();
    aliasAllowed = true;
    open(edit);
    await tick();
    fireEvent.change(subject(), {
      target: { value: 'Edited with restored alias' },
    });
    await tick(2_100);
    expect(mail.saveDraft).toHaveBeenCalledTimes(3);
    expect(mail.saveDraft.mock.calls[2]?.[0]).toMatchObject({
      accountId: 'personal',
      identityId: alias.id,
      draftMessageId: stored.id,
      retainedAttachmentIds: [stored.attachments[0]?.id],
    });
    expect(savedByAccount.get('personal')?.draftSource).toEqual(source);
    expect(mail.sendMessage).not.toHaveBeenCalled();
  },
);
