import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { requireCapability, type Actor } from './authorization.js';
import { grantSnapshot } from './grant-snapshot.js';
import {
  calendarReservationCommand,
  persistedCalendarReservation,
  type CalendarInterval,
  type CalendarReservationCommand,
  type CalendarReservationResult,
  type PersistedCalendarReservation,
} from './office-calendar-reservation-contract.js';
import { boundCalendarTrial } from './office-calendar-target.js';
import { CrmError } from './schema.js';
import type { CrmService } from './service.js';

type ReservationRequest = Omit<PersistedCalendarReservation, 'reservationId'>;

export interface CalendarReservationTransaction {
  /** Stable identity of the actual calendar, including its provider/tenant. */
  calendarKey: string;
  read(requestKey: string): Promise<PersistedCalendarReservation | undefined>;
  /** Check every blocking interval on this calendar using half-open bounds. */
  overlaps(interval: CalendarInterval): Promise<boolean>;
  insert(request: ReservationRequest): Promise<void>;
}

export interface CalendarReservationTarget {
  /**
   * Resolve the caller's configured calendar and check its current access.
   * For reserve, serialize the entire callback against every writer of
   * blocking intervals on that calendar. Commit only on callback success.
   * Readback and insertion must use the actual calendar's persisted data.
   * Throw on lost access and return undefined only when no target is configured.
   */
  withCalendar<T>(
    access: { actorId: string; action: CalendarReservationCommand['action'] },
    use: (calendar: CalendarReservationTransaction) => Promise<T>,
  ): Promise<T | undefined>;
}

const confirmationKey = randomBytes(32);

function conflict(): never {
  throw new CrmError('conflict', 409);
}

export async function runOfficeCalendarReservation(
  service: Pick<CrmService, 'database'>,
  actor: Actor,
  input: CalendarReservationCommand,
  verifySession: () => Promise<unknown>,
  target?: CalendarReservationTarget,
): Promise<CalendarReservationResult> {
  const parsed = calendarReservationCommand.safeParse(input);
  if (!parsed.success) throw new CrmError('invalidInput');
  const { action, trial } = parsed.data;
  if (
    !actor.id ||
    actor.origin ||
    actor.via ||
    actor.quiet ||
    actor.decisions ||
    actor.scope?.identity.principal?.id !== actor.id ||
    actor.scope.identity.keyScope
  )
    throw new CrmError('forbidden', 403);

  const database = service.database;
  const grants = await grantSnapshot(database.query(), actor.id);
  await requireCapability(actor, 'manage', 'settings');
  const authorized = { ...actor, capabilities: { 'settings.manage': true } };
  const loadTrial = async () => {
    await verifySession();
    const q = database.query();
    if ((await grantSnapshot(q, actor.id)) !== grants) conflict();
    return boundCalendarTrial(q, authorized, trial);
  };
  const planned = await loadTrial();
  const stamp = JSON.stringify(planned);
  const interval = {
    startAt: new Date(planned.start).toISOString(),
    endAt: new Date(planned.end).toISOString(),
  };
  const verifyCurrent = async () => {
    if (JSON.stringify(await loadTrial()) !== stamp) conflict();
  };

  const result = await target?.withCalendar<CalendarReservationResult>(
    { actorId: actor.id, action },
    async (calendar) => {
      await verifyCurrent();
      if (!calendar.calendarKey) conflict();
      const requestKey = createHash('sha256')
        .update(JSON.stringify([calendar.calendarKey, actor.id, trial]))
        .digest('hex');
      const confirmation = createHmac('sha256', confirmationKey)
        .update(JSON.stringify([requestKey, grants, stamp]))
        .digest('hex');
      if (
        parsed.data.action === 'reserve' &&
        !timingSafeEqual(
          Buffer.from(parsed.data.confirmation, 'hex'),
          Buffer.from(confirmation, 'hex'),
        )
      )
        conflict();

      async function readReceipt(): Promise<
        CalendarReservationResult | undefined
      > {
        const stored = await calendar.read(requestKey);
        if (!stored) return;
        const receipt = persistedCalendarReservation.safeParse(stored);
        if (
          !receipt.success ||
          receipt.data.requestKey !== requestKey ||
          receipt.data.startAt !== interval.startAt ||
          receipt.data.endAt !== interval.endAt
        )
          conflict();
        return {
          status: 'reserved',
          reservationId: receipt.data.reservationId,
          ...interval,
        };
      }

      const existing = await readReceipt();
      if (existing) return existing;
      if (action === 'readback') return { status: 'missing' };
      if (await calendar.overlaps(interval))
        return { status: 'occupied', ...interval };
      if (action === 'check')
        return { status: 'available', confirmation, ...interval };

      await verifyCurrent();
      await calendar.insert({ requestKey, ...interval });
      const receipt = await readReceipt();
      if (!receipt) conflict();
      await verifyCurrent();
      return receipt;
    },
  );

  await verifyCurrent();
  return result ?? { status: 'blocked', reason: 'calendarTargetUnavailable' };
}
