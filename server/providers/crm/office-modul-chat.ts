import { createServiceToken } from '@nocobase/service-provider';
import type { ReviewedArchiveProvider } from './office-beleg-adapter.js';
import { resolveOfficeProfileRules } from './office-profile.js';
import type { ProfileRule } from './office-profile-rules.js';
import { roundCommand, officeRound } from './office-round.js';
import { crmActionGate } from '../crm-agents/gate.js';
import { recordAction } from '../crm-agents/actions.js';
import {
  activeDefinition,
  answerStamp,
  receiveOrder,
  transferSelection,
} from './office-modul-transfer.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { evidenceAction, evidenceInput } from './office-beleg-service.js';
import { authorizedSource } from './office-beleg-target.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { CrmError } from './schema.js';
import { requireCapability } from './authorization.js';

// The deployment owns the provider and its lifetime. No request may choose
// a filesystem path or silently substitute CRM attachment storage.
export const officeArchiveToken = createServiceToken<ReviewedArchiveProvider>(
  'crm/office-reviewed-archive',
);

const id = z.string().trim().min(1).max(128);
const filter = z.strictObject({
  relationshipId: id,
  orderId: id.optional(),
  lineId: id.optional(),
});
const question = z.strictObject({
  action: z.literal('question'),
  binding: transferSelection.pick({
    flowId: true,
    revision: true,
    sequence: true,
  }),
  profileId: z.uuid(),
  chatId: z.uuid(),
  messageId: id.optional(),
  view: z.enum(['Aufträge', 'Postfach']),
  revision: z.number().int().nonnegative(),
  question: z.string().trim().min(1).max(1000),
  filter: filter.optional(),
  transfer: transferSelection.optional(),
});
export const officeRequest = evidenceInput.or(question).or(roundCommand);
type View = Extract<
  Awaited<ReturnType<typeof evidenceAction>>,
  { facts: unknown }
>;
type Args = Parameters<typeof evidenceAction>;
type Topic = 'Wunsch' | 'Bestätigung' | 'Rechnung' | 'Lieferung';
const topics: Topic[] = ['Wunsch', 'Bestätigung', 'Rechnung', 'Lieferung'];
// Vocabulary can name an existing topic. It can never create a new command,
// expand a field grant, override a native topic or change an evidence value.
export function orderVocabulary(rules: ProfileRule[]) {
  const aliases = new Map<string, Topic>();
  const normalize = (text: string) =>
    text.normalize('NFC').trim().toLowerCase();
  const labels: Partial<Record<Topic, string>> = {};
  for (const r of rules) {
    if (r.kind !== 'term' || !r.approved) continue;
    const topic = topics.find((t) => normalize(t) === normalize(r.key));
    if (!topic) continue;
    const alias = normalize(r.value);
    if (
      !alias ||
      topics.some((t) => t !== topic && normalize(t) === alias) ||
      (aliases.has(alias) && aliases.get(alias) !== topic) ||
      (labels[topic] && labels[topic] !== r.value)
    )
      throw new CrmError('conflict', 409);
    aliases.set(alias, topic);
    labels[topic] = r.value;
  }
  return {
    labels,
    match(question: string) {
      const text = normalize(question);
      const canonical = topics.filter((t) => text.includes(normalize(t)));
      if (canonical.length) return canonical;
      const exact = aliases.get(text.replace(/[?!.]+$/u, '').trim());
      return exact ? [exact] : [];
    },
  };
}
const memory = z.strictObject({
  filter,
  topic: z.enum(topics).optional(),
  stamp: z.string().optional(),
  received: z.boolean().optional(),
});

export async function officeRequestAction(
  service: Args[0],
  actor: Args[1],
  mail: Args[2],
  input: z.infer<typeof officeRequest>,
  archive?: Args[4],
) {
  if (input.action === 'winterRound')
    return officeRound(service, actor, input.command);
  if (input.action !== 'question')
    return evidenceAction(service, actor, mail, input, archive);
  await requireCapability(actor, 'manage', 'settings');
  if (
    actor.via ||
    actor.origin ||
    process.env.OFFICE_LOCAL_PROBES !== '1' ||
    process.env.APP_SERVER_HOST !== '127.0.0.1' ||
    process.env.APP_SERVER_PORT !== '14914'
  )
    throw new CrmError('forbidden', 403);
  const allowed = await crmActionGate(service).allowed({
    kind: 'user',
    userId: actor.id,
    displayName: actor.id,
  });
  if (
    !allowed.has(recordAction('companies', 'view')) ||
    !allowed.has(recordAction('contacts', 'view'))
  )
    throw new CrmError('forbidden', 403);
  const { profileId, chatId, view, revision } = input;
  const tenantId = process.env.OFFICE_TENANT_ID || 'main';
  const stream = createHash('sha256')
    .update(
      JSON.stringify([
        'order-chat',
        input.binding,
        tenantId,
        actor.id,
        profileId,
        chatId,
        view,
        input.messageId ?? null,
      ]),
    )
    .digest('hex');
  const db = service.database;
  const previous = await ledgerHead(db.query(), stream);
  if ((previous?.revision ?? 0) !== revision)
    throw new CrmError('conflict', 409);
  const prior = previous && memory.parse(previous.entry);
  if (
    prior &&
    input.filter &&
    JSON.stringify(prior.filter) !== JSON.stringify(input.filter)
  )
    throw new CrmError('conflict', 409);
  const selected = input.filter ?? prior?.filter;
  if (!selected) throw new CrmError('conflict', 409);
  const { relationshipId } = selected;
  // The selected relationship is authoritative even when launched from another message.
  const result = await evidenceAction(
    service,
    actor,
    mail,
    {
      action: 'view',
      profileId,
      relationshipId,
      filter: { phrase: '', party: '' },
    },
    archive,
  );
  if (!('facts' in result)) throw new CrmError('forbidden', 403);
  const prompt = input.question.toLocaleLowerCase('de');
  const vocabulary = orderVocabulary(result.ruleContext?.rules ?? []);
  const matches = vocabulary.match(prompt);

  const all = /auftragsstand|bestellstatus|übersicht|alle vier|status/u.test(
    prompt,
  );
  const followup = /^(und |nochmal|weiter|mehr|erneut|details)/u.test(prompt);
  if (!matches.length && !all && !followup) throw new CrmError('conflict', 409);
  const requested = matches.length
    ? matches
    : !all && !input.filter && prior?.topic
      ? [prior.topic]
      : topics;
  const topic = requested.length === 1 ? requested[0] : undefined;
  return db.transaction(async ({ query }) => {
    const { d, version } = await authorizedSource(query, {
      tenantId,
      userId: actor.id,
      profileId,
      relationshipId,
    });
    if (
      version !== result.version ||
      ((await ledgerHead(query, stream))?.revision ?? 0) !== revision
    )
      throw new CrmError('conflict', 409);
    if (input.transfer) {
      if (
        input.transfer.flowId !== input.binding.flowId ||
        input.transfer.revision !== input.binding.revision ||
        input.transfer.sequence !== input.binding.sequence
      )
        throw new CrmError('conflict', 409);
    } else await activeDefinition(query, actor, profileId, input.binding);
    if (result.ruleContext) {
      const live = await resolveOfficeProfileRules(
        { query: () => query },
        actor,
        profileId,
        async () => d.relation.companyId,
      );
      if (
        live.revision !== result.ruleContext.revision ||
        JSON.stringify(live.rules) !== JSON.stringify(result.ruleContext.rules)
      )
        throw new CrmError('conflict', 409);
    }
    const answer = orderAnswer(result, d.lines, selected, requested);
    const stamp = answerStamp(
      JSON.stringify([
        version,
        result.ruleContext?.revision,
        vocabulary.labels,
      ]),
      answer,
    );
    if (
      input.transfer &&
      (!prior || prior.stamp !== stamp || prior.received || input.filter)
    )
      throw new CrmError('conflict', 409);
    const received = input.transfer
      ? await receiveOrder(
          query,
          actor,
          profileId,
          input.transfer,
          answer,
          stamp,
          stream,
          revision,
        )
      : undefined;
    await appendLedger(query, stream, revision + 1, 'order-question', {
      filter: selected,
      topic,
      stamp,
      received: !!received,
    });
    return {
      company: result.identity.company,
      labels: vocabulary.labels,
      revision: revision + 1,
      answer,
      received,
    };
  });
}

export function orderAnswer(
  view: Pick<View, 'rows' | 'facts'>,
  lines: {
    lineId: string;
    orderId: string;
    requestedDateFieldId: string;
    confirmedDateFieldId: string;
  }[],
  selected: z.infer<typeof filter>,
  requested: Topic[],
) {
  return view.rows
    .filter(
      (row) =>
        (!selected.orderId || row.orderId === selected.orderId) &&
        (!selected.lineId || row.lineId === selected.lineId),
    )
    .flatMap((row) => {
      const matching = lines.filter(
        (l) => l.lineId === row.lineId && l.orderId === row.orderId,
      );
      if (matching.length !== 1) return [];
      const line = matching[0];
      const answers: {
        orderId: string;
        lineId: string;
        kind: Topic;
        value: string;
        location: string;
      }[] = [];
      const { orderId, lineId } = row;
      for (const kind of requested) {
        if (kind === 'Wunsch' || kind === 'Bestätigung') {
          const field =
            kind === 'Wunsch'
              ? line.requestedDateFieldId
              : line.confirmedDateFieldId;
          const value = row.values[field];
          if (
            Object.hasOwn(row.values, field) &&
            typeof value === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(value)
          )
            answers.push({
              orderId,
              lineId,
              kind,
              value,
              location: field + ' · V' + row.revision,
            });
        } else {
          for (const fact of view.facts.filter(
            (f) => f.lineId === lineId && f.kind === kind,
          )) {
            if (
              view.rows.some(
                (other) => other.lineId === lineId && other.orderId !== orderId,
              )
            )
              continue;
            answers.push({
              orderId,
              lineId,
              kind,
              value: fact.quantity + ' ' + fact.unit,
              location:
                fact.documentId + ' · ' + fact.version + ' · ' + fact.location,
            });
          }
        }
      }
      return answers;
    });
}
