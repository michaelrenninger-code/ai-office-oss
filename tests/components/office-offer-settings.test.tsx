import { chooseTransferValue } from './helpers/transfer-select.js';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import deDE from '../../client/locales/de-DE.js';
import enUS from '../../client/locales/en-US.js';
import zhCN from '../../client/locales/zh-CN.js';
import { expect, it, vi } from 'vitest';
import {
  outputDefaults,
  sourceDefaults,
  type Definition,
  type Version,
} from '../../client/pages/settings/office-draft.js';
import { reviewedFlowChanges } from '../../client/pages/settings/office-flow-changes.js';
import { offerReminderIssue } from '../../client/pages/settings/office-offer-form.js';
import { OfficeSource } from '../../client/pages/settings/office-source.js';
import { OfficeTrial } from '../../client/pages/settings/office-trial.js';
import { OfficeFlows } from '../../client/pages/settings/office-flows.js';

const rule: Definition = {
  name: 'Synthetische Angebotsregel',
  profileId: 'test-profile',
  profileName: 'Prüfprofil',
  instructions: '',
  kind: 'automation',
  start: 'event',
  event: 'Antwort fehlt',
  goals: ['O5'],
  mapping: [],
  outputSettings: { ...outputDefaults, owner: 'Ich', task: 'Angebot prüfen' },
  sourceSettings: { ...sourceDefaults, wait: 21 },
};

async function setup({
  initial = rule,
  locale = 'de-DE',
  designer = false,
} = {}) {
  const user = userEvent.setup();
  const update = vi.fn<(definition: Definition) => void>();
  const pending = vi.fn<(pending: boolean) => void>();
  function Fixture() {
    const [value, setValue] = useState(initial);
    return (
      <OfficeSource
        d={value}
        tables={[]}
        custom={[]}
        designer={designer}
        onOfferPending={pending}
        patch={(change) => {
          const next = { ...value, ...change };
          setValue(next);
          update(next);
        }}
      />
    );
  }
  const resources =
    locale === 'de-DE' ? deDE : locale === 'zh-CN' ? zhCN : enUS;
  await renderWithApp(<Fixture />, {
    locale,
    application: { namespace: 'crm', resources },
  });
  return { user, update, pending };
}

it('enables a cents-exact minimum explicitly and shows the date, amount and personal task', async () => {
  const { user, update, pending } = await setup();
  const filter = screen.getByRole('combobox', { name: 'Angebotsfilter' });
  expect(filter).toHaveAttribute('data-value', 'off');
  expect(
    screen.getByText(
      'Der Angebotsfilter ist aus. Die bisherige Regel für fehlende Antworten gilt.',
    ),
  ).toBeVisible();
  await chooseTransferValue(user, filter, 'on');
  expect(update).not.toHaveBeenCalled();
  expect(pending).toHaveBeenLastCalledWith(true);
  const amount = screen.getByRole('textbox', { name: 'Mindestbetrag in EUR' });
  const apply = screen.getByRole('button', {
    name: 'Mindestbetrag übernehmen',
  });
  fireEvent.change(amount, { target: { value: '950,001' } });
  expect(apply).toBeDisabled();
  fireEvent.change(amount, { target: { value: '950,01' } });
  expect(apply).toBeEnabled();
  await user.click(apply);
  expect(update).toHaveBeenLastCalledWith({
    ...rule,
    sourceSettings: { ...rule.sourceSettings, offerMinimumCents: 95001 },
  });
  expect(pending).toHaveBeenLastCalledWith(false);
  const preview = within(
    screen.getByRole('group', { name: 'Vorschau der Angebotsregel' }),
  );
  expect(
    preview.getByText('Angebote ab einschließlich 950,01 EUR.'),
  ).toBeVisible();
  expect(
    preview.getByText(
      'Bei fehlender Antwort nach 21 Kalendertagen ab Angebotsdatum.',
    ),
  ).toBeVisible();
  expect(
    preview.getByText(
      'Angebot prüfen · Persönliche Aufgabe · Zuständig: Ich. Kein Mailversand.',
    ),
  ).toBeVisible();
  fireEvent.change(
    screen.getByRole('spinbutton', { name: 'Kalendertage ab Angebotsdatum' }),
    { target: { value: '14' } },
  );
  expect(update.mock.lastCall?.[0].sourceSettings).toMatchObject({
    wait: 14,
    offerMinimumCents: 95001,
  });
  expect(
    preview.getByText(
      'Bei fehlender Antwort nach 14 Kalendertagen ab Angebotsdatum.',
    ),
  ).toBeVisible();
});

it('preserves a zero minimum and blocks leaving the trigger until intentionally disabled', async () => {
  const initial = {
    ...rule,
    sourceSettings: { ...sourceDefaults, wait: 21, offerMinimumCents: 0 },
  };
  const { user, update } = await setup({ initial, designer: true });
  const filter = screen.getByRole('combobox', { name: 'Angebotsfilter' });
  expect(filter).toHaveAttribute('data-value', 'on');
  expect(
    screen.getByRole('textbox', { name: 'Mindestbetrag in EUR' }),
  ).toHaveValue('0,00');
  await user.click(screen.getByRole('button', { name: 'Nur manuell' }));
  expect(
    screen.getByText(
      'Schalte den Angebotsfilter aus, bevor du den Auslöser oder die Startart wechselst.',
    ),
  ).toBeVisible();
  expect(update).not.toHaveBeenCalled();
  await chooseTransferValue(user, filter, 'off');
  const off = update.mock.lastCall?.[0];
  expect(off?.sourceSettings?.offerMinimumCents).toBeUndefined();
  expect(off?.sourceSettings?.wait).toBe(21);
  expect(off?.outputSettings).toEqual(initial.outputSettings);
  expect(reviewedFlowChanges(initial, off!)).toEqual({
    sourceSettings: { offerMinimumCents: null },
  });
  await user.click(screen.getByRole('button', { name: 'Nur manuell' }));
  expect(update.mock.lastCall?.[0]).toMatchObject({
    start: 'manual',
    event: '',
  });
  expect(screen.queryByRole('combobox', { name: 'Angebotsfilter' })).toBeNull();
});

it('declines unsafe values and displays the maximum safe cent value without rounding', async () => {
  const { user, update } = await setup({ locale: 'en-US' });
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Offer filter' }),
    'on',
  );
  const amount = screen.getByRole('textbox', { name: 'Minimum amount in EUR' });
  const apply = screen.getByRole('button', { name: 'Apply minimum amount' });
  for (const invalid of ['-1', '1e3', '90071992547409.92']) {
    fireEvent.change(amount, { target: { value: invalid } });
    expect(apply).toBeDisabled();
  }
  fireEvent.change(amount, { target: { value: '90071992547409.91' } });
  await user.click(apply);
  expect(update.mock.lastCall?.[0].sourceSettings?.offerMinimumCents).toBe(
    Number.MAX_SAFE_INTEGER,
  );
  expect(
    screen.getByText('Offers of at least EUR 90,071,992,547,409.91.'),
  ).toBeVisible();
});

it('does not silently replace an existing outcome, trigger or steps on adopting an amount', async () => {
  const initial: Definition = {
    ...rule,
    goals: ['O1'],
    outputSettings: { ...outputDefaults, owner: 'Team' },
    sourceSettings: {
      ...sourceDefaults,
      wait: 21,
      trigger: {
        event: 'Antwort fehlt',
        sourceId: 'source',
        owner: 'owner',
        zone: 'Europe/Berlin',
      },
    },
  };
  const { user, update } = await setup({ initial, locale: 'zh-CN' });
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: '报价筛选' }),
    'on',
  );
  fireEvent.change(screen.getByRole('textbox', { name: '最低金额（欧元）' }), {
    target: { value: '950' },
  });
  await user.click(screen.getByRole('button', { name: '应用最低金额' }));
  const changed = update.mock.lastCall?.[0];
  expect(changed).toEqual({
    ...initial,
    sourceSettings: { ...initial.sourceSettings, offerMinimumCents: 95000 },
  });
  expect(offerReminderIssue(changed!)).toBe('chooseOutput');
  expect(
    offerReminderIssue({
      ...changed!,
      goals: rule.goals,
      outputSettings: rule.outputSettings,
    }),
  ).toBe('bindingsIssue');
  expect(
    screen.getByText(
      '请选择跟进（O5）作为唯一结果，为任务命名，并将负责人设为自己。',
    ),
  ).toBeVisible();
});

const session = { data: { user: { id: 'synthetic-person' } } };
const configuration = {
  locale: 'de-DE',
  application: { namespace: 'crm', resources: deDE },
} as const;

it('prevents saving the editor until the amount has been applied explicitly', async () => {
  const calls = vi.fn();
  const initial: Version = {
    flowId: 'flow-offer',
    revision: 1,
    definition: rule,
  };
  await renderWithApp(
    <OfficeFlows
      initial={initial}
      profileId={rule.profileId}
      profileName={rule.profileName}
      profile={<></>}
      tools={<></>}
      brand={<></>}
      modules={<></>}
      close={vi.fn()}
      openHistory={vi.fn()}
    />,
    {
      ...configuration,
      fetch: answerApi((request) => {
        if (request.path.endsWith('/officeFlows')) {
          if (request.method === 'POST') {
            calls(request.json);
            return { data: { ...initial, revision: 2 } };
          }
          return { data: [initial] };
        }
        if (request.path.endsWith('/officeProfile'))
          return {
            data: {
              profileId: rule.profileId,
              revision: 1,
              model: { tables: [], receipts: [] },
              permitted: [],
            },
          };
        if (request.path.endsWith('/officeTables')) return { data: [] };
        if (request.path.endsWith('/preferences')) return { data: {} };
        return new Response(null, { status: 404 });
      }),
      services: (app) =>
        app.container.instance(authenticationClientToken, {
          getSession: async () => session,
          useSession: { get: () => session, subscribe: () => () => {} },
        }),
    },
  );
  const user = userEvent.setup();
  await chooseTransferValue(
    user,
    await screen.findByRole('combobox', { name: 'Angebotsfilter' }),
    'on',
  );
  const save = screen.getByRole('button', { name: 'Entwurf speichern' });
  expect(save).toBeDisabled();
  fireEvent.change(
    screen.getByRole('textbox', { name: 'Mindestbetrag in EUR' }),
    { target: { value: '950,01' } },
  );
  expect(save).toBeDisabled();
  await user.click(
    screen.getByRole('button', { name: 'Mindestbetrag übernehmen' }),
  );
  expect(save).toBeEnabled();
  await user.click(save);
  await waitFor(() => expect(calls).toHaveBeenCalledOnce());
  expect(calls.mock.lastCall?.[0]).toMatchObject({
    definition: {
      goals: ['O5'],
      sourceSettings: { offerMinimumCents: 95001, wait: 21 },
      outputSettings: { owner: 'Ich', task: 'Angebot prüfen' },
    },
  });
});

it.each([false, true])(
  'sends an edited synthetic offer to the correct trial route (active %s)',
  async (active) => {
    const calls = vi.fn();
    const version: Version = {
      active,
      ...(active && { sequence: 3 }),
      flowId: 'synthetic-flow',
      revision: 2,
      definition: {
        ...rule,
        sourceSettings: {
          ...sourceDefaults,
          wait: 21,
          offerMinimumCents: 95000,
        },
      },
    };
    await renderWithApp(<OfficeTrial version={version} expanded />, {
      ...configuration,
      fetch: answerApi((request) => {
        if (request.method !== 'POST') return { data: [] };
        calls(request.path, request.json);
        return {
          data: {
            status: 'ignored',
            reason: 'Probe',
            at: '2026-04-10T09:00:00Z',
            outputs: [],
          },
        };
      }),
    });
    const user = userEvent.setup();
    const amount = screen.getByRole('textbox', {
      name: 'Angebotsbetrag in EUR',
    });
    expect(amount).toHaveValue('950,00');
    const date = screen.getByRole('button', {
      name: 'Angebotsdatum in der Probe',
    });
    expect(date).toHaveTextContent('2026-03-20');
    await user.click(date);
    const nextDay = document.querySelector<HTMLElement>(
      '[data-day="2026-03-21"] button',
    );
    expect(nextDay).not.toBeNull();
    await user.click(nextDay!);
    expect(date).toHaveTextContent('2026-03-21');
    expect(
      screen.queryByRole('textbox', { name: 'Musterereignis' }),
    ).toBeNull();
    fireEvent.change(amount, { target: { value: '950,012' } });
    const run = screen.getByRole('button', { name: 'Test auslösen' });
    expect(run).toBeDisabled();
    fireEvent.change(amount, { target: { value: '950,00' } });
    await chooseTransferValue(
      user,
      screen.getByRole('combobox', { name: 'Antwort im Testverlauf' }),
      'answer',
    );
    await user.click(run);
    await waitFor(() => expect(calls).toHaveBeenCalledOnce());
    expect(calls.mock.lastCall?.[0]).toBe(
      `systemSettings/officeFlows/${active ? 'dispatch' : 'trial'}`,
    );
    const body = calls.mock.lastCall?.[1];
    expect(body).toMatchObject({
      source: 'Synthetische Angebotsprobe',
      trigger: 'Antwort fehlt',
      offer: {
        date: '2026-03-21',
        observedDay: '2026-04-10',
        amountCents: 95000,
        currency: 'EUR',
        replies: [{ day: '2026-04-10', kind: 'answer' }],
      },
    });
    expect(body).not.toHaveProperty('eventFacts');
    expect(body).not.toHaveProperty('triggerFacts');
    if (active) expect(body.sequence).toBe(3);
  },
);
