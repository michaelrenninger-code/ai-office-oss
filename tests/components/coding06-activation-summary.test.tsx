import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ActivationSummary } from '../../client/pages/settings/office-activation-summary.js';
import {
  fresh,
  outputDefaults,
  sourceDefaults,
  type Version,
} from '../../client/pages/settings/office-draft.js';
import { OfficeState } from '../../client/pages/settings/office-state.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import { auditContract } from '../../server/providers/crm/office-auditor-contract.js';
import deDE from '../../client/locales/de-DE.js';

const proofId = 'a82a56d1-92ed-45ae-8a64-28dff26e3d11';

function definition() {
  const draft = fresh('automation');
  return {
    ...draft,
    revision: 4,
    sequence: 2,
    definition: {
      ...draft.definition,
      profileName: 'Synthetisches Testprofil',
      name: 'Belegprüfung',
      instructions: 'Beleg und Rückfrage für den manuellen Test vorbereiten.',
      goals: ['O2', 'O5'],
      mapping: [{ table: 'Prüfung', field: 'Beleg-ID', source: 'Id' }],
      sourceSettings: {
        ...sourceDefaults,
        parts: ['Mailtext'],
        except: 'Keine Belege aus dem Privatkonto',
      },
      outputSettings: {
        ...outputDefaults,
        task: 'Prüffall sichten',
        owner: 'Ich',
      },
    },
  };
}

async function setup(first = definition()) {
  const user = userEvent.setup();
  const refresh = vi.fn(async () => {});
  const calls = vi.fn();
  const pending = new Map<number, Promise<void>>();
  const surface = (version: Version, others: Version[] = []) => (
    <main style={{ width: 320 }}>
      <OfficeState version={version} others={others} refresh={refresh} />
    </main>
  );
  const app = await renderWithApp(surface(first), {
    application: { namespace: 'crm', resources: deDE },
    locale: 'de-DE',
    services(app) {
      app.container.instance(authenticationClientToken, {
        getSession: async () => ({
          data: {
            user: { id: 'opaque-user-id', name: 'Synthetischer Prüfer' },
          },
        }),
      } as never);
    },
    fetch: answerApi(async ({ path, json }) => {
      calls(path, json);
      if (path.endsWith('/checkRevision')) {
        await pending.get(calls.mock.calls.length);
        return {
          data: {
            ...(json as object),
            proofId,
            suite: auditContract.version,
            passed: true,
            cases: auditContract.cases.map((id) => ({ id, passed: true })),
            coverage: {
              scope: 'personalProfile',
              liveModel: 'notChecked',
              modelBinding: 'notRequired',
              namedAgent: false,
              automationIsolation: true,
              toolReplyRejected: null,
            },
          },
        };
      }
      if (path.endsWith('/state')) {
        const input = json as { revision: number; sequence: number };
        return {
          data: {
            state: 'active',
            revision: input.revision,
            sequence: input.sequence + 1,
          },
        };
      }
      return new Response(null, { status: 404 });
    }),
  });
  const button = (name: string) =>
    screen.getByRole('button', { name, exact: true });
  const open = async () =>
    user.click(
      await screen.findByRole('button', { name: 'Für Test aktivieren' }),
    );
  const audit = async () => user.click(button('Gespeicherte Fassung prüfen'));
  const confirm = () => button('Aktivierung bestätigen');
  return {
    user,
    open,
    audit,
    confirm,
    calls,
    pending,
    refresh,
    update: (version: Version, others?: Version[]) =>
      app.rerender(surface(version, others)),
  };
}

it('names the actual one-version status change, configured sources and goals before a separate confirmation', async () => {
  const version = definition();
  const { user, open, audit, confirm, calls, refresh } = await setup(version);
  await open();
  const summary = within(
    screen.getByRole('region', { name: 'Umfang der Bestätigung' }),
  );
  for (const note of [
    'Synthetischer Prüfer',
    'Manuellen Testbetrieb freigeben',
    'Beleg und Rückfrage für den manuellen Test vorbereiten.',
    'E-Mail · Mailtext',
    'Synthetisches Testprofil · Belegprüfung',
    'Tabellenänderung · Prüfung · Beleg-ID',
    'Nachverfolgung · Prüffall sichten · Ich',
    'V4 · Statusstand 2',
    'Testbetrieb aus → für manuelle Tests aktiv',
    'Keine Belege aus dem Privatkonto',
  ])
    expect(summary.getByText(note, { exact: true })).toBeVisible();
  expect(
    summary.getByText(
      /0 · Lokale Statusänderung ohne Modell- oder Anbieteraufruf/u,
    ),
  ).toBeVisible();
  expect(
    summary.getByText(/Einmalig für diese Fassung und diesen Statusstand/u),
  ).toBeVisible();
  expect(
    summary.getByText(/Neue Teststarts lassen sich pausieren/u),
  ).toBeVisible();
  expect(
    summary.getByText(/Jeder Teststart ist eine eigene Entscheidung/u),
  ).toBeVisible();
  expect(summary.queryByText(/opaque-user-id|Anhänge/u)).toBeNull();
  expect(calls).not.toHaveBeenCalled();
  expect(confirm()).toBeDisabled();

  await audit();
  await screen.findByText('Prüfung bestanden');
  expect(calls).toHaveBeenCalledTimes(1);
  expect(confirm()).toBeEnabled();
  await user.click(confirm());
  expect(calls).toHaveBeenCalledTimes(2);
  expect(calls.mock.calls[1]).toEqual([
    'systemSettings/officeFlows/state',
    {
      profileId: version.definition.profileId,
      flowId: version.flowId,
      revision: 4,
      sequence: 2,
      state: 'active',
      confirm: true,
      proofId,
    },
  ]);
  expect(refresh).toHaveBeenCalledOnce();
});

it('withdraws a passed review on same-version input, dependency and grant changes', async () => {
  const version = definition();
  const { open, audit, confirm, calls, update } = await setup(version);
  await open();
  await audit();
  await screen.findByText('Prüfung bestanden');
  update({
    ...version,
    definition: {
      ...version.definition,
      instructions: 'Geänderter Prüfauftrag',
    },
  });
  expect(screen.queryByText('Prüfung bestanden')).toBeNull();
  expect(confirm()).toBeDisabled();
  expect(screen.getByText(/Der Prüfstand hat sich geändert/u)).toBeVisible();
  expect(calls).toHaveBeenCalledTimes(1);

  await audit();
  await screen.findByText('Prüfung bestanden');
  const writer = definition();
  const changed = {
    ...version,
    definition: {
      ...version.definition,
      instructions: 'Geänderter Prüfauftrag',
    },
  };
  update(changed, [
    {
      ...writer,
      active: true,
      definition: {
        ...writer.definition,
        profileId: changed.definition.profileId,
      },
    },
  ]);
  expect(screen.queryByText('Prüfung bestanden')).toBeNull();
  expect(confirm()).toBeDisabled();

  await audit();
  await screen.findByText('Prüfung bestanden');
  await act(async () => withdrawTrialAccess(version.definition.profileId));
  expect(confirm()).toBeDisabled();
  expect(screen.queryByText('Prüfung bestanden')).toBeNull();
  expect(
    calls.mock.calls.every(([path]) => path.endsWith('/checkRevision')),
  ).toBe(true);
});

it.each(['flowId', 'profileId', 'revision', 'sequence'] as const)(
  'ignores a late review after the active %s changes',
  async (field) => {
    const version = definition();
    const deferred = Promise.withResolvers<void>();
    const { open, audit, confirm, calls, pending, update } =
      await setup(version);
    pending.set(1, deferred.promise);
    await open();
    await audit();
    expect(calls).toHaveBeenCalledOnce();
    const other = definition();
    const changed =
      field === 'profileId'
        ? {
            ...version,
            definition: {
              ...version.definition,
              profileId: other.definition.profileId,
            },
          }
        : field === 'flowId'
          ? { ...version, flowId: other.flowId }
          : { ...version, [field]: (version[field] ?? 0) + 1 };
    update(changed);
    await open();
    await act(async () => deferred.resolve());
    expect(screen.queryByText('Prüfung bestanden')).toBeNull();
    expect(confirm()).toBeDisabled();
    expect(calls).toHaveBeenCalledTimes(1);
  },
);

it.each([
  ['en-US', 'Confirmation scope', 'Signed-in user', 'Confirmation cost limit'],
  ['zh-CN', '确认范围', '当前登录用户', '确认操作的费用上限'],
])(
  'localizes a safe actor fallback and cost label in %s',
  async (language, title, actor, cost) => {
    await renderWithApp(
      <ActivationSummary version={definition()} language={language} />,
      { locale: language },
    );
    const preview = within(screen.getByRole('region', { name: title }));
    expect(preview.getByText(actor, { exact: true })).toBeVisible();
    expect(preview.getByText(cost, { exact: true })).toBeVisible();
  },
);
