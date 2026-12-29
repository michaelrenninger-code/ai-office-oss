import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import {
  answerApi,
  renderWithApp,
  type ApiCall,
} from '@nocobase/app-testing/client';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { Version } from '../../client/pages/settings/office-draft.js';
import { KnowledgeReview } from '../../client/pages/settings/office-knowledge-review.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';

const version: Version = {
  flowId: '4bf4248b-82b6-4115-86aa-32a33576c704',
  revision: 3,
  active: true,
  sequence: 2,
  definition: {
    name: 'Synthetische Prüfung',
    profileName: 'Fachprofil',
    profileId: 'ee2c1f97-8ac8-4086-9cca-75d69a1482de',
    kind: 'workflow',
    start: 'manual',
    event: '',
    instructions: '',
    goals: ['O1'],
    mapping: [],
    steps: [
      {
        id: '472a8424-3c83-4d34-a1ce-d0e052c66bf1',
        type: 'Agent',
        instruction: '',
        scope: ['Anhang'],
        agent: 'Prüfung',
        model: 'Lokal',
        action: 'Lesen',
        pdf: true,
        rule: 'Eindeutiger Treffer',
        yes: 'Weiter',
        no: 'Stopp',
        many: 'Stopp',
        days: 1,
        stop: 'Nie',
        after: 'Weiter',
      },
    ],
  },
};
const stamp = '0'.repeat(64);
const checksum = '1'.repeat(64);
const index = {
  status: 'ready',
  view: 'index',
  version: stamp,
  hits: [{ fact: 'Menge', index: 0 }],
};
const citation = {
  status: 'ready',
  view: 'source',
  version: stamp,
  index: 0,
  source: {
    kind: 'knowledge',
    scope: 'profile',
    revision: 4,
    documentId: '563175d0-4174-42a3-9a9f-d8ff2b6cab58',
    fact: 'Menge',
    field: 'quantity',
    value: 95,
    digest: checksum,
    at: '2026-12-26T14:00:00.000Z',
  },
};

async function setup(respond: (call: ApiCall) => unknown) {
  let identity = 'owner';
  const subscribers = new Set<() => void>();
  const user = userEvent.setup();
  const calls: ApiCall[] = [];
  await renderWithApp(<KnowledgeReview version={version} owner='owner' />, {
    locale: 'de-DE',
    fetch: answerApi((call) => {
      calls.push(call);
      return respond(call);
    }),
    services(app) {
      app.container.instance(authenticationClientToken, {
        useSession: {
          get: () => ({ data: { user: { id: identity } } }),
          subscribe(listener: () => void) {
            subscribers.add(listener);
            return () => subscribers.delete(listener);
          },
        },
      });
    },
  });
  return {
    user,
    calls,
    switchAccount: () =>
      act(() => {
        identity = 'other';
        for (const listener of subscribers) listener();
      }),
  };
}

it('shows the pinned release and source only after each explicit server check', async () => {
  const { user, calls } = await setup(({ query }) => ({
    data: query?.index ? citation : index,
  }));
  expect(calls).toEqual([]);
  expect(screen.getByText('Gespeicherte Fassung 3')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Quellen prüfen' }));
  expect(await screen.findByText(stamp)).toBeTruthy();
  expect(screen.queryByText('95')).toBeNull();
  await user.click(
    await screen.findByRole('button', { name: /Quelle prüfen · Menge/ }),
  );
  expect(await screen.findByText('95')).toBeTruthy();
  expect(screen.getByText('Quellenfassung')).toBeTruthy();
  expect(screen.getByText(checksum)).toBeTruthy();
  const query = {
    flowId: version.flowId,
    profileId: version.definition.profileId,
    revision: '3',
  };
  expect(calls).toEqual([
    expect.objectContaining({ method: 'GET', path: 'officeKnowledge', query }),
    expect.objectContaining({
      method: 'GET',
      path: 'officeKnowledge',
      query: { ...query, knowledgeVersion: stamp, index: '0' },
    }),
  ]);
});

it('removes prior hits when rechecking revoked sources or switching account', async () => {
  let state = 'ready';
  const { user, switchAccount } = await setup(() => ({
    data:
      state === 'ready'
        ? index
        : state === 'conflict'
          ? { status: 'conflict' }
          : { status: 'blocked', reason: 'sourceUnavailable' },
  }));
  const check = () =>
    user.click(screen.getByRole('button', { name: 'Quellen prüfen' }));
  await check();
  await screen.findByText(stamp);
  state = 'revoked';
  await user.click(
    screen.getByRole('button', { name: /Quelle prüfen · Menge/ }),
  );
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Mindestens eine Pflichtquelle',
  );
  expect(screen.queryByText(stamp)).toBeNull();
  state = 'conflict';
  await check();
  expect(
    await screen.findByText(/Pflichtquellen widersprechen sich/),
  ).toBeTruthy();
  switchAccount();
  expect(screen.queryByText('Wissensquellen')).toBeNull();
});

it('discards an in-flight reply when this profile is withdrawn in the editor', async () => {
  const reply = Promise.withResolvers<unknown>();
  const { user } = await setup(() => reply.promise);
  await user.click(screen.getByRole('button', { name: 'Quellen prüfen' }));
  expect(await screen.findByText('Quellen werden geprüft …')).toBeTruthy();
  act(() => withdrawTrialAccess(version.definition.profileId));
  await act(async () => reply.resolve({ data: index }));
  expect(screen.queryByText(stamp)).toBeNull();
  expect(screen.getByRole('button', { name: 'Quellen prüfen' })).toBeEnabled();
});

it('discards the displayed index when the other session has a different knowledge version', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    let current = index;
    const { user, calls } = await setup(() => ({ data: current }));
    await user.click(screen.getByRole('button', { name: 'Quellen prüfen' }));
    expect(await screen.findByText(stamp)).toBeTruthy();
    current = {
      ...index,
      version: '2'.repeat(64),
      hits: [{ fact: 'Andere Quelle', index: 0 }],
    };
    await act(() => vi.advanceTimersByTimeAsync(15000));
    expect(
      await screen.findByText(/Mindestens eine Pflichtquelle ist gesperrt/),
    ).toBeTruthy();
    expect(screen.queryByText(stamp)).toBeNull();
    expect(screen.queryByText('Andere Quelle')).toBeNull();
    expect(calls).toHaveLength(2);
  } finally {
    vi.useRealTimers();
  }
});
