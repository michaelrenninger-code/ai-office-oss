import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { CalendarVisitAction } from '../../client/pages/settings/office-calendar-visit.js';
import {
  fresh,
  sourceDefaults,
} from '../../client/pages/settings/office-draft.js';
import { timedVisitAnchor } from '../../client/pages/settings/office-original-calendar-anchor.js';
import { flowPath } from '../../client/pages/settings/office-start-options.js';

const taskId = '115cdf6a-4b6e-4e8d-a06b-f05c5922e0a0';
const laterTaskId = '57862e40-f3f8-44e1-b0f0-2823cf43c9dc';
const zone = 'Europe/Berlin';
const title = 'Besuch · ' + 'SynthetischeTourbezeichnung'.repeat(10);

function CalendarTask({
  id,
  due,
  title,
}: {
  id: string;
  due: string;
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const visit = timedVisitAnchor(id, due, zone);
  return (
    <article aria-label={title}>
      {visit && (
        <CalendarVisitAction
          visit={visit}
          title={title}
          zone={zone}
          language='de-DE'
          open={open}
          toggle={() => setOpen(!open)}
        />
      )}
    </article>
  );
}

it('keeps the existing time distinct from the visit request and returns to its exact keyboard trigger', async () => {
  const version = fresh('workflow');
  version.active = true;
  version.sequence = 4;
  version.revision = 3;
  version.definition.name = 'Besuchsänderung prüfen';
  version.definition.profileName = 'DEMOPOLY';
  version.definition.businessCheck = { id: 'np-visit-change', version: 1 };
  version.definition.sourceSettings = {
    ...sourceDefaults,
    akView: '12',
    origin: 'Termin',
  };
  const writes = vi.fn();
  const respond = answerApi(async ({ method, path, json }) => {
    if (method === 'POST') writes(path, json);
    if (path === 'workspace/accessRevision') return { data: 'test-access' };
    if (path === flowPath && method === 'GET') return { data: [version] };
    if (path === flowPath + '/originals') return { data: [] };
    return new Response(null, { status: 404 });
  });
  const session = () => ({ data: { user: { id: 'synthetic-user' } } });
  await renderWithApp(
    <>
      <CalendarTask id={taskId} due='2027-01-12T15:00:00+01:00' title={title} />
      <CalendarTask
        id={laterTaskId}
        due='2027-01-12T16:00:00+01:00'
        title='Folgetermin'
      />
    </>,
    {
      locale: 'de-DE',
      application: { namespace: 'crm', resources: { crm: {} } },
      fetch: respond,
      services(app) {
        app.container.instance(authenticationClientToken, {
          useSession: { get: session, subscribe: () => () => undefined },
        });
      },
    },
  );
  const user = userEvent.setup();
  const current = within(screen.getByRole('article', { name: title }));
  const change = current.getByRole('button', { name: 'Terminwunsch prüfen' });
  await user.tab();
  expect(change).toHaveFocus();
  await user.keyboard('{Enter}');
  const region = within(current.getByRole('region', { name: title }));
  expect(region.getByText('Aktueller Kalendereintrag')).toBeVisible();
  expect(region.getByText(/15:00/u)).toHaveAttribute(
    'datetime',
    '2027-01-12T14:00:00.000Z',
  );
  expect(region.getByText(zone)).toBeVisible();
  expect(region.getByText(/Rest der Tour prüfen/u)).toBeVisible();
  expect(
    region.queryByRole('button', { name: /Bestätigen|Umbuchen|Einladen/u }),
  ).toBeNull();

  const trigger = await region.findByRole('button', {
    name: 'Kalender · Geschäftsabläufe',
  });
  await user.tab();
  expect(trigger).toHaveFocus();
  await user.keyboard('{Enter}');
  await user.click(
    await screen.findByRole('menuitem', {
      name: /Belege auswerten · Besuchsänderung prüfen/u,
    }),
  );
  const calculation = within(
    await screen.findByRole('dialog', { name: 'Belege auswerten' }),
  );
  await user.click(
    calculation.getByRole('button', { name: 'Originale suchen' }),
  );
  await waitFor(() =>
    expect(writes).toHaveBeenCalledExactlyOnceWith(
      flowPath + '/originals',
      expect.objectContaining({
        calendar: { taskId, start: '2027-01-12T14:00:00.000Z' },
      }),
    ),
  );
  await user.keyboard('{Escape}');
  await waitFor(() => expect(trigger).toHaveFocus());
  await user.keyboard('{Escape}');
  expect(change).toHaveFocus();
  expect(change).toHaveAttribute('aria-expanded', 'false');
  expect(
    within(screen.getByRole('article', { name: 'Folgetermin' })).getByRole(
      'button',
      { name: 'Terminwunsch prüfen' },
    ),
  ).toHaveAttribute('aria-expanded', 'false');
});

it('does not present a date-only task as a booked visit', () => {
  expect(
    timedVisitAnchor(taskId, '2027-01-12T22:59:59.999Z', zone),
  ).toBeUndefined();
  expect(timedVisitAnchor(taskId, '2027-01-12', zone)).toBeUndefined();
});
