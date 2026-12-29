import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import type { OfficeRun } from './office-b-contract.js';
import type { OfficeBEvent } from './office-b-events.js';
import {
  authorizedSource,
  evidenceView,
  pinEvidence,
} from './office-beleg-target.js';
import { commercialSelection } from './office-commercial-review.js';
import { flowDefinition } from './office-flows.js';
import { officeDecisionBranch } from './office-steps.js';
import { checkTrigger } from './office-trigger.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

// A server-owned selection for the isolated test host. A browser answer
// cannot supply a policy, quantities, event, source version or step IDs.
export const deliverySource = z.strictObject({
  tenantId: z.string().trim().min(1),
  relationshipId: z.string().trim().min(1),
  version: z.string().regex(/^[1-9]\d*$/u),
  policy: commercialSelection.shape.policy,
  decisionId: z.uuid(),
  resultId: z.uuid(),
});
export type DeliverySource = z.infer<typeof deliverySource>;

function deny(): never {
  throw new CrmError('forbidden', 403);
}

// Only the deterministic decision and its single local result are supported.
// Never skip other configured steps, filters or effects to make a run fit.
export async function storedDeliveryReview(
  q: QueryAdapter,
  run: OfficeRun,
  source: DeliverySource,
  captured: OfficeBEvent,
  writing: boolean,
) {
  const { binding: b, event, effect } = run;
  if (
    process.env.NODE_ENV !== 'test' ||
    b.kind !== 'automation' ||
    effect.actionId !== 'reviewDelivery'
  )
    deny();
  const scope = {
    userId: b.actorId,
    profileId: b.profileId,
    tenantId: source.tenantId,
    relationshipId: source.relationshipId,
  };
  // Acquire the source revision and SQLite write lock before reading the
  // current flow. A concurrent change forces the entire transaction to retry.
  if (writing) await pinEvidence(q, scope, source.version);
  const version = await q
    .selectFrom('officeFlowVersions')
    .select(['definition', 'revision'])
    .where('ownerId', '=', b.actorId)
    .where('flowId', '=', b.definitionId)
    .orderBy('revision', 'desc')
    .executeTakeFirst();
  const status = await q
    .selectFrom('officeFlowStates')
    .select('state')
    .where('ownerId', '=', b.actorId)
    .where('flowId', '=', b.definitionId)
    .orderBy('sequence', 'desc')
    .executeTakeFirst();
  if (!version || Number(version.revision) !== b.revision || status)
    throw new CrmError('conflict', 409);
  const d = flowDefinition.safeParse(jsonValue(version.definition)).data;
  const [decision, result] = d?.steps ?? [];
  if (
    !d ||
    d.kind !== b.kind ||
    d.profileId !== b.profileId ||
    d.goals.length !== 1 ||
    d.goals[0] !== 'O1' ||
    d.ruleIds?.length ||
    d.recipe ||
    d.outputSettings ||
    d.documentSkill ||
    d.agent ||
    d.agentSlot ||
    d.steps?.length !== 2 ||
    decision.id !== source.decisionId ||
    decision.type !== 'Entscheidung' ||
    decision.rule !== 'Eindeutiger Treffer' ||
    decision.pdf ||
    result.pdf ||
    result.id !== source.resultId ||
    result.type !== 'Zielaktion'
  )
    deny();
  const rule = d.sourceSettings;
  const trigger = rule?.trigger;
  if (captured.source === 'mail') {
    if (d.start !== 'manual' || rule) deny();
  } else {
    if (
      d.start !== 'event' ||
      !rule ||
      !trigger ||
      trigger.event !== d.event ||
      trigger.tenantId !== b.mandateId ||
      trigger.owner !== b.actorId ||
      rule.secondary ||
      rule.view !== 'Auswahl' ||
      rule.readTables.length ||
      rule.parts.length ||
      rule.conditions.length ||
      rule.filter ||
      rule.except ||
      rule.before ||
      rule.after ||
      rule.fileSource
    )
      deny();
    const identity = { tenantId: b.mandateId, owner: b.actorId };
    if (captured.source === 'time' && trigger.event === 'Zeitplan') {
      const [localDay, scheduledTime] = captured.localTime.split('T');
      const instant = new Date(captured.scheduledAt);
      const time = new Intl.DateTimeFormat('sv-SE', {
        timeZone: trigger.zone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(instant);
      if (
        rule.origin !== 'Termin' ||
        scheduledTime !== rule.time ||
        captured.scheduleId !== b.definitionId ||
        captured.timeZone !== trigger.zone ||
        captured.repeatedTime !== 'earlier' ||
        (trigger.dst === 'Verschieben'
          ? !['shift', 'next-valid'].includes(captured.missingTime)
          : captured.missingTime !== 'skip') ||
        !checkTrigger(
          trigger,
          rule,
          {
            ...identity,
            kind: 'schedule',
            instant: instant.toISOString(),
          },
          { localDay, time },
        ).match
      )
        deny();
    } else if (
      captured.source === 'record' &&
      trigger.event === 'CRM-Änderung'
    ) {
      const previous = Number(captured.previousVersion);
      const revision = Number(captured.version);
      if (
        rule.origin !== 'Tabelle' ||
        !captured.committed ||
        captured.recordId !== effect.targetId ||
        !Number.isSafeInteger(previous) ||
        previous < 0 ||
        !Number.isSafeInteger(revision) ||
        captured.previousVersion !== String(previous) ||
        captured.version !== String(revision) ||
        !checkTrigger(trigger, rule, {
          ...identity,
          kind: 'record',
          sourceId: captured.accountId,
          recordId: captured.recordId,
          previous,
          revision,
        }).match
      )
        deny();
    } else deny();
  }
  const grant = await authorizedSource(q, scope);
  if (
    grant.version !== source.version ||
    grant.d.accountId !== event.accountId ||
    !grant.d.rows.includes(effect.targetId) ||
    !grant.d.readFiles ||
    !grant.d.readMail
  )
    deny();
  if (captured.source === 'record') {
    const lines = grant.d.lines.filter(
      (line) =>
        line.orderId === effect.caseId && line.lineId === captured.recordId,
    );
    if (lines.length !== 1 || String(lines[0].revision) !== captured.version)
      deny();
  }
  const view = await evidenceView(q, scope, {
    phrase: '',
    party: '',
    commercial: { orderId: effect.caseId, policy: source.policy },
  });
  const report = view.commercial;
  if (!report || view.version !== source.version) deny();
  const lines = report.lines.filter((l) => l.lineId === effect.targetId);
  if (lines.length !== 1 || lines[0].delivery.open === null) deny();
  const partial = lines[0].delivery.open > 0;
  const branch = officeDecisionBranch(decision, partial ? 1 : 0, undefined);
  if (
    branch === 'unknown' ||
    decision[branch] !== (partial ? 'Rückfrage' : 'Weiter')
  )
    deny();
  return report;
}
