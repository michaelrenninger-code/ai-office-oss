import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { OfficeCalendarTarget } from '../../client/pages/settings/office-calendar-target.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import type {
  CalendarReservationCommand,
  CalendarReservationResult,
} from '../../server/providers/crm/office-calendar-reservation-contract.js';

const trial = {
  profileId: '00000000-0000-4000-8000-000000000001',
  flowId: '00000000-0000-4000-8000-000000000002',
  revision: 1,
  eventId: '00000000-0000-4000-8000-000000000003',
};
const interval = {
  startAt: '2026-10-24T23:45:00.000Z',
  endAt: '2026-10-25T01:45:00.000Z',
};
const confirmation = 'a'.repeat(64);
const available = { status: 'available', confirmation, ...interval } as const;
const receipt = {
  status: 'reserved',
  reservationId: 'test-receipt',
  ...interval,
} as const;

function reservationApi(
  respond: (
    command: CalendarReservationCommand,
  ) =>
    | CalendarReservationResult
    | Response
    | Promise<CalendarReservationResult | Response>,
) {
  const calls: CalendarReservationCommand[] = [];
  const fetch = answerApi(async (request) => {
    if (
      request.path !== 'systemSettings/officeFlows/calendarReservation' ||
      request.method !== 'POST'
    )
      return new Response(null, { status: 404 });
    const command = request.json as CalendarReservationCommand;
    calls.push(command);
    const result = await respond(command);
    return result instanceof Response ? result : { data: result };
  });
  return { calls, fetch };
}

const checkLabel = 'Terminkalender prüfen';
const reserveLabel = 'Bestätigten Zeitraum reservieren';
const readbackLabel = 'Reservierung nachlesen';

function reservation() {
  return within(screen.getByRole('region', { name: 'Terminreservierung' }));
}

async function confirm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await reservation().findByRole('button', { name: checkLabel }),
  );
  const checkbox = await reservation().findByRole('checkbox', {
    name: 'Ich bestätige genau den angezeigten UTC-Zeitraum.',
  });
  const button = reservation().getByRole('button', { name: reserveLabel });
  expect(button).toHaveProperty('disabled', true);
  expect(reservation().getByText(new RegExp(interval.startAt))).toBeTruthy();
  expect(reservation().getByText(new RegExp(interval.endAt))).toBeTruthy();
  await user.click(checkbox);
  return button;
}

it('keeps booking blocked when the appointment target is unavailable', async () => {
  const { calls, fetch } = reservationApi(() => ({
    status: 'blocked',
    reason: 'calendarTargetUnavailable',
  }));
  await renderWithApp(<OfficeCalendarTarget trial={trial} />, {
    locale: 'de-DE',
    fetch,
  });
  expect(
    await reservation().findByText(/kein Terminkalender angeschlossen/),
  ).toBeTruthy();
  expect(
    reservation().queryByRole('button', { name: reserveLabel }),
  ).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Aufgabenzeitpunkte prüfen' }),
  ).toBeTruthy();
  expect(calls).toEqual([{ action: 'readback', trial }]);
});

it('requires explicit interval confirmation and clears it after a booking collision', async () => {
  const { calls, fetch } = reservationApi(({ action }) => {
    if (action === 'readback') return { status: 'missing' };
    if (action === 'check') return available;
    return { status: 'occupied', ...interval };
  });
  await renderWithApp(<OfficeCalendarTarget trial={trial} />, {
    locale: 'de-DE',
    fetch,
  });
  const user = userEvent.setup();
  const button = await confirm(user);
  expect(calls).toEqual([
    { action: 'readback', trial },
    { action: 'check', trial },
  ]);
  await user.dblClick(button);
  expect(
    await reservation().findByText(/Der Zeitraum ist belegt/),
  ).toBeTruthy();
  expect(
    reservation().queryByRole('button', { name: reserveLabel }),
  ).toBeNull();
  expect(calls.filter(({ action }) => action === 'reserve')).toEqual([
    { action: 'reserve', trial, confirmation },
  ]);
  await confirm(user);
  expect(calls.filter(({ action }) => action === 'reserve')).toHaveLength(1);
});

it('recovers a lost booking response by readback and restores the receipt on reopening', async () => {
  let booked = false;
  const { calls, fetch } = reservationApi(({ action }) => {
    if (action === 'readback') return booked ? receipt : { status: 'missing' };
    if (action === 'check') return available;
    booked = true;
    return new Response(null, { status: 502 });
  });
  await renderWithApp(
    <Collapsible>
      <CollapsibleTrigger>Testlauf</CollapsibleTrigger>
      <CollapsibleContent keepMounted>
        <OfficeCalendarTarget trial={trial} />
      </CollapsibleContent>
    </Collapsible>,
    { locale: 'de-DE', fetch },
  );
  expect(calls).toEqual([]);
  const user = userEvent.setup();
  const disclosure = screen.getByRole('button', { name: 'Testlauf' });
  await user.click(disclosure);
  await user.click(await confirm(user));
  expect(
    await reservation().findByText(/Buchung konnte nicht bestätigt werden/),
  ).toBeTruthy();
  expect(
    reservation().queryByRole('button', { name: reserveLabel }),
  ).toBeNull();
  expect(reservation().queryByRole('button', { name: checkLabel })).toBeNull();
  expect(calls.map(({ action }) => action)).toEqual([
    'readback',
    'check',
    'reserve',
  ]);
  await user.click(reservation().getByRole('button', { name: readbackLabel }));
  expect(await reservation().findByText(/test-receipt/)).toBeTruthy();
  await user.click(disclosure);
  await user.click(disclosure);
  expect(await reservation().findByText(/test-receipt/)).toBeTruthy();
  expect(calls.map(({ action }) => action)).toEqual([
    'readback',
    'check',
    'reserve',
    'readback',
    'readback',
  ]);
});

it('discards a confirmed interval when trial access is withdrawn', async () => {
  const { calls, fetch } = reservationApi(({ action }) => {
    if (action === 'readback') return { status: 'missing' };
    if (action === 'check') return available;
    return receipt;
  });
  await renderWithApp(<OfficeCalendarTarget trial={trial} />, {
    locale: 'de-DE',
    fetch,
  });
  const user = userEvent.setup();
  await confirm(user);
  act(() => withdrawTrialAccess(trial.profileId));

  expect(
    reservation().queryByRole('button', { name: reserveLabel }),
  ).toBeNull();
  expect(reservation().queryByRole('button', { name: checkLabel })).toBeNull();
  await user.click(reservation().getByRole('button', { name: readbackLabel }));
  expect(
    await reservation().findByRole('button', { name: checkLabel }),
  ).toBeTruthy();
  expect(calls.map(({ action }) => action)).toEqual([
    'readback',
    'check',
    'readback',
  ]);
});

it('drops an earlier availability result after access changes and permits a fresh read immediately', async () => {
  const prior = Promise.withResolvers<CalendarReservationResult>();
  const { calls, fetch } = reservationApi(({ action }) => {
    if (action === 'readback') return { status: 'missing' };
    return prior.promise;
  });
  await renderWithApp(<OfficeCalendarTarget trial={trial} />, {
    locale: 'de-DE',
    fetch,
  });
  const user = userEvent.setup();
  await user.click(
    await reservation().findByRole('button', { name: checkLabel }),
  );
  act(() => withdrawTrialAccess(trial.profileId));

  await user.click(reservation().getByRole('button', { name: readbackLabel }));
  await reservation().findByRole('button', { name: checkLabel });
  await act(async () => prior.resolve(available));

  expect(reservation().queryByRole('checkbox')).toBeNull();
  expect(calls.map(({ action }) => action)).toEqual([
    'readback',
    'check',
    'readback',
  ]);
});

it('binds confirmation to the saved trial and its revision when the profile or trial changes', async () => {
  const next = {
    ...trial,
    profileId: '00000000-0000-4000-8000-000000000004',
    revision: 2,
    eventId: '00000000-0000-4000-8000-000000000005',
  };
  const { calls, fetch } = reservationApi(({ action }) => {
    if (action === 'readback') return { status: 'missing' };
    if (action === 'check') return available;
    return receipt;
  });
  const view = await renderWithApp(<OfficeCalendarTarget trial={trial} />, {
    locale: 'de-DE',
    fetch,
  });
  const user = userEvent.setup();
  await confirm(user);
  view.rerender(<OfficeCalendarTarget trial={next} />);
  expect(reservation().queryByRole('checkbox')).toBeNull();
  await user.click(await confirm(user));
  expect(await reservation().findByText(/test-receipt/)).toBeTruthy();
  expect(calls.filter(({ action }) => action === 'reserve')).toEqual([
    { action: 'reserve', trial: next, confirmation },
  ]);
});

it('allows keyboard cancellation of a checked interval and returns to booking readback', async () => {
  const { calls, fetch } = reservationApi(({ action }) =>
    action === 'check' ? available : { status: 'missing' },
  );
  await renderWithApp(<OfficeCalendarTarget trial={trial} />, {
    locale: 'de-DE',
    fetch,
  });
  const user = userEvent.setup();
  const check = await reservation().findByRole('button', { name: checkLabel });
  check.focus();
  await user.keyboard('{Enter}');
  await reservation().findByRole('checkbox');
  expect(document.activeElement).toBe(reservation().getByRole('status'));
  await user.tab();
  expect(document.activeElement).toBe(reservation().getByRole('checkbox'));
  await user.keyboard(' ');
  await user.tab();
  await user.tab();
  const cancel = reservation().getByRole('button', {
    name: 'Bestätigung verwerfen',
  });
  expect(document.activeElement).toBe(cancel);
  await user.keyboard('{Enter}');
  await reservation().findByRole('button', { name: checkLabel });
  expect(reservation().queryByRole('checkbox')).toBeNull();
  expect(calls.map(({ action }) => action)).toEqual([
    'readback',
    'check',
    'readback',
  ]);
});

it('requires a new receipt read after closing history during an in-flight reservation', async () => {
  const write = Promise.withResolvers<CalendarReservationResult>();
  let committed = false;
  const { calls, fetch } = reservationApi(({ action }) => {
    if (action === 'readback')
      return committed ? receipt : { status: 'missing' };
    if (action === 'check') return available;
    return write.promise;
  });
  await renderWithApp(
    <Collapsible defaultOpen>
      <CollapsibleTrigger>Testlauf</CollapsibleTrigger>
      <CollapsibleContent keepMounted>
        <OfficeCalendarTarget trial={trial} />
      </CollapsibleContent>
    </Collapsible>,
    { locale: 'de-DE', fetch },
  );
  const user = userEvent.setup();
  await user.click(await confirm(user));
  const history = screen.getByRole('button', { name: 'Testlauf' });
  await user.click(history);
  await user.click(history);
  expect(
    reservation().queryByRole('button', { name: readbackLabel }),
  ).toBeNull();
  committed = true;
  await act(async () => write.resolve(receipt));

  expect(reservation().queryByText(/test-receipt/)).toBeNull();
  await user.click(
    await reservation().findByRole('button', { name: readbackLabel }),
  );
  expect(await reservation().findByText(/test-receipt/)).toBeTruthy();
  expect(calls.map(({ action }) => action)).toEqual([
    'readback',
    'check',
    'reserve',
    'readback',
  ]);
});
