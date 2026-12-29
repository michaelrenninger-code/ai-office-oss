import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import {
  fresh,
  sourceDefaults,
  type Definition,
} from '../../client/pages/settings/office-draft.js';
import { OfficeSource } from '../../client/pages/settings/office-source.js';
import { OfficeTrial } from '../../client/pages/settings/office-trial.js';
import {
  TriggerSettings,
  type TriggerSource,
} from '../../client/pages/settings/office-trigger-settings.js';
import { sourceSettings } from '../../server/providers/crm/office-source.js';
import deDE from '../../client/locales/de-DE.js';
import { chooseTransferValue } from './helpers/transfer-select.js';

it('binds an explicit reply source, validates the choices and drops the binding when the event changes', async () => {
  let edited: Definition = {
    ...fresh('automation').definition,
    start: 'event',
    event: 'Antwort fehlt',
    sourceSettings: sourceDefaults,
  };
  function Editor() {
    const [definition, setDefinition] = useState(edited);
    return (
      <OfficeSource
        designer
        d={definition}
        tables={[]}
        custom={[]}
        patch={(patch) => {
          edited = { ...definition, ...patch };
          setDefinition(edited);
        }}
      />
    );
  }
  await renderWithApp(<Editor />, {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: deDE },
  });
  const user = userEvent.setup();
  await user.click(screen.getByText('Konkrete Auslöserdaten hinterlegen'));
  expect(screen.getByRole('alert').textContent).toMatch(/Quellkennung/);
  fireEvent.change(screen.getByLabelText('Quellkennung'), {
    target: { value: 'test-mailbox' },
  });
  fireEvent.change(screen.getByLabelText('Zuständige Person (Testkennung)'), {
    target: { value: 'test-owner' },
  });
  fireEvent.change(screen.getByLabelText('Mandatskennung (synthetisch)'), {
    target: { value: 'test-tenant' },
  });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(sourceSettings.parse(edited.sourceSettings).trigger).toEqual({
    event: 'Antwort fehlt',
    sourceId: 'test-mailbox',
    tenantId: 'test-tenant',
    owner: 'test-owner',
    zone: 'Europe/Berlin',
  });
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Auslöser' }),
    'CRM-Änderung',
  );
  expect(edited.event).toBe('CRM-Änderung');
  expect(sourceSettings.parse(edited.sourceSettings).trigger).toBeUndefined();
});

it('submits the synthetic reply facts in the manual trial and shows the calculated cutoff', async () => {
  const version = fresh('automation');
  const source: TriggerSource = {
    ...sourceDefaults,
    trigger: {
      event: 'Antwort fehlt',
      sourceId: 'test-mailbox',
      tenantId: 'test-tenant',
      owner: 'test-owner',
      zone: 'Europe/Berlin',
    },
  };
  const calls: unknown[] = [];
  const fetch = answerApi((request) => {
    if (request.path !== 'systemSettings/officeFlows/trial' || !request.json)
      return new Response(null, { status: 404 });
    calls.push(request.json);
    return {
      data: {
        status: 'ignored',
        at: '2026-03-30T09:00:00Z',
        reason: 'Passende Antwort vorhanden.',
        triggerCheck: { dueAt: '2026-03-30T08:00:00Z' },
        outputs: [],
      },
    };
  });
  await renderWithApp(
    <OfficeTrial
      expanded
      version={{
        ...version,
        revision: 1,
        definition: {
          ...version.definition,
          start: 'event',
          event: 'Antwort fehlt',
          sourceSettings: source,
        },
      }}
    />,
    { locale: 'de-DE', fetch },
  );
  const user = userEvent.setup();
  fireEvent.change(screen.getByLabelText('Musterereignis'), {
    target: { value: 'Synthetischer Vorgang' },
  });
  await user.click(
    screen.getByRole('button', { name: 'Testantwort ergänzen' }),
  );
  expect(
    screen.getByRole('combobox', { name: 'Art der Testantwort' }),
  ).toHaveFocus();
  fireEvent.change(screen.getByLabelText('Konversation der Antwort'), {
    target: { value: 'another-thread' },
  });
  expect(screen.queryByText('Vergangene Tage')).toBeNull();
  expect(calls).toEqual([]);
  await user.click(screen.getByRole('button', { name: 'Test auslösen' }));
  await waitFor(() =>
    expect(calls).toEqual([
      expect.objectContaining({
        revision: 1,
        source: 'Synthetischer Vorgang',
        trigger: 'Antwort fehlt',
        triggerFacts: expect.objectContaining({
          sourceId: 'test-mailbox',
          tenantId: 'test-tenant',
          direction: 'out',
          owner: 'test-owner',
          reply: expect.objectContaining({
            threadId: 'another-thread',
            tenantId: 'test-tenant',
            direction: 'in',
          }),
        }),
      }),
    ]),
  );
  expect(
    (await screen.findByText('2026-03-30T08:00:00Z')).closest('p'),
  ).toHaveTextContent('Berechnetes Fristende · 2026-03-30T08:00:00Z');
});

it('preserves the selected file source when editing assignee and explains invalid save combinations', async () => {
  let edited: TriggerSource = {
    ...sourceDefaults,
    origin: 'Bericht',
    fileSource: 'folder-a',
    trigger: { event: 'Datei', sourceId: 'folder-a' },
  };
  function Editor() {
    const [source, setSource] = useState(edited);
    return (
      <TriggerSettings
        event='Datei'
        source={source}
        language='de-DE'
        onChange={(patch) => {
          edited = { ...source, ...patch };
          setSource(edited);
        }}
      />
    );
  }
  await renderWithApp(<Editor />);
  expect(screen.getByRole('alert').textContent).toMatch(/Dokumentquelle/);
  fireEvent.change(screen.getByLabelText('Zuständige Person (Testkennung)'), {
    target: { value: 'test-owner' },
  });
  expect(edited.origin).toBe('Bericht');
  expect(edited.fileSource).toBe('folder-a');
  expect(screen.getByRole('alert').textContent).toMatch(/Dokumentquelle/);
  expect(sourceSettings.safeParse(edited).success).toBe(false);
});
