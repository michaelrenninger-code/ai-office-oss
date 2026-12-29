import { z } from 'zod';
import { deadline } from './office-fall-time.js';
import { safePart } from './office-file-rule.js';
import {
  scheduleSample,
  scheduleIssue,
  validScheduleZone,
} from './office-schedule.js';

const identity = z.string().trim().min(1).max(140);
const instant = z.iso
  .datetime({ offset: true })
  .refine(
    (value) => !/\.\d{4}/.test(value),
    'Zeitpunkte dürfen höchstens Millisekunden enthalten.',
  );
const mandate = { tenantId: identity.optional() };
const scope = { ...mandate, owner: identity.optional() };
const source = { ...scope, sourceId: identity };
export const triggerConfig = z.discriminatedUnion('event', [
  z.strictObject({ event: z.literal('E-Mail eingegangen'), ...source }),
  z.strictObject({ event: z.literal('E-Mail erhalten'), ...source }),
  z.strictObject({ event: z.literal('E-Mail gesendet'), ...source }),
  z.strictObject({ event: z.literal('Datei'), ...scope, sourceId: identity }),
  z.strictObject({
    event: z.literal('CRM-Änderung'),
    ...source,
  }),
  z.strictObject({
    event: z.literal('Zeitplan'),
    ...mandate,
    owner: identity,
    date: z.iso.date(),
    zone: identity.refine(validScheduleZone, 'Ungültige Zeitzone'),
    dst: z.enum(['Auslassen', 'Verschieben']),
  }),
  z.strictObject({
    event: z.literal('Antwort fehlt'),
    ...source,
    owner: identity,
    zone: identity.refine(validScheduleZone, 'Ungültige Zeitzone'),
  }),
]);
export type TriggerConfig = z.infer<typeof triggerConfig>;

export const triggerFacts = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('mail'),
    ...scope,
    sourceId: identity,
    direction: z.enum(['in', 'out']),
    messageId: identity.optional(),
    version: identity.optional(),
  }),
  z.strictObject({
    kind: z.literal('file'),
    ...scope,
    sourceId: identity,
    fileId: identity.optional(),
    version: identity,
  }),
  z.strictObject({
    kind: z.literal('record'),
    ...scope,
    sourceId: identity,
    recordId: identity.optional(),
    previous: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  }),
  z.strictObject({
    kind: z.literal('schedule'),
    ...mandate,
    owner: identity,
    instant,
  }),
  z.strictObject({
    kind: z.literal('wait'),
    ...scope,
    sourceId: identity,
    owner: identity,
    threadId: identity,
    messageId: identity,
    direction: z.enum(['in', 'out']),
    sentAt: instant,
    observedAt: instant,
    reply: z
      .strictObject({
        ...mandate,
        sourceId: identity,
        threadId: identity,
        inReplyTo: identity,
        at: instant,
        direction: z.enum(['in', 'out']),
        kind: z.enum(['answer', 'automatic']),
      })
      .optional(),
  }),
]);
export type TriggerFacts = z.infer<typeof triggerFacts>;

export function syntheticTriggerFacts(
  config?: TriggerConfig,
  at?: string,
  mailDirection?: 'in' | 'out',
): TriggerFacts | undefined {
  const scope = {
    ...(config?.tenantId && { tenantId: config.tenantId }),
    ...(config?.owner && { owner: config.owner }),
  };
  switch (config?.event) {
    case 'Zeitplan':
      return {
        kind: 'schedule',
        ...scope,
        owner: config.owner,
        instant: at ?? '',
      };
    case 'Antwort fehlt':
      return {
        kind: 'wait',
        ...scope,
        sourceId: config.sourceId,
        owner: config.owner,
        threadId: 'test-thread',
        messageId: 'test-message',
        direction: 'out',
        sentAt: '2026-03-27T09:00:00Z',
        observedAt: at ?? '2026-03-30T09:00:00Z',
      };
    case 'Datei':
      return {
        kind: 'file',
        ...scope,
        sourceId: config.sourceId,
        fileId: 'test-file',
        version: 'test-v1',
      };
    case 'CRM-Änderung':
      return {
        kind: 'record',
        ...scope,
        sourceId: config.sourceId,
        recordId: 'test-record',
        previous: 1,
        revision: 2,
      };
    case 'E-Mail eingegangen':
    case 'E-Mail erhalten':
    case 'E-Mail gesendet':
      return {
        kind: 'mail',
        ...scope,
        sourceId: config.sourceId,
        messageId: 'test-message',
        version: 'test-v1',
        direction:
          mailDirection ?? (config.event === 'E-Mail gesendet' ? 'out' : 'in'),
      };
  }
}

type SourceRule = {
  time: string;
  repeat: string;
  wait: number;
  origin: string;
  parts: string[];
  conditions: string[];
  logic: string;
  fileSource?: string;
  before: string;
  after: string;
  filter: string;
  except: string;
};

export function triggerSchedule(
  config: Extract<TriggerConfig, { event: 'Zeitplan' }>,
  source: Pick<SourceRule, 'time' | 'repeat'>,
) {
  const weekday = new Date(config.date).getUTCDay();
  return {
    startKind: 'Zeitplan',
    date: config.date,
    zone: config.zone,
    time: source.time,
    repeat: source.repeat,
    dst: config.dst,
    days: [['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][weekday]],
    month: 'Wie Startdatum',
  };
}

export function triggerIssue(config: TriggerConfig, source: SourceRule) {
  const required = source.filter.trim().toLocaleLowerCase('de');
  const excluded = source.except.trim().toLocaleLowerCase('de');
  if (excluded && required.includes(excluded)) return 'triggerFilter';
  switch (config.event) {
    case 'Zeitplan':
      return scheduleIssue(triggerSchedule(config, source))
        ? 'triggerSchedule'
        : undefined;
    case 'Datei':
      return source.origin !== 'Dokument' ||
        !safePart(config.sourceId) ||
        source.fileSource?.trim() !== config.sourceId
        ? 'triggerFile'
        : undefined;
    case 'CRM-Änderung': {
      const before = source.before.trim();
      return before && before === source.after.trim()
        ? 'triggerTransition'
        : undefined;
    }
    default:
      if (source.origin !== 'E-Mail' || !source.parts.length)
        return 'triggerMail';
      if (config.event !== 'Antwort fehlt') return undefined;
      if (
        !Number.isInteger(source.wait) ||
        source.wait < 1 ||
        source.wait > 3650
      )
        return 'triggerWait';
      if (
        source.conditions.includes('Antwort erhalten') &&
        (source.logic === 'Alle' || source.conditions.length === 1)
      )
        return 'triggerReplyCondition';
      return undefined;
  }
}

type Evaluation = {
  reason?: string;
  match?: string;
  occurrence?: NonNullable<ReturnType<typeof scheduleSample>>;
  dueAt?: string;
  owner?: string;
};

// Only the saved definition and supplied synthetic facts participate. There is
// no clock read, mailbox lookup, job registration or delivery in this check.
export function checkTrigger(
  config: TriggerConfig,
  rule: SourceRule,
  facts: TriggerFacts | undefined,
  eventFacts?: { localDay?: string; time: string },
): Evaluation {
  if (!facts) return { reason: 'Konkrete Auslöserdaten für die Probe fehlen.' };
  if (config.tenantId !== facts.tenantId)
    return {
      reason: 'Testmandat der Probe passt nicht zum gespeicherten Auslöser.',
    };
  if (
    'sourceId' in config &&
    (!('sourceId' in facts) || facts.sourceId !== config.sourceId)
  )
    return { reason: 'Kennung der Testquelle passt nicht.' };
  if (config.owner !== facts.owner)
    return { reason: 'Zuständigkeit der Probe passt nicht.' };
  switch (config.event) {
    case 'Zeitplan': {
      const occurrence = eventFacts?.localDay
        ? scheduleSample(triggerSchedule(config, rule), eventFacts.localDay)
        : undefined;
      if (
        facts.kind !== 'schedule' ||
        !occurrence ||
        occurrence.time !== eventFacts?.time ||
        Date.parse(facts.instant) !== Date.parse(occurrence.instant)
      )
        return {
          reason: 'Außerhalb des Zeitplans oder abweichender UTC-Zeitpunkt.',
        };
      return {
        occurrence,
        owner: config.owner,
        match: 'Zeitpunkt und Zuständigkeit passen zum Testzeitplan.',
      };
    }
    case 'Antwort fehlt': {
      if (
        facts.kind !== 'wait' ||
        facts.direction !== 'out' ||
        Date.parse(facts.observedAt) < Date.parse(facts.sentAt)
      )
        return {
          reason:
            'Die Probe braucht eine gesendete Nachricht und einen gültigen Prüfzeitpunkt.',
        };
      const [dueAt, ambiguous] = deadline(Date.parse(facts.sentAt), {
        version: '1',
        unit: 'days',
        zone: config.zone,
        count: rule.wait,
        holidays: [],
      });
      if (!dueAt || ambiguous)
        return {
          reason: ambiguous
            ? 'Die lokale Frist liegt in einer wiederholten Stunde der Zeitumstellung.'
            : 'Die lokale Frist liegt in einer fehlenden Stunde der Zeitumstellung.',
        };
      const observedAt = Date.parse(facts.observedAt);
      const startsAt = Date.parse(facts.sentAt);
      const reply = facts.reply;
      const answeredAt = reply && Date.parse(reply.at);
      if (
        reply?.kind === 'answer' &&
        reply.direction === 'in' &&
        reply.tenantId === config.tenantId &&
        reply.sourceId === config.sourceId &&
        reply.threadId === facts.threadId &&
        reply.inReplyTo === facts.messageId &&
        answeredAt !== undefined &&
        answeredAt >= startsAt &&
        answeredAt <= observedAt
      )
        return {
          dueAt,
          reason:
            answeredAt <= Date.parse(dueAt)
              ? 'Passende Antwort bis zum Fristende vorhanden.'
              : 'Passende Antwort nach Fristende eingegangen. Wiedervorlage entfällt.',
        };
      if (observedAt < Date.parse(dueAt))
        return { dueAt, reason: 'Frist noch offen.' };
      return {
        dueAt,
        owner: config.owner,
        match: 'Frist erreicht, keine passende Antwort zum Prüfzeitpunkt.',
      };
    }
    case 'Datei':
      return facts.kind === 'file'
        ? {
            match: 'Dateiquelle passt und die Probe enthält eine Dateiversion.',
          }
        : { reason: 'Dateiversion der Probe fehlt.' };
    case 'CRM-Änderung':
      return facts.kind === 'record' && facts.revision === facts.previous + 1
        ? { match: 'Datensatzquelle und Vorgängerrevision passen.' }
        : { reason: 'Vorgängerrevision passt nicht zur Datensatzänderung.' };
    default:
      return facts.kind === 'mail' &&
        facts.direction === (config.event === 'E-Mail gesendet' ? 'out' : 'in')
        ? { match: 'Quellkennung und Richtung der Testnachricht passen.' }
        : { reason: 'Richtung der Testnachricht passt nicht.' };
  }
}
