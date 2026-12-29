import { resolveOfficeProfileRules } from './office-profile.js';
import { z } from 'zod';
import { requireCapability } from './authorization.js';
import { deny, ref, type Context, type Scope } from './c-profile.js';

export const recordQuery = z.strictObject({
  action: z.literal('records'),
  profileId: z.uuid(),
  id: ref.optional(),
  search: z.string().max(140).optional(),
  export: z.boolean().optional(),
});
export function activeRecordProfile({ result }: Scope, id: string) {
  const profile = result.profiles.find((item) => item.id === id && !item.draft);
  if (!profile) deny();
  return profile;
}

export function scopedRecordRows(
  { result }: Scope,
  p: ReturnType<typeof activeRecordProfile>,
) {
  return [
    ...result.companies
      .filter((c) => c.scope === p.scope && p.companies.includes(c.id))
      .map((c) => ({ id: c.id, name: c.name, kind: 'companies' as const })),
    ...result.contacts
      .filter(
        (c) =>
          c.scope === p.scope &&
          p.contacts.includes(c.id) &&
          !p.excluded.some(
            (x) =>
              x.toLowerCase() === c.email.toLowerCase() ||
              x.toLowerCase() === c.email.split('@')[1]?.toLowerCase(),
          ),
      )
      .map((c) => ({
        id: c.id,
        name: c.name,
        kind: 'contacts' as const,
        email: c.email,
      })),
    ...(result.tasks ?? [])
      .filter((t) => p.tasks?.includes(t.id))
      .map((t) => ({
        id: t.id,
        name: t.name,
        kind: 'tasks' as const,
        dueAt: t.dueAt,
      })),
  ];
}

export async function profileRecords(
  ctx: Context,
  scope: Scope,
  input: z.infer<typeof recordQuery>,
) {
  const p = activeRecordProfile(scope, input.profileId);
  if (input.export && p.personalOnly) deny();
  if (input.export) await requireCapability(ctx.actor, 'export');
  const search = input.search?.toLowerCase().trim();
  const rows = scopedRecordRows(scope, p).filter(
    (r) =>
      (!input.id || r.id === input.id) &&
      (!search || r.name.toLowerCase().includes(search)),
  );
  if (input.id && !rows.length) deny();
  if (
    input.id &&
    rows.length === 1 &&
    rows[0].kind === 'companies' &&
    !input.export
  ) {
    const customer = rows[0].id;
    const resolved = await resolveOfficeProfileRules(
      ctx.service.database,
      ctx.actor,
      p.id,
      async () => customer,
    );
    if (resolved.revision !== p.revision) deny();
    return [
      {
        ...rows[0],
        rules: resolved.rules
          .filter((r) => r.kind !== 'knowledge')
          .map(({ id, key, value }) => ({ id, key, value })),
      },
    ];
  }
  return rows;
}
