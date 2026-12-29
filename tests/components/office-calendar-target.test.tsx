import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { OfficeCalendarTarget } from '../../client/pages/settings/office-calendar-target.js';
import type { CalendarTargetResult } from '../../server/providers/crm/office-calendar-target-contract.js';

it('checks the saved trial manually and clears its calendar reading on a conflict', async () => {
  const trial = {
    profileId: '00000000-0000-4000-8000-000000000001',
    flowId: '00000000-0000-4000-8000-000000000002',
    revision: 1,
    eventId: '00000000-0000-4000-8000-000000000003',
  };
  const displayZone = 'Europe/Berlin';
  const reading: CalendarTargetResult = {
    action: 'check',
    target: 'own-crm-tasks',
    snapshot: 'a'.repeat(64),
    checkedAt: '2026-10-25T02:00:00.000Z',
    slot: {
      startAt: '2026-10-24T23:45:00.000Z',
      endAt: '2026-10-25T01:45:00.000Z',
      localStart: '2026-10-25T01:45:00+02:00',
      localEnd: '2026-10-25T02:45:00+01:00',
      zone: displayZone,
      minutes: 120,
    },
    taskPoints: 'noneVisible',
    availability: 'unknown',
    reservation: 'blocked',
    blocker: 'nativeTaskCalendarHasNoReservationIntervals',
  };
  const calls: unknown[] = [];
  const fetch = answerApi((request) => {
    if (request.path === 'systemSettings/officeFlows/calendarReservation')
      return {
        data: { status: 'blocked', reason: 'calendarTargetUnavailable' },
      };
    if (
      request.path !== 'systemSettings/officeFlows/calendarTarget' ||
      request.method !== 'POST'
    )
      return new Response(null, { status: 404 });
    calls.push(request.json);
    return calls.length === 1
      ? { data: reading }
      : new Response(null, { status: 409 });
  });
  await renderWithApp(
    <OfficeCalendarTarget trial={trial} displayZone={displayZone} />,
    { locale: 'de-DE', fetch },
  );
  expect(calls).toEqual([]);
  const user = userEvent.setup();
  await user.click(
    screen.getByRole('button', { name: 'Aufgabenzeitpunkte prüfen' }),
  );
  expect(
    await screen.findByText(/Terminverfügbarkeit bleibt unbekannt/),
  ).toBeTruthy();
  expect(screen.getByText(/01:45:00\+02:00.*02:45:00\+01:00/)).toBeTruthy();
  expect(
    screen.getByText(/Reservierung gesperrt im CRM-Aufgabenkalender/),
  ).toBeTruthy();
  await user.click(
    screen.getByRole('button', { name: 'Stand erneut abgleichen' }),
  );
  expect((await screen.findByRole('alert')).textContent).toMatch(
    /Bitte neu prüfen/,
  );
  expect(screen.queryByText(/Geprüfter Zeitraum/)).toBeNull();
  expect(calls).toEqual([
    { trial, displayZone, target: 'own-crm-tasks', action: 'check' },
    {
      trial,
      displayZone,
      target: 'own-crm-tasks',
      action: 'readback',
      snapshot: reading.snapshot,
    },
  ]);
});
