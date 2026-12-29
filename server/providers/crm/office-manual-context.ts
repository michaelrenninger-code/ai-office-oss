import { actionAt } from './office-action-registry.js';
import { createHash } from 'node:crypto';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { mandateAccess, mandateOptions } from './acquisition-access.js';
import {
  type Actor,
  compileFilter,
  conditions,
  outputFields,
  requireCapability,
} from './authorization.js';
import { grantSnapshot } from './grant-snapshot.js';
import {
  companyCountryAllowed,
  type CompanyCountries,
} from './office-editor-country.js';
import { editorRevision } from './office-editor-check.js';
import { fenceFlow } from './office-editor-ledger.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import {
  recordManualImpact,
  type ManualImpactBinding,
} from './office-manual-impact-store.js';
import { flowDefinition } from './office-flows.js';
import { profilePermits, profileRightsKey } from './office-grants.js';
import { sheet, usesKnowledge } from './office-knowledge.js';
import { activationCurrent, policyStamp } from './office-modul-activation.js';
import { resolveFormulaInputs } from './office-formula-agent.js';
import { profileModel } from './office-profile.js';
import { CrmError, definitions } from './schema.js';
import { jsonValue } from './values.js';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const revision = z.number().int().positive().max(2147483647);
const field = z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,63}$/);
const unique = (values: string[]) => new Set(values).size === values.length;
const selection = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('marked'),
    ids: z.array(z.uuid()).min(1).max(100).refine(unique),
  }),
  z.strictObject({
    mode: z.literal('fixed'),
    records: z
      .array(z.strictObject({ id: z.uuid(), version: digest }))
      .min(1)
      .max(100)
      .refine((rows) => unique(rows.map((r) => r.id))),
  }),
  z.strictObject({
    mode: z.literal('dynamic'),
    filter: z.strictObject({
      field,
      equals: z.string().trim().min(1).max(160),
    }),
  }),
]);
export const manualRequest = z.strictObject({
  flowId: z.uuid(),
  profileId: z.uuid(),
  revision,
  sequence: revision,
  start: z.enum(['manual', 'dialog']),
  startView: z.number().int().min(1).max(20),
  context: z.strictObject({
    entity: z.enum(['companies', 'contacts']),
    id: z.uuid(),
  }),
  goals: z
    .array(flowDefinition.shape.goals.element)
    .min(1)
    .max(6)
    .refine(unique),
  fields: z.array(field).min(1).max(16).refine(unique),
  selection,
  payload: z.string().max(16000),
  operationId: z.uuid(),
});
type Request = z.infer<typeof manualRequest>;
export const manualCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('start'), request: manualRequest }),
  z.strictObject({
    action: z.literal('resume'),
    request: manualRequest,
    expectedRevision: revision,
  }),
  z.strictObject({
    action: z.literal('check'),
    request: manualRequest,
    expectedRevision: revision,
  }),
  z.strictObject({
    action: z.literal('cancel'),
    operationId: z.uuid(),
    expectedRevision: revision,
  }),
  z.strictObject({ action: z.literal('status'), operationId: z.uuid() }),
]);
export const manualReceipt = z.strictObject({
  runId: digest,
  revision,
  status: z.enum(['opened', 'resumed', 'cancelled']),
  count: z.number().int().min(1).max(100),
  stamp: digest,
  at: z.iso.datetime(),
});
const entry = manualReceipt.extend({ requestHash: digest });
const hash = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');
function deny(): never {
  throw new CrmError('forbidden', 403);
}
function conflict(): never {
  throw new CrmError('conflict', 409);
}

type FlowRequest = Pick<
  Request,
  | 'flowId'
  | 'profileId'
  | 'revision'
  | 'sequence'
  | 'start'
  | 'startView'
  | 'goals'
  | 'context'
  | 'payload'
> & { selection: Pick<Request['selection'], 'mode'> };

async function activeFlow(
  q: QueryAdapter,
  actor: Actor,
  r: FlowRequest,
  forProposal: boolean,
  observed?: Set<string>,
) {
  const { flowId, profileId, revision, sequence } = r;
  const observe = observed
    ? (key: string) => {
        observed.add(key);
      }
    : undefined;
  const state = await q
    .selectFrom('officeFlowStates')
    .select(['state', 'revision', 'sequence', 'changedAt'])
    .where('ownerId', '=', actor.id)
    .where('flowId', '=', flowId)
    .orderBy('sequence', 'desc')
    .executeTakeFirst();
  if (
    state?.state !== 'active' ||
    Number(state.revision) !== revision ||
    Number(state.sequence) !== sequence
  )
    conflict();
  const version = await q
    .selectFrom('officeFlowVersions')
    .select('definition')
    .where('ownerId', '=', actor.id)
    .where('flowId', '=', flowId)
    .where('revision', '=', revision)
    .executeTakeFirst();
  const parsed = flowDefinition.safeParse(jsonValue(version?.definition));
  if (!parsed.success) deny();
  const d = parsed.data;
  const source = d.sourceSettings;
  if (
    d.profileId !== profileId ||
    actionAt(d, r.startView) !== r.start ||
    r.goals.some((g) => !d.goals.includes(g)) ||
    !source?.readTables.includes(
      'crm:' + definitions[r.context.entity].table,
    ) ||
    !['Kunde', 'Tabelle', 'Bericht'].includes(source.origin) ||
    source.view === 'Aktueller Verlauf' ||
    (r.selection.mode === 'dynamic' && source.view !== 'Gefilterte Liste') ||
    (r.selection.mode === 'marked' && source.view !== 'Auswahl') ||
    source.filter ||
    source.except ||
    source.conditions.some((c) => c !== 'Profil passt') ||
    !(await activationCurrent(
      q,
      actor.id,
      {
        flowId,
        profileId,
        sequence,
        revision,
      },
      observe,
    ))
  )
    deny();
  const profile = await q
    .selectFrom('officeProfileData')
    .select(['revision', 'model'])
    .where('ownerId', '=', actor.id)
    .where('profileId', '=', profileId)
    .executeTakeFirst();
  const model = profileModel.safeParse(jsonValue(profile?.model));
  if (!profile || !model.success || !revisionNumber(profile.revision)) deny();
  const rights = await q
    .selectFrom('userPreferences')
    .select(['value', 'updatedAt'])
    .where('userId', '=', actor.id)
    .where('key', '=', profileRightsKey(profileId))
    .executeTakeFirst();
  const db = { query: () => q };
  if (!rights || !(await profilePermits(db, actor, d))) deny();
  observed?.add(profileRightsKey(profileId));
  const editor = await editorRevision(db, actor, d, true);
  if (editor.issue) deny();
  if (usesKnowledge(d)) {
    const knowledge = await sheet(db, actor, d, false);
    if (!knowledge || knowledge.stamp !== d.knowledgeStamp) deny();
  }
  let proposal;
  if (forProposal) {
    // This execution path implements only a direct text result from CRM data.
    // Other definition types require their own checked execution paths.
    if (
      (r.startView === 16 && !source.akChat) ||
      d.goals.length !== 1 ||
      d.goals[0] !== 'O1' ||
      r.goals.length !== 1 ||
      r.goals[0] !== 'O1' ||
      !d.instructions ||
      !r.payload.trim() ||
      d.steps ||
      d.agent ||
      d.agentStamp ||
      d.recipe ||
      d.ruleIds?.length ||
      d.ruleStamp ||
      d.documentSkill ||
      d.knowledgeStamp ||
      source.fileSource ||
      source.parts.length ||
      source.secondary ||
      source.depth !== 1 ||
      source.readTables.some(
        (table) => !['crm:crmCompanies', 'crm:crmContacts'].includes(table),
      )
    )
      deny();
    proposal = {
      companyEntry: source.akView === '9',
      instruction: d.instructions,
      revision: hash(
        state,
        profile,
        rights,
        await policyStamp(q, actor.id, profileId, observe),
      ),
    };
  }
  return {
    proposal,
    ...(source.formulaFields?.length && {
      formulaSource: {
        fields: source.formulaFields,
        model: model.data,
        rights: jsonValue(rights.value),
      },
    }),
    companyCountries: source.companyCountries,
    profileRevision: Number(profile.revision),
    privateProfile: model.data.info?.private,
    version: hash(d, profile.revision, rights.value),
  };
}
function revisionNumber(value: unknown) {
  return revision.safeParse(Number(value)).success;
}

type Access = Awaited<ReturnType<typeof conditions>>;
async function records(
  q: QueryAdapter,
  actor: Actor,
  r: Pick<Request, 'context' | 'selection' | 'fields'>,
  access: Access,
  companyAccess: Access,
  companyCountries?: CompanyCountries,
) {
  const { context, selection, fields } = r;
  const contact = context.entity === 'contacts';
  const link = contact ? 'contactId' : 'companyId';
  const table = contact ? 'officeAcqPeople' : 'officeAcqMembers';
  if (companyCountries && contact) deny();
  const columns = [
    'id',
    'updatedAt',
    ...(companyCountries ? ['country'] : []),
    ...(contact ? ['companyId'] : []),
    ...fields,
  ];
  const allowed = outputFields(context.entity, access);
  if (
    !columns.every((k) => allowed.includes(k)) ||
    fields.some(
      (k) =>
        !definitions[context.entity].fields.some((f) => f.key === k) ||
        k === 'attachments',
    )
  )
    deny();
  const anchor = await q
    .selectFrom(table)
    .select('mandateId')
    .where(link, '=', context.id)
    .limit(2)
    .execute();
  if (anchor.length !== 1) deny();
  const mandateId = digest.safeParse(anchor[0].mandateId).data;
  if (!mandateId) deny();
  const permission = await mandateAccess(q, actor);
  const mandate = permission.read.find((m) => m.id === mandateId);
  if (!mandate || typeof mandate.ownerId !== 'string' || !mandate.ownerId)
    deny();
  const own = mandate.ownerId === actor.id;
  const held = mandateOptions(mandate).map(
    (role) =>
      permission.assignments.filter((a) => a.permissionSetKey === role.value)
        .length,
  );
  // Cover is a dated mandate read path only. It never grants access to
  // another person's profile, identity or tools.
  if (held.some((n) => n > 1) || (held[2] && (own || held[0] || held[1])))
    deny();
  const authority = own
    ? 'owner'
    : held[2]
      ? 'cover'
      : held[1]
        ? 'import'
        : held[0]
          ? 'read'
          : deny();
  if (!own) await grantSnapshot(q, mandate.ownerId);
  let base = q
    .selectFrom(definitions[context.entity].table)
    .select([...new Set(columns)])
    .where((eb) => compileFilter(eb, access.scope))
    .where((eb) =>
      eb(
        'id',
        'in',
        eb.selectFrom(table).select(link).where('mandateId', '=', mandateId),
      ),
    );
  if (companyCountries) base = base.where('country', 'in', companyCountries);
  const ids =
    selection.mode === 'marked'
      ? selection.ids
      : selection.mode === 'fixed'
        ? selection.records.map((x) => x.id)
        : undefined;
  let query = base;
  if (selection.mode === 'dynamic') {
    const { field, equals } = selection.filter;
    if (
      !fields.includes(field) ||
      ![
        'name',
        'country',
        'city',
        'status',
        'type',
        'jobTitle',
        'email',
      ].includes(field)
    )
      deny();
    query = query.where(field, '=', equals);
  } else if (ids) query = query.where('id', 'in', ids);
  const matching = await query.orderBy('id').limit(101).execute();
  const rows = companyCountries
    ? matching.filter((row) =>
        companyCountryAllowed(companyCountries, row.country),
      )
    : matching;
  if (!rows.length || rows.length > 100 || (ids && rows.length !== ids.length))
    deny();
  const current =
    rows.find((x) => x.id === context.id) ??
    (await base.where('id', '=', context.id).executeTakeFirst());
  if (
    !current ||
    (companyCountries &&
      !companyCountryAllowed(companyCountries, current.country))
  )
    deny();
  const all = rows.includes(current) ? rows : [...rows, current];
  const members = await q
    .selectFrom(table)
    .select([...new Set(['id', 'mandateId', link, 'companyId'])])
    .where(
      link,
      'in',
      all.map((x) => String(x.id)),
    )
    .limit(all.length + 1)
    .execute();
  if (
    members.length !== all.length ||
    members.some((m) => m.mandateId !== mandateId)
  )
    deny();
  const byId = new Map(members.map((m) => [m[link], m]));
  let parents = new Map<unknown, unknown>();
  if (contact) {
    if (!outputFields('companies', companyAccess).includes('id')) deny();
    const companies = [...new Set(all.map((x) => String(x.companyId)))];
    const visible = await q
      .selectFrom('crmCompanies')
      .select('id')
      .where('id', 'in', companies)
      .where((eb) => compileFilter(eb, companyAccess.scope))
      .execute();
    const links = await q
      .selectFrom('officeAcqMembers')
      .select(['companyId', 'mandateId', 'id'])
      .where('companyId', 'in', companies)
      .limit(companies.length + 1)
      .execute();
    parents = new Map(links.map((x) => [x.companyId, x.id]));
    if (
      visible.length !== companies.length ||
      links.length !== companies.length ||
      parents.size !== companies.length ||
      links.some((m) => m.mandateId !== mandateId)
    )
      deny();
  }
  function project(row: (typeof rows)[number]) {
    const member = byId.get(row.id);
    if (
      !member ||
      !row.updatedAt ||
      (contact && member.companyId !== row.companyId)
    )
      deny();
    const values = Object.fromEntries(fields.map((k) => [k, row[k]]));
    const version = hash(
      context.entity,
      row.id,
      row.updatedAt,
      member.id,
      member.companyId,
      parents.get(row.companyId),
      values,
      ...(companyCountries ? [row.country] : []),
    );
    return { id: String(row.id), version, values };
  }
  const targets = rows.map(project);
  if (
    selection.mode === 'fixed' &&
    selection.records.some(
      (x) => !targets.some((t) => t.id === x.id && t.version === x.version),
    )
  )
    conflict();
  return {
    mandateId,
    mandateOwnerId: mandate.ownerId,
    authority,
    context: project(current),
    targets,
  };
}

// Reauthorize the originally selected IDs without rereading their stored
// output fields or rediscovering targets from a potentially changed filter.
export async function canInspectManualImpact(
  q: QueryAdapter,
  actor: Actor,
  binding: ManualImpactBinding,
  access: Access,
  companyAccess: Access,
) {
  const readable = outputFields(binding.context.entity, access);
  if (
    binding.ownerId !== actor.id ||
    !binding.fields.every((field) => readable.includes(field))
  )
    return false;
  const { companyCountries } = await activeFlow(
    q,
    actor,
    { ...binding, selection: { mode: binding.selectionMode }, payload: '' },
    false,
  );
  const current = await records(
    q,
    actor,
    {
      context: binding.context,
      selection: { mode: 'marked', ids: binding.targetIds },
      fields: [],
    },
    access,
    companyAccess,
    companyCountries,
  );
  if (current.authority !== 'owner' || current.mandateId !== binding.mandateId)
    return false;
  const head = await ledgerHead(q, binding.runId);
  const receipt = entry.safeParse(head?.entry);
  return (
    receipt.success &&
    receipt.data.runId === binding.runId &&
    receipt.data.revision === head?.revision &&
    receipt.data.status === head?.kind &&
    receipt.data.status !== 'cancelled'
  );
}

// Pass a fresh authenticated CRM actor for each call. Only expose receipt
// over a status route. Live data is ephemeral and conveys no write approval.
export async function officeManualContext(
  db: DatabaseManager,
  session: Actor,
  input: unknown,
  purpose?: 'proposal',
) {
  const cmd = manualCommand.parse(input);
  if (purpose === 'proposal' && cmd.action !== 'check') deny();
  const identity = session.scope?.identity;
  if (
    !session.id ||
    session.origin ||
    session.via ||
    identity?.principal?.type !== 'user' ||
    identity.principal.id !== session.id ||
    identity.keyScope
  )
    deny();
  const actor: Actor = {
    id: session.id,
    locale: session.locale,
    scope: session.scope,
  };
  const grants = await grantSnapshot(db.query(), actor.id);
  await requireCapability(actor, 'manage', 'settings');
  // Profile rule validation calls readProfile in the transaction. Reuse
  // only our own checked decision there, avoiding a second SQLite connection.
  actor.capabilities = { 'settings.manage': true };
  const request = 'request' in cmd ? cmd.request : undefined;
  const operationId =
    'operationId' in cmd ? cmd.operationId : cmd.request.operationId;
  const runId = hash('office.manual.v1', actor.id, operationId);
  const access = request
    ? await conditions(actor, request.context.entity, 'read')
    : undefined;
  const companyAccess =
    request?.context.entity === 'contacts'
      ? await conditions(actor, 'companies', 'read')
      : access;
  return db.transaction(async ({ query: q }) => {
    if (grants !== (await grantSnapshot(q, actor.id))) conflict();
    const head = await ledgerHead(q, runId);
    const previous = head ? entry.parse(head.entry) : undefined;
    if (
      previous &&
      (previous.runId !== runId ||
        previous.revision !== head?.revision ||
        previous.status !== head.kind)
    )
      conflict();
    function result(value: z.infer<typeof entry>, replay: boolean) {
      const { requestHash: _, ...receipt } = value;
      return { receipt: Object.freeze(receipt), replay };
    }
    if (cmd.action === 'status' || cmd.action === 'cancel') {
      if (!previous) deny();
      if (cmd.action === 'status') return result(previous, false);
      if (
        previous.status === 'cancelled' &&
        previous.revision === cmd.expectedRevision + 1
      )
        return result(previous, true);
      if (
        previous.status === 'cancelled' ||
        previous.revision !== cmd.expectedRevision
      )
        conflict();
      const next = entry.parse({
        ...previous,
        status: 'cancelled',
        revision: previous.revision + 1,
        at: new Date().toISOString(),
      });
      await appendLedger(q, runId, next.revision, next.status, next);
      return result(next, false);
    }
    if (!request || !access || !companyAccess) deny();
    const requestHash = hash(request);
    if (
      previous &&
      (previous.status === 'cancelled' || previous.requestHash !== requestHash)
    )
      conflict();
    if (cmd.action !== 'start' && !previous) deny();
    const replay =
      !!previous &&
      (cmd.action === 'start' ||
        (cmd.action === 'resume' &&
          previous.status === 'resumed' &&
          previous.revision === cmd.expectedRevision + 1));
    if (
      cmd.action !== 'start' &&
      !replay &&
      cmd.expectedRevision !== previous?.revision
    )
      conflict();
    if (!replay && cmd.action !== 'check')
      await fenceFlow(q, actor.id, request.flowId);
    const observed = previous ? undefined : new Set<string>();
    const { proposal, companyCountries, formulaSource, ...flow } =
      await activeFlow(q, actor, request, purpose === 'proposal', observed);
    const live = await records(
      q,
      actor,
      request,
      access,
      companyAccess,
      companyCountries,
    );
    if (flow.privateProfile !== false && live.mandateOwnerId !== actor.id)
      deny();
    if (Buffer.byteLength(JSON.stringify(live)) > 256 * 1024) deny();
    let formulas: Awaited<ReturnType<typeof resolveFormulaInputs>> | undefined;
    if (formulaSource) {
      const companyView = request.start === 'manual' && request.startView === 9;
      const reviewedDialog =
        request.startView === 16 &&
        formulaSource.fields.every(({ recordId }) => !!recordId);
      if (
        (!companyView && !reviewedDialog) ||
        request.context.entity !== 'companies' ||
        request.selection.mode !== 'marked' ||
        request.selection.ids.length !== 1 ||
        request.selection.ids[0] !== request.context.id ||
        !request.fields.includes('name') ||
        request.fields.some((field) => field !== 'name' && field !== 'city')
      )
        deny();
      formulas = await resolveFormulaInputs(
        q,
        {
          ownerId: actor.id,
          mandateId: live.mandateId,
          profileId: request.profileId,
          revision: flow.profileRevision,
          runId,
        },
        formulaSource.model,
        formulaSource.rights,
        formulaSource.fields,
        actor,
        request.context.id,
      );
    }
    const stamp = hash(
      requestHash,
      grants,
      flow,
      live,
      ...(formulas ? [formulas] : []),
    );
    if (previous && previous.stamp !== stamp) conflict();
    const next =
      previous && (replay || cmd.action === 'check')
        ? previous
        : entry.parse({
            runId,
            requestHash,
            stamp,
            revision: (previous?.revision ?? 0) + 1,
            status: previous ? 'resumed' : 'opened',
            at: new Date().toISOString(),
            count: live.targets.length,
          });
    if (next !== previous) {
      await appendLedger(q, runId, next.revision, next.status, next);
      if (observed && live.authority === 'owner') {
        await recordManualImpact(
          q,
          {
            ownerId: actor.id,
            mandateId: live.mandateId,
            runId,
            profileId: request.profileId,
            flowId: request.flowId,
            revision: request.revision,
            sequence: request.sequence,
            start: request.start,
            startView: request.startView,
            goals: request.goals,
            selectionMode: request.selection.mode,
            context: request.context,
            targetIds: live.targets.map(({ id }) => id),
            fields: request.fields,
          },
          observed,
        );
      }
    }
    return {
      ...result(next, replay),
      ...(proposal ? { proposal } : {}),
      live: {
        ...live,
        ...(formulas && { formulaInputs: formulas.inputs }),
        personId: actor.id,
        requesterId: actor.id,
        profileRevision: flow.profileRevision,
        profileId: request.profileId,
        flowId: request.flowId,
        revision: request.revision,
        sequence: request.sequence,
        goals: request.goals,
        start: request.start,
        startView: request.startView,
        entity: request.context.entity,
      },
    };
  });
}
