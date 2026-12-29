import { auditContract } from '../../server/providers/crm/office-auditor-contract.js';
// @vitest-environment jsdom
import { it, expect, vi, beforeAll, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { EditorContext } from '../../client/pages/settings/office-editor-context.js';
import { begin } from '../../client/pages/settings/office-recipe.js';
import { templates } from '../../client/pages/settings/office-templates.js';
const api = vi.hoisted(() => vi.fn(async () => ({})));
const session = vi.hoisted(() => ({ user: 'alice' }));
vi.mock('../../client/components/crm/api.js', async () => ({
  CrmReadAccess: (await import('react')).createContext(null),
  useCrmApi: () => api,
  useCrmText: () => ({ text: (key: string) => key }),
  useSessionUserId: () => session.user,
  useSessionUser: () => ({ id: session.user }),
}));
vi.mock('@nocobase/app-client', async (original) => ({
  ...(await original<typeof import('@nocobase/app-client')>()),
  createUuid: () => crypto.randomUUID(),
}));
beforeAll(() => {
  window.scrollTo = vi.fn();
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(cleanup);
import { EditorChat } from '../../client/pages/settings/office-editor-dialogs.js';
import { ProviderProbe } from '../../client/pages/settings/office-editor-provider.js';
import { personalTimestamp } from '../../client/pages/settings/office-field-data.js';
it('withdraws links when area access changes and binds the remaining profile', () => {
  const view = (areas: number[]) => (
    <MemoryRouter>
      <EditorContext profileId='abc' allowedAreas={areas} />
    </MemoryRouter>
  );
  const ui = render(view([2, 4]));
  fireEvent.click(screen.getByText('Facheinstellungen'));
  expect(
    screen.getAllByRole('link').map((a) => a.getAttribute('href')),
  ).toEqual([0, 1].map((n) => '/settings?profile=abc&area=2&topic=' + n));
  ui.rerender(view([4]));
  expect(screen.getAllByRole('link')[0].getAttribute('href')).toContain(
    'area=4',
  );
  ui.rerender(view([]));
  expect(screen.queryByRole('link')).toBeNull();
});
it('withdraws open evidence when permission is lost', () => {
  const draft = begin(templates[2].groups[0].entries[0]);
  draft.values.scope = ['Betreff', 'Beträge'];
  const view = (permitted: string[]) => (
    <EditorChat
      draft={draft}
      permitted={permitted}
      apply={vi.fn()}
      invalidate={vi.fn()}
    />
  );
  const ui = render(view(['Betreff']));
  fireEvent.click(screen.getByText('Beleg ansehen'));
  expect(screen.getByText('Betreff · Angebot')).toBeTruthy();
  ui.rerender(view([]));
  expect(screen.queryByText('Betreff · Angebot')).toBeNull();
});
const nativeSelection = {
  modelService: 'local',
  models: [{ alias: 'Lokal', model: 'text' }],
  tasks: ['Chat'],
};
const nativeDirectory = {
  data: [
    {
      name: 'local',
      title: 'Synthetisch',
      enabled: true,
      models: [{ kind: 'chat', value: 'text', label: 'Text' }],
    },
  ],
};

it('requires a new native probe after a profile change and omits the credential value', async () => {
  api.mockClear();
  api
    .mockResolvedValueOnce({
      data: {
        selection: nativeSelection,
        bound: true,
        available: true,
        revision: 3,
      },
    })
    .mockResolvedValueOnce(nativeDirectory)
    .mockResolvedValueOnce({
      data: { valid: true, evidence: 'evidence', revision: 3 },
    });
  const view = (profileId: string) => (
    <ProviderProbe
      values={{
        Schlüssel: 'unsent-test-value',
        Modelle: 'Lokal',
        Aufgaben: 'Chat',
      }}
      profileId={profileId}
      slot=''
    />
  );
  const ui = render(view('one'));
  fireEvent.click(screen.getByText('Native Modelldienste laden'));
  fireEvent.click(await screen.findByText('Modellreferenz prüfen'));
  await screen.findByText('Modellreferenz übernehmen');
  expect(api).toHaveBeenLastCalledWith(
    'systemSettings/officeFlows/provider',
    'POST',
    {
      profileId: 'one',
      slot: '',
      action: 'check',
      candidate: {
        ...nativeSelection,
        kind: 'native',
      },
    },
  );
  expect(JSON.stringify(api.mock.calls)).not.toContain('unsent-test-value');
  ui.rerender(view('two'));
  expect(screen.queryByText('Modellreferenz übernehmen')).toBeNull();
});
it('converts the trial date in the personal zone across midnight and rejects unknown zones', () => {
  const at = '2026-12-17T23:15:00Z';
  expect(
    personalTimestamp(at, {
      Datumsformat: 'JJJJ-MM-TT',
      Zeitzone: 'Europe/Berlin',
    }),
  ).toContain('2026-12-18');
  expect(personalTimestamp(at, { Zeitzone: 'invalid' })).toContain('prüfen');
});
import { OfficeState } from '../../client/pages/settings/office-state.js';
import { fresh } from '../../client/pages/settings/office-draft.js';
import { prepare } from '../../client/pages/settings/office-recipe.js';
it('requires current collision consent, resets an open confirmation on revision change and blocks the same path', async () => {
  api.mockClear();
  const base = fresh('automation');
  const current = {
    ...base,
    definition: prepare(
      base.definition,
      begin(templates[0].groups[0].entries[0]),
    ),
    revision: 1,
    sequence: 1,
  };
  const other = {
    ...structuredClone(current),
    flowId: crypto.randomUUID(),
    active: true,
  };
  const refresh = vi.fn(async () => ({}));
  const view = () => (
    <OfficeState version={{ ...current }} others={[other]} refresh={refresh} />
  );
  const ui = render(view());
  const open = () => fireEvent.click(screen.getByText('Für Test aktivieren'));
  const approve = () =>
    document.querySelector<HTMLButtonElement>('[data-control-id=approve]');
  open();
  expect(approve()?.disabled).toBe(true);
  expect(screen.getByRole('alert').textContent).toContain('Gleiches Ziel');
  other.definition.outputSettings!.folder = 'Andere';
  ui.rerender(view());
  fireEvent.click(screen.getByRole('checkbox'));
  expect(approve()?.disabled).toBe(true);
  expect(
    screen.getByText('Gespeicherte Fassung prüfen').hasAttribute('disabled'),
  ).toBe(false);
  other.sequence++;
  ui.rerender(view());
  expect(approve()?.disabled).toBe(true);
  current.revision++;
  ui.rerender(view());
  expect(approve()).toBeNull();
  open();
  fireEvent.click(screen.getByRole('checkbox'));
  const proofId = crypto.randomUUID();
  api.mockResolvedValueOnce({
    data: {
      proofId,
      flowId: current.flowId,
      coverage: {
        scope: 'personalProfile',
        liveModel: 'notChecked',
        modelBinding: 'simulationBinding',
        namedAgent: false,
        automationIsolation: true,
        toolReplyRejected: null,
      },
      profileId: current.definition.profileId,
      revision: current.revision,
      sequence: current.sequence,
      passed: true,
      suite: auditContract.version,
      cases: auditContract.cases.map((id) => ({ id, passed: true })),
    },
  });
  fireEvent.click(screen.getByText('Gespeicherte Fassung prüfen'));
  await screen.findByText('Prüfung bestanden');
  expect(approve()?.disabled).toBe(false);
  expect(refresh).not.toHaveBeenCalled();
  api.mockResolvedValueOnce({
    data: {
      state: 'active',
      revision: current.revision,
      sequence: current.sequence + 1,
    },
  });
  fireEvent.click(approve()!);
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(api).toHaveBeenCalledWith(
    'systemSettings/officeFlows/state',
    'POST',
    expect.objectContaining({
      revision: 2,
      state: 'active',
      proofId,
      acknowledged: [other.flowId + ':1:2'],
    }),
    expect.stringMatching(/^\d{13}\.[a-f0-9-]{36}$/u),
    expect.any(AbortSignal),
  );
});
it('confirms native withdrawal separately when the saved service is unavailable', async () => {
  api.mockClear();
  api
    .mockResolvedValueOnce({
      data: { bound: true, valid: false, available: false, revision: 2 },
    })
    .mockResolvedValueOnce({ data: [] })
    .mockImplementation(async (path: string) => ({
      data:
        path === 'agents/services'
          ? []
          : {
              bound: false,
              valid: false,
              available: false,
              revision: 3,
              bindingStatus: 'revoked',
            },
    }));
  const view = (profileId: string) => (
    <ProviderProbe
      values={{ Freigabe: 'Gesperrt' }}
      profileId={profileId}
      slot=''
    />
  );
  const ui = render(view('one'));
  fireEvent.click(screen.getByText('Native Modelldienste laden'));
  await screen.findByText(
    'Gespeicherte Modellreferenz derzeit nicht verfügbar.',
  );
  expect(screen.getByText('Modell nicht verbunden')).toBeTruthy();
  expect(screen.getByText(/von Hand bearbeiten/)).toBeTruthy();
  fireEvent.click(screen.getByText('Modellreferenz sperren'));
  expect(api).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText('Sperre bestätigen'));
  await screen.findByText('Modellreferenz gesperrt.');
  expect(api).toHaveBeenNthCalledWith(
    3,
    'systemSettings/officeFlows/provider',
    'POST',
    { profileId: 'one', slot: '', action: 'revoke', expectedRevision: 2 },
  );
  ui.rerender(view('two'));
  expect(screen.queryByText('Modellreferenz gesperrt.')).toBeNull();
});
