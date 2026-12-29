import {
  AuthenticationProvider,
  authenticationClientToken,
  useAuthentication,
} from '@nocobase/app-plugin-authentication/client';
import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import {
  answerApi,
  renderWithApp,
  type ApiCall,
} from '@nocobase/app-testing/client';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import enUS from '../../client/locales/en-US.js';
import { AssistantDock } from '../../client/components/crm/assistant-dock.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import { routeKey } from '../../client/routing/route-navigation.js';
import { chatFake } from '../setup/agent-chat-fake.js';

const gate = vi.hoisted(() => ({
  hold: false,
  afterCreate: [] as Array<() => void>,
}));
vi.mock('@nocobase/app-plugin-agents/client/chat', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@nocobase/app-plugin-agents/client/chat')
    >();
  const { fakeChatModule } = await import('../setup/agent-chat-fake.js');
  const fake = fakeChatModule(actual);
  const getController =
    fake.useChatController as typeof actual.useChatController;
  return {
    ...fake,
    useChatController: () => {
      const controller = getController();
      return {
        ...controller,
        submissions: {
          ...controller.submissions,
          onUpdated: (
            callback: Parameters<typeof controller.submissions.onUpdated>[0],
          ) =>
            controller.submissions.onUpdated((...result) => {
              if (gate.hold) gate.afterCreate.push(() => callback(...result));
              else callback(...result);
            }),
        },
      };
    },
  };
});

function page(
  path: string,
  surface: 'app' | 'systemSettings' | 'personalSettings',
): AppClientRegisteredRoute {
  return {
    id: 'test:' + path,
    name: path,
    packageName: 'crm',
    source: 'application',
    surface,
    path,
    auth: 'required',
    authz: 'skip',
    componentLoader: async () => ({ default: () => null }),
  };
}
const users = page('/settings/users/:userId', 'systemSettings');
const routes = [
  users,
  page('/settings/models', 'systemSettings'),
  page('/settings/skills/:skillId', 'systemSettings'),
  page('/settings', 'systemSettings'),
  page('/settings/ordinary-app-route', 'app'),
  page('/me/preferences', 'personalSettings'),
];
const direct = '/settings/users/internal-id?token=sample-secret#form';
const label = 'Ask AI about this page';
const identity = (id: string, sessionId: string) => ({
  user: { id, name: id },
  session: { id: sessionId },
});
let session: ReturnType<typeof identity> | null;
let metadata: {
  userId: string;
  assistant: boolean;
  chat: boolean;
  assistantSwitch: boolean;
  assistantModels: string[];
  settings: { assistantDock: boolean };
};

function Navigation() {
  const auth = useAuthentication();
  return (
    <>
      <Link to='/settings/models'>Models</Link>
      <Link to={direct}>Return to user settings</Link>
      <Link to='/me/preferences'>Personal preferences</Link>
      <button onClick={() => void auth.refresh()}>Refresh session</button>
    </>
  );
}

async function renderAt(
  route = direct,
  denied: ReadonlySet<string> = new Set(),
) {
  return renderWithApp(
    <AuthenticationProvider>
      <RouteTreeProvider routes={routes} access={{ denied, loading: false }}>
        <Navigation />
        <AssistantDock />
      </RouteTreeProvider>
    </AuthenticationProvider>,
    {
      route,
      namespace: 'crm',
      namespaces: { crm: enUS },
      services: (app) => {
        app.container.instance(authenticationClientToken, {
          getSession: async () => ({ data: session }),
          useSession: {
            get: () => ({ data: session }),
            subscribe: () => () => undefined,
          },
        });
      },
      fetch: answerApi(({ method, path }: ApiCall) => {
        if (method === 'GET' && path === 'workspace') return { data: metadata };
        return new Response(null, { status: 404 });
      }),
    },
  );
}

async function open(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: label }));
}
const input = () =>
  screen.getByRole<HTMLTextAreaElement>('textbox', { name: label });
const send = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: 'Send' });

describe('the settings assistant entry', () => {
  beforeEach(() => {
    chatFake.reset();
    gate.hold = false;
    gate.afterCreate = [];
    session = identity('person-a', 'session-a');
    metadata = {
      userId: 'person-a',
      assistant: true,
      chat: true,
      assistantSwitch: true,
      assistantModels: ['openai/gpt-5'],
      settings: { assistantDock: true },
    };
  });

  it('submits the direct settings page and its offered model to the CRM assistant', async () => {
    const user = userEvent.setup();
    chatFake.pinned = [{ kind: 'companies', id: 'old-company' }];
    await renderAt();
    await open(user);
    expect(input().value).toBe('');
    expect(send().disabled).toBe(true);
    await user.type(input(), 'How do I review this setting?');
    await user.click(send());
    expect(chatFake.sent).toEqual([
      expect.objectContaining({
        content: 'How do I review this setting?',
        context: expect.objectContaining({
          route: '/settings/users/:userId',
          items: [],
        }),
      }),
    ]);
    expect(chatFake.created).toEqual([
      {
        agentId: 'online',
        source: 'crm-settings-users',
        config: { scope: ['crm'] },
        selectedModel: { modelService: 'openai', model: 'gpt-5' },
      },
    ]);
    expect(chatFake.opened).toEqual([{ conversationId: 'c1', view: 'chat' }]);
    expect(chatFake.pinned).toEqual([]);
  });

  it('starts blank when navigating away, returning and opening personal settings', async () => {
    const user = userEvent.setup();
    await renderAt();
    await open(user);
    await user.type(input(), 'Draft from user detail');
    await user.click(screen.getByRole('link', { name: 'Models' }));
    await open(user);
    expect(input().value).toBe('');
    await user.click(
      screen.getByRole('link', { name: 'Return to user settings' }),
    );
    await open(user);
    expect(input().value).toBe('');
    await user.click(
      screen.getByRole('link', { name: 'Personal preferences' }),
    );
    await open(user);
    expect(input().value).toBe('');
    expect(chatFake.sent).toEqual([]);
  });

  it('discards the delayed panel handoff after leaving the page', async () => {
    const user = userEvent.setup();
    gate.hold = true;
    await renderAt();
    await open(user);
    await user.type(input(), 'Question on user settings');
    await user.click(send());
    expect(gate.afterCreate).toHaveLength(1);
    await user.click(screen.getByRole('link', { name: 'Models' }));
    act(() => gate.afterCreate[0]?.());
    expect(chatFake.opened).toEqual([]);
    expect(chatFake.cleared).toBe(0);
    await open(user);
    expect(input().value).toBe('');
  });

  it('keeps the previous workspace and draft out of a new identity', async () => {
    const user = userEvent.setup();
    await renderAt();
    await open(user);
    await user.type(input(), 'Private to person A');
    session = identity('person-b', 'session-b');
    await user.click(screen.getByRole('button', { name: 'Refresh session' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: label })).toBeNull(),
    );
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(chatFake.sent).toEqual([]);
  });

  it('says why it is locked when the workspace offers no usable model', async () => {
    const user = userEvent.setup();
    metadata.assistantModels = ['removed/model'];
    await renderAt();
    await open(user);
    expect(screen.getByText('No AI model is set up yet')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(chatFake.sent).toEqual([]);
  });

  it('opens on a direct skill detail without sharing the skill identifier', async () => {
    const user = userEvent.setup();
    await renderAt('/settings/skills/example');
    await open(user);
    await user.type(input(), 'Where do I read skill versions?');
    await user.click(send());
    expect(chatFake.sent).toEqual([
      expect.objectContaining({
        context: expect.objectContaining({
          route: '/settings/skills/:skillId',
          items: [],
        }),
      }),
    ]);
  });

  it('omits the entry on the Office desk, a denied route and an app route', async () => {
    for (const [path, denied] of [
      ['/settings', new Set<string>()],
      ['/settings/ordinary-app-route', new Set<string>()],
      [direct, new Set([routeKey(users)])],
    ] as const) {
      const app = await renderAt(path, denied);
      expect(screen.queryByRole('button', { name: label })).toBeNull();
      app.unmount();
    }
    expect(chatFake.sent).toEqual([]);
  });
});
