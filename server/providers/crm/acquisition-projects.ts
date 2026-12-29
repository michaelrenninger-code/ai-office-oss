import { followLinks } from './acquisition-follow-links.js';
import {
  legacyAcquisitionScope,
  protectsMandate,
} from './acquisition-boundary.js';
import {
  processSchema,
  logoSchema,
  validateProcess,
  copyProcess,
} from './acquisition-process.js';
import { readProfile } from './office-profile.js';
import { allowedBusinessTables } from './office-business-records.js';
import { visibleRows } from './office-native-records.js';
import { bindGrants } from './grant-snapshot.js';
import { randomUUID, createHash, createHmac, randomBytes } from 'node:crypto';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { capability, type Actor } from './authorization.js';
import { mandateAccess } from './acquisition-access.js';
import { profile } from './c-profile.js';
import { CrmError, toText } from './schema.js';
import { jsonValue } from './values.js';
import type { CrmService } from './service.js';
import { acquisitionView, acquisitionTimeline } from './acquisition.js';
import { projectOptions } from './office-chat-project.js';

const keys = [
  'companies',
  'plants',
  'contacts',
  'lists',
  'excludeCompanies',
  'excludeContacts',
  'sources',
  'events',
  'opportunities',
  'tasks',
  'classifications',
  'responsibilities',
  'roles',
  'rules',
  'reports',
  'chats',
  'campaigns',
] as const;
const ids = z
  .array(z.string().min(1).max(256))
  .max(5000)
  .refine((a) => a.length === new Set(a).size);
const text = z.string().trim().max(200);
const definition = z.strictObject({
  logo: logoSchema.optional(),
  process: processSchema.optional(),
  name: text.min(1).max(140),
  description: z.string().trim().max(3000),
  goal: z.string().trim().max(1600),
  filter: z.strictObject({ industry: text, country: text, search: text }),
  ...(Object.fromEntries(keys.map((k) => [k, ids.default([])])) as Record<
    (typeof keys)[number],
    ReturnType<typeof ids.default>
  >),
});
type Definition = z.infer<typeof definition>;
const state = z.enum(['active', 'archived', 'draft']);
const version = z.object({
  revision: z.int(),
  status: state,
  definition,
  at: z.string(),
  via: z.string(),
});
export const projectQuery = z
  .strictObject({
    profileId: text.min(1).optional(),
    picker: z.literal('1').optional(),
    projectId: text.min(1).optional(),
  })
  .refine((value) => !value.projectId || value.picker === '1');
export const projectCommand = z.strictObject({
  profileId: text.min(1),
  projectId: z.uuid().optional(),
  revision: z.int().nonnegative(),
  definition,
  via: z.enum(['editor', 'developer']),
  action: z.enum([
    'draft',
    'activate',
    'archive',
    'restore',
    'copy',
    'rollback',
  ]),
  targetRevision: z.int().positive().optional(),
  confirmation: z.string().length(64).optional(),
});
function denied(): never {
  throw new CrmError('forbidden', 403);
}
function conflict(): never {
  throw new CrmError('conflict', 409);
}
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const normalize = (s: string) => s.normalize('NFKC').trim().toLowerCase();
const proofKey = randomBytes(32);
type Profile = {
  id: string;
  name: string;
  mandate: string;
  mandateId: string;
  companies: string[];
  contacts: string[];
  tasks: string[];
  mailAccounts: string[];
  revision: number;
};
async function directory(q: QueryAdapter, a: Actor) {
  if (
    a.origin ||
    a.via ||
    a.scope.identity.keyScope ||
    !(await a.scope.can({
      resource: { type: 'page', id: 'home' },
      action: 'access',
    }))
  )
    denied();
  const access = await mandateAccess(q, a);
  const profiles: Profile[] = [];
  const bindings = await q
    .selectFrom('officeProfileBindings')
    .selectAll()
    .where('ownerId', '=', a.id)
    .execute();
  for (const b of bindings) {
    const p = profile.safeParse(jsonValue(b.config)).data;
    const m = access.read.find((x) => x.id === b.scope);
    if (
      !p ||
      p.id !== b.id ||
      p.scope !== b.scope ||
      p.draft ||
      (!p.personalOnly && !m)
    )
      continue;
    profiles.push({
      id: p.id,
      name: p.name,
      revision: Number(b.revision),
      mandate: p.personalOnly ? '' : toText(m?.slug),
      mandateId: p.personalOnly ? '' : p.scope,
      companies: p.companies,
      contacts: p.contacts,
      tasks: p.tasks ?? [],
      mailAccounts: p.accounts,
    });
  }
  const local = await q
    .selectFrom('officeProfileData')
    .select(['profileId', 'model', 'revision'])
    .where('ownerId', '=', a.id)
    .execute();
  for (const p of local) {
    const id = toText(p.profileId);
    if (bindings.some((b) => b.id === id)) continue;
    const info = z
      .object({ info: z.object({ name: text.min(1), private: z.boolean() }) })
      .safeParse(jsonValue(p.model)).data?.info;
    if (info && id)
      profiles.push({
        id,
        name: info.name,
        mandate: '',
        mandateId: '',
        companies: [],
        contacts: [],
        tasks: [],
        mailAccounts: [],
        revision: Number(p.revision),
      });
  }
  const canManage = await capability(a, 'manage', 'settings');
  const roles = access.assignments.map((x) => toText(x.permissionSetKey));
  const rows = await q
    .selectFrom('officeAcqProjects')
    .selectAll()
    .where('ownerId', '=', a.id)
    .execute();
  const projects = rows.flatMap((r) => {
    const p = profiles.find(
      (x) => x.id === r.profileId && x.mandateId === r.mandateId,
    );
    const d = definition.safeParse(jsonValue(r.definition)).data;
    if (!p || !d || (d.roles.length && !d.roles.some((x) => roles.includes(x))))
      return [];
    return [
      {
        id: toText(r.id),
        profileId: p.id,
        name: d.name,
        mandate: p.mandate,
        mandateId: p.mandateId,
        revision: Number(r.revision),
        status: state.parse(r.status),
        definition: d,
        history: version.array().parse(jsonValue(r.history)),
      },
    ];
  });
  return { projects, profiles, canManage, canDevelop: canManage, roles, rows };
}
export async function activeProjects(
  q: QueryAdapter,
  a: Actor,
  profileId?: string,
) {
  return (await directory(q, a)).projects.filter(
    (x) => x.status === 'active' && (!profileId || x.profileId === profileId),
  );
}
type Choice = { id: string; name: string };
const choices = (items: string[]) => items.map((id) => ({ id, name: id }));
async function catalog(
  s: CrmService,
  a: Actor,
  p: Profile,
  roles: string[],
  q = s.database.query(),
  full = true,
) {
  const raw = p.mandateId
    ? await acquisitionView(s, a, p.mandate, undefined, q)
    : undefined;
  // A stale project selection must not pull a former employer or its
  // evidence back into the project after the profile grant changes.
  const grant = new Set(p.contacts);
  const memberships =
    raw && grant.size
      ? await q
          .selectFrom('officeAcqPeople')
          .select(['companyId', 'contactId'])
          .where('mandateId', '=', p.mandateId)
          .execute()
      : [];
  const contactLinks = new Set(
    memberships
      .filter((f) => grant.has(toText(f.contactId)))
      .map((f) => JSON.stringify([f.companyId, f.contactId])),
  );
  const rows = (raw?.rows ?? [])
    .filter((x) => p.companies.includes(x.id))
    .map((row) => ({
      ...row,
      contacts: row.contacts.filter((c) =>
        contactLinks.has(JSON.stringify([row.id, c.id])),
      ),
    }));
  const firms = rows.map(({ id, name }) => ({ id, name }));
  const people = rows.flatMap((r) =>
    r.contacts.map(({ id, name }) => ({ id, name })),
  );
  const employers = new Map(
    rows.flatMap((r) => r.contacts.map((c) => [c.id, r.id] as const)),
  );
  const permitted = (id: string) => firms.some((f) => f.id === id);
  const events = raw
    ? (
        await acquisitionTimeline(
          s,
          a,
          p.mandate,
          undefined,
          undefined,
          true,
          q,
          p.mailAccounts,
        )
      ).filter(
        (e) =>
          e.companyId &&
          permitted(e.companyId) &&
          e.people.every(
            (c) =>
              (!c.contactId ||
                employers.get(c.contactId) === (c.companyId || e.companyId)) &&
              (!c.companyId || permitted(c.companyId)),
          ),
      )
    : [];
  const facts = raw
    ? await q
        .selectFrom('officeAcqFacts')
        .select(['sourceId', 'companyId', 'contactId'])
        .where('mandateId', '=', p.mandateId)
        .execute()
    : [];
  const allowed = new Set(
    facts
      .filter(
        (f) =>
          permitted(toText(f.companyId)) &&
          (!f.contactId || employers.get(toText(f.contactId)) === f.companyId),
      )
      .map((f) => f.sourceId),
  );
  const sources = raw
    ? (
        await q
          .selectFrom('officeAcqSources')
          .selectAll()
          .where('mandateId', '=', p.mandateId)
          .execute()
      )
        .filter((x) => allowed.has(x.id))
        .map((x) => ({
          id: toText(x.id),
          name: [x.source, x.locator].join(' · '),
        }))
    : [];
  // Company-linked records can be designated as sites by the operator.
  // Never infer site identity from a company name, address or free text.
  const siteMembers = new Map<string, string>();
  const listMembers = new Map<string, Set<string>>();
  const lists: Choice[] = [],
    plants: Choice[] = [];
  if (p.mandateId && firms.length) {
    const records = await q
      .selectFrom('officeBusinessRecords')
      .select([
        'id',
        'name',
        'tableId',
        'nativeEntity',
        'nativeId',
        'nativeCompanyId',
        'nativeOpportunityId',
      ])
      .where('ownerId', '=', a.id)
      .where('profileId', '=', p.id)
      .where('scopeId', '=', p.mandateId)
      .where('nativeEntity', '=', 'companies')
      .orderBy('id')
      .execute();
    if (
      records.length &&
      (await capability(a, 'manage', 'settings')) &&
      (await a.scope.can({
        resource: { type: 'page', id: 'crm-reports' },
        action: 'access',
      }))
    ) {
      const tables = allowedBusinessTables(
        await readProfile({ query: () => q }, a, p.id),
      );
      const permittedTables = new Map(tables.map((t) => [t.id, t.name]));
      const links = await visibleRows(
        q,
        a,
        { mandate: p.mandateId, profileId: p.id },
        records.filter(
          (r) =>
            permittedTables.has(toText(r.tableId)) &&
            permitted(toText(r.nativeCompanyId)),
        ),
      );
      const grouped = new Map<string, Set<string>>();
      for (const { row, original } of links) {
        if (!original || !permitted(original.companyId)) continue;
        const id = toText(row.id),
          table = toText(row.tableId);
        siteMembers.set(id, original.companyId);
        plants.push({
          id,
          name: [permittedTables.get(table), row.name, original.name].join(
            ' · ',
          ),
        });
        const members = grouped.get(table) ?? new Set<string>();
        members.add(original.companyId);
        grouped.set(table, members);
      }
      for (const [table, members] of grouped) {
        // A changed list requires renewed review. It cannot silently grant access.
        const id = digest(JSON.stringify([table, [...members].sort()]));
        lists.push({
          id,
          name: permittedTables.get(table) + ' · ' + members.size,
        });
        listMembers.set(id, members);
      }
    }
  }
  // Linked outcomes stay bound to the project. Exclude them even if a
  // profile later includes the same task or a shared company.
  const generated = new Set<string>();
  const candidates = [
    ...p.tasks,
    ...(raw?.opportunities ?? []).map((o) => o.id),
  ];
  for (let offset = 0; offset < candidates.length; offset += 250) {
    const hits = await q
      .selectFrom('officeAcqFollow')
      .select('entityId')
      .where('entityId', 'in', candidates.slice(offset, offset + 250))
      .execute();
    for (const row of hits) generated.add(toText(row.entityId));
  }
  const tasks: {
    id: string;
    name: string;
    companyId: string;
    calendarDay?: string;
  }[] = [];
  if (p.mandateId && p.tasks.length) {
    try {
      const { timeZone } = await s.settings(q);
      const day = new Intl.DateTimeFormat('sv-SE', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      for (let offset = 0; offset < p.tasks.length; offset += 100) {
        const result = await s.list(
          a,
          'tasks',
          {
            page: 1,
            pageSize: 100,
            sort: '-createdAt',
            ids: p.tasks.slice(offset, offset + 100).join(','),
          },
          q,
        );
        for (const row of result.data) {
          if (
            !generated.has(row.id) &&
            p.tasks.includes(row.id) &&
            row.ownerId === a.id &&
            Object.hasOwn(row, 'leadId') &&
            !row.leadId &&
            Object.hasOwn(row, 'opportunityId') &&
            !row.opportunityId &&
            row.name &&
            permitted(toText(row.companyId))
          ) {
            const date = new Date(toText(row.dueAt));
            tasks.push({
              id: row.id,
              name: row.name,
              companyId: toText(row.companyId),
              ...(Number.isFinite(date.valueOf())
                ? { calendarDay: day.format(date) }
                : {}),
            });
          }
        }
      }
    } catch (error) {
      if (!(error instanceof CrmError && error.status === 403)) throw error;
    }
  }
  const links =
    full && p.mandateId
      ? await projectOptions(q, a, p.id)
      : { campaigns: [], chats: [] };
  const options: Record<(typeof keys)[number], Choice[]> = {
    companies: firms,
    tasks: tasks.map(({ id, name }) => ({ id, name })),
    plants,
    contacts: people,
    lists,
    excludeCompanies: firms,
    excludeContacts: people,
    sources,
    events: events.map((x) => ({
      id: x.id,
      name: [x.at, x.kind, x.companyName].filter(Boolean).join(' · '),
    })),
    opportunities: (raw?.opportunities ?? [])
      .filter((x) => !generated.has(x.id) && permitted(x.companyId))
      .map(({ id, name }) => ({ id, name })),
    classifications: [
      { id: 'company', name: 'Unternehmen' },
      { id: 'contact', name: 'Kontakt' },
      { id: 'evidence', name: 'Belege' },
    ],
    responsibilities: [{ id: a.id, name: p.name }],
    roles: choices(roles),
    rules: [
      { id: 'buyers', name: 'Nur Einkauf' },
      { id: 'current', name: 'Nur aktuelle Kontakte' },
    ],
    reports: choices([
      'Rückmeldungen',
      'Versandverlauf',
      'Branchen',
      'Zustellung',
      'Aufgaben',
      'Anfragen & Angebote',
    ]),
    ...links,
  };
  return { rows, events, options, tasks, siteMembers, listMembers };
}
type Catalog = Awaited<ReturnType<typeof catalog>>;
function membership(d: Definition, c: Catalog) {
  const conflicts: string[] = [];
  const picked = c.rows.filter((r) => {
    const f = d.filter;
    const dynamic =
      !!(f.industry || f.country || f.search) &&
      (!f.industry || normalize(r.industry) === normalize(f.industry)) &&
      (!f.country || normalize(r.country ?? '') === normalize(f.country)) &&
      normalize(r.name).includes(normalize(f.search));
    const reasons = [
      d.companies.includes(r.id),
      dynamic,
      d.lists.some((id) => c.listMembers.get(id)?.has(r.id)),
      d.plants.some((id) => c.siteMembers.get(id) === r.id),
      r.contacts.some(
        (x) => d.contacts.includes(x.id) && !d.excludeContacts.includes(x.id),
      ),
    ].filter(Boolean).length;
    if (reasons > 1) conflicts.push(r.name + ' · Mehrere Auswahlregeln');
    if (reasons && d.excludeCompanies.includes(r.id))
      conflicts.push(r.name + ' · Ausschluss');
    return reasons > 0 && !d.excludeCompanies.includes(r.id);
  });
  const companies = picked.map((x) => x.id);
  const contacts = picked.flatMap((r) =>
    r.contacts
      .filter(
        (x) =>
          c.options.contacts.some((y) => y.id === x.id) &&
          d.contacts.includes(x.id) &&
          !d.excludeContacts.includes(x.id) &&
          (!d.rules.includes('current') || x.current) &&
          (!d.rules.includes('buyers') || x.purchasing),
      )
      .map((x) => x.id),
  );
  const events = c.events
    .filter(
      (e) =>
        d.events.includes(e.id) &&
        e.companyId &&
        companies.includes(e.companyId) &&
        e.people.every(
          (x) =>
            (!x.companyId || companies.includes(x.companyId)) &&
            (!x.contactId || contacts.includes(x.contactId)),
        ),
    )
    .map((e) => e.id);
  const sources = c.options.sources
    .filter((x) => d.sources.includes(x.id))
    .map((x) => x.id);
  return {
    companies,
    contacts,
    events,
    sources,
    conflicts,
    projectTasks: c.tasks.filter(
      (x) => d.tasks.includes(x.id) && companies.includes(x.companyId),
    ),
    hits: picked.map((r) => r.name),
  };
}
export async function projectMembers(
  s: CrmService,
  a: Actor,
  id: string,
  q = s.database.query(),
) {
  const d = await directory(q, a);
  const project =
    d.projects.find((x) => x.id === id && x.status === 'active') ?? denied();
  const p = d.profiles.find((x) => x.id === project.profileId) ?? denied();
  const current = await catalog(s, a, p, d.roles, q, false);
  const scope = membership(project.definition, current);
  const eventIds = new Set(scope.events);
  return {
    ...scope,
    timeline: current.events.filter(({ id }) => eventIds.has(id)),
  };
}
function authorizedDefinition(value: Definition, options: Catalog['options']) {
  const result = { ...value };
  for (const k of keys) {
    const allowed = new Set(options[k].map((x) => x.id));
    result[k] = value[k].filter((id) => allowed.has(id));
  }
  return result;
}
// A retired, unreadable or ambiguous configuration must not silently open
// the wider profile inventory. Keep the saved records intact for review.
function profileWorkspace(
  d: Awaited<ReturnType<typeof directory>>,
  id: string,
) {
  const active = d.rows.filter(
    (x) => x.profileId === id && x.status === 'active',
  );
  const current =
    active.length === 1
      ? d.projects.find((x) => x.id === active[0].id && x.profileId === id)
      : undefined;
  const blocked =
    !current &&
    d.rows.some(
      (x) =>
        x.profileId === id &&
        protectsMandate({ status: x.status, history: x.history }),
    );
  return { current, blocked };
}

export async function listProjects(
  s: CrmService,
  a: Actor,
  query: z.infer<typeof projectQuery>,
) {
  const d = await directory(s.database.query(), a);
  const { picker, projectId, profileId } = query;
  const requested = projectId
    ? d.projects.find(
        (x) => x.id === projectId && (d.canManage || x.status === 'active'),
      )
    : undefined;
  const id = profileId ?? requested?.profileId;
  const p = id ? d.profiles.find((x) => x.id === id) : undefined;
  if (!picker && id && !p) denied();
  const compatible =
    !projectId || (!!requested && requested.profileId === p?.id);
  const options =
    !picker && p && d.canManage
      ? (await catalog(s, a, p, d.roles)).options
      : undefined;
  const review = d.profiles.some(
    (x) => !!x.mandate && profileWorkspace(d, x.id).blocked,
  );
  const selected = p && profileWorkspace(d, p.id).current;
  const legacy =
    picker &&
    !d.rows.length &&
    d.profiles.length === 1 &&
    (await legacyAcquisitionScope(s.database.query(), a.id)) === 'single';
  return {
    ...(picker
      ? {
          profileRequired:
            d.profiles.length > 0 ||
            d.rows.length > 0 ||
            (await legacyAcquisitionScope(s.database.query(), a.id)) !==
              'empty',
          needsReview: review,
        }
      : {}),
    profiles: d.profiles.flatMap(({ id, name, mandate }) => {
      const current = profileWorkspace(d, id).current;
      if (picker && (!mandate || (!current && !legacy))) return [];
      return [
        {
          id,
          name,
          mandate,
          ...(legacy && { profileOnly: true }),
          ...(picker && current?.definition.logo
            ? { logo: current.definition.logo }
            : {}),
        },
      ];
    }),
    canManage: d.canManage,
    canDevelop: d.canDevelop,
    options,
    projects: d.projects
      .filter(
        (x) =>
          (!picker || (selected?.id === x.id && compatible)) &&
          (!p || x.profileId === p.id) &&
          (d.canManage || x.status === 'active'),
      )
      .map(
        ({
          id,
          profileId,
          name,
          mandate,
          revision,
          status,
          definition,
          history,
        }) => ({
          id,
          profileId,
          name,
          mandate,
          revision,
          status,
          ...(definition.logo ? { logo: definition.logo } : {}),
          protectsMandate: protectsMandate({ status, history }),
          chatName: definition.process?.steps.find(
            (step) => step.active && step.kind === 'chat',
          )?.name,
          ...(options
            ? {
                definition: authorizedDefinition(definition, options),
                history: history.map((x) => ({
                  ...x,
                  definition: authorizedDefinition(x.definition, options),
                })),
              }
            : {}),
        }),
      ),
  };
}
export async function editProject(
  s: CrmService,
  a: Actor,
  input: z.infer<typeof projectCommand>,
  key?: string,
  onReplay?: () => void,
) {
  const { confirmation, ...cmd } = input;
  const q = s.database.query();
  const verify = await bindGrants(q, a.id);
  const d = await directory(q, a);
  if (!d.canManage || (cmd.via === 'developer' && !d.canDevelop)) denied();
  const p = d.profiles.find((x) => x.id === cmd.profileId) ?? denied();
  const c = await catalog(s, a, p, d.roles, q);
  function review() {
    const old = cmd.projectId
      ? (d.projects.find(
          (x) => x.id === cmd.projectId && x.profileId === p.id,
        ) ?? denied())
      : undefined;
    const copy = cmd.action === 'copy';
    if (
      (old?.revision ?? 0) !== cmd.revision ||
      (!old && !['draft', 'activate'].includes(cmd.action))
    )
      conflict();
    if (
      (old?.status === 'archived' &&
        !['restore', 'copy'].includes(cmd.action)) ||
      (cmd.action === 'restore' && old?.status !== 'archived')
    )
      conflict();
    const past =
      cmd.action === 'rollback'
        ? (old?.history.find((x) => x.revision === cmd.targetRevision) ??
          conflict())
        : undefined;
    const restoring = cmd.action === 'restore';
    const archive = cmd.action === 'archive';
    const next =
      copy && old
        ? definition.parse({
            name: cmd.definition.name,
            description: old.definition.description,
            goal: old.definition.goal,
            filter: { industry: '', country: '', search: '' },
            process: copyProcess(old.definition.process),
            rules: old.definition.rules,
            reports: old.definition.reports,
          })
        : (past?.definition ??
          ((archive || restoring) && old ? old.definition : cmd.definition));
    const status = archive
      ? 'archived'
      : restoring || copy
        ? 'draft'
        : (past?.status ?? (cmd.action === 'activate' ? 'active' : 'draft'));
    if (status === 'active') validateProcess(next.process, next.chats);
    const nameKey = digest(normalize(next.name));
    if (
      d.rows.some(
        (r) =>
          r.profileId === p.id &&
          r.nameKey === nameKey &&
          (copy || old?.id !== r.id),
      )
    )
      conflict();

    if (!archive)
      for (const key of keys) {
        const allowed = new Set(c.options[key].map((x) => x.id));
        if (next[key].some((id) => !allowed.has(id))) denied();
      }
    const before = old && !copy ? membership(old.definition, c) : undefined;
    const after = membership(next, c);
    const claimed =
      !archive &&
      next.campaigns.length > 0 &&
      d.rows.some((row) => {
        if (!copy && row.id === old?.id) return false;
        const decoded = definition.safeParse(jsonValue(row.definition)).data;
        return (
          !decoded ||
          decoded.campaigns.some((id) => next.campaigns.includes(id))
        );
      });
    if (claimed)
      after.conflicts.push('Kampagne bereits einem Projekt zugeordnet');
    const delta = (x: string[], y: string[]) =>
      c.rows
        .filter((r) => x.includes(r.id) && !y.includes(r.id))
        .map((r) => r.name);
    const hits = archive ? [] : after.companies;
    const preview = {
      definition: authorizedDefinition(next, c.options),
      hits: archive ? [] : after.hits,
      added: delta(hits, before?.companies ?? []),
      removed: delta(before?.companies ?? [], hits),
      conflicts: after.conflicts,
    };
    const token = createHmac('sha256', proofKey)
      .update(JSON.stringify([a.id, p, cmd, status, preview, after]))
      .digest('hex');
    return { preview, token, old, next, status, nameKey, copy, claimed };
  }
  if (!confirmation) {
    const { preview, token } = review();
    return { ...preview, token };
  }
  if (!key) throw new CrmError('invalidInput', 400);
  return s.mutate<{ id: string; revision: number }>(
    { ...a, quiet: true },
    async (_actor, q) => {
      const { token, old, next, status, nameKey, copy, claimed } = review();
      if (claimed) conflict();
      if (next.campaigns.length && !copy && status !== 'archived') {
        const all = await q
          .selectFrom('officeAcqProjects')
          .select(['id', 'definition'])
          .where('ownerId', '=', a.id)
          .execute();
        for (const row of all) {
          if (row.id === old?.id) continue;
          const parsed = definition.safeParse(jsonValue(row.definition)).data;
          if (
            !parsed ||
            parsed.campaigns.some((id) => next.campaigns.includes(id))
          )
            conflict();
        }
      }
      if (confirmation !== token) conflict();
      await verify(q);
      const bound = await q
        .selectFrom('officeProfileBindings')
        .select(['scope', 'revision', 'config'])
        .where('id', '=', p.id)
        .where('ownerId', '=', a.id)
        .executeTakeFirst();
      if (bound) {
        const parsed = profile.safeParse(jsonValue(bound.config)).data;
        if (
          !parsed ||
          parsed.draft ||
          Number(bound.revision) !== p.revision ||
          (parsed.personalOnly ? '' : bound.scope) !== p.mandateId
        )
          conflict();
      } else if (
        p.mandateId ||
        !(await q
          .selectFrom('officeProfileData')
          .select('profileId')
          .where('profileId', '=', p.id)
          .where('ownerId', '=', a.id)
          .where('revision', '=', p.revision)
          .executeTakeFirst())
      )
        conflict();
      if (
        old &&
        !(await q
          .selectFrom('officeAcqProjects')
          .select('id')
          .where('id', '=', old.id)
          .where('revision', '=', old.revision)
          .executeTakeFirst())
      )
        conflict();
      const current = copy ? undefined : old;
      const id = current?.id ?? randomUUID(),
        revision = (current?.revision ?? 0) + 1;
      const history = [
        ...(current?.history ?? []),
        {
          revision,
          status,
          definition: next,
          at: new Date().toISOString(),
          via: cmd.via,
        },
      ];
      const fields = {
        nameKey,
        status,
        definition: JSON.stringify(next),
        history: JSON.stringify(history),
        revision,
      };
      if (current) {
        const result = await q
          .updateTable('officeAcqProjects')
          .set(fields)
          .where('id', '=', id)
          .where('ownerId', '=', a.id)
          .where('revision', '=', current.revision)
          .execute();
        if (!result.updatedCount) conflict();
      } else {
        await q
          .insertInto('officeAcqProjects')
          .values({
            ...fields,
            id,
            ownerId: a.id,
            profileId: p.id,
            mandateId: p.mandateId,
          })
          .execute();
      }
      return { id, revision };
    },
    {
      key,
      operation: 'officeAcquisition.project',
      input,
      onReplay,
      authorize: async () => {
        await verify(s.database.query());
      },
      authorizeReplay: async (saved) => {
        const current = d.projects.find(
          (x) => x.id === saved.id && x.profileId === cmd.profileId,
        );
        if (!current || current.revision !== saved.revision) conflict();
      },
    },
  );
}

export async function projectScope(
  s: CrmService,
  a: Actor,
  request: { projectId?: string; profileId?: string; mandate?: string },
) {
  const q = s.database.query();
  if (!request.projectId && !request.profileId) {
    const selection = await legacyAcquisitionScope(q, a.id);
    if (selection === 'blocked') return null;
    if (selection === 'empty') {
      const existing = await q
        .selectFrom('officeAcqProjects')
        .select('id')
        .where('ownerId', '=', a.id)
        .executeTakeFirst();
      if (!existing) return;
    }
  }
  const d = await directory(q, a);
  if (request.profileId && !d.profiles.some((x) => x.id === request.profileId))
    denied();
  if (request.profileId && !request.projectId) {
    const p = d.profiles.find((x) => x.id === request.profileId) ?? denied();
    if (!p.mandateId) return null;
    if (request.mandate !== undefined && request.mandate !== p.mandate)
      denied();
    const { current, blocked } = profileWorkspace(d, p.id);
    if (blocked) denied();
    if (!current) {
      // Preserve a previously authorized single inventory. No implicit
      // fallback after a second profile or any project has been configured.
      if (
        d.rows.length ||
        d.profiles.length !== 1 ||
        (await legacyAcquisitionScope(q, a.id, p.id)) !== 'single'
      )
        return null;
      const inventory = await catalog(s, a, p, d.roles, q, false);
      const subset = definition.parse({
        name: 'Bestand',
        description: '',
        goal: '',
        filter: { industry: '', country: '', search: '' },
        companies: p.companies,
        contacts: p.contacts,
        tasks: p.tasks,
        events: inventory.options.events.map((e) => e.id),
        sources: inventory.options.sources.map((e) => e.id),
      });
      return {
        ...membership(subset, inventory),
        mailAccounts: p.mailAccounts,
        mandate: p.mandate,
        opportunities: [],
        projectReports: [],
      };
    }
    request = { ...request, projectId: current.id };
  }
  if (!request.projectId) return null;
  const project =
    d.projects.find(
      (x) => x.id === request.projectId && x.status === 'active',
    ) ?? denied();
  if (
    (request.profileId && project.profileId !== request.profileId) ||
    (request.mandate !== undefined && request.mandate !== project.mandate)
  )
    denied();
  const currentProfile =
    d.profiles.find((p) => p.id === project.profileId) ?? denied();
  const current = await catalog(s, a, currentProfile, d.roles, q, false);
  const members = membership(project.definition, current);
  const linked = await followLinks(s, a, q, project, members.companies, {
    tasks: members.projectTasks,
    opportunities: [],
  });
  return {
    ...members,
    projectTasks: linked.tasks,
    mailAccounts: currentProfile.mailAccounts,
    mandate: project.mandate,
    opportunities: [
      ...new Set([
        ...authorizedDefinition(project.definition, current.options)
          .opportunities,
        ...linked.opportunities.map((x) => x.id),
      ]),
    ],
    projectReports: project.definition.reports,
    projectId: project.id,
    revision: project.revision,
  };
}

export async function runContext(
  s: CrmService,
  a: Actor,
  id: string,
  profileId: string,
  revision: number,
  q: QueryAdapter,
) {
  const d = await directory(q, a);
  const project =
    d.projects.find(
      (x) => x.id === id && x.profileId === profileId && x.status === 'active',
    ) ?? denied();
  if (project.revision !== revision) conflict();
  const p =
    d.profiles.find(
      (x) => x.id === profileId && x.mandateId === project.mandateId,
    ) ?? denied();
  if (!p.mandateId) return;
  const c = await catalog(s, a, p, d.roles, q, false);
  const m = membership(project.definition, c);
  const scope = {
    ...m,
    opportunities: authorizedDefinition(project.definition, c.options)
      .opportunities,
  };
  const data = await acquisitionView(s, a, p.mandate, scope, q);
  return {
    project,
    scope,
    rows: data.rows,
    opportunities: data.opportunities,
    events: c.events.filter((e) => m.events.includes(e.id)),
    canSave: d.canManage,
  };
}
