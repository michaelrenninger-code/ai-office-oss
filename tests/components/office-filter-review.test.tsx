import { chooseTransferOption } from './helpers/transfer-select.js';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import {
  answerApi,
  renderWithApp as renderTestApp,
} from '@nocobase/app-testing/client';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { FilterReview } from '../../client/pages/settings/office-filter-review.js';
import {
  fresh,
  sourceDefaults,
} from '../../client/pages/settings/office-draft.js';
import deDE from '../../client/locales/de-DE.js';

const renderWithApp: typeof renderTestApp = (element, options) =>
  renderTestApp(element, {
    ...options,
    application: {
      namespace: 'crm',
      resources: {
        ...deDE,
        crm: {
          ...deDE.crm,
          // The CRM picker normally falls back to browser region names.
          regionNames: {
            ...deDE.crm.regionNames,
            DE: 'Deutschland',
            AT: 'Österreich',
            CH: 'Schweiz',
            FR: 'Frankreich',
            JP: 'Japan',
          },
        },
      },
    },
    services: (app) =>
      app.container.instance(authenticationClientToken, {
        getSession: async () => ({ data: { user: { id: 'person' } } }),
        useSession: {
          get: () => ({ data: { user: { id: 'person' } } }),
          subscribe: () => () => {},
        },
      }),
  });

async function setup(fail = false) {
  const version = fresh('workflow');
  version.revision = 7;
  version.sequence = 4;
  version.definition.sourceSettings = { ...sourceDefaults, filter: 'Order' };
  const user = userEvent.setup(),
    refresh = vi.fn();
  const calls: Record<string, unknown>[] = [];
  const fetch = answerApi((req) => {
    if (!req.path.endsWith('/filterChange'))
      return new Response(null, { status: 404 });
    const { command, owner } = req.json as {
      command: Record<string, unknown>;
      owner: string;
    };
    expect(owner).toBe('person');
    calls.push(command);
    const a = command.action;
    if (fail && a === 'execute' && calls.length === 3)
      return new Response(null, { status: 503 });
    return {
      data: {
        ...calls[0],
        before: 'Order',
        after: 'Order 2026',
        status:
          a === 'check'
            ? 'checked'
            : a === 'confirm'
              ? 'confirmed'
              : a === 'execute'
                ? 'completed'
                : 'cancelled',
        revision: calls.length,
        audit: { passed: true },
        ...(a === 'execute' ? { receipt: { revision: 8 } } : {}),
      },
    };
  });
  await renderWithApp(
    <FilterReview owner='person' version={version} refresh={refresh} />,
    { locale: 'de-DE', fetch },
  );
  const click = async (label: string) =>
    user.click(await screen.findByRole('button', { name: label }));
  await click('Quellfilter eingrenzen');
  const input = screen.getByRole('textbox');
  await user.clear(input);
  await user.type(input, 'Other');
  expect(
    (screen.getByText('Änderung prüfen') as HTMLButtonElement).disabled,
  ).toBe(true);
  await user.clear(input);
  await user.type(input, 'Order 2026');
  await click('Änderung prüfen');
  await screen.findByText('Prüfung bestanden');
  expect(calls[0]).toMatchObject({
    baseRevision: 7,
    sequence: 4,
    patch: { sourceFilter: 'Order 2026' },
  });
  expect(screen.queryByText('Als neue Version speichern')).toBeNull();
  return { calls, refresh, click };
}
it('saves only on separate execution and replays the original operation after a disconnect', async () => {
  const { calls, refresh, click } = await setup(true);
  await click('Änderung bestätigen');
  expect(refresh).not.toHaveBeenCalled();
  await click('Als neue Version speichern');
  await click('Denselben Schritt wiederholen');
  await screen.findByText('Gespeichert ohne Aktivierung · V8');
  expect(calls[2]).toEqual(calls[3]);
  expect(calls[2]).toEqual({
    operationId: calls[0].operationId,
    action: 'execute',
    revision: 2,
  });
  expect(refresh).toHaveBeenCalledOnce();
});
it('discards the checked change before confirmation', async () => {
  const { calls, refresh, click } = await setup();
  await click('Verwerfen');
  await screen.findByText('Änderung verworfen.');
  expect(calls.map((c) => c.action)).toEqual(['check', 'cancel']);
  expect(refresh).not.toHaveBeenCalled();
});

it('shows the effect of an exclusion before saving it in two separate steps', async () => {
  const version = fresh('workflow');
  version.revision = 7;
  version.definition.sourceSettings = { ...sourceDefaults, filter: 'Order' };
  const refresh = vi.fn();
  const calls: Record<string, unknown>[] = [];
  const user = userEvent.setup();
  const fetch = answerApi((req) => {
    if (!req.path.endsWith('/filterChange'))
      return new Response(null, { status: 404 });
    const { command } = req.json as { command: Record<string, unknown> };
    calls.push(command);
    const status =
      command.action === 'check'
        ? 'checked'
        : command.action === 'confirm'
          ? 'confirmed'
          : 'completed';
    return {
      data: {
        ...calls[0],
        changeType: 'sourceExclusion',
        before: '',
        after: 'Spam',
        status,
        revision: calls.length,
        audit: { passed: true },
        reach: {
          retained: { source: 'Order', before: true, after: true },
          newlyExcluded: { source: 'Order · Spam', before: true, after: false },
        },
        ...(status === 'completed' ? { receipt: { revision: 8 } } : {}),
      },
    };
  });
  await renderWithApp(
    <FilterReview owner='person' version={version} refresh={refresh} />,
    { locale: 'de-DE', fetch },
  );
  const click = async (label: string) =>
    user.click(await screen.findByRole('button', { name: label }));
  await click('Quellausschluss hinzufügen');
  await user.type(
    screen.getByRole('textbox', { name: 'Auszuschließender Wortlaut' }),
    'Spam',
  );
  await click('Änderung prüfen');
  await screen.findByText('Reichweite anhand von Prüfbeispielen');
  expect(screen.getByText('Order · Spam')).toBeTruthy();
  expect(
    screen.getByText(
      'Bisher · Vom Quellfilter erfasst → Mit Änderung · Ausgeschlossen',
    ),
  ).toBeTruthy();
  expect(calls[0]).toMatchObject({
    action: 'check',
    patch: { sourceExclusion: 'Spam' },
  });
  await click('Änderung bestätigen');
  await screen.findByText('Bestätigt. Noch nicht gespeichert.');
  expect(refresh).not.toHaveBeenCalled();
  await click('Als neue Version speichern');
  await screen.findByText('Gespeichert ohne Aktivierung · V8');
  expect(calls.map((command) => command.action)).toEqual([
    'check',
    'confirm',
    'execute',
  ]);
  expect(refresh).toHaveBeenCalledOnce();
});

it('offers the existing filter editor when the only exclusion slot is already set', async () => {
  const version = fresh('workflow');
  version.revision = 7;
  version.definition.sourceSettings = { ...sourceDefaults, except: 'Spam' };
  await renderWithApp(
    <FilterReview owner='person' version={version} refresh={vi.fn()} />,
    {
      locale: 'de-DE',
      fetch: answerApi(() => new Response(null, { status: 404 })),
    },
  );
  expect(
    screen.getByRole('button', { name: 'Quellfilter eingrenzen' }),
  ).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'Quellausschluss hinzufügen' }),
  ).toBeNull();
});

it('shows verified CRM country cases before either save decision', async () => {
  const version = fresh('workflow');
  version.revision = 7;
  version.definition.sourceSettings = {
    ...sourceDefaults,
    origin: 'Kunde',
    readTables: ['crm:crmCompanies'],
    filter: '',
    except: '',
  };
  const refresh = vi.fn();
  const calls: Record<string, unknown>[] = [];
  const user = userEvent.setup();
  const fetch = answerApi((req) => {
    if (!req.path.endsWith('/filterChange'))
      return new Response(null, { status: 404 });
    const { command } = req.json as { command: Record<string, unknown> };
    calls.push(command);
    const status =
      command.action === 'check'
        ? 'checked'
        : command.action === 'confirm'
          ? 'confirmed'
          : 'completed';
    return {
      data: {
        ...calls[0],
        changeType: 'companyCountries',
        before: '',
        after: 'DE, AT',
        status,
        revision: calls.length,
        audit: { passed: true },
        countryReach: [
          { country: 'DE', before: true, after: true },
          { country: 'AT', before: true, after: true },
          { country: 'CH', before: true, after: false },
          { country: null, before: true, after: false },
        ],
        ...(status === 'completed' ? { receipt: { revision: 8 } } : {}),
      },
    };
  });
  await renderWithApp(
    <FilterReview owner='person' version={version} refresh={refresh} />,
    { locale: 'de-DE', fetch },
  );
  const click = async (label: string) =>
    user.click(await screen.findByRole('button', { name: label }));
  await click('Firmenländer begrenzen');
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByText('Als neue Version speichern')).toBeNull();
  await click('Änderung prüfen');
  await screen.findByText('Prüfbeispiele für das CRM-Länderfeld');
  expect(calls[0]).toMatchObject({
    action: 'check',
    patch: { companyCountries: ['DE', 'AT'] },
  });
  for (const [label, result] of [
    ['Deutschland', 'Vom Quellfilter erfasst'],
    ['Österreich', 'Vom Quellfilter erfasst'],
    ['Schweiz', 'Ausgeschlossen'],
    ['Keine Länderangabe', 'Ausgeschlossen'],
  ]) {
    expect(
      screen.getByText(
        label +
          ' · Bisher · Vom Quellfilter erfasst → Mit Änderung · ' +
          result,
      ),
    ).toBeTruthy();
  }
  expect(screen.queryByText('Als neue Version speichern')).toBeNull();
  await click('Änderung bestätigen');
  await screen.findByText('Bestätigt. Noch nicht gespeichert.');
  expect(refresh).not.toHaveBeenCalled();
  await click('Als neue Version speichern');
  await screen.findByText('Gespeichert ohne Aktivierung · V8');
  expect(refresh).toHaveBeenCalledOnce();
});

async function openDeveloper(available: boolean) {
  const version = fresh('workflow');
  version.revision = 7;
  version.sequence = 4;
  version.definition.sourceSettings = {
    ...sourceDefaults,
    origin: 'Kunde',
    readTables: ['crm:crmCompanies'],
    filter: '',
    except: '',
  };
  const refresh = vi.fn();
  const user = userEvent.setup();
  const calls: { path: string; args: Record<string, unknown> }[] = [];
  let subject: Record<string, unknown>;
  let auditStatus = 'checked';
  const fetch = answerApi((req) => {
    const path = req.path.split('/').at(-1) ?? '';
    if (!['filterChange', 'filterSuggestion'].includes(path))
      return new Response(null, { status: 404 });
    const args = req.json as Record<string, unknown>;
    calls.push({ path, args });
    if (path === 'filterSuggestion') {
      if (!available) return { data: { status: 'unavailable' } };
      subject = args.request as Record<string, unknown>;
    } else {
      const command = args.command as Record<string, unknown>;
      if (command.action === 'check') subject = command;
      if (command.action === 'confirm') auditStatus = 'confirmed';
      if (command.action === 'execute') auditStatus = 'completed';
    }
    const result = {
      ...subject,
      changeType: 'companyCountries',
      before: '',
      after: 'DE, AT',
      status: auditStatus,
      revision:
        auditStatus === 'checked' ? 1 : auditStatus === 'confirmed' ? 2 : 3,
      audit: { passed: true },
      countryReach: [
        { country: 'DE', before: true, after: true },
        { country: 'AT', before: true, after: true },
        { country: 'CH', before: true, after: false },
        { country: null, before: true, after: false },
      ],
      ...(auditStatus === 'completed' ? { receipt: { revision: 8 } } : {}),
    };
    return path === 'filterSuggestion'
      ? { data: { status: 'review', result, source: 'simulation' } }
      : { data: result };
  });
  await renderWithApp(
    <FilterReview owner='person' version={version} refresh={refresh} />,
    { locale: 'de-DE', fetch },
  );
  const click = async (label: string) =>
    user.click(await screen.findByRole('button', { name: label }));
  await click('Entwickleragent anfragen');
  const input = screen.getByRole('textbox', { name: 'Änderungswunsch' });
  await user.type(input, 'auch die Schweiz');
  expect(
    screen.getByRole<HTMLButtonElement>('button', {
      name: 'Vorschlag anfragen',
    }).disabled,
  ).toBe(true);
  expect(calls).toEqual([]);
  await user.clear(input);
  await user.type(input, 'nur Deutschland und Österreich');
  expect(calls).toEqual([]);
  await click('Vorschlag anfragen');
  return { calls, click, refresh };
}

it('asks for a pinned, labelled simulation and waits for both explicit review decisions', async () => {
  const { calls, click, refresh } = await openDeveloper(true);
  await screen.findByText('Vorschlag aus Testsimulation');
  expect(screen.getByText('Bisher · Keine Länderbegrenzung')).toBeTruthy();
  expect(
    screen.getByText('Mit Änderung · Deutschland und Österreich'),
  ).toBeTruthy();
  await screen.findByText('Prüfbeispiele für das CRM-Länderfeld');
  expect(screen.queryByText('Als neue Version speichern')).toBeNull();
  expect(calls[0]).toMatchObject({
    path: 'filterSuggestion',
    args: {
      owner: 'person',
      request: {
        baseRevision: 7,
        sequence: 4,
        intent: 'restrictCompanyCountriesDEAT',
      },
    },
  });
  expect(calls).toHaveLength(1);
  await click('Änderung bestätigen');
  await screen.findByText('Bestätigt. Noch nicht gespeichert.');
  expect(refresh).not.toHaveBeenCalled();
  await click('Als neue Version speichern');
  await screen.findByText('Gespeichert ohne Aktivierung · V8');
  expect(refresh).toHaveBeenCalledOnce();
  expect(calls.slice(1).map(({ path, args }) => [path, args.command])).toEqual([
    [
      'filterChange',
      {
        action: 'confirm',
        operationId: expect.any(String),
        revision: 1,
        confirm: true,
      },
    ],
    [
      'filterChange',
      { action: 'execute', operationId: expect.any(String), revision: 2 },
    ],
  ]);
});

it('offers the manual country check when the developer adapter is unavailable', async () => {
  const { calls, click, refresh } = await openDeveloper(false);
  await screen.findByText(
    'Für diese Anfrage ist kein Modelladapter verfügbar.',
  );
  expect(screen.queryByText('Änderung bestätigen')).toBeNull();
  expect(screen.queryByText('Vorschlag aus Testsimulation')).toBeNull();
  await click('Firmenländer begrenzen');
  expect(calls).toHaveLength(1);
  await click('Änderung prüfen');
  await screen.findByText('Prüfung bestanden');
  expect(calls[1]).toMatchObject({
    path: 'filterChange',
    args: {
      command: { action: 'check', patch: { companyCountries: ['DE', 'AT'] } },
    },
  });
  expect(refresh).not.toHaveBeenCalled();
});

it.each(['picker', 'text', 'configured'])(
  'selects countries via %s, binds the request, and shows audited reach and cost',
  async (mode) => {
    const version = fresh('workflow');
    version.revision = 8;
    version.sequence = 4;
    version.definition.sourceSettings = {
      ...sourceDefaults,
      origin: 'Kunde',
      readTables: ['crm:crmCompanies'],
      filter: '',
      except: '',
    };
    const refresh = vi.fn();
    const user = userEvent.setup();
    const calls: { path: string; args: Record<string, unknown> }[] = [];
    let subject: Record<string, unknown>;
    let state = 'checked';
    const fetch = answerApi((req) => {
      const path = req.path.split('/').at(-1) ?? '';
      if (path === 'filterCountryOptions')
        return { data: ['DE', 'AT', 'CH', 'FR', 'JP'] };
      if (path === 'filterMandates')
        return { data: [{ id: 'a'.repeat(64), label: 'Firma A' }] };
      if (!['filterChange', 'filterSuggestion', 'filterModel'].includes(path))
        return new Response(null, { status: 404 });
      const args = req.json as Record<string, unknown>;
      calls.push({ path, args });
      if (path === 'filterModel') {
        subject = args.subject as Record<string, unknown>;
        if (args.action === 'preview')
          return {
            data: {
              status: 'quote',
              countries: args.countries,
              priceVersion: '1',
              modelId: 'fixture',
              reviewId: 'b'.repeat(64),
              ceiling: '10',
              expiresAt: Date.now() + 60000,
            },
          };
      } else if (path === 'filterSuggestion')
        subject = args.request as Record<string, unknown>;
      else {
        const command = args.command as Record<string, unknown>;
        if (command.action === 'confirm') state = 'confirmed';
        if (command.action === 'execute') state = 'completed';
      }
      const result = {
        ...subject,
        expiresAt: Date.now() + 60000,
        changeType: 'companyCountries',
        countrySelection: ['FR', 'JP'],
        countryReach: [
          { country: 'FR', before: true, after: true },
          { country: 'JP', before: true, after: true },
          { country: 'CH', before: true, after: false },
          { country: null, before: true, after: false },
        ],
        modelCost: { maximum: '10', charged: '2' },
        status: state,
        revision: state === 'checked' ? 1 : state === 'confirmed' ? 2 : 3,
        audit: { passed: true },
        ...(state === 'completed' ? { receipt: { revision: 9 } } : {}),
      };
      if (path === 'filterModel')
        return { data: { status: 'review', result, source: 'configured' } };
      return path === 'filterSuggestion'
        ? { data: { status: 'review', result, source: 'simulation' } }
        : { data: result };
    });
    await renderWithApp(
      <FilterReview owner='person' version={version} refresh={refresh} />,
      { locale: 'de-DE', fetch },
    );
    const click = async (label: string) =>
      user.click(await screen.findByRole('button', { name: label }));
    const choose = async (name: string) => {
      const control = await screen.findByRole('combobox', {
        name: 'Land hinzufügen',
      });
      await user.click(control);
      await user.type(control, name);
      await user.click(await screen.findByRole('option', { name }));
    };
    if (mode === 'text') {
      await click('Entwickleragent anfragen');
      const input = screen.getByRole('textbox', { name: 'Änderungswunsch' });
      await user.type(input, 'nur Japan und Frankreich und senden');
      expect(screen.queryByText('Länderauswahl prüfen')).toBeNull();
      await user.clear(input);
      await user.type(input, 'nur Japan und Frankreich');
      await click('Länderauswahl prüfen');
      expect(calls).toEqual([]);
    } else {
      await click('Firmenländer auswählen');
      expect(
        screen.getByRole<HTMLButtonElement>('button', {
          name: 'Vorschlag anfragen',
        }).disabled,
      ).toBe(true);
      await choose('Japan');
      await choose('Frankreich');
    }
    expect(
      screen.getByRole('button', { name: 'Entfernen · Japan' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Entfernen · Frankreich' }),
    ).toBeTruthy();
    expect(calls).toHaveLength(0);
    if (mode === 'configured') {
      await click('Modellkosten prüfen');
      await chooseTransferOption(
        user,
        screen.getByRole('combobox', { name: 'Mandat' }),
        'Firma A',
      );
      expect(calls).toHaveLength(0);
      await click('Kosten prüfen');
      const confirm = await screen.findByRole('button', {
        name: 'Kostenobergrenze bestätigen und Vorschlag anfragen',
      });
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        path: 'filterModel',
        args: {
          action: 'preview',
          countries: ['JP', 'FR'],
          mandateId: 'a'.repeat(64),
        },
      });
      await user.click(confirm);
    } else await click('Vorschlag anfragen');
    await screen.findByText(
      'Kostenobergrenze in Tarifeinheiten · 10 · Abgerechnet · 2',
    );
    await screen.findByText('Prüfbeispiele für das CRM-Länderfeld');
    if (mode === 'configured') {
      expect(calls).toHaveLength(2);
      expect(calls[1]).toMatchObject({
        path: 'filterModel',
        args: {
          action: 'confirm',
          confirm: true,
          subject: calls[0].args.subject,
          reviewId: 'b'.repeat(64),
        },
      });
    } else
      expect(calls[0]).toMatchObject({
        path: 'filterSuggestion',
        args: {
          owner: 'person',
          request: {
            baseRevision: 8,
            sequence: 4,
            intent: 'restrictCompanyCountrySelection',
            countries: ['JP', 'FR'],
          },
        },
      });
    expect(screen.queryByText('Als neue Version speichern')).toBeNull();
    await click('Änderung bestätigen');
    await screen.findByText('Bestätigt. Noch nicht gespeichert.');
    expect(refresh).not.toHaveBeenCalled();
    await click('Als neue Version speichern');
    await screen.findByText('Gespeichert ohne Aktivierung · V9');
    expect(refresh).toHaveBeenCalledOnce();
    if (mode === 'configured')
      expect(calls.slice(2)).toMatchObject(
        ['confirm', 'execute'].map((action) => ({
          path: 'filterChange',
          args: {
            mandateId: 'a'.repeat(64),
            command: { action, operationId: subject.operationId },
          },
        })),
      );
  },
);
