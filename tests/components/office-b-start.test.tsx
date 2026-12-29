import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseTransferOption } from './helpers/transfer-select.js';
import { expect, it } from 'vitest';
import { OfficeBStartCatalog } from '../../client/pages/settings/office-b-start.js';

const projectId = 'c2132936-578b-4e8d-a5a2-f147caa39536';
const companyId = 'd2132936-578b-4e8d-a5a2-f147caa39536';
const contactId = 'e2132936-578b-4e8d-a5a2-f147caa39536';
const title = 'Synthetisches Projekt';
const primaryAddress = 'einkauf@example.test';

async function setup({
  sample = true,
  allowed = true,
  duplicate = false,
} = {}) {
  const calls: {
    path: string;
    query?: Readonly<Record<string, string | readonly string[]>>;
    method: string;
  }[] = [];
  let address = primaryAddress;
  let revision = 'revision-one';
  const createdAt = new Date().toISOString();
  const fetch = answerApi(({ path, query, method }) => {
    calls.push({ path, query, method });
    switch (path) {
      case 'workspace/accessRevision':
        return { data: revision };
      case 'workspace':
        return { data: { sampleRound: sample, settingsAccess: allowed } };
      case 'systemSettings/officeFlows':
        return {
          data: [
            {
              flowId: 'flow-1',
              revision: 3,
              active: true,
              definition: {
                name: 'Fachworkflow',
                profileId: 'p-1',
                profileName: 'Vertrieb',
                kind: 'workflow',
                start: 'manual',
                instructions: 'Belege prüfen.',
              },
            },
            {
              flowId: 'flow-2',
              revision: 7,
              active: true,
              launchBlocked: true,
              definition: {
                name: 'Gesperrter Workflow',
                profileId: 'p-2',
                profileName: 'Geheim',
                kind: 'workflow',
                start: 'both',
              },
            },
          ],
        };
      case 'opportunities/summary':
        return {
          data: {
            total: 1,
            truncated: false,
            overall: [
              { field: 'amount', currency: 'EUR', sum: 125 },
              { field: 'amount', currency: 'USD', sum: 320 },
            ],
          },
        };
      case 'opportunities':
        return { data: [{ id: projectId, name: title }], meta: { total: 1 } };
      case 'companies':
        return {
          data: [{ id: companyId, name: 'Synthetische Firma' }],
          meta: { total: 1 },
        };
      case 'contacts': {
        const contacts = [
          { id: contactId, name: 'Kim Beispiel', email: address },
        ];
        if (duplicate)
          contacts.push({
            id: 'alternate',
            name: 'Kim Beispiel',
            email: 'zweite@example.test',
          });
        return { data: contacts, meta: { total: contacts.length } };
      }
      case 'opportunities/' + projectId:
        return { data: { record: { id: projectId, name: title, companyId } } };
      case 'companies/' + companyId:
        return {
          data: { record: { id: companyId, name: 'Synthetische Firma' } },
        };
      case 'opportunities/' + projectId + '/history':
      case 'companies/' + companyId + '/history':
        return {
          data: [
            {
              id: 'history-id',
              action: 'update',
              createdAt,
            },
          ],
          meta: { total: 1 },
        };
      case 'tasks':
        return {
          data: [{ id: 'task-id', name: 'Rückfrage klären' }],
          meta: { total: 1 },
        };
      default:
        return new Response(null, { status: 404 });
    }
  });
  const user = userEvent.setup();
  await renderWithApp(<OfficeBStartCatalog />, {
    locale: 'de-DE',
    application: {
      namespace: 'crm',
      resources: {
        crm: { desk_reset: 'Zurücksetzen', requiredField: 'Pflichtfeld' },
      },
    },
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
  await user.click(screen.getByRole('button', { name: 'Aufträge starten' }));
  return {
    calls,
    user,
    changeAddress: () => {
      address = 'neue-adresse@example.test';
    },
    revoke: () => {
      revision = 'revision-two';
    },
    async open(heading: string) {
      const row = (await screen.findByText(heading)).closest(
        '[data-slot=card]',
      );
      if (!row) throw new Error('Missing job card');
      const card = within(row as HTMLElement);
      await user.click(card.getByRole('button', { name: 'Jetzt ausführen' }));
      return card;
    },
  };
}

it('B-START01 filters authorized definitions, withholds isolated examples outside the sample round and preserves separate entry points', async () => {
  const { user, calls } = await setup({ sample: false });
  await screen.findByText('Fachworkflow');
  expect(screen.queryByText('Gesperrter Workflow')).toBeNull();
  expect(screen.queryByText('Offene Angebote zusammenstellen')).toBeNull();
  expect(screen.getByRole('link', { name: 'Bearbeiten' })).toHaveAttribute(
    'href',
    '/settings?area=0&profile=p-1',
  );
  expect(screen.getByRole('button', { name: 'Verlauf' })).toBeVisible();
  await user.click(
    screen.getByRole('button', { name: 'Favorit · Fachworkflow' }),
  );
  await user.click(screen.getByRole('button', { name: 'Favoriten' }));
  expect(screen.getByText('Fachworkflow')).toBeVisible();
  await user.type(
    screen.getByRole('searchbox', { name: 'Aufträge suchen' }),
    'anderer Auftrag',
  );
  expect(screen.getByText('Keine passenden Aufträge.')).toBeVisible();
  expect(calls.every((call) => call.method === 'GET')).toBe(true);
});

it('B-START02/03 previews separate currencies and a second period without changing the saved workflow', async () => {
  const { calls, user, open } = await setup();
  const offer = await open('Offene Angebote zusammenstellen');
  await user.click(offer.getByRole('button', { name: 'Vorschau prüfen' }));
  expect(await offer.findByText(/Erlaubte Treffer · 1/)).toBeVisible();
  expect(offer.getByText(/125,00/)).toBeVisible();
  expect(offer.getByText(/320,00/)).toBeVisible();
  expect(offer.getByRole('link', { name: title })).toHaveAttribute(
    'href',
    '/opportunities/' + projectId,
  );
  const firstFrom = calls.find((call) => call.path === 'opportunities/summary')
    ?.query?.closeFrom;
  const confirm = offer.getByRole('button', { name: 'Abruf bestätigen' });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(await offer.findByText(/Lesender Abruf abgeschlossen/)).toBeVisible();
  expect(
    calls.filter((call) => call.path === 'opportunities/summary'),
  ).toHaveLength(2);
  await user.click(offer.getByRole('button', { name: 'Erneut ausführen' }));
  await chooseTransferOption(
    user,
    offer.getByRole('combobox', { name: 'Welcher Zeitraum?' }),
    'Letzter Monat',
  );
  await user.click(offer.getByRole('button', { name: 'Vorschau prüfen' }));
  await offer.findByText(/Erlaubte Treffer · 1/);
  const last = calls
    .filter((call) => call.path === 'opportunities/summary')
    .at(-1)?.query;
  expect(last?.closeFrom).not.toBe(firstFrom);
  expect(last?.status).toBe('proposal');
  expect(screen.getByText('Vertrieb · V3')).toBeVisible();
  expect(calls.every((call) => call.method === 'GET')).toBe(true);
});

it('B-START03 asks for a meeting date and drops the reviewed result after a change in permissions', async () => {
  const { calls, user, open, revoke } = await setup();
  const view = await open(
    'Was hat sich seit der letzten Besprechung geändert?',
  );
  await chooseTransferOption(
    user,
    view.getByRole('combobox', { name: 'Kunde' }),
    'Synthetische Firma',
  );
  expect(view.getByRole('button', { name: 'Vorschau prüfen' })).toBeDisabled();
  await user.click(
    view.getByRole('button', { name: 'Stichtag der Besprechung' }),
  );
  const today = new Date().toISOString().slice(0, 10);
  const date = document.querySelector<HTMLElement>(
    '[data-day="' + today + '"] button',
  );
  if (!date) throw new Error('Missing calendar date');
  await user.click(date);
  await user.click(view.getByRole('button', { name: 'Vorschau prüfen' }));
  expect(
    await view.findByText(/Änderungen in der Quellakte · 1/),
  ).toBeVisible();
  expect(view.getByRole('link', { name: 'Rückfrage klären' })).toBeVisible();
  const previous = calls.filter((call) =>
    call.path.endsWith('/history'),
  ).length;
  revoke();
  await user.click(view.getByRole('button', { name: 'Abruf bestätigen' }));
  expect(await view.findByRole('alert')).toHaveTextContent(
    'Vorschau nicht bestätigt',
  );
  expect(view.queryByText(/Änderungen in der Quellakte/)).toBeNull();
  expect(calls.filter((call) => call.path.endsWith('/history'))).toHaveLength(
    previous,
  );
});

it('B-START03 shows a read-backed local email draft and stops on a changed contact address', async () => {
  const { calls, user, open, changeAddress } = await setup();
  const view = await open('Statusbericht vorbereiten');
  await chooseTransferOption(
    user,
    view.getByRole('combobox', { name: 'CRM-Projekt' }),
    title,
  );
  await chooseTransferOption(
    user,
    view.getByRole('combobox', { name: 'Empfänger' }),
    'Kim Beispiel · ' + primaryAddress,
  );
  await user.click(view.getByRole('button', { name: 'Vorschau prüfen' }));
  expect(await view.findByText('Empfänger · ' + primaryAddress)).toBeVisible();
  expect(
    view.getByText('Anlagen: keine · Ziel: lokaler Entwurf'),
  ).toBeVisible();
  changeAddress();
  await user.click(
    view.getByRole('button', { name: 'Lokalen Entwurf bestätigen' }),
  );
  expect(await view.findByRole('alert')).toHaveTextContent(
    'Vorschau nicht bestätigt',
  );
  expect(view.queryByText(/Lokaler Entwurf erstellt/)).toBeNull();
  await user.click(view.getByRole('button', { name: 'Vorschau prüfen' }));
  expect(
    await view.findByText('Empfänger · neue-adresse@example.test'),
  ).toBeVisible();
  await user.click(
    view.getByRole('button', { name: 'Lokalen Entwurf bestätigen' }),
  );
  expect(await view.findByText(/Lokaler Entwurf erstellt/)).toBeVisible();
  expect(calls.every((call) => call.method === 'GET')).toBe(true);
});

it('B-START03 refuses a draft with a same-name recipient', async () => {
  const { calls, user, open } = await setup({ duplicate: true });
  const view = await open('Statusbericht vorbereiten');
  await chooseTransferOption(
    user,
    view.getByRole('combobox', { name: 'CRM-Projekt' }),
    title,
  );
  await chooseTransferOption(
    user,
    view.getByRole('combobox', { name: 'Empfänger' }),
    'Kim Beispiel · ' + primaryAddress,
  );
  await user.click(view.getByRole('button', { name: 'Vorschau prüfen' }));
  expect(await view.findByRole('alert')).toHaveTextContent(
    'Vorschau nicht bestätigt',
  );
  expect(
    view.queryByRole('button', { name: 'Lokalen Entwurf bestätigen' }),
  ).toBeNull();
  expect(calls.every((call) => call.method === 'GET')).toBe(true);
});
