import {
  chooseTransferValue,
  openTransferSelect,
} from './helpers/transfer-select.js';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import deDE from '../../client/locales/de-DE.js';
import { CompanyRequest } from '../../client/pages/settings/office-company-proposal.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';

const path = 'systemSettings/officeFlows';
const formulaTable = '4d2361ea-6a41-4f4f-9f62-2dce12341136';
const formulaField = '5b2ced76-dfe5-41a2-9053-63666317876f';
const formulaRecord = '85932521-9fdb-4324-8b12-9edc22701db5';
const version = {
  flowId: 'flow',
  sequence: 3,
  revision: 2,
  active: true,
  definition: {
    profileId: 'profile',
    profileName: 'Sales',
    name: 'Summary',
    instructions: 'Draft',
    kind: 'automation',
    start: 'manual',
    goals: ['O1'],
    sourceSettings: {
      akView: '9',
      origin: 'Kunde',
      view: 'Auswahl',
      conditions: [],
      depth: 1,
      parts: [],
      readTables: ['crm:crmCompanies'],
    },
  },
};
async function setup(
  late?: Promise<Response>,
  lose?: 'start' | 'cancel' | 'size',
  assistant = false,
  formulaInputs?: {
    reference: string;
    name: string;
    unit: string;
    numerator: string;
    denominator: string;
  }[],
) {
  let lost = false;
  let accessRevision = 'approved';
  let client: QueryClient | undefined;
  const user = userEvent.setup();
  const calls: { path: string; json: unknown }[] = [];
  const fetch = answerApi((req) => {
    if (req.path === 'workspace/accessRevision')
      return { data: accessRevision };
    if (req.path === path)
      return {
        data: [
          assistant
            ? {
                ...version,
                definition: {
                  ...version.definition,
                  kind: 'chat',
                  start: 'dialog',
                  sourceSettings: {
                    ...version.definition.sourceSettings,
                    akChat: true,
                    formulaFields: formulaInputs?.map(() => ({
                      tableId: formulaTable,
                      fieldId: formulaField,
                      recordId: formulaRecord,
                    })),
                  },
                },
              }
            : {
                ...version,
                definition: {
                  ...version.definition,
                  sourceSettings: {
                    ...version.definition.sourceSettings,
                    formulaFields: formulaInputs?.map(() => ({
                      tableId: formulaTable,
                      fieldId: formulaField,
                    })),
                  },
                },
              },
          { ...version, flowId: 'inactive', active: false },
          ...(assistant
            ? [
                {
                  ...version,
                  flowId: 'legacy-formula',
                  definition: {
                    ...version.definition,
                    sourceSettings: {
                      ...version.definition.sourceSettings,
                      akChat: true,
                      formulaFields: [
                        { tableId: formulaTable, fieldId: formulaField },
                      ],
                    },
                  },
                },
              ]
            : []),
          {
            ...version,
            flowId: 'nochat',
            definition: {
              ...version.definition,
              sourceSettings: {
                ...version.definition.sourceSettings,
                akChat: false,
              },
            },
          },
        ],
      };
    calls.push({ path: req.path, json: req.json });
    if (req.path === 'systemSettings/officeModelReadiness')
      return {
        data: {
          status: 'blocked',
          reason: 'runUnavailable',
          checkedAt: '2026-01-15T12:00:00Z',
        },
      };
    if (
      lose &&
      !lost &&
      req.path === path + '/manual' &&
      (req.json as { action: string }).action === lose
    ) {
      lost = true;
      return new Response(null, { status: 503 });
    }
    if (req.path === path + '/manual')
      return {
        data: {
          receipt: {
            runId: 'run',
            revision: 1,
            status:
              (req.json as { action: string }).action === 'start'
                ? 'opened'
                : 'cancelled',
          },
        },
      };
    if (lose === 'size' && req.path === path + '/manual/preview')
      return { data: { reason: 'inputSize' } };
    if (req.path === path + '/manual/preview')
      return {
        data: {
          reviewId: 'review',
          model: 'local',
          provider: 'Example',
          region: 'EU',
          tariff: 't1',
          ceiling: '900',
          instruction: 'Draft',
          name: 'Acme',
          city: null,
          formulaInputs,
        },
      };
    if (req.path === path + '/manual/charge')
      return {
        data: {
          status: 'settled',
          charged: '7',
          maximum: '900',
          priceVersion: 't1',
        },
      };
    if (req.path === path + '/manual/proposal')
      return late ?? { data: { status: 'ready', text: '<b>Plain text</b>' } };
    return new Response(null, { status: 404 });
  });
  function Request() {
    client = useQueryClient();
    return (
      <CompanyRequest
        companyId='company'
        userId='owner'
        assistant={assistant}
      />
    );
  }
  await renderWithApp(<Request />, {
    locale: 'de-DE',
    fetch,
    services(app) {
      app.container.instance(authenticationClientToken, {
        useSession: {
          get: () => ({ data: { user: { id: 'owner' } } }),
          subscribe: () => () => {},
        },
      } as never);
    },
  });
  expect(calls).toEqual([]);
  await user.click(screen.getByText('Verfügbare Abläufe laden'));
  const flowPicker = await screen.findByRole('combobox');
  if (assistant) {
    const list = await openTransferSelect(user, flowPicker);
    const options = list.getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(options.map((item) => item.dataset.value)).not.toContain(
      'legacy-formula',
    );
    await user.keyboard('{Escape}');
  }
  await chooseTransferValue(user, flowPicker, 'flow');
  await user.type(screen.getByRole('textbox'), 'Summary please');
  await user.click(screen.getByText('Daten und Kosten prüfen'));
  if (lose === 'start') {
    expect(await screen.findByText('Start erneut prüfen')).toBeTruthy();
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).disabled).toBe(
      true,
    );
    await user.click(screen.getByText('Start erneut prüfen'));
    expect(calls[1].json).toEqual(calls[0].json);
  }
  if (lose === 'size') return { calls, user };
  await screen.findByText('900');
  expect(screen.getByText('Example · EU')).toBeTruthy();
  expect(calls.map((c) => c.path)).toEqual([
    path + '/manual',
    ...(lose === 'start' ? [path + '/manual'] : []),
    path + '/manual/preview',
  ]);
  expect(calls[0].json).toMatchObject({
    action: 'start',
    request: {
      fields: ['name'],
      selection: { mode: 'marked', ids: ['company'] },
      start: assistant ? 'dialog' : 'manual',
      startView: assistant ? 16 : 9,
      sequence: 3,
    },
  });
  return {
    user,
    calls,
    async withdrawFormulaAccess() {
      accessRevision = 'revoked';
      await act(async () =>
        client?.invalidateQueries({
          queryKey: ['crm', 'owner', 'accessRevision'],
        }),
      );
    },
  };
}
it('shows the scoped formula name and exact value before model consent', async () => {
  const { calls } = await setup(undefined, undefined, false, [
    {
      reference: '0123456789abcdef01234567',
      name: 'Kennzahlen · Quote',
      unit: 'scalar',
      numerator: '1',
      denominator: '3',
    },
  ]);
  expect(
    screen.getByText('Genaue Formelwerte für diesen Auftrag'),
  ).toBeTruthy();
  expect(screen.getByText('Kennzahlen · Quote')).toBeTruthy();
  expect(screen.getByText('1/3 scalar')).toBeTruthy();
  expect(screen.queryByText('0123456789abcdef01234567')).toBeNull();
  expect(calls.some((call) => call.path.endsWith('/proposal'))).toBe(false);
});
it('reviews the saved record formula before assistant model consent', async () => {
  const { calls, withdrawFormulaAccess } = await setup(
    undefined,
    undefined,
    true,
    [
      {
        reference: 'fedcba9876543210fedcba98',
        name: 'Kennzahlen · Quote',
        unit: 'scalar',
        numerator: '2',
        denominator: '7',
      },
    ],
  );
  expect(screen.getByText('2/7 scalar')).toBeTruthy();
  expect(calls[1].json).toMatchObject({
    request: { flowId: 'flow', revision: 2, startView: 16, start: 'dialog' },
  });
  expect(calls.some((call) => call.path.endsWith('/proposal'))).toBe(false);
  await withdrawFormulaAccess();
  await waitFor(() =>
    expect(screen.queryByText('Kennzahlen · Quote')).toBeNull(),
  );
  expect(calls.some((call) => call.path.endsWith('/proposal'))).toBe(false);
});
it('separates local review from model consent and renders only plain text', async () => {
  const { user, calls } = await setup();
  await user.click(screen.getByText('Einmalig Text anfordern'));
  await screen.findByText('<b>Plain text</b>');
  expect(calls).toHaveLength(3);
  expect(calls[2].json).toMatchObject({
    action: 'propose',
    confirm: true,
    reviewId: 'review',
    runId: 'run',
  });
  expect(screen.queryByText('Einmalig Text anfordern')).toBeNull();
  await user.click(screen.getByText('Abrechnung prüfen'));
  await screen.findByText('Verbuchte Budgeteinheiten · 7 · t1');
  expect(calls[3].path).toBe(path + '/manual/charge');
  expect(calls[1].json).toEqual({
    ...(calls[3].json as object),
    explain: true,
  });
});
it('checks the receipt after a lost response without submitting again', async () => {
  const { user, calls } = await setup(
    Promise.resolve(new Response(null, { status: 503 })),
  );
  await user.click(screen.getByText('Einmalig Text anfordern'));
  await screen.findByText('Abrechnung prüfen');
  expect((screen.getByText('Schließen') as HTMLButtonElement).disabled).toBe(
    true,
  );
  await user.click(await screen.findByText('Abrechnung prüfen'));
  await screen.findByText('Verbuchte Budgeteinheiten · 7 · t1');
  await screen.findByText(
    'Abrechnung bestätigt. Die Antwort konnte nicht angezeigt werden.',
  );
  await user.click(screen.getByText('Schließen'));
  await user.click(screen.getByText('Verfügbare Abläufe laden'));
  await chooseTransferValue(user, await screen.findByRole('combobox'), 'flow');
  await user.type(screen.getByRole('textbox'), 'New request');
  await user.click(screen.getByText('Daten und Kosten prüfen'));
  await screen.findByText('900');
  expect(calls[4].path).toBe(path + '/manual');
  expect(calls[4].json).not.toEqual(calls[0].json);
  expect(calls.filter((c) => c.path.endsWith('/proposal'))).toHaveLength(1);
  expect(calls[1].json).toEqual({
    ...(calls[3].json as object),
    explain: true,
  });
});
it('cancels the reviewed run without sending the payload to the model', async () => {
  const { user, calls } = await setup();
  await user.click(screen.getByText('Auftrag abbrechen'));
  await screen.findByText('Auftrag abgebrochen.');
  expect(calls[2].json).toEqual({
    action: 'cancel',
    expectedRevision: 1,
    operationId: expect.any(String),
  });
  expect(calls.some((c) => c.path.endsWith('/proposal'))).toBe(false);
});
it('drops late answers after profile access changes', async () => {
  const deferred = Promise.withResolvers<Response>();
  const { user } = await setup(deferred.promise);
  await user.click(screen.getByText('Einmalig Text anfordern'));
  await act(async () => {
    withdrawTrialAccess('profile');
    deferred.resolve(
      Response.json({ data: { status: 'ready', text: 'outdated' } }),
    );
    await deferred.promise;
  });
  expect(screen.queryByText('outdated')).toBeNull();
  expect(screen.queryByText('Acme')).toBeNull();
});

import { OfficeSource } from '../../client/pages/settings/office-source.js';
import {
  fresh,
  sourceDefaults,
  type Definition,
} from '../../client/pages/settings/office-draft.js';
import {
  draftFormula,
  formulaOptions,
} from '../../client/pages/settings/office-formula-model.js';
import type {
  Column,
  Table,
} from '../../client/pages/settings/use-office-profile.js';

it('keeps formula choices independent of normal reads and removes unavailable IDs explicitly', async () => {
  const user = userEvent.setup();
  const changes: Partial<Definition>[] = [];
  const tableId = 'ccef0b87-fe32-4cff-8745-5ac82f4a3124';
  const restrictedId = '917342ca-e04a-423b-a150-f1f9732c930d';
  const profileId = '706ad740-ced2-4801-be33-e6a7511ca2c8';
  const sameNameRecord = 'f7f0a3ce-21be-414e-8e53-8d855c832c2e';
  let allowed = true;
  let queryClient!: QueryClient;
  const operand: Column = {
    id: '973770a6-dd18-4286-89b1-c93486047e8f',
    name: 'Wert',
    type: 'Zahl',
    read: true,
    write: false,
  };
  const formula: Column = {
    ...operand,
    id: '5b2ced76-dfe5-41a2-9053-63666317876f',
    name: 'Quote',
    type: 'Formel',
    options: formulaOptions(undefined, {
      ...draftFormula,
      left: operand.id,
      right: operand.id,
    }),
  };
  const retained = {
    ...formula,
    id: '84da352f-9f35-4c28-9861-d1abd5488b83',
    name: 'Summe',
  };
  const retainedRef = { tableId, fieldId: retained.id };
  const readTables = ['crm:crmCompanies', 'crm:crmContacts'];
  const custom: Table[] = [
    {
      id: tableId,
      kind: 'Eigene Tabelle',
      name: 'Kennzahlen',
      fields: [
        operand,
        formula,
        retained,
        { ...formula, protected: true, id: restrictedId, name: 'Vertraulich' },
        { ...formula, archived: true, id: 'archived', name: 'Archiviert' },
        {
          ...formula,
          id: '684a0e61-699d-4c2b-9fec-85352732ea84',
          read: false,
          name: 'Ohne Leserecht',
        },
      ],
    },
  ];
  function Source() {
    queryClient = useQueryClient();
    const [definition, setDefinition] = useState<Definition>({
      ...fresh('automation').definition,
      profileId,
      sourceSettings: {
        ...sourceDefaults,
        akView: '9',
        view: 'Auswahl',
        origin: 'Kunde',
        secondary: false,
        parts: [],
        readTables,
        formulaFields: [retainedRef, { tableId, fieldId: restrictedId }],
      },
    });
    return (
      <OfficeSource
        d={definition}
        tables={[
          { name: 'crmCompanies', read: ['name'], update: [] },
          { name: 'crmContacts', read: ['name'], update: [] },
        ]}
        custom={custom}
        patch={(change) => {
          changes.push(change);
          setDefinition({ ...definition, ...change });
        }}
      />
    );
  }
  const fetch = answerApi(({ method, path, query }) => {
    if (path === 'workspace/accessRevision') {
      expect(query?.formulaProfileId).toBe(profileId);
      return { data: allowed ? 'access' : 'revoked' };
    }
    if (
      path !== 'systemSettings/officeProfile/businessRecords' ||
      method !== 'GET'
    )
      return new Response(null, { status: 404 });
    expect(query).toMatchObject({ profileId, tableId });
    if (!allowed) return new Response(null, { status: 403 });
    const first = {
      id: sameNameRecord,
      name: 'Dezember',
      revision: 1,
      values: {},
    };
    const second = { ...first, id: formulaRecord };
    const detail = query?.recordId === formulaRecord;
    const search = query?.search === 'Dezember';
    const page = Number(query?.page ?? 1);
    return {
      data: {
        profileId,
        schemaRevision: 1,
        tables: [],
        table: {
          id: tableId,
          name: 'Kennzahlen',
          canWrite: false,
          fields: [formula, retained],
        },
        page,
        count: detail || search ? 1 : 26,
        rows: detail || search || page === 2 ? [second] : [first],
      },
    };
  });
  await renderWithApp(<Source />, {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: deDE },
    fetch,
    services(app) {
      app.container.instance(authenticationClientToken, {
        useSession: {
          get: () => ({ data: { user: { id: 'owner' } } }),
          subscribe: () => () => {},
        },
      } as never);
    },
  });
  expect(changes).toEqual([]);
  await user.click(
    screen.getByRole('button', { name: /Formelfelder für den Textvorschlag/ }),
  );
  expect(
    screen.queryByText(/Vertraulich|Archiviert|Ohne Leserecht/),
  ).toBeNull();
  const choice = screen.getByRole('button', { name: 'Kennzahlen · Quote' });
  expect(choice).toHaveProperty('disabled', true);
  expect(choice.getAttribute('aria-pressed')).toBe('false');
  await user.click(
    screen.getByRole('button', {
      name: 'Nicht verfügbare Formelfelder abwählen',
    }),
  );
  expect(changes.at(-1)?.sourceSettings).toMatchObject({
    formulaFields: [retainedRef],
    readTables,
  });
  await user.click(choice);
  expect(changes.at(-1)?.sourceSettings?.formulaFields).toEqual([retainedRef]);
  const picker = screen.getByRole('combobox', {
    name: 'Datensatz · Kennzahlen · Quote',
  });
  const pickerField = picker.closest('[data-slot=field]') as HTMLElement;
  await user.click(
    await within(pickerField).findByRole('button', {
      name: 'Zur nächsten Seite',
    }),
  );
  await screen.findByRole('option', { name: new RegExp(formulaRecord) });
  await user.type(picker, 'Dezember');
  await screen.findByRole('option', { name: new RegExp(formulaRecord) });
  expect(
    screen.queryByRole('option', { name: new RegExp(sameNameRecord) }),
  ).toBeNull();
  await user.keyboard('{ArrowDown}{Enter}');
  expect(changes.at(-1)?.sourceSettings).toMatchObject({
    formulaFields: [
      retainedRef,
      { tableId, fieldId: formula.id, recordId: formulaRecord },
    ],
    readTables,
  });
  await within(pickerField).findByText(formulaRecord);
  allowed = false;
  await act(async () => {
    await queryClient.invalidateQueries({
      queryKey: ['crm', 'owner', 'accessRevision', profileId],
    });
  });
  await screen.findByText(/Der gespeicherte Datensatz ist nicht verfügbar/);
  expect(screen.queryByText(formulaRecord)).toBeNull();
  expect(picker).toHaveProperty('value', '');
  expect(changes.at(-1)?.sourceSettings?.formulaFields).toEqual([
    retainedRef,
    { tableId, fieldId: formula.id, recordId: formulaRecord },
  ]);
  expect(choice.getAttribute('aria-pressed')).toBe('true');
  await user.click(choice);
  expect(changes.at(-1)?.sourceSettings?.formulaFields).toEqual([retainedRef]);
  await user.click(screen.getByRole('button', { name: 'Kennzahlen · Summe' }));
  expect(changes.at(-1)?.sourceSettings?.formulaFields).toEqual([]);
});
it('offers a deliberate source preset without silently discarding an existing filter', async () => {
  const changes: Partial<Definition>[] = [];
  const user = userEvent.setup();
  const d = fresh('automation').definition;
  const tables = [{ name: 'crmCompanies', read: ['name'], update: [] }];
  await renderWithApp(
    <>
      <OfficeSource
        d={d}
        tables={tables}
        custom={[]}
        patch={(v) => changes.push(v)}
      />
      <OfficeSource
        designer
        d={{ ...d, sourceSettings: { ...sourceDefaults, filter: 'existing' } }}
        tables={tables}
        custom={[]}
        patch={(v) => changes.push(v)}
      />
    </>,
    { locale: 'de-DE' },
  );
  expect(changes).toEqual([]);
  await user.click(
    screen.getByText('Nur das ausgewählte Unternehmen verwenden'),
  );
  expect(changes).toEqual([
    {
      sourceSettings: {
        ...sourceDefaults,
        akView: '9',
        akChat: false,
        origin: 'Kunde',
        view: 'Auswahl',
        secondary: false,
        depth: 1,
        parts: [],
        readTables: ['crm:crmCompanies'],
      },
    },
  ]);
});

it('reuses the exact opening request after losing its acknowledgement', async () => {
  const { calls } = await setup(undefined, 'start');
  expect(calls).toHaveLength(3);
});
it('only retries the original cancellation while its acknowledgement is missing', async () => {
  const { calls, user } = await setup(undefined, 'cancel');
  await user.click(screen.getByText('Auftrag abbrechen'));
  const retry = await screen.findByText('Abbruch erneut prüfen');
  expect(
    (screen.getByText('Einmalig Text anfordern') as HTMLButtonElement).disabled,
  ).toBe(true);
  await user.click(retry);
  await screen.findByText('Auftrag abgebrochen.');
  expect(calls[3].json).toEqual(calls[2].json);
  expect(calls.some((c) => c.path.endsWith('/proposal'))).toBe(false);
});

it('keeps an oversized task editable without offering a model call', async () => {
  const { calls } = await setup(undefined, 'size');
  await screen.findByText(/Die Eingabe überschreitet/);
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(
    'Summary please',
  );
  expect(screen.queryByText('Einmalig Text anfordern')).toBeNull();
  expect(calls[1].json).toMatchObject({ explain: true });
  expect(calls).toHaveLength(2);
});

it('checks readiness after a blocked preview and drops it when the input changes', async () => {
  const { calls, user } = await setup(undefined, 'size');
  await user.click(await screen.findByText('Modellbereitschaft prüfen'));
  await screen.findByText('Klärung erforderlich');
  expect(calls.map((c) => c.path)).toEqual([
    path + '/manual',
    path + '/manual/preview',
    'systemSettings/officeModelReadiness',
  ]);
  expect(calls[2].json).toMatchObject({
    action: 'propose',
    runId: 'run',
    expectedRevision: 1,
  });
  expect(calls[2].json).not.toHaveProperty('confirm');
  await user.type(screen.getByRole('textbox'), '!');
  expect(screen.queryByText('Klärung erforderlich')).toBeNull();
  expect(screen.queryByText('Modellbereitschaft prüfen')).toBeNull();
  expect(calls).toHaveLength(3);
});

it('uses only the marked record and a flow enabled for assistant requests', async () => {
  const { calls, user } = await setup(undefined, undefined, true);

  expect(calls[0].json).toMatchObject({
    request: {
      payload: 'Summary please',
      context: { entity: 'companies', id: 'company' },
      start: 'dialog',
      startView: 16,
    },
  });
  expect(calls.some((c) => c.path.endsWith('/proposal'))).toBe(false);
  await user.click(screen.getByText('Einmalig Text anfordern'));
  await screen.findByText('<b>Plain text</b>');
  expect(calls[2].json).toMatchObject({ confirm: true, reviewId: 'review' });
});
it('sets the company source and explicitly opts a specialist dialog into the assistant', async () => {
  const changes: Partial<Definition>[] = [];
  const user = userEvent.setup();
  await renderWithApp(
    <OfficeSource
      d={fresh('chat').definition}
      tables={[{ name: 'crmCompanies', read: ['name'], update: [] }]}
      custom={[]}
      patch={(v) => changes.push(v)}
    />,
    { locale: 'de-DE' },
  );
  await user.click(
    screen.getByText('Nur das ausgewählte Unternehmen verwenden'),
  );
  expect(changes).toEqual([
    {
      sourceSettings: expect.objectContaining({
        akView: '9',
        akChat: true,
        readTables: ['crm:crmCompanies'],
        parts: [],
        view: 'Auswahl',
      }),
    },
  ]);
});
