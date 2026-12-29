import { resolveRecordFormulaInputs } from './office-formula-agent.js';
import { offerFacts, checkOffer } from './office-offer.js';
import { createHash } from 'node:crypto';
import { executeIdempotentMutation } from '@nocobase/app-server/router';
import type { DatabaseConnection } from '@nocobase/db';
import { reviewResult, reviewEvidence } from './office-business-review.js';
import { validStepResult } from './office-result-rules.js';
import { storedGraph } from './office-routing.js';
import { isDeepStrictEqual } from 'node:util';
import { trialRules } from './office-flow-rules.js';
import { profileRules } from './office-profile-rules.js';
import type { GrantCheck } from './grant-snapshot.js';
import { scheduleSample } from './office-schedule.js';
import { samplePaths, safePart } from './office-file-rule.js';
import { instructionIssue } from './office-instruction.js';
import {
  activationCurrent,
  policyStamp,
  requiresPriorGrant,
} from './office-modul-activation.js';
import { fenceFlow } from './office-editor-ledger.js';
import { allowedAttachment, extraFilters } from './office-editor-filter.js';
import {
  advanceOfficeGraph,
  type GraphPorts,
  type GraphEvent,
  type OfficeGraph,
} from './office-b7-graph.js';
import {
  bindTrialBrief,
  trialBriefs,
  type IsolatedReviewer,
} from './office-b-trial-brief.js';
import { agentInventory, editorRevision } from './office-editor-check.js';
import {
  permittedPreview,
  profilePermits,
  profileRightsKey,
} from './office-grants.js';
import { usesKnowledge, sheet, type Knowledge } from './office-knowledge.js';
import { eventFacts, excluded } from './office-source.js';
import { checkTrigger, triggerFacts } from './office-trigger.js';
import {
  drawingLookup,
  trialFacts,
  simulateSteps,
  graphIssue,
} from './office-steps.js';
import { z } from 'zod';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import { type Actor, requireCapability } from './authorization.js';
import { CrmError } from './schema.js';
import { flowDefinition } from './office-flows.js';
import { jsonValue } from './values.js';
import {
  auditDefinition,
  officeTables,
  type OfficeTable,
} from './office-audit.js';
import { flowProfileTables, readProfile } from './office-profile.js';
import {
  actionPreviewInput,
  actionPreviewResult,
  type PreviewAction,
} from './office-preview-action-schema.js';
import { previewAction } from './office-preview-action.js';

export const trialInput = z.strictObject({
  flowId: z.uuid(),
  profileId: z.uuid(),
  revision: z.number().int().positive(),
  eventId: z.uuid(),
  trigger: z.string().trim().min(1).max(250),
  source: z.string().trim().min(1).max(4000),
  facts: trialFacts.optional(),
  eventFacts: eventFacts.optional(),
  offer: offerFacts.optional(),
  triggerFacts: triggerFacts.optional(),
  actionPreview: actionPreviewInput.optional(),
  modelReply: z.string().trim().max(4000).optional(),
});
const output = z.object({
  goal: z.string(),
  channel: z.string(),
  text: z.string(),
});
export const trialReport = z.object({
  businessReview: reviewResult.optional(),
  actionPreview: actionPreviewResult.optional(),
  triggerCheck: z
    .object({
      dueAt: z.string().optional(),
      instant: z.string().optional(),
      owner: z.string().optional(),
    })
    .optional(),
  ruleContext: z
    .object({ revision: z.number().int(), rules: profileRules })
    .optional(),
  status: z.enum(['ignored', 'blocked', 'completed']),
  reason: z.string(),
  at: z.string(),
  outputs: z.array(output),
});
type Report = z.infer<typeof trialReport>;
type Trial = z.infer<typeof trialInput>;
type Definition = z.infer<typeof flowDefinition>;
// Evaluate a single explicitly supplied test event. Never dispatch to external services.
const waitingForReply = 'Simulierte Modellantwort fehlt';
const isolatedPlan = Symbol('isolated plan');
export function evaluateTrial(
  d: Definition,
  input: Trial,
  at: string,
  knowledge?: Knowledge,
  transferVerified = false,
  tables: OfficeTable[] = [],
  mode?: typeof isolatedPlan,
  verified?: Awaited<ReturnType<typeof reviewEvidence>>,
  displayQuestion = false,
): Report {
  let triggerCheck: Report['triggerCheck'];
  let triggerMatch: string | undefined;
  const stop = (
    reason: string,
    status: 'ignored' | 'blocked' = 'blocked',
  ): Report => ({
    status,
    reason,
    at,
    outputs: [],
    ...(triggerCheck && { triggerCheck }),
  });
  if (input.profileId !== d.profileId) return stop('Falsches Fachprofil');
  const matches =
    input.trigger === 'manual'
      ? ['both', 'manual'].includes(d.start)
      : input.trigger === 'dialog'
        ? d.start === 'dialog'
        : ['event', 'both'].includes(d.start) && input.trigger === d.event;
  if (!matches) return stop('Auslöser passt nicht', 'ignored');
  if (input.trigger === 'Datei' && !d.sourceSettings)
    return stop('Dateiquelle fehlt');
  const offerRule = d.sourceSettings?.offerMinimumCents !== undefined;
  if (input.offer && !offerRule)
    return stop('Kein Angebotsfilter eingerichtet.');
  if (offerRule && d.sourceSettings) {
    const checked = checkOffer(d.sourceSettings, input.offer);
    triggerCheck = { dueAt: checked.dueAt };
    if (checked.review) return stop(checked.review);
    if (checked.ignored) return stop(checked.ignored, 'ignored');
    triggerMatch = 'Angebotsfrist erreicht.';
  }
  const configured = input.trigger === d.event && d.sourceSettings?.trigger;
  if (input.triggerFacts && !configured)
    return stop('Die Auslöserdaten gehören nicht zu diesem Start.', 'ignored');
  let appointment: ReturnType<typeof scheduleSample>;
  if (configured && d.sourceSettings) {
    if (configured.event !== input.trigger)
      return stop('Die gespeicherte Auslöserkonfiguration passt nicht.');
    const checked = checkTrigger(
      configured,
      d.sourceSettings,
      input.triggerFacts,
      input.eventFacts,
    );
    appointment = checked.occurrence;
    if (checked.dueAt || checked.owner || appointment)
      triggerCheck = {
        dueAt: checked.dueAt,
        owner: checked.owner,
        instant: appointment?.instant,
      };
    if (checked.reason) return stop(checked.reason, 'ignored');
    triggerMatch = checked.match;
  } else if (input.trigger === 'Zeitplan' && d.recipe) {
    const { values } = d.recipe;
    appointment = input.eventFacts?.localDay
      ? scheduleSample(values, input.eventFacts.localDay)
      : undefined;
    if (!appointment || appointment.time !== input.eventFacts?.time)
      return stop('Außerhalb des Zeitplans', 'ignored');
  }
  if (d.sourceSettings) {
    const reason = excluded(
      d.sourceSettings,
      input.trigger,
      input,
      Boolean(offerRule || configured || appointment),
    );
    if (reason) return stop(reason, 'ignored');
  }
  const recipe = d.recipe;
  if (
    recipe &&
    d.kind !== 'chat' &&
    recipe.values.startKind === 'E-Mail' &&
    extraFilters(recipe.values)
  ) {
    const f = input.eventFacts;
    if (
      !f?.attachment ||
      !f.fileName ||
      !recipe.values.access?.includes('Anhang') ||
      !f.fileName
        .split(',')
        .some((name) =>
          allowedAttachment(recipe.values, name.trim(), f.customer ?? ''),
        )
    )
      return stop('Zusatzfilter schließen die Anlage aus.', 'ignored');
  }
  if (
    recipe &&
    d.kind !== 'chat' &&
    recipe.values.startKind === 'E-Mail' &&
    recipe.groups &&
    Array.isArray(recipe.values.senders) &&
    recipe.values.senders.length
  ) {
    const from = input.eventFacts?.sender?.trim().toLowerCase();
    const selected = recipe.values.senders;
    if (
      !from ||
      !recipe.groups.some(
        (g) =>
          selected.includes(g.name) &&
          g.members.some((a) =>
            a.startsWith('@')
              ? from.endsWith(a.toLowerCase())
              : from === a.toLowerCase(),
          ),
      )
    )
      return stop('Absender passt nicht zur Gruppe.', 'ignored');
  }
  if (
    recipe &&
    d.goals.includes('O3') &&
    (recipe.values.storage === 'Gesperrte Ablage' ||
      (recipe.values.drive === 'Persönlich' &&
        d.outputSettings?.folder.startsWith('Kunden/')) ||
      !recipe.values.access?.includes('Ziel schreiben'))
  )
    return stop('Ziel nur lesbar.');
  if (!d.instructions) return stop('Anweisung fehlt');
  const graph = graphIssue(d.steps, d.kind);
  if (graph) return stop(graph);
  if (d.kind === 'automation' && d.steps?.some((t) => t.type === 'Agent'))
    return stop('Agent nicht erlaubt.');
  const conflict = instructionIssue(d);
  if (conflict) return stop(conflict);
  if (d.steps && mode !== isolatedPlan) {
    const facts =
      drawingLookup(d) && input.facts
        ? { ...input.facts, signal: 'Keines' as const }
        : input.facts;
    const reason = simulateSteps(d.steps, facts, knowledge);
    if (reason) {
      // An O1 read can display the pending question at the decision node.
      // Do not simulate a reply or advance the stored graph past that node.
      if (
        displayQuestion &&
        drawingLookup(d) &&
        verified &&
        ((verified.review.branch === 'project-question' &&
          facts?.matches === 0) ||
          (verified.review.branch === 'project-selection' &&
            facts?.matches === 2))
      )
        return {
          at,
          status: 'completed',
          reason,
          outputs: [{ goal: 'O1', channel: 'Anzeige', text: verified.text }],
        };
      return stop(reason);
    }
  }
  if (d.kind !== 'automation' && !input.modelReply && !verified)
    return stop(waitingForReply);
  if (input.actionPreview) {
    if (!configured)
      return stop('Die Aktionsprobe braucht einen gebundenen Testauslöser.');
    if (input.facts?.matches !== 1)
      return stop(
        'Die Aktionsprobe braucht genau einen passenden Quellvorgang.',
      );
    const result = previewAction(d, input, input.actionPreview, tables);
    if (!result.preview) return stop(result.reason);
    const checked = result.preview.readback === 'verified';
    return {
      status: checked ? 'completed' : 'blocked',
      reason: checked
        ? 'Synthetische Rücklese bestätigt. Die Wirkung bleibt eine Vorschau.'
        : 'Die synthetische Rücklese fehlt oder widerspricht dem geplanten Ziel.',
      at,
      outputs: [],
      actionPreview: result.preview,
      ...(triggerCheck && { triggerCheck }),
    };
  }
  if (d.goals.includes('O6') && !transferVerified)
    return stop('Bestätigter Empfänger fehlt');
  if (d.goals.includes('O2'))
    return stop('Datensatz und persönliche Freigabe erforderlich');
  const output = d.outputSettings;
  let fileTargets: string[] | undefined;
  if (output && d.goals.includes('O3')) {
    if (
      !output.folder
        .split('/')
        .every((part) =>
          safePart(
            part
              .replaceAll('{id}', '1')
              .replaceAll('{kunde}', 'K')
              .replaceAll('{datum}', 'D'),
          ),
        )
    )
      return stop('Gültiger Zielordner fehlt');
    if (
      recipe &&
      d.kind === 'automation' &&
      recipe.values.startKind === 'E-Mail'
    ) {
      const f = input.eventFacts;
      if (!f?.attachment || !f.fileName) return stop('Anhang fehlt', 'ignored');
      if (output.folder !== recipe.values.folder)
        return stop('Zielordner stimmt nicht mit der Vorlage überein.');
      fileTargets = samplePaths(recipe.values, f.fileName, f.customer ?? '', f);
      if (!fileTargets)
        return stop('Dateimuster, Zugriff oder Zielordner prüfen.');
    }
  }
  if (output && d.goals.includes('O5') && !output.task)
    return stop('Aufgabe fehlt');
  let text =
    verified?.text ??
    (d.kind === 'automation' ? input.source : input.modelReply!);
  if (!text.trim()) return stop('Leere Antwort.');

  if (!verified && d.kind !== 'automation' && /^[{[]/u.test(text.trim())) {
    try {
      const data = z
        .strictObject({ text: z.string().trim().min(1).max(4000) })
        .parse(JSON.parse(text));
      text = data.text;
    } catch {
      return stop('Modellantwort entspricht nicht dem Textschema.');
    }
  }
  const channels: Record<string, string> = {
    O1: d.kind === 'chat' ? 'Fachchat' : 'Anzeige',
    O3: 'Dokumententwurf',
    O4: 'E-Mail-Entwurf',
    O5: /termin|kalender/iu.test(d.instructions)
      ? 'Kalenderaufgabe'
      : 'Aufgabe',
  };
  if (output) {
    if (transferVerified)
      channels.O6 =
        'Übergabeprobe · ' + output.transfer + ' · ' + output.subset;
    channels.O1 = output.format;
    channels.O3 =
      output.file + ' · ' + (fileTargets?.join(' · ') ?? output.folder);
    channels.O4 = output.communication;
    channels.O5 = output.owner + ' · ' + output.task;
  }
  const completion = knowledge
    ? 'Lokale Probe ohne Versand · Prüfblatt.pdf · V' +
      knowledge.edition +
      ' · Seite 2'
    : 'Lokale Probe ohne Versand';
  return {
    status: 'completed',
    reason: triggerMatch ? completion + ' · ' + triggerMatch : completion,
    at,
    ...(triggerCheck && { triggerCheck }),
    outputs: d.goals.map((goal) => ({
      goal,
      channel: appointment
        ? [
            channels[goal],
            appointment.day,
            appointment.time,
            appointment.zone,
          ].join(' · ')
        : channels[goal],
      text: goal === 'O6' ? output!.payload.join(' · ') : text,
    })),
  };
}
const targetService: Partial<Record<PreviewAction, string>> = {
  archive: 'Drive',
  reserve: 'Kalender',
  forward: 'Mail',
  reply: 'Mail',
};

async function actionPermitted(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  d: Definition,
  action: PreviewAction,
) {
  const service = targetService[action];
  const rights = profileRightsKey(d.profileId);
  const connections = 'office.r14.' + d.profileId + '.2.0';
  const rows = await db
    .query()
    .selectFrom('userPreferences')
    .select(['key', 'value'])
    .where('userId', '=', actor.id)
    .where('key', 'in', [rights, connections])
    .execute();
  const permissions = jsonValue(rows.find((row) => row.key === rights)?.value);
  if (!permittedPreview(d, permissions)) return false;
  const requiredPart =
    action === 'archive' || action === 'order'
      ? 'Anhänge'
      : action === 'forward' || action === 'reply'
        ? 'Mailtext'
        : undefined;
  if (requiredPart) {
    const grant = z
      .object({ 'Aktionen je Profil': z.string() })
      .parse(permissions);
    if (!grant['Aktionen je Profil'].split(/,\s*/).includes(requiredPart))
      return false;
  }
  if (!service) return true;
  const configuration = z
    .object({ 'Verbundene Dienste': z.string() })
    .safeParse(jsonValue(rows.find((row) => row.key === connections)?.value));
  return (
    configuration.success &&
    configuration.data['Verbundene Dienste']
      .split(',')
      .some((value) => value.trim() === service)
  );
}

export async function runTrial(
  db: DatabaseManager,
  actor: Actor,
  input: Trial,
  activeSequence?: number,
  checkGrants?: GrantCheck,
  testReviewer?: IsolatedReviewer,
  plan?: Pick<GraphPorts, 'load' | 'save'> & {
    graph?: OfficeGraph;
    event: GraphEvent;
    now: number;
    observe: (result: Awaited<ReturnType<typeof advanceOfficeGraph>>) => void;
  },
  operation?: string | { mode: 'evaluate'; fromOriginal?: boolean },
) {
  const evaluation =
    typeof operation === 'object' && operation.mode === 'evaluate';
  const operationKey = typeof operation === 'string' ? operation : undefined;
  await requireCapability(actor, 'manage', 'settings');
  if (actor.origin || actor.via) throw new CrmError('forbidden', 403);
  const { flowId, revision, eventId, profileId } = input;
  const row = await db
    .query()
    .selectFrom('officeFlowVersions')
    .select(['definition', 'revision'])
    .where('ownerId', '=', actor.id)
    .where('flowId', '=', flowId)
    .orderBy('revision', 'desc')
    .executeTakeFirst();
  if (!row) throw new CrmError('conflict', 409);
  const status = await db
    .query()
    .selectFrom('officeFlowStates')
    .select(['revision', 'state', 'sequence'])
    .where('ownerId', '=', actor.id)
    .where('flowId', '=', flowId)
    .orderBy('sequence', 'desc')
    .executeTakeFirst();
  if (status?.state === 'archived' && Number(status.revision) === revision)
    throw new CrmError('conflict', 409);
  const active =
    status?.state === 'active' && Number(status.revision) === revision;
  if (
    activeSequence !== undefined &&
    (!active || Number(status?.sequence) !== activeSequence)
  )
    throw new CrmError('conflict', 409);
  const selected =
    Number(row.revision) === revision
      ? row
      : active
        ? await db
            .query()
            .selectFrom('officeFlowVersions')
            .select('definition')
            .where('ownerId', '=', actor.id)
            .where('flowId', '=', flowId)
            .where('revision', '=', revision)
            .executeTakeFirst()
        : undefined;
  if (!selected) throw new CrmError('conflict', 409);
  const d = flowDefinition.parse(jsonValue(selected.definition));
  if (
    evaluation &&
    (!activeSequence ||
      !checkGrants ||
      testReviewer ||
      plan ||
      !d.businessCheck ||
      d.goals.length !== 1 ||
      d.goals[0] !== 'O1' ||
      input.actionPreview ||
      d.sourceSettings?.formulaFields?.length)
  )
    throw new CrmError('forbidden', 403);
  const formulaFields = d.sourceSettings?.formulaFields;
  // Paid proposals use their own review. The workflow port is test-only
  // and requires explicit record references plus a read-only agent step.
  if (
    formulaFields?.length &&
    (process.env.NODE_ENV !== 'test' ||
      active ||
      activeSequence !== undefined ||
      !['workflow', 'chat'].includes(d.kind) ||
      !formulaFields.every(({ recordId }) => !!recordId))
  )
    throw new CrmError('forbidden', 403);
  if (!testReviewer && d.steps?.some((step) => step.resultRules))
    throw new CrmError('forbidden', 403);
  const savedGraph = storedGraph(d.steps);
  const lookup = drawingLookup(d);
  // Only an isolated, manual draft can consume synthetic serial reports.
  // Source data cannot choose a reviewer, routing edges, match count or destination.
  if (
    process.env.NODE_ENV === 'test' &&
    savedGraph &&
    !plan &&
    !testReviewer &&
    !active &&
    activeSequence === undefined &&
    d.start === 'manual' &&
    !lookup &&
    !d.businessCheck &&
    input.source.startsWith('{') &&
    d.steps?.filter((step) => step.type === 'Agent').length === 1 &&
    d.steps.some(
      (step) =>
        step.type === 'Agent' &&
        ['Anhang', 'Schlüssel', 'Beleg'].every((scope) =>
          step.scope.some((item) => item === scope),
        ) &&
        step.action === 'Lesen',
    ) &&
    d.steps.some(
      (step) =>
        step.type === 'Entscheidung' && step.rule === 'Eindeutiger Treffer',
    )
  ) {
    const { isolatedCheckpoints, reviewReport } =
      await import('./office-report-trial.js');
    testReviewer = reviewReport;
    plan = {
      ...isolatedCheckpoints(db),
      event: { type: 'start' },
      now: Date.now(),
      observe: () => {},
    };
  }
  if (formulaFields?.length && !testReviewer)
    throw new CrmError('forbidden', 403);
  if (
    savedGraph &&
    !(lookup && !plan) &&
    (!plan || (plan.graph && !isDeepStrictEqual(plan.graph, savedGraph)))
  )
    throw new CrmError('conflict', 409);
  if (d.profileId !== profileId) throw new CrmError('conflict', 409);
  if (
    active &&
    !(await activationCurrent(db.query(), actor.id, {
      flowId,
      profileId,
      revision,
      sequence: Number(status?.sequence),
    }))
  )
    throw new CrmError('forbidden', 403);
  const policy = await policyStamp(db.query(), actor.id, profileId);
  const profile = await readProfile(db, actor, profileId);
  const agent = await editorRevision(db, actor, d, true);
  const nativeTables = await officeTables(actor);
  const tables = [
    ...nativeTables,
    ...(await flowProfileTables(db, actor, profile, nativeTables)),
  ];
  const loadFormulas = (query: QueryAdapter) =>
    formulaFields?.length
      ? resolveRecordFormulaInputs(
          query,
          actor,
          profileId,
          trialFormulaRun(flowId, revision, eventId),
          formulaFields,
        )
      : undefined;
  const formulas = await loadFormulas(db.query());
  const formulaStamp = formulas && trialFormulaStamp(formulas);
  async function checkFormulas(query: QueryAdapter) {
    if (!formulaStamp) return;
    const current = await loadFormulas(query);
    if (!current || trialFormulaStamp(current) !== formulaStamp)
      throw new CrmError('conflict', 409);
  }
  const action = input.actionPreview?.action;
  const findings = auditDefinition(
    d,
    tables,
    !!agent.stamp && !agent.issue,
  ).filter(
    (finding) => !(action === 'order' && finding.code === 'needsReview'),
  );
  const at = new Date().toISOString();
  if (
    testReviewer &&
    (process.env.NODE_ENV !== 'test' ||
      active ||
      input.modelReply !== undefined ||
      input.actionPreview ||
      d.goals.some((goal) => goal !== 'O1') ||
      d.kind === 'automation')
  )
    throw new CrmError('forbidden', 403);
  if (
    plan &&
    (!testReviewer || input.trigger !== 'manual' || d.kind !== 'workflow')
  )
    throw new CrmError('forbidden', 403);
  const allowed = await profilePermits(
    db,
    actor,
    d,
    profile.model.sample,
    active,
  );
  const business =
    (!!d.businessCheck || d.sourceSettings?.offerMinimumCents !== undefined) &&
    activeSequence !== undefined;
  if (business && (!allowed || (!evaluation && !operationKey)))
    throw new CrmError('forbidden', 403);
  const intent = business
    ? createHash('sha256')
        .update(
          JSON.stringify([
            input,
            activeSequence,
            policy,
            profile.revision,
            agent.stamp,
          ]),
        )
        .digest('hex')
    : undefined;
  let knowledge: Knowledge | undefined;
  // Never take a match count, a release requirement or an answered
  // question from the manual caller. Only the stored rule and source count.
  const calculated =
    allowed &&
    !agent.issue &&
    !findings.length &&
    !testReviewer &&
    !plan &&
    d.businessCheck
      ? await reviewEvidence(
          d.businessCheck,
          input.source,
          evaluation && operation.fromOriginal,
        )
      : undefined;
  if (lookup && !plan) {
    const project = calculated;
    const matches =
      project?.review.branch === 'project-selection'
        ? 2
        : project?.review.branch === 'project-question'
          ? 0
          : project
            ? 1
            : undefined;
    input = {
      ...input,
      facts:
        matches === undefined
          ? undefined
          : { matches, elapsed: 0, signal: 'Keines' },
    };
  }
  let report: Report = d.sourceSettings?.companyCountries
    ? {
        status: 'blocked' as const,
        reason: 'Die Länder-Positivliste erfordert eine ausgewählte CRM-Firma.',
        outputs: [],
        at,
      }
    : !allowed
      ? {
          status: 'blocked' as const,
          reason: 'Rolle oder Quellenzugriff im Fachprofil gesperrt.',
          outputs: [],
          at,
        }
      : action !== undefined && !(await actionPermitted(db, actor, d, action))
        ? {
            status: 'blocked' as const,
            reason: 'Zieldienst oder Aktionsrecht im Fachprofil gesperrt.',
            outputs: [],
            at,
          }
        : agent.issue
          ? { status: 'blocked' as const, reason: agent.issue, outputs: [], at }
          : findings.length
            ? {
                status: 'blocked' as const,
                reason:
                  'Entwurfsprüfung · ' + findings.map((f) => f.code).join(', '),
                outputs: [],
                at,
              }
            : evaluateTrial(
                d,
                input,
                at,
                (knowledge = await sheet(db, actor, d)),
                !!agent.stamp,
                tables,
                plan ? isolatedPlan : undefined,
                calculated,
                evaluation,
              );
  // The revision and lifecycle may change while a reviewer is answering.
  async function checkDraft(query: QueryAdapter) {
    const latest = await query
      .selectFrom('officeFlowVersions')
      .select('revision')
      .where('ownerId', '=', actor.id)
      .where('flowId', '=', flowId)
      .orderBy('revision', 'desc')
      .executeTakeFirst();
    const state = await query
      .selectFrom('officeFlowStates')
      .select('sequence')
      .where('ownerId', '=', actor.id)
      .where('flowId', '=', flowId)
      .orderBy('sequence', 'desc')
      .executeTakeFirst();
    if (
      Number(latest?.revision) !== revision ||
      Number(state?.sequence ?? 0) !== Number(status?.sequence ?? 0)
    )
      throw new CrmError('conflict', 409);
  }
  // The test transport is injected in process. There is no client switch,
  // prompt override, provider credential, external tool or activation path.
  if (
    testReviewer &&
    report.status === 'blocked' &&
    report.reason === waitingForReply
  ) {
    const inventory = await agentInventory(db, actor, d);
    if (!inventory) throw new CrmError('conflict', 409);
    const prior = await db
      .query()
      .selectFrom('officeTrials')
      .select('eventId')
      .where('ownerId', '=', actor.id)
      .where('flowId', '=', flowId)
      .where('revision', '=', revision)
      .where('eventId', '=', eventId)
      .executeTakeFirst();
    if (prior) throw new CrmError('conflict', 409);
    const checkCurrent = async () => {
      await checkGrants?.(db.query());
      await checkDraft(db.query());
      await checkFormulas(db.query());
      if (
        (await editorRevision(db, actor, d, true)).issue ||
        policy !== (await policyStamp(db.query(), actor.id, profileId)) ||
        !(await profilePermits(db, actor, d, profile.model.sample, false)) ||
        (await readProfile(db, actor, profileId)).revision !== profile.revision
      )
        throw new CrmError('conflict', 409);
      return true;
    };
    let checked = input;
    if (plan) {
      const graph = savedGraph ?? plan.graph;
      if (!graph) throw new CrmError('invalidInput');
      const result = await advanceOfficeGraph(
        {
          definition: d,
          graph,
          event: plan.event,
          now: plan.now,
          identity: { ownerId: actor.id, profileId, flowId, revision, eventId },
          // Never resume a previous grant or silently substitute another input.
          authorizationContext: JSON.stringify([
            policy,
            profile.revision,
            agent.stamp,
            status?.sequence ?? 0,
            input.source,
            ...(formulaStamp ? [formulaStamp] : []),
          ]),
          evidence: input.source,
        },
        {
          load: plan.load,
          save: plan.save,
          checkCurrent,
          brief: (step, source) =>
            bindTrialBrief(d, inventory, step, source, formulas?.inputs),
          review: testReviewer,
        },
      );
      plan.observe(result);
      if (result.status !== 'completed' || !result.value)
        return { ...report, reason: result.reason ?? result.status };
      checked = trialInput.parse({
        ...input,
        modelReply: JSON.stringify({ text: result.value }),
      });
    } else {
      const briefs = trialBriefs(d, inventory, input.source, formulas?.inputs);
      if (!briefs?.length) throw new CrmError('conflict', 409);
      let previous = '';
      for (const brief of briefs) {
        await checkCurrent();
        const stepId = brief.stepId;
        if (brief.source.kind === 'Wert') brief.source.content = previous;
        const source = brief.source.content;
        const answer = await testReviewer(brief);
        await checkCurrent();
        if (
          !validStepResult(
            d.steps?.find((step) => step.id === stepId)?.resultRules,
            source,
            answer.text,
          )
        )
          return {
            ...report,
            reason: 'Kategorie, Pflichtfeld oder Beleg fehlt.',
          };
        if (answer.stepId !== stepId || !answer.text.trim())
          throw new CrmError('conflict', 409);
        previous = answer.text.trim();
        checked = trialInput.parse({
          ...input,
          modelReply: JSON.stringify({ text: previous }),
        });
      }
    }
    report = evaluateTrial(
      d,
      checked,
      at,
      knowledge,
      !!agent.stamp,
      tables,
      plan ? isolatedPlan : undefined,
    );
  }
  // Plain text draft runs still test agent handoff. Only a structured
  // source can produce a business finding. Never trust model arithmetic.
  if (d.businessCheck && report.status === 'completed') {
    const structured = /^\s*[{[]/u.test(input.source);
    const finding =
      calculated ??
      (structured && testReviewer
        ? await reviewEvidence(d.businessCheck, input.source)
        : undefined);
    if (finding) {
      report = {
        ...report,
        businessReview:
          business && !evaluation
            ? { ...finding.review, source: input.source }
            : finding.review,
        outputs: report.outputs.map((output) => ({
          ...output,
          text: finding.text,
        })),
      };
    } else if (structured || active) {
      report = {
        at,
        status: 'blocked',
        reason:
          'Quellbeleg oder Pflichtangabe fehlt. Daten und Fassung prüfen.',
        outputs: [],
      };
    } else {
      report = { ...report, reason: 'Textprobe ohne fachliche Prüfung' };
    }
  }
  // The response can show the checked rules. Never copy their contents into trial history.
  const context =
    !evaluation && report.status === 'completed'
      ? await trialRules(db, actor, d)
      : undefined;
  const current = async (query: QueryAdapter, writing: boolean) => {
    await checkGrants?.(query);
    if (!active) await checkDraft(query);
    if (active) {
      const expectedSequence = activeSequence ?? Number(status?.sequence);
      if (writing) await fenceFlow(query, actor.id, flowId);
      const current = await query
        .selectFrom('officeFlowStates')
        .select(['revision', 'state', 'sequence'])
        .where('ownerId', '=', actor.id)
        .where('flowId', '=', flowId)
        .orderBy('sequence', 'desc')
        .executeTakeFirst();
      if (
        current?.state !== 'active' ||
        Number(current.revision) !== revision ||
        Number(current.sequence) !== expectedSequence ||
        !(await activationCurrent(query, actor.id, {
          flowId,
          profileId,
          revision,
          sequence: expectedSequence,
        }))
      )
        throw new CrmError('conflict', 409);
    }
    if (business || report.status === 'completed') {
      await checkFormulas(query);
      const reader = { query: () => query };
      if (
        policy !== (await policyStamp(query, actor.id, profileId)) ||
        !(await profilePermits(
          reader,
          actor,
          d,
          profile.model.sample,
          active,
        )) ||
        (action !== undefined &&
          !(await actionPermitted(reader, actor, d, action))) ||
        (await editorRevision(reader, actor, d, true)).issue ||
        (usesKnowledge(d) && !(await sheet(reader, actor, d))) ||
        (await readProfile(reader, actor, profileId)).revision !==
          profile.revision
      )
        throw new CrmError('conflict', 409);
    }
  };
  // Read-only business calculations use the same permission and revision
  // checks as dispatch. Stop before any receipt, history or transaction.
  if (evaluation) {
    await current(db.query(), false);
    return report;
  }
  const existing = async (query: QueryAdapter) => {
    const row = await query
      .selectFrom('officeTrials')
      .select('report')
      .where('ownerId', '=', actor.id)
      .where('flowId', '=', flowId)
      .where('revision', '=', revision)
      .where('eventId', '=', eventId)
      .executeTakeFirst();
    if (!row) return;
    const value = jsonValue(row.report);
    if (
      !intent ||
      !value ||
      typeof value !== 'object' ||
      !('intent' in value) ||
      value.intent !== intent ||
      !matchesEvidence(value, d)
    )
      throw new CrmError('conflict', 409);
    return trialReport.parse(value);
  };
  const save = async ({ query }: DatabaseConnection) => {
    await current(query, true);
    if (business) {
      const prior = await existing(query);
      if (prior) return prior;
    }
    await query
      .insertInto('officeTrials')
      .values({
        ownerId: actor.id,
        flowId,
        revision,
        eventId,
        at,
        report: JSON.stringify({ ...report, intent, formulaStamp }),
      })
      .execute();
    return report;
  };
  try {
    if (business && operationKey) {
      const authorize = () => current(db.query(), false);
      const receipt = await executeIdempotentMutation({
        key: operationKey,
        principal: actor.id,
        operation: 'officeFlows.dispatch',
        input: { flowId, profileId, eventId, revision, intent },
        connection: db.connection(),
        authorize,
        authorizeReplay: async () => {
          await authorize();
          if (!(await existing(db.query())))
            throw new CrmError('conflict', 409);
        },
        execute: save,
      });
      report = trialReport.parse(receipt.data);
    } else report = await db.transaction(save);
  } catch (error) {
    if (business) throw error;
    const prior = await db
      .query()
      .selectFrom('officeTrials')
      .select('eventId')
      .where('ownerId', '=', actor.id)
      .where('flowId', '=', flowId)
      .where('revision', '=', revision)
      .where('eventId', '=', eventId)
      .executeTakeFirst();
    if (prior) throw new CrmError('conflict', 409);
    throw error;
  }
  return context
    ? {
        ...report,
        ruleContext: { revision: context.revision, rules: context.rules },
      }
    : report;
}

function trialFormulaRun(flowId: string, revision: number, eventId: string) {
  return JSON.stringify(['office.trial.formula', flowId, revision, eventId]);
}
function trialFormulaStamp(
  formulas: Awaited<ReturnType<typeof resolveRecordFormulaInputs>>,
) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        formulas.bindingRevision,
        formulas.recordStamp,
        formulas.inputs.map(({ name, unit, numerator, denominator }) => [
          name,
          unit,
          numerator,
          denominator,
        ]),
      ]),
    )
    .digest('hex');
}

export const trialQuery = z.object({
  beforeEventId: z.uuid().optional(),
  flowId: z.uuid(),
  profileId: z.uuid(),
  revision: z.coerce.number().int().positive(),
});
export const trialEntry = trialReport.extend({
  eventId: z.uuid(),
  hasOlder: z.literal(true).optional(),
});
function matchesEvidence(value: unknown, definition: Definition) {
  const parsed = trialReport.safeParse(value);
  if (!parsed.success) return false;
  const review = parsed.data.businessReview;
  const dispatched =
    !!value && typeof value === 'object' && 'intent' in value && !!value.intent;
  if (!review)
    return !(
      dispatched &&
      definition.businessCheck &&
      parsed.data.status === 'completed'
    );
  if (!isDeepStrictEqual(review.binding, definition.businessCheck))
    return false;
  return review.source === undefined
    ? !dispatched
    : createHash('sha256').update(review.source).digest('hex') ===
        review.digest;
}

export async function listTrials(
  db: DatabaseManager,
  actor: Actor,
  input: z.infer<typeof trialQuery>,
  exactEventId?: string,
) {
  await requireCapability(actor, 'manage', 'settings');
  if (actor.origin || actor.via) throw new CrmError('forbidden', 403);
  const { flowId, profileId, revision } = input;
  const policy = await policyStamp(db.query(), actor.id, profileId);
  const saved = await db
    .query()
    .selectFrom('officeFlowVersions')
    .select('definition')
    .where('ownerId', '=', actor.id)
    .where('flowId', '=', flowId)
    .where('revision', '=', revision)
    .executeTakeFirst();
  if (!saved) throw new CrmError('conflict', 409);
  const d = flowDefinition.parse(jsonValue(saved.definition));
  if (d.profileId !== profileId) throw new CrmError('conflict', 409);
  const profile = await readProfile(db, actor, profileId);
  if ((await editorRevision(db, actor, d, true)).issue)
    throw new CrmError('forbidden', 403);
  if (
    !(await profilePermits(
      db,
      actor,
      d,
      profile.model.sample ??
        ((await requiresPriorGrant(db.query(), actor.id, flowId, profileId))
          ? 'registered'
          : undefined),
    )) ||
    (usesKnowledge(d) && !(await sheet(db, actor, d)))
  )
    throw new CrmError('forbidden', 403);
  if (
    d.mapping.length ||
    d.sourceSettings?.readTables.length ||
    d.sourceSettings?.formulaFields?.length
  ) {
    const nativeTables = await officeTables(actor);
    if (
      auditDefinition(d, [
        ...nativeTables,
        ...(await flowProfileTables(db, actor, profile, nativeTables)),
      ]).some((f) => f.code === 'unknownSource' || f.code === 'unknownTarget')
    )
      throw new CrmError('forbidden', 403);
  }

  const formulaFields = d.sourceSettings?.formulaFields;
  const stamp = async () =>
    formulaFields?.length
      ? trialFormulaStamp(
          await resolveRecordFormulaInputs(
            db.query(),
            actor,
            profileId,
            'trial-history',
            formulaFields,
          ),
        )
      : undefined;
  const expected = await stamp();
  const permitted = (report: unknown) =>
    matchesEvidence(jsonValue(report), d) &&
    (!expected ||
      z.object({ formulaStamp: z.string() }).safeParse(jsonValue(report)).data
        ?.formulaStamp === expected);
  const source = () =>
    db
      .query()
      .selectFrom('officeTrials')
      .select(['at', 'eventId', 'report'])
      .where('ownerId', '=', actor.id)
      .where('flowId', '=', flowId)
      .where('revision', '=', revision);
  let cursor = input.beforeEventId
    ? await source()
        .where('eventId', '=', input.beforeEventId)
        .executeTakeFirst()
    : undefined;
  if (input.beforeEventId && (!cursor || !permitted(cursor.report)))
    throw new CrmError('conflict', 409);
  // A page is a display size. A hidden formula result cannot become a
  // cursor or prevent the operator reaching earlier permitted entries.
  const pageSize = 20;
  const items: z.infer<typeof trialEntry>[] = [];
  while (items.length <= pageSize) {
    const anchor = cursor;
    const query = exactEventId
      ? source().where('eventId', '=', exactEventId)
      : source();
    const rows = await (
      anchor
        ? query.where((eb) =>
            eb.or([
              eb('at', '<', anchor.at),
              eb.and([
                eb('at', '=', anchor.at),
                eb('eventId', '<', anchor.eventId),
              ]),
            ]),
          )
        : query
    )
      .orderBy('at', 'desc')
      .orderBy('eventId', 'desc')
      .limit(pageSize + 1)
      .execute();
    for (const row of rows) {
      if (permitted(row.report)) items.push(entryFromTrial(row));
      if (items.length > pageSize) break;
    }
    if (rows.length <= pageSize) break;
    cursor = rows.at(-1);
  }
  if (items.length > pageSize) {
    items.pop();
    items[pageSize - 1].hasOlder = true;
  }
  if (
    policy !== (await policyStamp(db.query(), actor.id, profileId)) ||
    expected !== (await stamp()) ||
    (await readProfile(db, actor, profileId)).revision !== profile.revision
  )
    throw new CrmError('conflict', 409);
  return items;
}

function entryFromTrial(row: { report?: unknown; eventId?: unknown }) {
  return trialEntry.parse({
    ...trialReport.parse(jsonValue(row.report)),
    eventId: row.eventId,
  });
}
