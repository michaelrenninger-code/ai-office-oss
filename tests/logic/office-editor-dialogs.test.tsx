// @vitest-environment jsdom
import { it, expect, vi, beforeAll, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { OfficeSample } from '../../client/pages/settings/office-pilot.js';
import {
  EditorChat,
  CollisionPanel,
} from '../../client/pages/settings/office-editor-dialogs.js';
import { EditorContext } from '../../client/pages/settings/office-editor-context.js';
import { begin } from '../../client/pages/settings/office-recipe.js';
import { templates } from '../../client/pages/settings/office-templates.js';
import {
  fresh,
  outputDefaults,
  type Definition,
} from '../../client/pages/settings/office-draft.js';
import { OfficeOutputs } from '../../client/pages/settings/office-outputs.js';
import { OfficeState } from '../../client/pages/settings/office-state.js';
const api = vi.hoisted(() =>
  vi.fn(
    async (
      path: string,
      _method: string,
      input: { state: string; revision: number; sequence: number },
      _key?: string,
      _signal?: AbortSignal,
    ) =>
      path === 'systemSettings/officeFlows/state'
        ? {
            data: {
              state: input.state,
              revision: input.revision,
              sequence: input.sequence + 1,
            },
          }
        : {},
  ),
);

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
it('returns from the original to the same button, open section, test input and scroll position', async () => {
  const keyboard = userEvent.setup();
  const d = fresh('workflow').definition;
  d.event = 'E-Mail eingegangen';
  const p = 'office.r14.' + d.profileId + '.';
  render(
    <section id='sheet7'>
      <OfficeSample
        d={d}
        values={{
          [p + 'sample']: { kind: '0' },
          [p + '5.0']: { 'Aktionen je Profil': 'Mailtext, Anhänge' },
          [p + '2.0']: { 'Verbundene Dienste': 'Mail' },
        }}
        problem=''
        probes={vi.fn()}
      />
    </section>,
  );
  const sheet = document.getElementById('sheet7')!;
  const disclosure = screen.getByRole('button', {
    name: 'Eingaben & Gegenprobe',
  });
  await keyboard.click(disclosure);
  const input = screen.getByRole<HTMLInputElement>('textbox', {
    name: 'Testtext',
  });
  fireEvent.change(input, { target: { value: 'Eigene ungesicherte Probe' } });
  sheet.scrollTop = 185;
  const proof = screen.getByRole('button', { name: 'M-4 · Abs. 2' });
  proof.focus();
  await keyboard.keyboard('{Enter}');
  expect(sheet.scrollTop).toBe(0);
  await keyboard.keyboard('{Escape}');
  expect(sheet.scrollTop).toBe(185);
  expect(document.activeElement).toBe(proof);
  expect(input.value).toBe('Eigene ungesicherte Probe');
  expect(disclosure.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('textbox', { name: 'Testtext' })).toBe(input);
});
it('limits chat evidence and invalidates the probe before a changed question', () => {
  const draft = begin(templates[2].groups[0].entries[0]);
  draft.values.scope = ['Betreff', 'Beträge'];
  const apply = vi.fn(),
    invalidate = vi.fn();
  render(<EditorChat draft={draft} apply={apply} invalidate={invalidate} />);
  fireEvent.click(screen.getByText('Beleg ansehen'));
  expect(screen.getByText('Betreff · Angebot')).toBeTruthy();
  expect(screen.queryByText(/420 EUR/)).toBeNull();
  fireEvent.click(screen.getByText('Schließen'));
  fireEvent.click(screen.getByText('Chat testen'));
  fireEvent.change(screen.getByLabelText('Frage'), {
    target: { value: 'Betreff?' },
  });
  fireEvent.click(screen.getByText('Mit Musterdaten fragen'));
  expect(apply).toHaveBeenCalledWith({ questionText: 'Betreff?' });
  expect(invalidate).toHaveBeenCalled();
  expect(api).not.toHaveBeenCalled();
});
it('opens both targets and only acknowledges distinct paths without activation', () => {
  const draft = begin(templates[0].groups[0].entries[0]);
  const accept = vi.fn();
  const item = {
    id: 'x',
    name: 'A',
    revision: 2,
    from: 'Alt',
    to: 'Neu',
    same: false,
  };
  const panel = render(
    <CollisionPanel
      draft={draft}
      items={[item]}
      accept={accept}
      accepted={false}
    />,
  );
  fireEvent.click(screen.getByText('Überschneidung prüfen'));
  expect(screen.getByText(/V2 · Alt/)).toBeTruthy();
  expect(screen.getByText(/· Neu/)).toBeTruthy();
  fireEvent.click(screen.getByText('Beide Ablagen bestätigen'));
  expect(accept).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog')).toBeNull();
  panel.rerender(
    <CollisionPanel
      draft={draft}
      items={[{ ...item, same: true, to: 'Alt' }]}
      accept={accept}
      accepted={false}
    />,
  );
  fireEvent.click(screen.getByText('Überschneidung prüfen'));
  fireEvent.click(screen.getByText('Beide Ablagen bestätigen'));
  expect(accept).toHaveBeenCalledTimes(1);
  expect(api).not.toHaveBeenCalled();
});
it('keeps the profile in both links for every secondary area', () => {
  render(
    <MemoryRouter>
      <EditorContext profileId='abc' />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText('Facheinstellungen'));
  const buttons = document.querySelectorAll('[data-f7=section]');
  expect(buttons.length).toBe(8);
  buttons.forEach((b, i) => {
    fireEvent.click(b);
    const links = screen.getAllByRole('link');
    expect(links.length).toBe(2);
    links.forEach((a, j) =>
      expect(a.getAttribute('href')).toBe(
        '/settings?profile=abc&area=' + (i + 1) + '&topic=' + j,
      ),
    );
  });
});
it('requires separate confirmation for archive and sends the current sequence', async () => {
  const v = { ...fresh('automation'), revision: 3, sequence: 4 };
  const refresh = vi.fn(async () => ({}));
  render(<OfficeState version={v} versionPage refresh={refresh} />);
  fireEvent.click(screen.getByText('Archivieren'));
  fireEvent.click(screen.getByText('Abbrechen'));
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Archivieren'));
  fireEvent.click(screen.getByText('Archivierung bestätigen'));
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(api).toHaveBeenCalledWith(
    'systemSettings/officeFlows/state',
    'POST',
    {
      flowId: v.flowId,
      profileId: v.definition.profileId,
      revision: 3,
      sequence: 4,
      state: 'archived',
      confirm: true,
    },
    expect.stringMatching(/^\d{13}\.[a-f0-9-]{36}$/u),
    expect.any(AbortSignal),
  );
});

it('isolates confirmations and recovers the original state key after a lost response and user switch', async () => {
  api.mockClear();
  const v = { ...fresh('automation'), revision: 3, sequence: 4 };
  const refresh = vi.fn(async () => ({}));
  const controls = () => (
    <OfficeState version={v} versionPage refresh={refresh} />
  );
  const ui = render(controls());
  const open = () => fireEvent.click(screen.getByText('Archivieren'));
  const approve = () =>
    fireEvent.click(screen.getByText('Archivierung bestätigen'));
  open();
  session.user = 'bob';
  ui.rerender(controls());
  expect(screen.queryByText('Archivierung bestätigen')).toBeNull();
  session.user = 'alice';
  ui.rerender(controls());
  api.mockRejectedValueOnce(new Error('offline'));
  open();
  approve();
  expect(await screen.findByText('flowSaveUnknown')).toBeTruthy();
  expect(refresh).not.toHaveBeenCalled();
  session.user = 'bob';
  ui.rerender(controls());
  expect(screen.queryByText('flowSaveUnknown')).toBeNull();
  session.user = 'alice';
  ui.rerender(controls());
  expect(await screen.findByText('flowSaveUnknown')).toBeTruthy();
  open();
  approve();
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(api).toHaveBeenCalledTimes(2);
  expect(api.mock.calls[0].slice(0, 4)).toEqual(api.mock.calls[1].slice(0, 4));
});

it('O6 selects a recipient by slot and reopens it after its name is reused', () => {
  const original = '012345abcdef';
  const replacement = 'fedcba543210';
  const base = {
    ...fresh('chat').definition,
    goals: ['O6'],
    outputSettings: outputDefaults,
  };
  const patch = vi.fn<(change: Partial<Definition>) => void>();
  const first = new Map([
    [original, 'Prüfung'],
    [replacement, 'Prüfung'],
  ]);
  const ui = render(
    <OfficeOutputs d={base} agents={['Prüfung']} slots={first} patch={patch} />,
  );
  fireEvent.click(screen.getByRole('button', { name: /An Agent/ }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Prüfung · ' + original }),
  );
  expect(patch).toHaveBeenCalledWith({
    outputSettings: {
      ...outputDefaults,
      transfer: 'Prüfung',
      transferSlot: original,
    },
  });

  const saved = { ...base, ...patch.mock.calls[0]![0] };
  const renamed = new Map([
    [original, 'Neue Prüfung'],
    [replacement, 'Prüfung'],
  ]);
  ui.unmount();
  render(
    <OfficeOutputs
      d={saved}
      agents={['Prüfung', 'Neue Prüfung']}
      slots={renamed}
      patch={patch}
    />,
  );
  fireEvent.click(
    screen.getByRole('button', { name: /An Agent\s*Neue Prüfung/ }),
  );
  expect(
    screen
      .getByRole('button', { name: 'Neue Prüfung' })
      .getAttribute('aria-pressed'),
  ).toBe('true');
  expect(
    screen
      .getByRole('button', { name: 'Prüfung' })
      .getAttribute('aria-pressed'),
  ).toBe('false');
});
