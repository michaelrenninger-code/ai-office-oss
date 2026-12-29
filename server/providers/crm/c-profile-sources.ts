import { z } from 'zod';
import type {
  Catalog,
  Profile,
  ProfileSourceDecision,
  ProfileSourceOption,
} from '../../../client/c-contract.js';
import { digest } from './c-profile.js';

export const requestedSource = z.strictObject({
  kind: z.enum(['accounts', 'companies', 'contacts', 'tasks']),
  name: z.string().trim().min(1).max(240),
});
const normalized = (value: string) =>
  value.normalize('NFKC').toLowerCase().trim();

// A source fragment in a longer identifier or address is not a named
// source. Look for an independent occurrence, including after a false hit.
function mentionsSource(goal: string, query: string) {
  const text = normalized(goal);
  for (
    let at = text.indexOf(query);
    at !== -1;
    at = text.indexOf(query, at + 1)
  ) {
    const before = text.slice(0, at),
      after = text.slice(at + query.length);
    if (
      !/[\p{L}\p{M}\p{N}_@+.-]$/u.test(before) &&
      !/^(?:[\p{L}\p{M}\p{N}_@+-]|\.[\p{L}\p{N}])/u.test(after)
    )
      return true;
  }
  return false;
}

// Only the actor's current catalog is inspected. Do not send names, IDs,
// employment, email or mailbox metadata to a model for disambiguation.
function available(catalog: Catalog, scope: string) {
  const companies = catalog.companies.filter((c) => c.scope === scope);
  const names = new Map(companies.map((c) => [c.id, c.name]));
  const rows: Record<ProfileSourceDecision['kind'], ProfileSourceOption[]> = {
    companies: companies.map(({ id, name }) => ({ id, name })),
    contacts: [],
    tasks: [],
    accounts: catalog.accounts.map(({ id, name, team }) => ({
      id,
      name,
      team: !!team,
    })),
  };
  for (const contact of catalog.contacts) {
    if (contact.scope !== scope || !names.has(contact.companyId)) continue;
    rows.contacts.push({
      id: contact.id,
      name: contact.name,
      company: { id: contact.companyId, name: names.get(contact.companyId)! },
    });
  }
  for (const task of catalog.tasks ?? []) {
    if (task.companyId && !names.has(task.companyId)) continue;
    rows.tasks.push({
      id: task.id,
      name: task.name,
      dueAt: task.dueAt,
      ...(task.companyId
        ? { company: { id: task.companyId, name: names.get(task.companyId)! } }
        : {}),
    });
  }
  return rows;
}

// The same ID with a changed name or company must be reviewed again.
export function sourceRevision(catalog: Catalog, scope: string) {
  const rows = available(catalog, scope);
  for (const options of Object.values(rows))
    options.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return digest(rows);
}

export function resolveProfileSources(
  catalog: Catalog,
  draft: Profile,
  requested: z.infer<typeof requestedSource>[],
  context: string,
  goal?: string,
) {
  const rows = available(catalog, draft.scope);
  const decisions: ProfileSourceDecision[] = [];
  const seen = new Set<string>();
  for (const { kind, name } of requested) {
    const query = normalized(name);
    if (!query || (goal !== undefined && !mentionsSource(goal, query))) return;
    const id = digest(context, kind, query);
    if (seen.has(id)) continue;
    seen.add(id);
    const matches = rows[kind].filter(
      (option) => normalized(option.name) === query,
    );
    const single =
      matches.length === 1 && !matches[0].team ? matches[0] : undefined;
    // No fuzzy matches or implicit team selection. If many records share
    // a name, direct the user to the existing searchable source picker.
    const overflow = matches.length > 20;
    decisions.push({
      id,
      kind,
      name,
      options: overflow ? [] : matches,
      overflow,
      selected: single?.id,
    });
    if (single) {
      const target = kind === 'tasks' ? (draft.tasks ??= []) : draft[kind];
      if (!target.includes(single.id)) target.push(single.id);
      if (single.company && !draft.companies.includes(single.company.id))
        draft.companies.push(single.company.id);
    }
  }
  return decisions;
}
