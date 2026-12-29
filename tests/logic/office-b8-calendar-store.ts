import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import type {
  OfficeTargetAdapter,
  OfficeTargetPlan,
} from '../../server/providers/crm/office-b-targets.js';

export function initializeCalendar(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE calendars (
      id TEXT PRIMARY KEY, mandate TEXT NOT NULL, owner TEXT NOT NULL,
      profile TEXT NOT NULL, account TEXT NOT NULL, zone TEXT NOT NULL,
      version TEXT NOT NULL, allowed INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE source_events (
      calendarId TEXT NOT NULL REFERENCES calendars (id),
      source TEXT NOT NULL, eventId TEXT NOT NULL, version TEXT NOT NULL,
      basisKind TEXT NOT NULL, basisId TEXT NOT NULL,
      contactReady INTEGER NOT NULL, replyMissing INTEGER NOT NULL,
      PRIMARY KEY (calendarId, source, eventId)
    ) STRICT;
    CREATE TABLE slots (
      effectKey TEXT PRIMARY KEY,
      calendarId TEXT NOT NULL REFERENCES calendars (id),
      mandate TEXT NOT NULL, targetVersion TEXT NOT NULL,
      id TEXT NOT NULL UNIQUE, version TEXT NOT NULL,
      startAt TEXT NOT NULL, endAt TEXT NOT NULL, zone TEXT NOT NULL,
      starts INTEGER NOT NULL, ends INTEGER NOT NULL CHECK (starts < ends)
    ) STRICT;
    CREATE INDEX slot_intervals ON slots (calendarId, starts, ends);
  `);
}

type Calendar = { zone: string; version: string };
type Source = {
  version: string;
  basisKind: string;
  basisId: string;
  contactReady: number;
  replyMissing: number;
};
type Slot = {
  effectKey: string;
  calendarId: string;
  mandate: string;
  targetVersion: string;
  id: string;
  version: string;
  startAt: string;
  endAt: string;
  zone: string;
};

export function calendarAdapter(db: DatabaseSync): OfficeTargetAdapter {
  const calendarQuery = db.prepare(`
    SELECT zone, version FROM calendars
    WHERE id = ? AND mandate = ? AND owner = ?
      AND profile = ? AND account = ? AND allowed = 1
  `);
  const sourceQuery = db.prepare(`
    SELECT version, basisKind, basisId, contactReady, replyMissing FROM source_events
    WHERE calendarId = ? AND source = ? AND eventId = ?
  `);
  const slotQuery = db.prepare(`
    SELECT effectKey, calendarId, mandate, targetVersion, id, version, startAt, endAt, zone
    FROM slots WHERE calendarId = ? AND mandate = ? AND effectKey = ?
  `);
  const overlapQuery = db.prepare(`
    SELECT 1 FROM slots WHERE calendarId = ? AND starts < ? AND ends > ?
  `);
  const insert = db.prepare(`
    INSERT INTO slots (
      effectKey, calendarId, mandate, targetVersion, id, version, startAt, endAt, zone, starts, ends
    ) VALUES (?, ?, ?, ?, ?, '1', ?, ?, ?, ?, ?)
  `);

  function scope(plan: OfficeTargetPlan) {
    const { run, action } = plan;
    if (action.kind !== 'reserve' || action.calendarId !== run.effect.targetId)
      return;
    const { mandateId, actorId, profileId } = run.binding;
    const calendar = calendarQuery.get(
      action.calendarId,
      mandateId,
      actorId,
      profileId,
      run.event.accountId,
    ) as Calendar | undefined;
    if (!calendar || calendar.zone !== action.zone) return;
    const source = sourceQuery.get(
      action.calendarId,
      run.event.source,
      run.event.eventId,
    ) as Source | undefined;
    if (!source) return;
    return {
      action,
      calendar,
      source,
      basis: { kind: source.basisKind, referenceId: source.basisId },
      starts: Date.parse(action.startAt),
      ends: Date.parse(action.endAt),
    };
  }

  const stored = (plan: OfficeTargetPlan) =>
    slotQuery.get(
      plan.run.effect.targetId,
      plan.run.binding.mandateId,
      plan.effectKey,
    ) as Slot | undefined;

  return {
    scope: 'synthetic',
    deduplication: 'atomicPersistent',
    async check(plan) {
      const current = scope(plan);
      if (!current) return { status: 'blocked' };
      const { action, calendar, source, basis, starts, ends } = current;
      const busy = overlapQuery.get(action.calendarId, ends, starts);
      return {
        status: 'ready',
        sourceVersion: source.version,
        targetVersion: calendar.version,
        basis,
        calendarState: busy ? 'busy' : 'available',
        contactState: source.contactReady ? 'ready' : 'blocked',
        replyState: source.replyMissing ? 'missing' : 'received',
      };
    },
    async read(plan) {
      if (!scope(plan)) return { status: 'unknown' };
      const row = stored(plan);
      // The submit transaction has settled by readback. There is no delayed writer.
      if (!row) return { status: 'notAccepted', final: true };
      return {
        status: 'accepted',
        receipt: {
          effectKey: row.effectKey,
          mandateId: row.mandate,
          targetId: row.calendarId,
          targetVersion: row.targetVersion,
          resultId: row.id,
          resultVersion: row.version,
          observed: {
            effect: 'reserved',
            kind: 'reserve',
            calendarId: row.calendarId,
            startAt: row.startAt,
            endAt: row.endAt,
            zone: row.zone,
          },
        },
      };
    },
    async submit(plan) {
      // Hold the writer lock from current rights and overlap checks through insert.
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = scope(plan);
        if (!current) throw new Error('Calendar access withdrawn');
        const { action, calendar, source, basis, starts, ends } = current;
        if (
          source.version === plan.sourceVersion &&
          calendar.version === plan.targetVersion &&
          isDeepStrictEqual(basis, plan.basis) &&
          (plan.source !== 'missingReply' ||
            (source.contactReady === 1 && source.replyMissing === 1)) &&
          !stored(plan) &&
          !overlapQuery.get(action.calendarId, ends, starts)
        ) {
          insert.run(
            plan.effectKey,
            action.calendarId,
            plan.run.binding.mandateId,
            calendar.version,
            randomUUID(),
            action.startAt,
            action.endAt,
            calendar.zone,
            starts,
            ends,
          );
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
