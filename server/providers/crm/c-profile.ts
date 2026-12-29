import { isolatedEdit } from './c-profile-inverse.js';
import { published } from './office-published-flows.js';
import { guardCapacity } from './office-capacity-store.js';
import { profileLogo, validProfilePng } from './c-profile-logo.js';
import { directory } from './office-directory.js';
import { teamScope } from './c-team.js';
import { mailAddress } from './mail-target.js';
import { canonicalDomain, senderDomain } from './mail-domain-policy.js';
import { randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import type { QueryAdapter } from '@nocobase/db';
import type { MailService } from '@nocobase/app-plugin-mail/server';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import {
  collectionGrant,
  conditions,
  outputFields,
  type Actor,
} from './authorization.js';
import { mandateAccess } from './acquisition-access.js';
import { CrmError, toText, type CrmRecord } from './schema.js';
import type { CrmService } from './service.js';
import { jsonValue } from './values.js';
import { readProfile, profileTables, profileModel } from './office-profile.js';
import { mailboxScopes } from './mail-context.js';
import type { Catalog } from '../../../client/c-contract.js';

export const ref = z.string().trim().min(1).max(160);
const ids = z
  .array(ref)
  .max(5000)
  .refine((a) => a.length === new Set(a).size);
const style = {
  name: z.string().trim().min(1).max(140),
  icon: z.string().max(80),
  color: z.string().max(80),
};
const label = z.strictObject({
  ...style,
  id: z.uuid(),
  kind: z.enum(['role', 'contact', 'company', 'field', 'area']),
  active: z.boolean(),
  related: ids,
});
export const profile = z.strictObject({
  personalOnly: z.literal(true).optional(),
  logo: profileLogo.optional(),
  motif: z
    .int()
    .min(0)
    .max(4)
    .optional()
    .describe('Decorative artwork index. No access or assignment effect.'),
  subtitle: z
    .string()
    .trim()
    .max(120)
    .optional()
    .describe('Short profile caption. Never used to infer access.'),
  ...style,
  id: z.union([z.uuid(), z.literal('')]),
  revision: z
    .int()
    .nonnegative()
    .describe('Expected current revision. Zero for creation.'),
  scope: ref.describe('Readable mandate ID. Immutable on update.'),
  labels: z
    .array(label)
    .max(500)
    .describe(
      'Ordered profile-local IDs. Referenced types must remain active.',
    ),
  tasks: ids
    .optional()
    .describe('Explicit task IDs. No invitation or reminder is created.'),
  companies: ids.describe('CRM IDs in the selected mandate. References only.'),
  contacts: ids.describe(
    'Currently visible employment links. Selection never starts outreach.',
  ),
  accounts: ids.describe(
    'Selected account IDs. No credentials, sending permission or mailbox ACL is copied.',
  ),
  domains: ids.describe('Suggestions only. No future rule is created.'),
  excluded: ids.describe(
    'Excluded addresses or domains take precedence over suggestions.',
  ),
  draft: z.boolean().describe('Draft profiles cannot receive assignments.'),
});
const boundFlow = z.object({ profileId: z.string() });
const originRef = z.object({
  sourceId: z.uuid(),
  sourceRevision: z.int().positive(),
});
const templateOrigin = z.strictObject({
  sourceId: z.uuid(),
  sourceRevision: z.int().positive(),
  labelMap: z.record(z.uuid(), z.uuid()),
  base: z.array(label),
});
const storedOrigin = z.union([templateOrigin, originRef.strict()]);
const origin = z.strictObject({
  sourceId: z.uuid(),
  sourceRevision: z.int().positive(),
  template: z
    .strictObject({ labelMap: z.record(z.uuid(), z.uuid()) })
    .optional(),
});
export const saveInput = z.strictObject({
  action: z.literal('save'),
  profile,
  origin: origin.optional(),
  removeLogoId: profileLogo.shape.id,
});
export const digest = (...args: unknown[]) =>
  createHash('sha256').update(JSON.stringify(args)).digest('hex');
export function deny(): never {
  throw new CrmError('forbidden', 403);
}
export function conflict(): never {
  throw new CrmError('conflict', 409);
}
export type Context = {
  operation?: string;
  actor: Actor;
  service: CrmService;
  mail: MailService;
  q: QueryAdapter;
};
async function records(
  { service, actor, q }: Context,
  entity: 'companies' | 'contacts' | 'tasks' | 'leads',
  keys: string[],
) {
  const data: CrmRecord[] = [];
  try {
    const fields = outputFields(
      entity,
      await conditions(actor, entity, 'read'),
    );
    if (!keys.every((k) => fields.includes(k))) return [];
    for (let page = 1; ; page++) {
      const part = await service.list(
        actor,
        entity,
        { page, pageSize: 1000, sort: '-createdAt' },
        q,
      );
      data.push(...part.data);
      if (!part.data.length || data.length >= part.total) return data;
    }
  } catch (e) {
    if (e instanceof CrmError && e.status === 403) return [];
    throw e;
  }
}
// M01/M04: a lead or a field named "email" is not a confirmed person.
// Count identities, not occurrences across profiles. Never consult this in team queues.
export function knownMailboxContacts(scope: Scope) {
  const people = new Map<string, Set<string>>();
  for (const person of scope.result.contacts) {
    const email = mailAddress(person.email);
    if (
      !email ||
      /^(?:info|contact|kontakt|sales|support|office|noreply|no-reply|service|billing|admin)@/iu.test(
        email,
      )
    )
      continue;
    if (
      !person.companyId &&
      !scope.result.profiles.some(
        (p) =>
          !p.draft &&
          p.scope === person.scope &&
          p.contacts.includes(person.id),
      )
    )
      continue;
    const ids = people.get(email) ?? new Set<string>();
    ids.add(person.id);
    people.set(email, ids);
  }
  return new Set(
    [...people].filter(([, ids]) => ids.size === 1).map(([email]) => email),
  );
}

export async function catalog(
  ctx: Context,
  previous?: Awaited<ReturnType<typeof mailboxScopes>>,
) {
  const { q, actor, mail } = ctx;
  if (
    actor.via ||
    actor.origin ||
    (!previous &&
      !(await actor.scope.can({
        resource: { type: 'page', id: 'home' },
        action: 'access',
      })))
  )
    deny();
  const access = await mandateAccess(q, actor);
  const scopes = access.read.map((r) => ({
    id: toText(r.id),
    name: toText(r.label),
  }));
  const allowed = scopes.map((s) => s.id);
  const result: Catalog = {
    writeScopes: [...access.write],
    profiles: [],
    scopes,
    companies: [],
    contacts: [],
    accounts: [],
    templateLinks: {},
  };
  const ctxMail = { actorId: actor.id };
  const boxes =
    (previous
      ? new Map([...previous].filter(([, v]) => !v.key.startsWith('team.')))
      : undefined) ??
    ((await actor.scope.can(MAIL_ACCESS.workspace))
      ? await mailboxScopes(mail, ctxMail, undefined, 'assignment')
      : new Map<
          string,
          { key: string; own: Set<string>; excluded: Set<string>; id: string }
        >());
  const team = await teamScope(ctx, previous);
  for (const [id, b] of team)
    boxes.set(id, {
      id,
      key: 'team.' + digest(b),
      own: new Set([b.address]),
      excluded: new Set<string>(),
    });
  result.responsibilities = (
    await q
      .selectFrom('officeInboxAccess')
      .selectAll()
      .where('ownerId', '=', actor.id)
      .execute()
  )
    .filter((row) => boxes.has(toText(row.accountId)))
    .map((row) => ({
      id: toText(row.id),
      delegate: toText(row.delegateId),
      account: toText(row.accountId),
    }));
  result.accounts = [...boxes.values()].map((b) => ({
    id: b.id,
    name: [...b.own][0] ?? b.id,
    ...(team.has(b.id) ? { team: true } : {}),
  }));
  if (allowed.length) {
    const members = await q
      .selectFrom('officeAcqMembers')
      .select(['mandateId', 'companyId'])
      .where('mandateId', 'in', allowed)
      .execute();
    const people = await q
      .selectFrom('officeAcqPeople')
      .select(['mandateId', 'companyId', 'contactId'])
      .where('mandateId', 'in', allowed)
      .execute();
    const companies = new Map(
      (await records(ctx, 'companies', ['id', 'name'])).map((r) => [r.id, r]),
    );
    const contacts = new Map(
      (
        await records(
          { ...ctx, actor: { ...actor, personalDirectory: true } },
          'contacts',
          ['id', 'name', 'email', 'companyId', 'employed'],
        )
      ).map((r) => [r.id, r]),
    );
    const memberships = await q
      .selectFrom('officeContactProfiles')
      .selectAll()
      .where('ownerId', '=', actor.id)
      .where('mandateId', 'in', allowed)
      .execute();
    for (const link of memberships) {
      const person = contacts.get(toText(link.contactId));
      if (person && person.companyId == null)
        result.contacts.push({
          scope: toText(link.mandateId),
          id: person.id,
          name: person.name,
          companyId: '',
          contactType: toText(link.contactType),
          email: toText(person.email),
        });
    }
    for (const row of members) {
      const company = companies.get(toText(row.companyId));
      if (company)
        result.companies.push({
          scope: toText(row.mandateId),
          id: company.id,
          name: company.name,
        });
    }
    for (const row of people) {
      const person = contacts.get(toText(row.contactId));
      if (
        person &&
        person.employed !== false &&
        person.companyId === row.companyId &&
        companies.has(toText(row.companyId)) &&
        result.companies.some(
          (c) => c.id === row.companyId && c.scope === row.mandateId,
        )
      )
        result.contacts.push({
          scope: toText(row.mandateId),
          id: person.id,
          name: person.name,
          companyId: toText(row.companyId),
          email: toText(person.email),
        });
    }
  }
  const tasks = await records(ctx, 'tasks', [
    'id',
    'name',
    'companyId',
    'ownerId',
    'dueAt',
    'leadId',
    'opportunityId',
  ]);
  result.tasks = tasks
    .filter(
      (t) =>
        t.ownerId === actor.id &&
        !t.leadId &&
        !t.opportunityId &&
        (!t.companyId || result.companies.some((c) => c.id === t.companyId)),
    )
    .map((t) => ({
      id: t.id,
      name: t.name,
      dueAt: toText(t.dueAt),
      companyId: toText(t.companyId),
    }));
  const bindings = await q
    .selectFrom('officeProfileBindings')
    .innerJoin(
      'officeProfileData',
      'officeProfileData.profileId',
      'officeProfileBindings.id',
    )
    .select([
      'officeProfileBindings.config',
      'officeProfileBindings.origin',
      'officeProfileData.revision',
      'officeProfileData.model',
    ])
    .where('officeProfileBindings.ownerId', '=', actor.id)
    .where('officeProfileData.ownerId', '=', actor.id)
    .execute();
  for (const b of bindings) {
    const p = profile.parse(jsonValue(b.config));
    const model = profileModel.parse(jsonValue(b.model));
    if (
      !allowed.includes(p.scope) ||
      !model.info ||
      model.info.private !== !!p.personalOnly
    )
      continue;
    result.profiles.push({
      ...p,
      tasks: p.tasks?.filter((id) =>
        result.tasks?.some(
          (t) =>
            t.id === id &&
            (!t.companyId ||
              (p.companies.includes(t.companyId) &&
                result.companies.some(
                  (c) => c.scope === p.scope && c.id === t.companyId,
                ))),
        ),
      ),
      name: model.info.name,
      revision: Number(b.revision),
      companies: p.companies.filter((id) =>
        result.companies.some((c) => c.id === id && c.scope === p.scope),
      ),
      contacts: p.contacts.filter((id) =>
        result.contacts.some((c) => c.id === id && c.scope === p.scope),
      ),
      accounts: p.accounts.filter(
        (id) =>
          boxes.has(id) &&
          (!p.personalOnly ||
            (!team.has(id) &&
              !result.responsibilities?.some((r) => r.account === id))),
      ),
    });
  }
  for (const b of bindings) {
    if (!b.origin) continue;
    const link = z
      .object({
        sourceId: z.uuid(),
        sourceRevision: z.int(),
        labelMap: z.record(z.uuid(), z.uuid()),
        base: z.array(label),
      })
      .safeParse(jsonValue(b.origin));
    const id = profile.parse(jsonValue(b.config)).id;
    if (
      link.success &&
      result.profiles.some(
        (p) =>
          p.id === id &&
          !p.personalOnly &&
          result.profiles.some(
            (source) =>
              source.id === link.data.sourceId &&
              source.id !== p.id &&
              !source.personalOnly &&
              source.scope === p.scope,
          ),
      )
    )
      result.templateLinks![id] = link.data;
  }
  if (
    result.profiles.some(
      (p) => p.personalOnly && !p.draft && access.write.has(p.scope),
    )
  ) {
    try {
      await collectionGrant(actor, 'contacts', 'create', {
        name: '',
        email: '',
        companyId: null,
      });
      const fields = outputFields(
        'contacts',
        await collectionGrant(actor, 'contacts', 'read'),
      );
      if (
        ['id', 'name', 'email', 'companyId', 'employed'].every((f) =>
          fields.includes(f),
        )
      )
        result.canCreatePersonal = true;
    } catch (error) {
      if (!(error instanceof CrmError && error.status === 403)) throw error;
    }
  }
  return { result, boxes, access, team };
}
export type Scope = Awaited<ReturnType<typeof catalog>>;

// Local designs remain owner-only. Never add them to the shared assignment catalog.
export const editorProfile = profile.extend({
  scope: z.union([ref, z.literal('')]),
});
// A partial edit must always address one saved version in its original mandate.
export const profilePatch = editorProfile
  .partial()
  .extend({
    id: z.uuid(),
    revision: z.int().positive(),
    scope: editorProfile.shape.scope,
  })
  .describe(
    'Unspecified fields retain their current values. For private profiles personalOnly must be true. Arrays replace whole selections.',
  );
export const profileEdit = z.union([editorProfile, profilePatch]);
export const localTarget = z.strictObject({
  owner: z.string().min(1),
  private: z.boolean(),
});
export async function localState(ctx: Context, id: string) {
  const { q, actor } = ctx;
  if (actor.origin || actor.via || actor.scope.identity.keyScope) deny();
  const db = { query: () => q };
  const entries = await directory(db, actor);
  const entry = entries.find((e) => e.profileId === id);
  if (!entry || entry.bound || entry.inactive) deny();
  const { model, revision, role, canReadTables } = await readProfile(
    db,
    actor,
    id,
  );
  if (revision !== entry.revision) conflict();
  const stored = model.localDesign
    ? editorProfile.parse(JSON.parse(model.localDesign))
    : undefined;
  if (stored && (stored.id !== id || stored.draft)) conflict();
  const current = stored
    ? { ...stored, name: entry.name, revision }
    : undefined;
  const tables = canReadTables
    ? profileTables(model, undefined, role).map(({ id, name, read }) => ({
        id,
        name,
        fields: read,
      }))
    : [];
  return { entry, entries, model, current, tables };
}
export async function completeProfileEdit(
  ctx: Context,
  scope: Scope,
  input: {
    profile: z.infer<typeof profileEdit>;
    local?: z.infer<typeof localTarget>;
    review?: unknown;
    removeLogoId?: string;
    origin?: unknown;
  },
) {
  const edit = input.profile;
  if (
    input.removeLogoId &&
    (input.review || input.origin || !edit.id || edit.logo)
  )
    deny();
  // Never supplement a reviewed proposal with values outside its proof.
  if (!edit.id || input.review || input.origin) {
    const full = editorProfile.safeParse(edit);
    if (!full.success) deny();
    return full.data;
  }
  if (input.local && input.local.owner !== ctx.actor.id) deny();
  const current = input.local
    ? (await localState(ctx, edit.id)).current
    : scope.result.profiles.find((item) => item.id === edit.id);
  if (!current && !input.local) deny();
  // The protected personal marker must still be affirmed on every write.
  if (current?.personalOnly && edit.personalOnly !== true) deny();
  if (current && edit.revision !== current.revision) conflict();
  if (current && edit.scope !== current.scope) {
    // A previously unbound local design can acquire its first mandate only
    // through the existing full configuration path, never via a patch.
    const configured = editorProfile.safeParse(edit);
    if (!input.local || current.scope || !configured.success) conflict();
    return configured.data;
  }
  const merged = editorProfile.safeParse({ ...current, ...edit });
  if (!merged.success) deny();
  if (input.removeLogoId) delete merged.data.logo;
  return merged.data;
}
export async function readLocal(ctx: Context, scope: Scope, id: string) {
  const { entry, current, tables } = await localState(ctx, id);
  if (current)
    await saveProfile(
      ctx,
      scope,
      { action: 'save', profile: current },
      true,
      undefined,
      { owner: ctx.actor.id, private: entry.private },
    );
  return { entry, current, tables };
}
// Label IDs are shared with generated business tables. Resolve every change
// against the current owner projection, never against a display-name lookup.
async function syncProfileLabels(
  ctx: Context,
  current: z.infer<typeof profile>,
  next: z.infer<typeof profile>,
  model: z.infer<typeof profileModel>,
) {
  const changes = new Map(next.labels.map((l) => [l.id, l]));
  const bound = new Set(
    [...model.tables, ...(model.archivedTables ?? [])].flatMap((t) => [
      t.id,
      ...t.fields.map((f) => f.id),
    ]),
  );
  // A configuration rollback may retire newly added presentation labels.
  // Native fields and tables must instead follow their own lifecycle checks.
  for (const label of current.labels) {
    if (bound.has(label.id) && changes.get(label.id)?.active !== label.active)
      deny();
  }
  const renamed = current.labels.filter(
    (l) =>
      bound.has(l.id) &&
      changes.has(l.id) &&
      changes.get(l.id)!.name !== l.name,
  );
  const previousIds = new Set(current.labels.map((label) => label.id));
  const attaching = next.labels.filter(
    (label) => bound.has(label.id) && !previousIds.has(label.id),
  );
  if (!renamed.length && !attaching.length) return;
  if (current.draft || next.draft) deny();
  const access = await readProfile(
    { query: () => ctx.q },
    ctx.actor,
    current.id,
  );
  if (!access.canReadTables || !access.canChangeTables) deny();
  if (access.revision !== current.revision) conflict();
  const visible = profileTables(model, undefined, access.role);
  const normalize = (name: string) =>
    name.normalize('NFKC').trim().toLowerCase();
  // The first link to an existing native ID must describe its visible original.
  // An archived column cannot be reintroduced by adding a presentation label.
  for (const label of attaching) {
    const table = model.tables.find(
      (t) => t.id === label.id || t.fields.some((f) => f.id === label.id),
    );
    if (!table || table.kind !== 'Eigene Tabelle' || !label.active) deny();
    const view = visible.find((v) => v.id === 'profile:' + table.id);
    if (!view) deny();
    if (table.id === label.id) {
      if (label.kind !== 'area' || label.name !== table.name) deny();
    } else {
      const field = table.fields.find((f) => f.id === label.id);
      if (
        label.kind !== 'field' ||
        !field ||
        field.archived ||
        field.protected ||
        field.name !== label.name ||
        !view.readable.some((f) => f.id === field.id)
      )
        deny();
    }
  }
  for (const previous of renamed) {
    const label = changes.get(previous.id)!;
    if (!previous.active || !label.active || previous.kind !== label.kind)
      deny();
    const table = model.tables.find(
      (t) => t.id === label.id || t.fields.some((f) => f.id === label.id),
    );
    if (!table || table.kind !== 'Eigene Tabelle') deny();
    const view = visible.find((v) => v.id === 'profile:' + table.id);
    if (!view) deny();
    if (label.kind === 'area' && table.id === label.id) {
      if (
        table.name !== previous.name ||
        [...model.tables, ...(model.archivedTables ?? [])].some(
          (t) =>
            t.id !== table.id && normalize(t.name) === normalize(label.name),
        )
      )
        conflict();
      table.name = label.name;
    } else {
      const field = table.fields.find((f) => f.id === label.id);
      if (
        label.kind !== 'field' ||
        !field ||
        field.protected ||
        field.archived ||
        !view.readable.some((f) => f.id === label.id)
      )
        deny();
      if (
        field.name !== previous.name ||
        model.fieldAliases?.[label.id] ||
        table.fields.some(
          (other) =>
            other.id !== label.id &&
            [other.name, model.fieldAliases?.[other.id]].some(
              (n) => n && normalize(n) === normalize(label.name),
            ),
        )
      )
        conflict();
      field.name = label.name;
    }
  }
  if (!profileModel.safeParse(model).success) conflict();
}
export async function saveProfile(
  ctx: Context,
  { result, boxes }: Scope,
  input: z.infer<typeof saveInput>,
  previewOnly = false,
  initialTables?: z.infer<typeof profileModel>['tables'],
  local?: z.infer<typeof localTarget>,
  restoring?: { link: z.infer<typeof storedOrigin>; sourceRevision: number },
) {
  const { q, actor } = ctx;
  const p = {
    ...input.profile,
    domains: input.profile.domains.map((value) =>
      mailAddress(value)
        ? value.split('@')[0] + '@' + senderDomain(value)
        : canonicalDomain(value),
    ),
  };
  if (
    p.tasks?.some(
      (id) =>
        !result.tasks?.some(
          (t) =>
            t.id === id && (!t.companyId || p.companies.includes(t.companyId)),
        ),
    )
  )
    deny();
  if (p.domains.some((d) => !d) || new Set(p.domains).size !== p.domains.length)
    conflict();
  if (
    local &&
    (local.owner !== actor.id ||
      !p.id ||
      p.draft ||
      initialTables ||
      input.origin)
  )
    deny();
  const state = local ? await localState(ctx, p.id) : undefined;
  if (
    state &&
    (state.entry.revision !== p.revision ||
      state.entries.some(
        (e) =>
          e.profileId !== p.id && e.name.toLowerCase() === p.name.toLowerCase(),
      ))
  )
    conflict();
  const current = state
    ? state.current
    : result.profiles.find((r) => r.id === p.id);
  if (
    (!(
      state &&
      !p.scope &&
      !p.accounts.length &&
      !p.companies.length &&
      !p.contacts.length &&
      !p.tasks?.length &&
      !p.domains.length &&
      !p.excluded.length
    ) &&
      !result.scopes.some((s) => s.id === p.scope)) ||
    (p.id && !current && !state)
  )
    deny();
  if (
    (state?.entry.revision ?? current?.revision ?? 0) !== p.revision ||
    (current?.scope && current.scope !== p.scope)
  )
    conflict();
  if (
    result.profiles.some(
      (other) =>
        other.id !== p.id &&
        other.labels.some((l) => p.labels.some((n) => n.id === l.id)),
    )
  )
    conflict();
  // The protected flag is an immutable part of the bound profile, never inferred
  // from a translated title or artwork. A local design cannot activate a source.
  if (!local && current && current.personalOnly !== p.personalOnly) deny();
  if (
    !local &&
    p.personalOnly &&
    ((!current && !p.draft) ||
      input.origin ||
      initialTables ||
      p.companies.length ||
      p.tasks?.length ||
      p.accounts.some(
        (id) =>
          !result.accounts.some((a) => a.id === id && !a.team) ||
          result.responsibilities?.some((r) => r.account === id),
      ))
  )
    deny();
  const memberships = await q
    .selectFrom('officeContactProfiles')
    .selectAll()
    .where('ownerId', '=', actor.id)
    .execute();
  for (const link of memberships) {
    const included = p.contacts.includes(toText(link.contactId));
    if (link.profileId === p.id) {
      if (
        !included ||
        !p.labels.some(
          (l) => l.kind === 'contact' && l.active && l.id === link.contactType,
        )
      )
        conflict();
    } else if (included) deny();
  }
  if (
    p.personalOnly &&
    p.contacts.some(
      (id) =>
        !memberships.some(
          (link) => link.profileId === p.id && link.contactId === id,
        ),
    )
  )
    deny();
  if (current?.personalOnly && !current.draft) {
    const contacts = (items: typeof p.labels) =>
      items.filter((item) => item.kind === 'contact');
    const before = contacts(current.labels);
    const after = contacts(p.labels);
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      if (!result.writeScopes?.includes(p.scope)) deny();
      for (const item of after) {
        const previous = before.find((old) => old.id === item.id);
        if (item.active && !previous) conflict();
        if (previous?.name !== item.name || previous?.active !== item.active) {
          const normalize = (name: string) =>
            name.trim().normalize('NFKC').toLowerCase();
          if (
            after.some(
              (other) =>
                other.id !== item.id &&
                normalize(other.name) === normalize(item.name),
            )
          )
            conflict();
        }
      }
    }
  }
  const labels = new Map(p.labels.map((l) => [l.id, l]));
  if (
    labels.size !== p.labels.length ||
    p.labels.some((l) =>
      l.related.some(
        (id) => !labels.has(id) || (l.active && !labels.get(id)?.active),
      ),
    )
  )
    conflict();
  if (
    p.contacts.some(
      (id) => !result.contacts.some((c) => c.id === id && c.scope === p.scope),
    ) ||
    p.companies.some(
      (id) => !result.companies.some((c) => c.id === id && c.scope === p.scope),
    ) ||
    p.accounts.some((id) => !result.accounts.some((a) => a.id === id))
  )
    deny();
  const id = state?.entry.profileId ?? current?.id ?? randomUUID(),
    revision = p.revision + 1;
  if (input.removeLogoId) {
    if (p.logo || current?.logo?.id !== input.removeLogoId) conflict();
  } else if (p.logo) {
    if (!validProfilePng(p.logo.png)) throw new CrmError('invalidInput');
    const logoId = digest(
      'office-profile-logo-v1',
      actor.id,
      p.scope,
      id,
      p.logo.png,
    );
    if (p.logo.id && (p.logo.id !== logoId || current?.logo?.id !== logoId))
      conflict();
    if (!previewOnly) p.logo = { ...p.logo, id: logoId };
  } else if (current?.logo) p.logo = current.logo;
  const saved = { ...p, id, revision };
  let provenance: unknown = restoring?.link;
  if (input.origin) {
    const { sourceId, sourceRevision, template } = input.origin;
    const source = result.profiles.find((r) => r.id === sourceId);
    if (
      !source ||
      source.personalOnly ||
      sourceId === id ||
      source.scope !== p.scope
    )
      deny();
    if (source.revision !== sourceRevision) conflict();
    if (source.labels.some((l) => labels.has(l.id))) conflict();
    if (template) {
      const pairs = Object.entries(template.labelMap);
      if (
        new Set(Object.values(template.labelMap)).size !== pairs.length ||
        pairs.some(
          ([a, b]) =>
            !source.labels.some(
              (l) => l.id === a && l.kind === labels.get(b)?.kind,
            ) &&
            !(
              result.templateLinks?.[id]?.sourceId === sourceId &&
              result.templateLinks[id].labelMap[a] === b &&
              !labels.has(b)
            ),
        )
      )
        conflict();
    }
    provenance = {
      sourceId,
      sourceRevision,
      ...(template ? { ...template, base: source.labels } : {}),
    };
  }
  const where = { ownerId: actor.id, profileId: id };
  const config = JSON.stringify(saved);
  const binding = {
    revision,
    config,
    ...(provenance ? { origin: JSON.stringify(provenance) } : {}),
  };
  if (state && local) {
    if (current) await syncProfileLabels(ctx, current, p, state.model);
    if (previewOnly) return { id, revision, preview: p };
    const model = {
      ...state.model,
      info: { name: p.name, kind: state.entry.kind, private: local.private },
      localDesign: config,
    };
    const values = { ...where, revision, model: JSON.stringify(model) };
    if (!p.revision)
      await q.insertInto('officeProfileData').values(values).execute();
    else {
      const row = await q
        .updateTable('officeProfileData')
        .set({ revision, model: values.model })
        .where('profileId', '=', id)
        .where('ownerId', '=', actor.id)
        .where('revision', '=', p.revision)
        .execute();
      if (!row.updatedCount) conflict();
    }
    return { id, revision };
  }
  if (current) {
    const row = await q
      .selectFrom('officeProfileData')
      .select('model')
      .where('ownerId', '=', actor.id)
      .where('profileId', '=', id)
      .executeTakeFirstOrThrow();
    const model = profileModel.parse(jsonValue(row.model));
    const original = await q
      .selectFrom('officeProfileBindings')
      .select(['config', 'origin'])
      .where('ownerId', '=', actor.id)
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    const raw = profile.parse(jsonValue(original.config));
    // Existing copies cannot be silently reparented or detached by resubmitting
    // an unrelated origin. A plain configuration edit never changes the link.
    if (input.origin) {
      const prior = originRef.safeParse(jsonValue(original.origin));
      if (
        !prior.success ||
        prior.data.sourceId !== input.origin.sourceId ||
        (result.templateLinks?.[id] && !input.origin.template)
      )
        conflict();
    }
    if (
      raw.tasks?.length !== current.tasks?.length ||
      raw.contacts.length !== current.contacts.length ||
      raw.accounts.length !== current.accounts.length ||
      raw.companies.length !== current.companies.length
    )
      conflict();
    if (current.labels.some((l) => labels.get(l.id)?.kind !== l.kind))
      conflict();
    await syncProfileLabels(ctx, current, p, model);
    if (p.draft && !current.draft) {
      // A newer saved draft does not supersede a published flow. Pausing
      // its profile would hide the controls needed to stop that flow.
      const active = await published(q, actor.id);
      if (
        active.some(
          (row) =>
            boundFlow.safeParse(jsonValue(row.definition)).data?.profileId ===
            id,
        )
      )
        conflict();
    }
    const targets = await q
      .selectFrom('officeMessageTargets')
      .select(['selection', 'accountId'])
      .where('profileId', '=', id)
      .execute();
    for (const target of targets) {
      const selection = z
        .object({
          companyId: ref.optional(),
          contactId: ref.optional(),
          roleId: ref.optional(),
          contactType: ref.optional(),
          companyType: ref.optional(),
        })
        .parse(jsonValue(target.selection));
      if (
        p.draft ||
        !p.accounts.includes(toText(target.accountId)) ||
        (selection.companyId && !p.companies.includes(selection.companyId)) ||
        (selection.contactId && !p.contacts.includes(selection.contactId)) ||
        [selection.roleId, selection.contactType, selection.companyType].some(
          (key) => key && !labels.get(key)?.active,
        )
      )
        conflict();
    }
    if (previewOnly) return { id, revision, preview: p };
    // A profile checkpoint is scoped to the exact successor. Keep the prior
    // configuration, never a copy of the image, schema, records or credentials.
    // Activation of a saved copy may establish its first template link.
    // Keep both forms of provenance so the draft can be recovered exactly.
    let transfer: z.infer<typeof changeEntry>['transfer'];
    if (input.origin || restoring) {
      const previousLink = storedOrigin.safeParse(jsonValue(original.origin));
      const expectedLink = storedOrigin.safeParse(provenance);
      if (
        !previousLink.success ||
        !expectedLink.success ||
        previousLink.data.sourceId !== expectedLink.data.sourceId
      )
        conflict();
      if (digest(previousLink.data) !== digest(expectedLink.data)) {
        transfer = {
          previousLink: previousLink.data,
          expectedLink: expectedLink.data,
          sourceRevision:
            restoring?.sourceRevision ?? expectedLink.data.sourceRevision,
          priorLinkState: digest(previousLink.data),
        };
      }
    }
    if (
      transfer ||
      digest(profile.parse(current)) !==
        digest(profile.parse({ ...saved, revision: current.revision })) ||
      // Saving an unchanged form still advances its revision. Bridge that
      // revision only when there is a previous edit to reach.
      (current.revision > 1 &&
        (await q
          .selectFrom('officeAssignmentLog')
          .select('id')
          .where('ownerId', '=', actor.id)
          .where('target', '=', editTarget(ctx, id, current.revision))
          .executeTakeFirst()))
    ) {
      const before = profile.parse({ ...current, logo: undefined });
      const priorState = digest(profile.parse(current));
      const after = digest(profile.parse(saved));
      const imageChanged = current.logo?.id !== saved.logo?.id;
      // The digest links the complete states. A separate witness checks the
      // image-free projection even after the original bytes have been erased.
      const projection = digest(before, priorState, after, imageChanged);
      await q
        .insertInto('officeAssignmentLog')
        .values({
          id: randomUUID(),
          ownerId: actor.id,
          at: new Date().toISOString(),
          target: digest('profile-edit-v1', actor.id, id, revision),
          effect: JSON.stringify({
            action: 'profileEdit',
            transfer,
            before,
            priorState,
            projection,
            imageChanged,
            accountState: digest(
              current.accounts.map((id) => boxes.get(id)?.key),
            ),
            hidden: current.logo?.hidden,
            after,
          }),
        })
        .execute();
    }
    const update = await q
      .updateTable('officeProfileData')
      .set({
        revision,
        model: JSON.stringify({
          ...model,
          info: { ...model.info, name: p.name },
        }),
      })
      .where('ownerId', '=', actor.id)
      .where('profileId', '=', id)
      .where('revision', '=', p.revision)
      .execute();
    if (!Number(update.updatedCount)) conflict();
    await q
      .updateTable('officeProfileBindings')
      .set(binding)
      .where('id', '=', id)
      .where('ownerId', '=', actor.id)
      .execute();
  } else {
    const model = profileModel.parse({
      info: {
        name: p.name,
        kind: p.personalOnly ? 1 : 3,
        private: !!p.personalOnly,
      },
      tables: initialTables ?? [],
      receipts: [],
    });
    if (previewOnly) return { id: p.id, revision, preview: p };
    if (model.tables.length)
      await guardCapacity(q, actor.id, id, model, { binding: p });
    await q
      .insertInto('officeProfileData')
      .values({ ...where, revision, model: JSON.stringify(model) })
      .execute();
    await q
      .insertInto('officeProfileBindings')
      .values({ ...binding, id, ownerId: actor.id, scope: p.scope })
      .execute();
  }
  return { id, revision };
}

const changeEntry = z.strictObject({
  action: z.literal('profileEdit'),
  before: profile,
  projection: z.string().optional(),
  imageChanged: z.boolean().optional(),
  priorState: z.string().optional(),
  accountState: z.string().optional(),
  transfer: z
    .strictObject({
      previousLink: storedOrigin,
      expectedLink: storedOrigin.optional(),
      priorLinkState: z.string().optional(),
      sourceRevision: z.int().positive(),
    })
    .optional(),
  after: z.string(),
  hidden: z.boolean().optional(),
});

function editTarget(ctx: Context, id: string, revision: number) {
  return digest('profile-edit-v1', ctx.actor.id, id, revision);
}

// The catalogue advertises only the existence of an exact successor. Historical
// names, source IDs and log contents stay server-side until the preview passes.
export async function recoveryOptions(ctx: Context, scope: Scope) {
  const hints: NonNullable<Catalog['recovery']> = {};
  const profiles = scope.result.profiles;
  const available = new Map(profiles.map((item) => [item.id, item]));
  let inUse: Set<string> | undefined;
  for (let offset = 0; offset < profiles.length; offset += 200) {
    const group = profiles.slice(offset, offset + 200);
    const targets = group
      .filter((p) => p.revision > 1)
      .map((p) => editTarget(ctx, p.id, p.revision));
    const entries = targets.length
      ? await ctx.q
          .selectFrom('officeAssignmentLog')
          .select('target')
          .where('ownerId', '=', ctx.actor.id)
          .where('target', 'in', targets)
          .execute()
      : [];
    const copies = group
      .filter((p) => !p.draft && !p.personalOnly)
      .map((p) => p.id);
    const starts = copies.length
      ? await ctx.q
          .selectFrom('officeProfileBindings')
          .select(['id', 'origin'])
          .where('ownerId', '=', ctx.actor.id)
          .where('id', 'in', copies)
          .where('origin', 'is not', null)
          .execute()
      : [];
    if (starts.length) {
      inUse ??= new Set(
        (await published(ctx.q, ctx.actor.id)).flatMap((row) => {
          const flow = boundFlow.safeParse(jsonValue(row.definition));
          return flow.success ? [flow.data.profileId] : [];
        }),
      );
      const assigned = await ctx.q
        .selectFrom('officeMessageTargets')
        .select('profileId')
        .distinct()
        .where('profileId', 'in', copies)
        .execute();
      for (const row of assigned) inUse.add(toText(row.profileId));
    }
    const counts = new Map<string, number>();
    for (const entry of entries)
      counts.set(
        toText(entry.target),
        (counts.get(toText(entry.target)) ?? 0) + 1,
      );
    for (const p of group) {
      const copy = starts.some((row) => {
        if (row.id !== p.id) return false;
        const origin = originRef.safeParse(jsonValue(row.origin));
        if (!origin.success) return false;
        const source = available.get(origin.data.sourceId);
        return (
          !!source &&
          !source.personalOnly &&
          source.id !== p.id &&
          source.scope === p.scope &&
          source.revision === origin.data.sourceRevision
        );
      });
      const previous = counts.get(editTarget(ctx, p.id, p.revision)) === 1;
      if (copy || previous)
        hints[p.id] = {
          revision: p.revision,
          copy,
          ...(copy && p.revision > 1 ? { previous } : {}),
          ...(copy && inUse?.has(p.id) ? { inUse: true } : {}),
        };
    }
  }
  return hints;
}

// Withdraw the current copy, including all later edits, without
// deleting the copy, the source, business rows, or references in other modules.
async function previewCopyPause(
  ctx: Context,
  scope: Scope,
  current: z.infer<typeof profile>,
) {
  if (current.draft || current.personalOnly) conflict();
  const binding = await ctx.q
    .selectFrom('officeProfileBindings')
    .select('origin')
    .where('ownerId', '=', ctx.actor.id)
    .where('id', '=', current.id)
    .where('revision', '=', current.revision)
    .executeTakeFirst();
  const origin = originRef.safeParse(jsonValue(binding?.origin));
  if (!origin.success) conflict();
  const source = scope.result.profiles.find(
    (p) => p.id === origin.data.sourceId,
  );
  if (
    !source ||
    source.personalOnly ||
    source.id === current.id ||
    source.scope !== current.scope
  )
    deny();
  if (source.revision !== origin.data.sourceRevision) conflict();
  return { ...current, draft: true };
}

// Only a continuous chain of verified successor states can be traversed.
// Native schema revisions require their own recovery. For a replaced image
// only a separately witnessed configuration may cross the image boundary.
export async function previousProfile(
  ctx: Context,
  scope: Scope,
  id: string,
  revision: number,
  version = revision - 1,
  isolate = false,
  traceLinks = false,
) {
  if (traceLinks && (isolate || !version)) conflict();
  const current = scope.result.profiles.find((p) => p.id === id);
  if (!current) deny();
  if (current.revision !== revision || version < 0 || version >= revision)
    conflict();
  if (isolate && (!version || version >= revision - 1)) conflict();
  const visit = isolate ? isolatedEdit() : undefined;
  let single: ReturnType<ReturnType<typeof isolatedEdit>>;
  const transitions: {
    version: number;
    subscribed: boolean;
    revision: number;
  }[] = [];
  const lineage: string[] = [];
  let crossed = false;
  let originalLink: string | undefined;
  let prior = current;
  let preserveLogo = false;
  let expectedAfter: string | undefined;
  let transfer: z.infer<typeof changeEntry>['transfer'];
  let older = false;
  if (version === 0) prior = await previewCopyPause(ctx, scope, current);
  else {
    while (prior.revision > version) {
      const targets = Array.from(
        { length: Math.min(16, prior.revision - version) },
        (_, index) => editTarget(ctx, id, prior.revision - index),
      );
      const rows = await ctx.q
        .selectFrom('officeAssignmentLog')
        .select(['target', 'effect'])
        .where('ownerId', '=', ctx.actor.id)
        .where('target', 'in', targets)
        .execute();
      for (const target of targets) {
        const matches = rows.filter((row) => row.target === target);
        if (matches.length !== 1) conflict();
        const parsed = changeEntry.safeParse(jsonValue(matches[0].effect));
        if (!parsed.success) conflict();
        const { before, after, hidden, priorState } = parsed.data;
        if (
          before.id !== id ||
          before.scope !== current.scope ||
          before.logo ||
          before.revision !== prior.revision - 1 ||
          before.personalOnly !== current.personalOnly ||
          (preserveLogo
            ? after !== expectedAfter
            : after !== digest(profile.parse(prior)))
        )
          conflict();
        if (
          before.revision === version &&
          parsed.data.accountState &&
          digest(before.accounts.map((id) => scope.boxes.get(id)?.key)) !==
            parsed.data.accountState
        )
          deny();
        if (parsed.data.transfer) {
          // Crossing a link requires an explicit full-history review. Legacy
          // entries without both link witnesses can only undo a single step.
          const entry = parsed.data.transfer;
          if (before.revision !== version) crossed = true;
          if (
            crossed &&
            (!traceLinks ||
              !entry.expectedLink ||
              !entry.priorLinkState ||
              !priorState ||
              !parsed.data.accountState)
          )
            conflict();
          let active = transfer?.previousLink;
          if (!active) {
            const stored = await ctx.q
              .selectFrom('officeProfileBindings')
              .select('origin')
              .where('id', '=', id)
              .where('ownerId', '=', ctx.actor.id)
              .where('revision', '=', revision)
              .executeTakeFirst();
            active = storedOrigin.safeParse(jsonValue(stored?.origin)).data;
            originalLink = digest(active);
          }
          transfer = entry;
          if (
            transfer.priorLinkState &&
            transfer.priorLinkState !== digest(transfer.previousLink)
          )
            conflict();
          const source = scope.result.profiles.find(
            (p) => p.id === transfer?.previousLink.sourceId,
          );
          if (
            !source ||
            source.draft ||
            source.personalOnly ||
            source.scope !== current.scope ||
            !active ||
            active.sourceId !== source.id
          )
            deny();
          if (
            source.revision !== transfer.sourceRevision ||
            (transfer.expectedLink
              ? digest(active) !== digest(transfer.expectedLink)
              : !('labelMap' in active) ||
                active.sourceRevision !== source.revision)
          )
            conflict();
          transitions.push({
            version: before.revision,
            subscribed: 'labelMap' in transfer.previousLink,
            revision: transfer.previousLink.sourceRevision,
          });
          lineage.push(
            digest(
              before.revision,
              active,
              transfer.previousLink,
              source.revision,
            ),
          );
        }
        if (parsed.data.imageChanged) preserveLogo = true;
        if (
          preserveLogo &&
          (!priorState ||
            parsed.data.projection !==
              digest(before, priorState, after, parsed.data.imageChanged))
        )
          conflict();
        expectedAfter = priorState;
        const successor = prior;
        prior = {
          ...before,
          logo: preserveLogo
            ? current.logo
            : current.logo
              ? { ...current.logo, hidden }
              : undefined,
        };
        if (
          !preserveLogo &&
          priorState &&
          priorState !== digest(profile.parse(prior))
        )
          conflict();
        if (visit) {
          if (!priorState || !parsed.data.accountState) conflict();
          single = visit(
            prior,
            successor,
            prior.revision === version ? current : undefined,
          );
        }
      }
    }
    if (
      version > 1 &&
      (!transfer || (transfer.priorLinkState && transfer.expectedLink))
    ) {
      const next = await ctx.q
        .selectFrom('officeAssignmentLog')
        .select('id')
        .where('ownerId', '=', ctx.actor.id)
        .where('target', '=', editTarget(ctx, id, version))
        .limit(2)
        .execute();
      older = next.length === 1;
    }
  }
  const retained = new Set(prior.labels.map((label) => label.id));
  const additions = current.labels.filter((label) => !retained.has(label.id));
  if (isolate && !single) conflict();
  const restored = single?.profile ?? {
    ...prior,
    revision,
    labels: [
      ...prior.labels,
      ...additions.map((label) => ({ ...label, active: false })),
    ],
  };
  if (preserveLogo) restored.logo = current.logo;
  const unchanged =
    (!transfer || originalLink === digest(transfer.previousLink)) &&
    digest(profile.parse(restored)) === digest(profile.parse(current));
  const result = await saveProfile(
    ctx,
    scope,
    { action: 'save', profile: restored },
    true,
  );
  if (!result.preview) conflict();
  return {
    profile: result.preview,
    preserveLogo,
    unchanged,
    previousLink: transfer?.previousLink,
    linkReview: crossed
      ? digest(ctx.actor.id, id, revision, version, lineage)
      : undefined,
    transitions: crossed ? transitions : undefined,
    sourceRevision: transfer?.sourceRevision,
    version,
    older,
    retained: single?.retained ?? additions.length,
  };
}

export async function restoreTemplate(
  ctx: Context,
  scope: Scope,
  input: z.infer<typeof profile>,
  version?: number,
  template = true,
  isolate = false,
  linkReview?: string,
  preserveLogo = false,
) {
  const prior = await previousProfile(
    ctx,
    scope,
    input.id,
    input.revision,
    version,
    isolate,
    !!linkReview,
  );
  if (
    prior.unchanged ||
    prior.preserveLogo !== preserveLogo ||
    prior.linkReview !== linkReview ||
    !!prior.previousLink !== template ||
    digest(profile.parse(input)) !== digest(profile.parse(prior.profile))
  )
    conflict();
  if (!prior.previousLink)
    return saveProfile(ctx, scope, { action: 'save', profile: prior.profile });
  if (!prior.sourceRevision) conflict();
  // Save the configuration and its source link together. A subsequent reversal
  // must still verify the live source even when the restored link points back.
  return saveProfile(
    ctx,
    scope,
    { action: 'save', profile: prior.profile },
    false,
    undefined,
    undefined,
    { link: prior.previousLink, sourceRevision: prior.sourceRevision },
  );
}
