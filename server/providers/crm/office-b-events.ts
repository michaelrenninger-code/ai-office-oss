import {
  isUniqueConstraintViolation,
  type DatabaseManager,
  type QueryAdapter,
} from '@nocobase/db';
import { createHash } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { z } from 'zod';
import {
  officeBinding,
  officeEventKey,
  type OfficeRun,
} from './office-b-contract.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { scheduleSample } from './office-schedule.js';

const id = officeEventKey.shape.eventId;
const mandateId = officeBinding.shape.mandateId;
const instant = z.number().int().min(0).max(8.64e15);
const sequence = z.number().int().positive();
const order = z.number().int().nonnegative();
const envelope = {
  mandateId,
  accountId: officeEventKey.shape.accountId,
  sequence,
  occurredAt: instant,
  origin: z.enum([
    'synthetic',
    'live',
    'preview',
    'sync',
    'import',
    'copy',
    'undo',
    'office',
  ]),
  chainDepth: order,
};
const timeFacts = {
  scheduleId: id,
  timeZone: id,
  localTime: z.iso
    .datetime({ local: true, precision: -1 })
    .refine((value) => !value.endsWith('Z')),
  scheduledAt: instant,
  repeatedTime: z.enum(['earlier', 'later']),
  missingTime: z.enum(['skip', 'shift', 'next-valid']),
};
const sources = z.discriminatedUnion('source', [
  z.strictObject({
    ...envelope,
    source: z.literal('mail'),
    messageId: id,
    direction: z.literal('incoming'),
  }),
  z.strictObject({
    ...envelope,
    source: z.literal('sentMail'),
    messageId: id,
    direction: z.literal('outgoing'),
  }),
  z.strictObject({
    ...envelope,
    source: z.literal('file'),
    objectId: id,
    version: id,
  }),
  z.strictObject({
    ...envelope,
    source: z.literal('record'),
    recordId: id,
    previousVersion: id.nullable(),
    version: id,
    committed: z.boolean(),
  }),
  z.strictObject({ ...envelope, source: z.literal('time'), ...timeFacts }),
  z.strictObject({
    ...envelope,
    source: z.literal('missingReply'),
    threadId: id,
    contactId: id,
    requestedAt: instant,
    dueAt: instant,
  }),
]);

export type OfficeBSourceEvent = z.infer<typeof sources>;
export type OfficeBSource = OfficeBSourceEvent['source'];
export type OfficeBEvent = OfficeBSourceEvent & { id: string; eventId: string };
export type OfficeBSourcePolicy = Pick<
  OfficeBEvent,
  'mandateId' | 'source' | 'accountId'
> & {
  allowed: boolean;
  stopped: boolean;
  startAt: number;
  startSequence: number;
  maxAgeMs: number;
  maxCatchUp: number;
  maxChainDepth: number;
};
type Rejection =
  | {
      status: 'ignored';
      reason: 'excluded' | 'historical' | 'expired' | 'old-sequence';
    }
  | {
      status: 'blocked';
      reason:
        | 'invalid'
        | 'external'
        | 'source-access'
        | 'stopped'
        | 'anchor-changed'
        | 'gap'
        | 'catch-up'
        | 'chain';
    };
type Capture =
  { status: 'accepted' | 'duplicate'; event: OfficeBEvent } | Rejection;

const hash = (parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const eventStream = (mandate: string, key: OfficeRun['event']) =>
  hash(['office-b-event', mandate, key.source, key.accountId, key.eventId]);
const cursorStream = (source: OfficeBSourcePolicy) =>
  hash(['office-b-source', source.mandateId, source.source, source.accountId]);

// Resolve the requested local minute against offsets on both sides of any
// nearby transition. A shift preserves the minute within the skipped hour.
function matchesScheduledTime(
  event: Extract<OfficeBSourceEvent, { source: 'time' }>,
) {
  // Studio schedules advance to the first valid minute. Legacy shift
  // events preserve the minute within the skipped hour.
  if (event.missingTime === 'next-valid') {
    if (event.repeatedTime !== 'earlier') return false;
    const [date, time] = event.localTime.split('T');
    const sample = scheduleSample(
      {
        startKind: 'Zeitplan',
        date,
        time,
        zone: event.timeZone,
        repeat: 'Einmalig',
        dst: 'Verschieben',
      },
      date,
    );
    return (
      !!sample &&
      Date.parse(sample.instant) === event.scheduledAt &&
      event.occurredAt === event.scheduledAt
    );
  }
  const format = new Intl.DateTimeFormat('sv-SE', {
    timeZone: event.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const localMinutes = (at: number) =>
    Date.parse(format.format(at).replace(' ', 'T') + ':00Z');
  const requested = Date.parse(event.localTime + ':00Z');
  const offsets = new Set(
    [-36, 0, 36].map((hours) => {
      const probe = requested + hours * 3_600_000;
      return localMinutes(probe) - probe;
    }),
  );
  const candidates = [...offsets]
    .map((offset) => requested - offset)
    .sort((a, b) => a - b);
  const exact = candidates.filter(
    (candidate) => localMinutes(candidate) === requested,
  );
  const scheduled = exact.length
    ? exact[event.repeatedTime === 'earlier' ? 0 : exact.length - 1]
    : event.missingTime === 'shift'
      ? candidates.find((candidate) => localMinutes(candidate) > requested)
      : undefined;
  return scheduled === event.occurredAt && scheduled === event.scheduledAt;
}

function sourceEventId(event: OfficeBSourceEvent) {
  switch (event.source) {
    case 'mail':
    case 'sentMail':
      return event.messageId;
    case 'file':
      return hash([event.objectId, event.version]);
    case 'record':
      return event.committed && event.previousVersion !== event.version
        ? hash([event.recordId, event.previousVersion, event.version])
        : undefined;
    case 'time':
      return matchesScheduledTime(event)
        ? hash([event.scheduleId, event.localTime])
        : undefined;
    case 'missingReply':
      return event.requestedAt < event.dueAt && event.dueAt <= event.occurredAt
        ? hash([event.threadId, event.contactId, event.dueAt])
        : undefined;
  }
}

export function stillMissingOfficeBReply(
  event: Extract<OfficeBEvent, { source: 'missingReply' }>,
  current: {
    threadId: string;
    contactId: string;
    dueAt: number;
    lastReplyAt: number | null;
  },
  now: number,
) {
  return (
    current.threadId === event.threadId &&
    current.contactId === event.contactId &&
    current.dueAt === event.dueAt &&
    now >= current.dueAt &&
    (current.lastReplyAt === null || current.lastReplyAt < event.requestedAt)
  );
}

export async function readOfficeBEvent(
  query: QueryAdapter,
  mandate: string,
  key: OfficeRun['event'],
): Promise<OfficeBEvent | undefined> {
  const stream = eventStream(
    mandateId.parse(mandate),
    officeEventKey.parse(key),
  );
  const head = await ledgerHead(query, stream);
  return head?.kind === 'office-b-event'
    ? (head.entry as OfficeBEvent)
    : undefined;
}

const cursor = z.strictObject({
  startAt: instant,
  startSequence: order,
  sequence,
  occurredAt: instant,
});

async function storeEvent(
  query: QueryAdapter,
  source: OfficeBSourcePolicy,
  event: OfficeBEvent,
  now: number,
): Promise<Capture> {
  const recorded = await readOfficeBEvent(query, source.mandateId, {
    source: event.source,
    accountId: event.accountId,
    eventId: event.eventId,
  });
  if (recorded) return { status: 'duplicate', event: recorded };
  if (
    event.occurredAt < source.startAt ||
    event.sequence <= source.startSequence
  ) {
    return { status: 'ignored', reason: 'historical' };
  }

  const stream = cursorStream(source);
  const head = await ledgerHead(query, stream);
  const last = head ? cursor.parse(head.entry) : undefined;
  if (
    last &&
    (last.startAt !== source.startAt ||
      last.startSequence !== source.startSequence)
  ) {
    return { status: 'blocked', reason: 'anchor-changed' };
  }
  const lastSequence = last?.sequence ?? source.startSequence;
  if (
    event.sequence <= lastSequence ||
    (last && event.occurredAt < last.occurredAt)
  ) {
    return { status: 'ignored', reason: 'old-sequence' };
  }
  if (event.sequence - lastSequence > source.maxCatchUp) {
    return { status: 'blocked', reason: 'catch-up' };
  }
  if (event.sequence !== lastSequence + 1)
    return { status: 'blocked', reason: 'gap' };

  const age = now - event.occurredAt;
  // Advance past an expired, ordered item so one late item cannot pin the cursor.
  await appendLedger(
    query,
    stream,
    (head?.revision ?? 0) + 1,
    'office-b-cursor',
    {
      startAt: source.startAt,
      startSequence: source.startSequence,
      sequence: event.sequence,
      occurredAt: event.occurredAt,
    },
  );
  if (age > source.maxAgeMs) return { status: 'ignored', reason: 'expired' };

  await appendLedger(query, event.id, 1, 'office-b-event', event);
  return { status: 'accepted', event };
}

export async function captureOfficeBEvent(
  db: DatabaseManager,
  source: OfficeBSourcePolicy,
  input: OfficeBSourceEvent,
  now: number,
): Promise<Capture> {
  const parsed = sources.safeParse(input);
  if (!parsed.success || !instant.safeParse(now).success)
    return { status: 'blocked', reason: 'invalid' };
  const event = parsed.data;
  if (
    !source.allowed ||
    event.mandateId !== source.mandateId ||
    event.source !== source.source ||
    event.accountId !== source.accountId
  )
    return { status: 'blocked', reason: 'source-access' };
  if (source.stopped) return { status: 'blocked', reason: 'stopped' };
  if (event.origin === 'live') return { status: 'blocked', reason: 'external' };
  if (event.origin !== 'synthetic')
    return { status: 'ignored', reason: 'excluded' };

  const bounds = [
    source.startAt,
    source.startSequence,
    source.maxAgeMs,
    source.maxCatchUp,
    source.maxChainDepth,
  ];
  if (
    !bounds.every((value) => Number.isSafeInteger(value) && value >= 0) ||
    source.maxCatchUp < 1 ||
    now < event.occurredAt
  ) {
    return { status: 'blocked', reason: 'invalid' };
  }
  if (event.chainDepth > source.maxChainDepth)
    return { status: 'blocked', reason: 'chain' };

  let eventId: string | undefined;
  try {
    eventId = sourceEventId(event);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  if (!eventId) return { status: 'blocked', reason: 'invalid' };
  const key = { source: event.source, accountId: event.accountId, eventId };
  const stored = { ...event, eventId, id: eventStream(source.mandateId, key) };

  for (let attempt = 0; ; attempt++) {
    try {
      return await db.transaction(({ query }) =>
        storeEvent(query, source, stored, now),
      );
    } catch (error) {
      const code =
        error instanceof Error && 'code' in error ? String(error.code) : '';
      const contention =
        isUniqueConstraintViolation(error) ||
        [
          '40001',
          '40P01',
          'ER_LOCK_DEADLOCK',
          'SQLITE_BUSY',
          'SQLITE_BUSY_SNAPSHOT',
        ].includes(code);
      if (!contention || attempt === 3) throw error;
      await setTimeout(10 * (attempt + 1));
    }
  }
}
