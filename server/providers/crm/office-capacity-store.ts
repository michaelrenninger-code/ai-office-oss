import { isUniqueConstraintViolation, type QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { checkOfficeCapacity, officeCapacity } from './office-capacity.js';
import { fenceFlow } from './office-editor-ledger.js';
import { profileRightsKey } from './office-grants.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

// Only persisted user definitions have these UUIDs. The native CRM schema
// lives outside officeProfileData. A client-supplied kind is never an exemption.
const table = z.object({
  id: z.uuid(),
  fields: z.array(z.object({ id: z.uuid(), archived: z.boolean().optional() })),
});
const structure = z.object({
  tables: z.array(table),
  archivedTables: z.array(table).optional(),
});
type Shape = z.infer<typeof structure>;
type Area = { owner: string } | { mandate: string };
function area(owner: string, scope: string, config: unknown): Area {
  const c = jsonValue(config);
  return c &&
    typeof c === 'object' &&
    'personalOnly' in c &&
    c.personalOnly === true
    ? { owner }
    : { mandate: scope };
}
async function resolveArea(
  q: QueryAdapter,
  owner: string,
  profileId: string,
): Promise<Area> {
  const link = await q
    .selectFrom('officeProfileBindings')
    .select(['scope', 'config'])
    .where('id', '=', profileId)
    .where('ownerId', '=', owner)
    .executeTakeFirst();
  return link ? area(owner, String(link.scope), link.config) : { owner };
}
const all = (s: Shape) => [...s.tables, ...(s.archivedTables ?? [])];
async function inventory(q: QueryAdapter, scope: Area) {
  const query = q
    .selectFrom('officeProfileData as p')
    .leftJoin('officeProfileBindings as b', (join) =>
      join
        .onRef('b.id', '=', 'p.profileId')
        .onRef('b.ownerId', '=', 'p.ownerId'),
    )
    .select(['p.ownerId', 'p.profileId', 'p.model', 'b.scope', 'b.config']);
  const rows = await (
    'owner' in scope
      ? query.where('p.ownerId', '=', scope.owner)
      : query.where('b.scope', '=', scope.mandate)
  ).execute();
  return rows.flatMap((row) => {
    const target =
      row.scope == null
        ? { owner: String(row.ownerId) }
        : area(String(row.ownerId), z.string().parse(row.scope), row.config);
    if ('owner' in target !== 'owner' in scope) return [];
    const data = structure.safeParse(jsonValue(row.model));
    if (!data.success) throw new CrmError('conflict', 409);
    return [
      {
        profileId: String(row.profileId),
        owner: String(row.ownerId),
        tables: all(data.data),
        retired: [
          ...(data.data.archivedTables ?? []).flatMap((t) => [
            t.id,
            ...t.fields.map((f) => f.id),
          ]),
          ...data.data.tables.flatMap((t) =>
            t.fields.filter((f) => f.archived).map((f) => f.id),
          ),
        ],
      },
    ];
  });
}

// The existing transactional revision ledger serializes different profiles
// sharing one quota. No pending slot can outlive a rollback or lost response.
export async function guardCapacity(
  q: QueryAdapter,
  owner: string,
  profileId: string,
  model: Shape,
  options: {
    probe?: boolean;
    binding?: { scope: string; personalOnly?: boolean };
  } = {},
) {
  const b = options.binding;
  const scope = b
    ? b.personalOnly
      ? { owner }
      : { mandate: b.scope }
    : await resolveArea(q, owner, profileId);
  if (!options.probe) {
    try {
      await fenceFlow(q, 'office-capacity', JSON.stringify(scope));
    } catch (error) {
      if (error instanceof Error && isUniqueConstraintViolation(error.cause))
        throw new CrmError('conflict', 409);
      throw error;
    }
  }
  const rows = await inventory(q, scope);
  const remaining = rows.filter(
    (r) => r.owner !== owner || r.profileId !== profileId,
  );
  const before = rows.flatMap((r) => r.tables);
  const after = [...remaining.flatMap((r) => r.tables), ...all(model)];
  // A retired definition still occupies its slot. It cannot be reintroduced
  // as a new active definition in a sibling profile.
  const retired = new Set(rows.flatMap((r) => r.retired));
  if (retired.size) {
    const previous = rows.find(
      (r) => r.owner === owner && r.profileId === profileId,
    );
    const known = new Set(
      previous?.tables.flatMap((t) => [t.id, ...t.fields.map((f) => f.id)]),
    );
    if (
      model.tables.some((t) =>
        [t.id, ...t.fields.map((f) => f.id)].some(
          (id) => retired.has(id) && !known.has(id),
        ),
      )
    )
      throw new CrmError('conflict', 409);
  }
  if (!checkOfficeCapacity({ tables: before }, { tables: after }).allowed)
    throw new CrmError('conflict', 409);
}
const count = z.object({
  occupied: z.number(),
  reserved: z.number(),
  free: z.number(),
  limit: z.number(),
  notice: z.enum(['none', 'warning', 'critical']),
});
export const capacityView = z.object({
  measuredAt: z.string(),
  tables: count,
  fields: z.array(count.extend({ id: z.uuid() })),
});
export async function readCapacity(
  q: QueryAdapter,
  owner: string,
  profileId: string,
) {
  const scope = await resolveArea(q, owner, profileId);
  const rows = await inventory(q, scope);
  if (!rows.length || rows.some((r) => r.owner !== owner)) return;
  // Never reveal the presence or size of another person's profile. A
  // restricted profile anywhere in scope also suppresses the aggregate.
  const prefs = await q
    .selectFrom('userPreferences')
    .select(['key', 'value'])
    .where('userId', '=', owner)
    .where('key', 'like', 'office.r14.%.5.0')
    .execute();
  const keys = new Set(rows.map((r) => profileRightsKey(r.profileId)));
  for (const p of prefs) {
    if (!keys.has(String(p.key))) continue;
    const rights = z
      .object({
        'Rolle der Testperson': z.literal('Eigentümer'),
        'Aktionen je Profil': z.string(),
      })
      .safeParse(jsonValue(p.value));
    if (
      !rights.success ||
      !rights.data['Aktionen je Profil']
        .split(/,\s*/u)
        .includes('Tabelle lesen')
    )
      return;
  }
  const current = rows.find((r) => r.profileId === profileId);
  if (!current) return;
  const ids = new Set(current.tables.map((t) => t.id));
  const usage = officeCapacity({ tables: rows.flatMap((r) => r.tables) });
  return capacityView.parse({
    measuredAt: new Date().toISOString(),
    tables: usage.tables,
    fields: usage.byTable.filter((t) => ids.has(t.id)),
  });
}
