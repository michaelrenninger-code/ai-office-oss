import { z } from 'zod';
import type { CaseCopyReference } from '../../../shared/office-case-copy-search.js';
import { profileTables, readProfile } from './office-profile.js';
import { archiveAccess } from './office-grants.js';
import { checkCaseCopies } from './office-case-evidence.js';
import { reviewFields } from './office-deadline-review.js';
import { validDay } from './office-fall-time.js';
import { caseFinance, claimFields } from './office-case-finance.js';
import { timeline } from './office-fall-ledger.js';

type Profile = Awaited<ReturnType<typeof readProfile>>;
const text = z.string().trim().min(1).max(500);
const date = text.refine(validDay);
const integer = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .refine(Number.isSafeInteger);
const metadata = z.object({
  ...reviewFields,
  subject: text,
  account: text,
  source: text,
  version: text,
  section: text,
  day: date,
  type: text,
  purpose: text,
  expires: date,
  revoked: z.literal('0'),
  required: z.string().optional(),
  hint: z.string().optional(),
  // Only an explicit, readable case binding identifies a correspondent.
  participantRole: text.max(120).optional(),
  correspondent: z.email().max(254).optional(),
  evidenceIssue: z.enum(['ocr', 'encrypted', 'missing']).optional(),
  deadlineId: text.optional(),
  deadlineDay: date.optional(),
  deadlineState: z.enum(['open', 'done', 'disputed']).optional(),
  statement: z.enum(['assertion', 'fact', 'assessment']).optional(),
  views: z
    .string()
    .regex(/^(?:[1-9]|1[0-9]|20)(?:\|(?:[1-9]|1[0-9]|20))*$/)
    .optional(),
  catalog: text.optional(),
  destination: text.optional(),
});
const position = z.object({
  order: text,
  line: text,
  unit: text,
  ordered: integer,
  quantity: integer,
  document: text,
});
// The original binding retains the table ID. Additional bindings use the
// native date field ID. Stored table and field IDs are unique across the model.
// Only the explicit owner mapping can use a namespace, never financial keys.
const optionalKeys = new Set([
  ...Object.keys(reviewFields),
  'correspondent',
  'participantRole',
  'required',
]);
const mappedKeys = new Set([
  'subject',
  'purpose',
  'source',
  'section',
  'version',
  'day',
  'expires',
  'account',
  'revoked',
  'type',
  'views',
  'catalog',
  'destination',
  'deadlineField',
  'deadlineState',
]);
export function projectCases(
  profile: Profile,
  user: string,
  access: Awaited<ReturnType<typeof archiveAccess>>,
  now: number,
) {
  if (
    !user ||
    !profile.profileId ||
    !access ||
    access.role !== profile.role ||
    !Number.isFinite(now)
  )
    return [];
  const granted = profileTables(profile.model, profile.profileId, access.role);
  return profile.model.tables.flatMap((table) => {
    const allowed = granted.find((t) => t.id === 'profile:' + table.id);
    if (!allowed) return [];
    const blocked = new Set<string>();
    const groups = new Map<string, Map<string, string>>();
    for (const field of table.fields) {
      const opt = field.options;
      if (!opt?.fieldEN.startsWith('case.')) continue;
      const parts = opt.fieldEN.slice(5).split('.');
      const key = parts.pop()!;
      const group = parts[0] ?? '';
      if (
        parts.length &&
        (parts.length !== 1 ||
          !z.uuid().safeParse(group).success ||
          (!mappedKeys.has(key) && !optionalKeys.has(key)))
      ) {
        blocked.add(group);
        continue;
      }
      const data = groups.get(group) ?? new Map<string, string>();
      groups.set(group, data);
      if (
        !allowed.readable.some((f) => f.id === field.id) ||
        field.protected ||
        !opt.visible.includes(
          access.role === 'Eigentümer' ? 'Leitung' : 'Vertrieb',
        ) ||
        data.has(key)
      ) {
        blocked.add(group);
        continue;
      }
      data.set(key, opt.recordValue.trim());
    }
    return [...groups].flatMap(([group, data]) => {
      if (blocked.has(group)) return [];
      if (
        group &&
        (table.restricted !== 'Eigentümer' ||
          table.kind !== 'Eigene Tabelle' ||
          access.role !== 'Eigentümer' ||
          [...mappedKeys].some((k) => !data.has(k)) ||
          data.get('account') !== 'profile:' + profile.profileId ||
          data.get('deadlineField') !== group ||
          groups.get('')?.get('deadlineField') === group)
      )
        return [];
      const id = group || table.id;
      // A native date may be referenced only within this readable table.
      // Re-evaluate the ID on each read. A hidden or archived date must never
      // fall back to another column, a copied date or a similarly named field.
      if (data.has('deadlineField')) {
        const field = table.fields.find(
          (f) => f.id === data.get('deadlineField'),
        );
        if (
          !field ||
          field.protected ||
          field.type !== 'Datum' ||
          !allowed.readable.some((f) => f.id === field.id) ||
          !field.options?.recordValue ||
          field.options.fieldEN.startsWith('case.') ||
          data.has('deadlineDay') ||
          data.has('kind')
        )
          return [];
        data.set('deadlineDay', field.options.recordValue);
        if (!data.has('deadlineId')) data.set('deadlineId', field.name);
      }
      const raw = Object.fromEntries(data);
      const meta = metadata.safeParse(raw);
      if (!meta.success) return [];
      const m = meta.data;
      if (m.participantRole && !m.correspondent) return [];
      const expires = Date.parse(m.expires);
      const scope = {
        user,
        profile: profile.profileId,
        now,
        purpose: m.purpose,
        cutoff: new Date(now).toISOString().slice(0, 10),
        sources: [m.source],
        selected: [id],
      };
      const [record] = timeline(scope, [
        {
          ...m,
          profile: profile.profileId,
          id,
          readers: [user],
          expires,
          revoked: false,
        },
      ]).rows;
      if (!record) return [];
      const pos = position.safeParse(raw).data;
      const money =
        access.prices && pos ? caseFinance.safeParse(raw).data : undefined;
      if (
        !money &&
        (data.has('kind') ||
          Object.keys(claimFields).some((key) => data.has(key)))
      )
        return [];
      return [
        {
          ...record,
          profile: profile.profileId,
          account: m.account,
          purpose: m.purpose,
          expires,
          required:
            m.required
              ?.split('|')
              .map((s) => s.trim())
              .filter(Boolean) ?? [],
          hint: m.hint,
          ...(m.participantRole ? { participantRole: m.participantRole } : {}),
          ...(m.correspondent ? { correspondent: m.correspondent } : {}),
          ...(m.evidenceIssue
            ? { evidenceIssue: m.evidenceIssue }
            : m.source.startsWith('archive:')
              ? { evidenceIssue: 'pending' as const }
              : {}),
          ...(m.statement ? { statement: m.statement } : {}),
          ...(!money && (m.deadlineId || m.deadlineDay || m.deadlineState)
            ? {
                deadline: {
                  id: m.deadlineId,
                  day: m.deadlineDay,
                  state: m.deadlineState,
                  ...(m.deadlineOrigin && { origin: m.deadlineOrigin }),
                  ...(m.deadlineGap && { gap: m.deadlineGap }),
                  ...(m.deadlineBasis && { basis: m.deadlineBasis }),
                  ...(m.deadlineZone && { zone: m.deadlineZone }),
                },
              }
            : {}),
          ...(m.views && m.catalog && m.destination
            ? {
                binding: {
                  views: m.views.split('|').map(Number),
                  catalog: m.catalog,
                  destination: m.destination,
                },
              }
            : {}),
          position: pos,
          finance: money,
        },
      ];
    });
  });
}
type Projected = ReturnType<typeof projectCases>[number];
export type CaseRow = Omit<Projected, 'evidenceIssue'> & {
  evidenceIssue?:
    | 'ocr'
    | 'encrypted'
    | 'missing'
    | 'pending'
    | 'unreadable'
    | 'readerMonitor'
    | 'readerBusy'
    | 'readerTimeout'
    | 'readerLimit'
    | 'readerUnavailable'
    | 'mismatch'
    | 'location'
    | 'ambiguous';
  copyDigest?: string;
  proof?: { name: string; pages: number[] };
};
export async function readCases(
  db: Parameters<typeof readProfile>[0],
  actor: Parameters<typeof readProfile>[1],
  profile: Profile,
  reviewRow?: string,
  search?: {
    query: string;
    hits: WeakSet<CaseRow>;
    batch?: CaseCopyReference[];
  },
) {
  if (!profile.canReadTables) return [];
  const access = await archiveAccess(db, actor, profile.profileId);
  let rows: CaseRow[] = projectCases(
    profile,
    String(actor.id),
    access,
    Date.now(),
  );
  if (search) {
    const anchors = rows.filter(
      (row) => row.id === reviewRow && row.binding?.views.includes(9),
    );
    const anchor = anchors[0];
    if (
      anchors.length !== 1 ||
      !anchor.source.startsWith('archive:') ||
      access?.role !== 'Eigentümer'
    )
      return [];
    rows = rows.filter(
      (row) =>
        row.binding?.views.includes(9) &&
        row.account === anchor.account &&
        row.subject === anchor.subject &&
        row.purpose === anchor.purpose &&
        row.source.startsWith('archive:'),
    );
  }
  if (
    access?.role !== 'Eigentümer' ||
    !rows.some((r) => r.evidenceIssue === 'pending')
  )
    return rows;
  // The prioritized row must already belong to this reader's case view.
  // Keep the presentation order unchanged and recheck all evidence from scratch.
  const selected =
    reviewRow &&
    rows.find((r) => r.id === reviewRow && r.binding?.views.includes(9));
  const batch = search?.batch;
  const toCheck = batch
    ? rows.filter((row) =>
        batch.some(
          ({ rowId, fileId, version }) =>
            row.id === rowId &&
            row.source === 'archive:' + fileId &&
            row.version === version,
        ),
      )
    : selected
      ? [selected, ...rows.filter((r) => r !== selected)]
      : rows;
  // Validate the entire requested batch before opening any candidate.
  if (batch && toCheck.length !== batch.length) return [];
  await checkCaseCopies(db, actor, toCheck, search);
  const latest = await readProfile(db, actor, profile.profileId);
  const grant = await archiveAccess(db, actor, profile.profileId);
  if (
    !latest.canReadTables ||
    latest.revision !== profile.revision ||
    latest.role !== profile.role ||
    grant?.role !== access.role ||
    grant.actions !== access.actions
  )
    return [];
  return rows.filter((r) => r.expires > Date.now());
}
