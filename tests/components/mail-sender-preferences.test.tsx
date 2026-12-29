import {
  ClientApplicationContext,
  type ClientApplication,
} from '@nocobase/app-client';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import {
  mailClientToken,
  type MailAccountView,
  type MailComposeInput,
  type MailIdentity,
  type MailMessage,
  type MailProviderView,
  type MailSignature,
} from '@nocobase/app-plugin-mail/client';
import {
  EMPTY_MAIL_COMPOSER,
  MailWorkspaceComposer,
} from '@nocobase/app-plugin-mail/client/components';
import {
  TestI18nProvider,
  createTestI18nRuntime,
} from '@nocobase/i18n/testing';
import '@testing-library/jest-dom/vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MailSessionClient } from '../../client/components/crm/mail-session-scope.js';
import de from '../../node_modules/@nocobase/app-plugin-mail/client/locales/de-DE.js';
import fr from '../../node_modules/@nocobase/app-plugin-mail/client/locales/fr-FR.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

it.each([
  {
    locale: 'de-DE',
    resources: de,
    name: 'Synthetische Sachbearbeiterin',
    body: 'Mein Text',
  },
  {
    locale: 'fr-FR',
    resources: fr,
    name: 'Opératrice synthétique',
    body: 'Mon texte',
  },
])(
  'R23 composer · uses the mailbox signature and exact alias in $locale without requesting a microphone',
  async ({ locale, resources, name, body }) => {
    const runtime = await createTestI18nRuntime({
      locale,
      application: { namespace: '@nocobase/app-plugin-mail', resources },
      strict: false,
    });
    vi.useFakeTimers();

    const speech = vi.fn();
    const getUserMedia = vi.fn();
    vi.stubGlobal('SpeechRecognition', speech);
    vi.stubGlobal('webkitSpeechRecognition', speech);
    const oldMediaDevices = Object.getOwnPropertyDescriptor(
      navigator,
      'mediaDevices',
    );
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });
    try {
      const provider = {
        name: 'synthetic',
        type: 'synthetic',
        capabilities: { send: true },
      } as MailProviderView;
      const user = { id: 'Reader-' + locale };
      const accounts = ['personal', 'shared'].map<MailAccountView>((id) => ({
        id,
        userId: user.id,
        address: id + '@example.test',
        provider,
        scopes: [],
        status: 'active',
      }));
      const providers = [provider];
      const makeIdentity = (
        accountId: string,
        id: string,
        displayName: string,
        isPrimary = false,
      ): MailIdentity => ({
        accountId,
        id,
        displayName,
        isPrimary,
        canSend: true,
        address: id + '@example.test',
      });
      const main = makeIdentity('personal', 'main', name + ' · 1', true);
      const alias = makeIdentity('personal', 'alias', name + ' · 2');
      const shared = makeIdentity(
        'shared',
        'shared',
        name + ' · partagé',
        true,
      );
      const impostor = makeIdentity(
        'unbound',
        'foreign',
        'Unbound display name',
        true,
      );
      const identities = [main, alias, shared, impostor];
      const makeSignature = (
        accountId: string,
        text: string,
      ): MailSignature => ({
        accountId,
        id: accountId + '-signature',
        name: text,
        text,
        isDefault: true,
        createdAt: '2027-01-01T10:00:00.000Z',
        updatedAt: '2027-01-01T10:00:00.000Z',
      });
      const personalSignature = makeSignature('personal', 'PERSONAL SIGNATURE');
      const sharedSignature = makeSignature('shared', 'SHARED SIGNATURE');
      const unboundSignature = makeSignature('unbound', 'UNBOUND SIGNATURE');
      const mail = {
        // The canaries would appear under both accounts if the client trusted
        // the requested account argument instead of validating returned ownership.
        listSignatures: async () => [
          unboundSignature,
          sharedSignature,
          personalSignature,
        ],
        listIdentities: async () => identities,
        listTemplates: async () => [],
        getMessage: async (accountId: string, id: string) => {
          const saved = drafts.get(accountId);
          return saved?.id === id ? saved : undefined;
        },
        saveDraft: vi.fn(
          async (input: MailComposeInput): Promise<MailMessage> => {
            const selected = identities.find(
              ({ id, accountId }) =>
                id === input.identityId && accountId === input.accountId,
            )!;
            const saved: MailMessage = {
              id: input.accountId + '-draft',
              accountId: input.accountId,
              draft: true,
              draftRevision: input.draftRevision,
              providerMessageId: 'local-draft:' + input.draftKey,
              from: { address: selected.address, name: selected.displayName },
              subject: input.subject,
              text: input.text,
              html: input.html,
              to: input.to,
              cc: [],
              bcc: [],
              folderIds: ['drafts'],
              labelIds: [],
              replyTo: [],
              references: [],
              read: true,
              starred: false,
              todo: false,
              hasAttachments: false,
              attachments: [],
            };
            drafts.set(input.accountId, saved);
            return saved;
          },
        ),
        sendMessage: vi.fn(),
      };
      const drafts = new Map<string, MailMessage>();
      const auth = {
        useSession: {
          subscribe: () => () => {},
          get: () => ({
            data: { user, session: { id: 'Synthetic-' + locale } },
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
          return (
            token === authenticationClientToken || token === mailClientToken
          );
        },
        resolveIfCreated(token: unknown) {
          return this.has(token) ? this.resolve(token) : undefined;
        },
      };
      render(
        <TestI18nProvider runtime={runtime}>
          <ClientApplicationContext.Provider
            value={{ services } as unknown as ClientApplication}
          >
            <MailSessionClient>
              <MailWorkspaceComposer
                request={{
                  accountId: 'personal',
                  value: EMPTY_MAIL_COMPOSER,
                  attachments: [],
                }}
                accounts={accounts}
                providers={providers}
                onSelectAccount={() => undefined}
                onClose={() => undefined}
                onComplete={() => undefined}
              />
            </MailSessionClient>
          </ClientApplicationContext.Provider>
        </TestI18nProvider>,
      );
      const tick = (ms = 0) => act(async () => vi.advanceTimersByTimeAsync(ms));
      const from = () => screen.getByLabelText(resources.workspace.from);
      const subject = () =>
        screen.getByRole('textbox', { name: resources.workspace.subject });
      const switchTo = (sender: MailIdentity) =>
        fireEvent.change(from(), {
          target: { value: JSON.stringify([sender.accountId, sender.id]) },
        });

      await tick();
      expect(
        within(from())
          .getAllByRole('option')
          .map((option) => option.textContent),
      ).toEqual(
        [main, alias, shared].map(
          (item) => item.displayName + ' <' + item.address + '>',
        ),
      );
      expect(screen.getByText(personalSignature.text)).toBeVisible();
      expect(screen.queryByText(unboundSignature.text)).toBeNull();

      switchTo(alias);
      await tick();
      fireEvent.change(subject(), { target: { value: body } });
      await tick(2_100);
      expect(mail.saveDraft.mock.lastCall?.[0]).toMatchObject({
        accountId: 'personal',
        identityId: alias.id,
        subject: body,
      });
      expect(mail.saveDraft.mock.lastCall?.[0].text).toContain(
        personalSignature.text,
      );
      expect(drafts.get('personal')?.from?.name).toBe(alias.displayName);

      switchTo(shared);
      await tick();
      expect(screen.getByText(sharedSignature.text)).toBeVisible();
      expect(screen.queryByText(personalSignature.text)).toBeNull();
      fireEvent.change(subject(), { target: { value: body } });
      await tick(2_100);
      expect(mail.saveDraft.mock.lastCall?.[0]).toMatchObject({
        accountId: 'shared',
        identityId: shared.id,
        subject: body,
      });
      expect(mail.saveDraft.mock.lastCall?.[0].text).toContain(
        sharedSignature.text,
      );
      expect(mail.saveDraft.mock.lastCall?.[0].text).not.toContain(
        personalSignature.text,
      );
      expect(drafts.get('shared')?.from?.name).toBe(shared.displayName);
      expect(
        screen.queryByRole('button', {
          name: /mikro|diktat|dict[éea]|micro|speech/i,
        }),
      ).toBeNull();
      expect(speech).not.toHaveBeenCalled();
      expect(getUserMedia).not.toHaveBeenCalled();
      expect(mail.sendMessage).not.toHaveBeenCalled();
    } finally {
      if (oldMediaDevices)
        Object.defineProperty(navigator, 'mediaDevices', oldMediaDevices);
      else Reflect.deleteProperty(navigator, 'mediaDevices');
    }
  },
);
