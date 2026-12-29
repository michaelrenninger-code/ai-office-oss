import { resolveRecordFormulaInputs } from './office-formula-agent.js';
import { offerSample } from './office-offer.js';
import { scheduleSample } from './office-schedule.js';
import { sampleTimes } from './office-file-rule.js';
import {
  allowedAttachment,
  attachmentWitness,
  extraFilters,
} from './office-editor-filter.js';
import { editorRevision } from './office-editor-check.js';
import { sheet, type Knowledge } from './office-knowledge.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { DatabaseManager } from '@nocobase/db';
import { type Actor, requireCapability } from './authorization.js';
import { CrmError } from './schema.js';
import { flowDefinition } from './office-flows.js';
import { evaluateTrial, trialInput } from './office-trials.js';
import {
  auditDefinition,
  auditMappingBindings,
  compatibleMapping,
  officeTables,
  type OfficeTable,
} from './office-audit.js';
import { permittedPreview, profilePermits } from './office-grants.js';
import {
  flowProfileTables,
  readProfile,
  orderProof,
} from './office-profile.js';
import { syntheticTriggerFacts, triggerSchedule } from './office-trigger.js';
export const previewReport = z.object({
  ok: z.boolean(),
  reason: z.string(),
  foreign: z.boolean(),
  duplicate: z.boolean(),
  ambiguous: z.boolean(),
  empty: z.boolean(),
  revoked: z.boolean(),
  channels: z.array(z.string()),
});
// Ephemeral events only. No draft or test history is committed by this check.
export function previewCases(
  d: z.infer<typeof flowDefinition>,
  tables: OfficeTable[],
  knowledge?: Knowledge,
  proof?: ReturnType<typeof orderProof>,
  allowTableProposal = false,
  transferVerified = false,
) {
  const at = new Date().toISOString();
  const s = d.sourceSettings;
  const values = d.recipe?.values;
  const configured = s?.trigger?.event === d.event ? s.trigger : undefined;
  const schedule =
    configured?.event === 'Zeitplan' && s
      ? triggerSchedule(configured, s)
      : d.event === 'Zeitplan'
        ? values
        : undefined;
  const appointment = schedule && scheduleSample(schedule);
  const fileName = String(values?.fileName ?? '');
  const customer = String(values?.sampleCustomer ?? 'Nordhandel');
  const witness =
    values?.startKind === 'E-Mail' &&
    d.kind !== 'chat' &&
    extraFilters(values) &&
    !allowedAttachment(values, fileName, customer)
      ? attachmentWitness(values)
      : undefined;
  const input = trialInput.parse({
    flowId: randomUUID(),
    revision: 1,
    profileId: d.profileId,
    eventId: randomUUID(),
    source: s?.filter || 'Muster · Termin',
    trigger:
      d.start === 'manual'
        ? 'manual'
        : d.start === 'dialog'
          ? 'dialog'
          : d.event,
    facts: {
      matches: 1,
      elapsed: 3650,
      signal:
        s?.conditions.includes('Antwort erhalten') ||
        d.steps?.some((step) => step.type === 'Rückfrage')
          ? 'Fachliche Antwort'
          : 'Keines',
    },
    offer: offerSample(s?.offerMinimumCents),
    eventFacts: {
      ...sampleTimes,
      sender:
        typeof d.recipe?.values.from === 'string'
          ? d.recipe.values.from
          : undefined,
      attachment: true,
      fileSource: d.event === 'Datei' ? s?.fileSource : undefined,
      fileName:
        d.event === 'Datei'
          ? fileName || 'Beleg.pdf'
          : (witness?.fileName ?? fileName),
      customer: witness?.customer ?? customer,
      before: s?.before || 'Alt',
      after: s?.after || 'Neu',
      localDay: appointment?.day,
      weekday: appointment ? new Date(appointment.day).getUTCDay() || 7 : 1,
      time: appointment?.time || s?.time || '09:00',
    },
    triggerFacts:
      configured?.event === 'Zeitplan' && !appointment
        ? undefined
        : syntheticTriggerFacts(
            configured,
            configured?.event === 'Antwort fehlt'
              ? '2040-01-01T00:00:00Z'
              : appointment?.instant,
          ),
    modelReply: 'Muster · Termin geprüft',
  });
  const findings = auditDefinition(d, tables, transferVerified);
  // The simulated, row-specific suggestion does not authorize an O2 write.
  const row = d.mapping[0];
  const proposal =
    proof?.kind === 'proposal' &&
    row?.binding?.field === proof.target.fieldId &&
    row.binding.table === proof.target.tableId &&
    row.source === 'Musterbeleg A-9.Wunschposition 02' &&
    d.mapping.length === 1 &&
    findings.length === 1 &&
    findings[0].code === 'needsReview' &&
    d.goals.includes('O2') &&
    d.goals.every((g) => g === 'O2' || g === 'O5');
  const bound =
    allowTableProposal &&
    findings.length === 1 &&
    findings[0].code === 'needsReview' &&
    auditMappingBindings(d, tables).every(
      ({ source, target }) =>
        !!source &&
        !!s?.readTables.includes(source.table) &&
        compatibleMapping(source, target),
    );
  const tableProposal = proposal || bound;
  const otherGoals = d.goals.filter((goal) => goal !== 'O2');
  const simulated: typeof d = tableProposal
    ? { ...d, goals: otherGoals.length ? otherGoals : ['O1'], mapping: [] }
    : d;
  const seen = new Set<string>();
  function attempt(event: typeof input) {
    if (event.profileId !== d.profileId) return 'foreign';
    if (!event.source.trim()) return 'empty';
    if (event.facts?.matches !== 1) return 'ambiguous';
    if (seen.has(event.eventId)) return 'duplicate';
    seen.add(event.eventId);
    return evaluateTrial(simulated, event, at, knowledge, transferVerified);
  }
  const normal = attempt(input);
  const foreign =
    attempt({ ...input, profileId: randomUUID(), eventId: randomUUID() }) ===
    'foreign';
  const empty =
    attempt({ ...input, source: '', eventId: randomUUID() }) === 'empty';
  const revoked = !permittedPreview(d, undefined);
  const duplicate = attempt(input) === 'duplicate';
  const ambiguous =
    attempt({
      ...input,
      eventId: randomUUID(),
      facts: { matches: 2, elapsed: 1, signal: 'Keines' },
    }) === 'ambiguous';
  if (typeof normal === 'string') throw new Error('Invalid synthetic fixture');
  const ok =
    normal.status === 'completed' &&
    (!findings.length || proposal || !!bound) &&
    empty &&
    revoked &&
    foreign &&
    duplicate &&
    ambiguous;
  const reason = findings.some(
    (f) =>
      f.code === 'unknownSource' ||
      f.code === 'unknownTarget' ||
      f.code === 'duplicateTarget',
  )
    ? 'Feldrechte und Zuordnungen prüfen.'
    : bound && normal.status === 'completed'
      ? 'Nur Vorschlag · Feldrechte und Typ geprüft. Keine Zeile geändert.'
      : proposal && normal.status === 'completed'
        ? 'Nur Vorschlag · ' +
          proof.original.location +
          ' · Wunsch ' +
          proof.target.value +
          ' · Bestätigung unverändert. Persönliche Freigabe erforderlich.'
        : normal.reason;
  return {
    ok,
    reason,
    empty,
    revoked,
    foreign,
    duplicate,
    ambiguous,
    channels: ok
      ? d.goals.flatMap((goal) =>
          tableProposal && goal === 'O2'
            ? ['Änderungsvorschlag']
            : normal.outputs
                .filter((o) => o.goal === goal)
                .map((o) => o.channel),
        )
      : [],
  };
}
export async function previewDraft(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  d: z.infer<typeof flowDefinition>,
  saved = false,
  resolvedTables?: OfficeTable[],
) {
  await requireCapability(actor, 'manage', 'settings');
  if (actor.origin || actor.via) throw new CrmError('forbidden', 403);
  const profile = await readProfile(db, actor, d.profileId);
  if (
    !(await profilePermits(db, actor, d, profile.model.sample, saved, !saved))
  ) {
    return {
      ok: false,
      reason: 'Rolle oder Quellenzugriff im Fachprofil prüfen.',
      empty: false,
      revoked: false,
      foreign: false,
      duplicate: false,
      ambiguous: false,
      channels: [],
    };
  }
  const formulaFields = d.sourceSettings?.formulaFields;
  if (formulaFields?.some(({ recordId }) => !!recordId)) {
    try {
      await resolveRecordFormulaInputs(
        db.query(),
        actor,
        d.profileId,
        'draft-preview',
        formulaFields,
      );
    } catch (error) {
      if (!(error instanceof CrmError) || ![403, 409].includes(error.status))
        throw error;
      return {
        ok: false,
        reason: 'Geschäftsdatensatz, Formel und Leserechte prüfen.',
        empty: false,
        revoked: false,
        foreign: false,
        duplicate: false,
        ambiguous: false,
        channels: [],
      };
    }
  }
  const agent = await editorRevision(db, actor, d, saved);
  if (agent.issue)
    return {
      ok: false,
      reason: agent.issue,
      empty: false,
      revoked: false,
      foreign: false,
      duplicate: false,
      ambiguous: false,
      channels: [],
    };
  const tables = resolvedTables ?? (await officeTables(actor));
  return previewCases(
    d,
    [...tables, ...(await flowProfileTables(db, actor, profile, tables))],
    await sheet(db, actor, d, saved),
    saved
      ? undefined
      : orderProof(profile.profileId, profile.model, profile.role),
    !saved,
    !!agent.stamp,
  );
}
