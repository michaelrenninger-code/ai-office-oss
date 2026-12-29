import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  ClientApplicationContext,
  useService,
  type ClientApplication,
} from '@nocobase/app-client';
import {
  MailExtensions,
  mailExtensionsToken,
  type MailMessage,
} from '@nocobase/app-plugin-mail/client';
import { MailSession } from '../../client/pages/crm-mail/mail-session.js';
import { PlanCard } from '../../client/components/crm/plan-card.js';
import type { PlanView } from '../../client/components/crm/plans.js';

const state = vi.hoisted(() => ({
  api: vi.fn(),
  user: 'rep',
  session: 'session-one',
  grant: true,
  revision: 1,
}));

vi.mock('@nocobase/app-client', async (original) => ({
  ...(await original<typeof import('@nocobase/app-client')>()),
  useToaster: () => ({ show: vi.fn() }),
}));
vi.mock('@nocobase/app-plugin-authorization/client', () => ({
  useCan: () => ({ can: state.grant }),
  useAuthorizationRevision: () => state.revision,
}));
vi.mock('../../client/components/crm/mail-quarantine.js', () => ({
  MailQuarantineAside: () => <p>Existing quarantine extension</p>,
}));
vi.mock('../../client/components/crm/mail-session-client.js', () => ({
  useMailboxSessionKey: () => JSON.stringify([state.user, state.session]),
  useSessionMailClient: () => undefined,
}));
vi.mock('../../client/components/crm/api.js', async (original) => ({
  ...(await original<typeof import('../../client/components/crm/api.js')>()),
  useCrmApi: () => state.api,
  useCrmScopeKey: () => ['crm', state.user, 'de-DE'],
  useLiveSessionUserId: () => state.user,
  useCrmText: () => ({ language: 'de-DE', text: (key: string) => key }),
  useMetadata: () => ({ data: undefined }),
}));

const draft = {
  id: 'draft-step',
  op: 'mail.draft' as const,
  position: 1,
  ref: null,
  params: {},
  check: {
    entity: 'contacts' as const,
    id: null,
    name: '',
    changes: [],
    mail: {
      from: 'sender@example.test',
      to: ['peer@example.test'],
      cc: [],
      subject: 'Approved reply',
      text: 'Approved text',
      source: {
        kind: 'reply' as const,
        messageId: 'original',
        subject: 'Original subject',
        stamp: 'source-version',
      },
    },
  },
  status: 'failed' as const,
  result: { code: 'mailFailed', delivery: 'unknown' },
};
const unknown: PlanView = {
  id: 'p',
  title: 'Synthetic plan',
  summary: null,
  status: 'executed',
  revision: 2,
  proposerUserId: 'rep',
  deciderUserId: 'rep',
  decidedAt: '2027-01-01T10:00:00.000Z',
  agentId: null,
  agentName: null,
  runId: null,
  conversationId: null,
  failure: null,
  createdAt: '2027-01-01T09:00:00.000Z',
  expiresAt: '2037-01-02T09:00:00.000Z',
  titles: {},
  steps: [draft],
};
const stored: PlanView = {
  ...unknown,
  steps: [
    {
      ...draft,
      status: 'done',
      result: { draftId: 'native-draft', draftRevision: 1 },
    },
  ],
};
const checkName = 'Entwurf im Postfach prüfen';
const confirmed =
  'Entwurf im Postfach bestätigt. Dieser Schritt hat keine E-Mail versendet.';
const unresolved = 'Ob der Entwurf gespeichert wurde, ist ungeklärt.';

function view(plan: PlanView, client = new QueryClient()) {
  const element = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PlanCard plan={plan} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const rendered = render(element());
  return {
    client,
    rerender: () => rendered.rerender(element()),
    unmount: rendered.unmount,
  };
}

beforeEach(() => {
  state.api.mockReset();
  state.user = 'rep';
  state.session = 'session-one';
  state.grant = true;
  state.revision = 1;
});
afterEach(cleanup);

it('R29 card · reads the saved plan after response loss, then checks the draft independently and again after reopening', async () => {
  const waiting: PlanView = {
    ...unknown,
    status: 'pending',
    decidedAt: null,
    deciderUserId: null,
    steps: [{ ...draft, status: 'pending', result: null }],
  };
  state.api
    .mockRejectedValueOnce(new Error('Synthetic execution response loss'))
    .mockResolvedValueOnce({ data: unknown })
    .mockResolvedValueOnce({ data: unknown })
    .mockResolvedValueOnce({ data: stored });
  const first = view(waiting);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'plans.execute' }));
  await user.click(await screen.findByRole('button', { name: 'Stand prüfen' }));
  expect(await screen.findByText(unresolved)).toBeVisible();
  expect(screen.getByText('Antwort auf Original subject')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'plans.execute' })).toBeNull();

  await user.click(screen.getByRole('button', { name: checkName }));
  await waitFor(() => expect(state.api).toHaveBeenCalledTimes(3));
  expect(screen.getByText(unresolved)).toBeVisible();
  await user.click(screen.getByRole('button', { name: checkName }));
  expect(await screen.findByText(confirmed)).toBeVisible();
  expect(state.api.mock.calls.map(([path, method]) => [path, method])).toEqual([
    ['plans/p/execute', 'POST'],
    ['plans/p', 'GET'],
    ['plans/p?draft=refresh', 'GET'],
    ['plans/p?draft=refresh', 'GET'],
  ]);

  first.unmount();
  view(unknown, first.client);
  expect(screen.getByText(unresolved)).toBeVisible();
  expect(screen.queryByText(confirmed)).toBeNull();
  expect(state.api).toHaveBeenCalledTimes(4);
});

it('R29 card · discards a late receipt after a new session or grant loss and rejects replies for another revision', async () => {
  const delayedSession = Promise.withResolvers<{ data: PlanView }>();
  const delayedGrant = Promise.withResolvers<{ data: PlanView }>();
  state.api
    .mockReturnValueOnce(delayedSession.promise)
    .mockResolvedValueOnce({ data: { ...stored, revision: 99 } })
    .mockReturnValueOnce(delayedGrant.promise)
    .mockResolvedValueOnce({ data: stored });
  const page = view(unknown);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: checkName }));
  const oldSignal = state.api.mock.calls[0]?.[4] as AbortSignal;
  state.session = 'session-two';
  page.rerender();
  await act(async () => delayedSession.resolve({ data: stored }));
  expect(oldSignal.aborted).toBe(true);
  expect(screen.queryByText(confirmed)).toBeNull();

  await user.click(screen.getByRole('button', { name: checkName }));
  expect(
    await screen.findByText('Das Postfach konnte gerade nicht geprüft werden.'),
  ).toBeVisible();
  await user.click(screen.getByRole('button', { name: checkName }));
  state.grant = false;
  state.revision += 1;
  page.rerender();
  await act(async () => delayedGrant.resolve({ data: stored }));
  expect(screen.queryByText(confirmed)).toBeNull();
  expect(screen.queryByRole('button', { name: checkName })).toBeNull();

  state.grant = true;
  state.revision += 1;
  page.rerender();
  await user.click(screen.getByRole('button', { name: checkName }));
  expect(await screen.findByText(confirmed)).toBeVisible();
  state.user = 'another-person';
  page.rerender();
  expect(screen.queryByText(confirmed)).toBeNull();
  expect(screen.queryByRole('button', { name: checkName })).toBeNull();
});

it('A5 mailbox aside retries the same proposal and drops it when the session or selected source changes', async () => {
  sessionStorage.clear();
  const waiting: PlanView = {
    ...unknown,
    status: 'pending',
    decidedAt: null,
    deciderUserId: null,
    steps: [{ ...draft, status: 'pending', result: null }],
  };
  const message = {
    id: 'original',
    accountId: 'native-box',
    subject: 'Original subject',
    updatedAt: 'source-version',
  } as MailMessage;
  const late = Promise.withResolvers<unknown>();
  const preview = {
    data: {
      stamp: 'a'.repeat(64),
      subject: message.subject,
      replyRecipients: ['peer@example.test'],
      identities: [{ id: 'native-alias', address: 'sender@example.test' }],
      attachmentCount: 1,
      canForward: true,
      lastPlan: null,
    },
  };
  state.api
    .mockResolvedValueOnce(preview)
    .mockRejectedValueOnce(new Error('Lost proposal response'))
    .mockResolvedValueOnce({ data: waiting })
    .mockResolvedValueOnce({ data: { ...preview.data, lastPlan: waiting } })
    .mockReturnValueOnce(late.promise);
  const client = new QueryClient();
  const extensions = new MailExtensions();
  extensions.slots.messageAside.add({
    name: 'pre-existing',
    component: () => <p>Existing mail extension</p>,
  });
  const app = {
    services: {
      has: (token: unknown) => token === mailExtensionsToken,
      resolve: () => extensions,
      resolveIfCreated: () => extensions,
    },
  } as unknown as ClientApplication;

  function NativeAsides({ source }: { source: MailMessage }) {
    const registry = useService(mailExtensionsToken);
    return registry.slots.messageAside
      .list()
      .map(({ component: Component, name }) => (
        <Component key={name} message={source} addresses={[]} />
      ));
  }

  const view = (source = message) => (
    <QueryClientProvider client={client}>
      <ClientApplicationContext.Provider value={app}>
        <MemoryRouter>
          <MailSession quarantine>
            <NativeAsides source={source} />
          </MailSession>
        </MemoryRouter>
      </ClientApplicationContext.Provider>
    </QueryClientProvider>
  );
  const rendered = render(view());
  expect(screen.getByText('Existing mail extension')).toBeVisible();
  expect(screen.getByText('Existing quarantine extension')).toBeVisible();
  expect(state.api).not.toHaveBeenCalled();
  const user = userEvent.setup();
  await user.click(
    screen.getByRole('button', { name: 'Antwort als Entwurf planen' }),
  );
  expect(
    await screen.findByText('plans.mail.to · peer@example.test'),
  ).toBeVisible();
  expect(
    screen.getByText('Originalanhänge sind in diesem Planweg gesperrt.'),
  ).toBeVisible();
  await user.type(
    screen.getByRole('textbox', { name: 'Nachrichtentext' }),
    'My reply',
  );
  await user.click(
    screen.getByRole('button', { name: 'Plankarte vorbereiten' }),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Anfrage wiederholen' }),
  );
  expect(
    await screen.findByRole('button', { name: 'plans.execute' }),
  ).toBeVisible();
  const [first, retry] = state.api.mock.calls.slice(1, 3);
  expect(first.slice(0, 4)).toEqual(retry.slice(0, 4));
  expect(first[2]).toMatchObject({
    accountId: 'native-box',
    messageId: 'original',
    identityId: 'native-alias',
    kind: 'reply',
    text: 'My reply',
    stamp: preview.data.stamp,
  });
  expect(first[2]).not.toHaveProperty('to');

  state.session = 'different-personal-session';
  rendered.rerender(view());
  expect(screen.queryByRole('button', { name: 'plans.execute' })).toBeNull();
  await user.click(
    screen.getByRole('button', { name: 'Antwort als Entwurf planen' }),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Letzten Plan öffnen' }),
  );
  expect(screen.getByRole('button', { name: 'plans.execute' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Schließen' }));
  await user.click(
    screen.getByRole('button', { name: 'Weiterleitung als Entwurf planen' }),
  );
  rendered.rerender(view({ ...message, id: 'next-message' }));
  await act(async () => late.resolve(preview));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(state.api.mock.calls[4][4].aborted).toBe(true);
});
