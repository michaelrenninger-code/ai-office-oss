import {
  caseCopySearchBatch,
  caseCopyProof,
} from '../../../shared/office-case-copy-search.js';
import { phoneAvailable } from './c-contact-phone.js';
import { archiveAccess } from './office-grants.js';
import { caseCopies, caseOriginal } from './office-case-evidence.js';
import { readProfile } from './office-profile.js';
import { readCases } from './office-fall-profile.js';
import { createInAppStore } from '@nocobase/app-plugin-notification-in-app/server';
import { z } from 'zod';
import {
  modules,
  hasModulePages,
  matchesModuleAnchor,
  type ModuleRow,
  type ModuleQuery,
  type ModuleView,
} from '../../../client/c-modules.js';
import { profileMailHistory } from './c-inbox.js';
import { acquisitionPeople } from './c-modules-acquisition.js';
import { conflict, deny, ref, type Context, type Scope } from './c-profile.js';
import {
  activeRecordProfile,
  profileRecords,
  scopedRecordRows,
} from './c-records.js';
import { crmNotificationEventOf } from './notification-templates.js';
import { CrmError } from './schema.js';
import { isEndOfDay } from './zone-time.js';

const moduleQuery = z.strictObject({
  action: z.literal('profileModules'),
  profileId: z.uuid(),
  profileRevision: z.int().positive(),
  module: z.enum(modules),
  reviewCopy: z.uuid().optional(),
  caseFiles: z.literal(true).optional(),
  caseSearch: z
    .strictObject({
      rowId: z.uuid(),
      query: z.string().max(140).trim().min(1),
      batch: caseCopySearchBatch.optional(),
    })
    .optional(),
  caseOriginal: z
    .strictObject({
      rowId: z.uuid(),
      fileId: z.uuid(),
      version: z.hash('sha256'),
      digest: z.hash('sha256'),
    })
    .optional(),
  id: ref.optional(),
  mailPage: z.int().min(1).max(10000).optional(),
  mailOrigin: z.strictObject({ account: ref, revision: ref }).optional(),
  relatedPage: z.int().min(1).max(10000).optional(),
  linkAnchor: z
    .union([
      z.strictObject({
        kind: z.enum(['companies', 'contacts', 'tasks']),
        id: ref,
      }),
      z.strictObject({
        kind: z.literal('mail'),
        id: ref,
        account: ref,
        revision: ref,
      }),
    ])
    .optional(),
  kind: z.enum(['companies', 'contacts', 'tasks']).optional(),
  list: z
    .strictObject({
      pageIndex: z.int().min(0),
      pageSize: z.int().min(1).max(100),
      anchor: z
        .strictObject({
          id: ref,
          kind: z.enum(['companies', 'contacts', 'tasks']).optional(),
          account: ref.optional(),
        })
        .optional(),
    })
    .optional(),
  companyId: ref.optional(),
  search: z.string().max(140).optional(),
});
export const moduleCommands = [moduleQuery] as const;

type SourceRows = ReturnType<typeof scopedRecordRows>;
const limit = 100;

async function taskRows(ctx: Context, records: SourceRows, calendar: boolean) {
  const { timeZone } = await ctx.service.settings(ctx.q);
  const rows: ModuleRow[] = [];
  for (const row of records) {
    if (row.kind !== 'tasks') continue;
    const at = Date.parse(row.dueAt);
    if (calendar && !Number.isFinite(at)) continue;
    rows.push({
      id: row.id,
      name: row.name,
      category: row.kind,
      ...(Number.isFinite(at) && {
        instant: new Date(at).toISOString(),
        zone: timeZone,
        allDay: isEndOfDay(new Date(at), timeZone),
      }),
    });
  }
  return rows.sort((a, b) =>
    (a.instant ?? '\uffff').localeCompare(b.instant ?? '\uffff'),
  );
}

async function noticeRows(
  ctx: Context,
  records: SourceRows,
  input: z.infer<typeof moduleQuery>,
  onSource: (source: SourceRows[number]) => void,
) {
  const byTarget = new Map<string, SourceRows[number]>(
    records.map((row) => [`/${row.kind}/${row.id}`, row]),
  );
  if (!byTarget.size) return [];
  const store = createInAppStore(ctx.service.database);
  const { id } = input;
  const search = input.search?.trim().toLowerCase();
  const rows: ModuleRow[] = [];
  let before: { createdAt: string; id: string } | undefined;
  for (;;) {
    const page = await store.list({ userId: ctx.actor.id, limit, before });
    for (const item of page) {
      if (
        (id && item.id !== id) ||
        !item.kind ||
        !crmNotificationEventOf(item.kind)
      )
        continue;
      if (item.target?.type !== 'route') continue;
      // A stale notification must never supply a saved title, body or comment.
      // Use the canonical native CRM route and the *current* allowed record.
      const target = item.target.path;
      const row =
        byTarget.get(target) ??
        (target.startsWith('/companies/') && target.endsWith('/signals')
          ? byTarget.get(target.slice(0, -'/signals'.length))
          : undefined);
      if (
        !row ||
        item.sourceType !== `crm.${row.kind}` ||
        item.sourceId !== row.id ||
        (search && !row.name.toLowerCase().includes(search))
      )
        continue;
      if (id) onSource(row);
      rows.push({
        id: item.id,
        name: row.name,
        category: row.kind,
        instant: item.createdAt,
        unread: !item.readAt,
      });
    }
    const last = page.at(-1);
    if (
      !last ||
      page.length < limit ||
      (!input.list && rows.length > limit) ||
      (id && rows.length)
    )
      break;
    before = { id: last.id, createdAt: last.createdAt };
  }
  return rows;
}

// Resolve edges from the current authorized catalog, never from display
// names, a client-supplied parent or a historical notification payload.
function recordContext(
  scope: Scope,
  profile: ReturnType<typeof activeRecordProfile>,
  records: SourceRows,
  source: SourceRows[number],
  requested = 1,
  anchor?: Extract<
    ModuleQuery['linkAnchor'],
    { kind: SourceRows[number]['kind'] }
  >,
): Partial<ModuleView> {
  const people = new Map(
    scope.result.contacts
      .filter((c) => c.scope === profile.scope)
      .map((c) => [c.id, c.companyId]),
  );
  const tasks = new Map(scope.result.tasks?.map((t) => [t.id, t.companyId]));
  const company = (r: SourceRows[number]) =>
    r.kind === 'contacts'
      ? people.get(r.id)
      : r.kind === 'tasks'
        ? tasks.get(r.id)
        : undefined;
  const parent = company(source);
  const related = records.filter((r) =>
    source.kind === 'companies'
      ? company(r) === source.id
      : r.kind === 'companies' && !!parent && r.id === parent,
  );
  // The profile can contain thousands of authorized records. Sort by
  // immutable identity before paging so edits to display labels do not move a link.
  related.sort(
    (a, b) =>
      a.kind.localeCompare(b.kind, 'en') ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const size = 12;
  const total = Math.max(1, Math.ceil(related.length / size));
  const index = anchor
    ? related.findIndex(
        (row) => row.id === anchor.id && row.kind === anchor.kind,
      )
    : -1;
  const current =
    index < 0 ? Math.min(requested, total) : Math.floor(index / size) + 1;
  return {
    source,
    related: related
      .slice((current - 1) * size, current * size)
      .map(({ id, kind, name }) => ({ id, kind, name })),
    ...(total > 1 && { relatedPages: { current, total } }),
  };
}

function mailRow(scope: Scope, profileId: string) {
  const accounts = new Map(
    scope.result.accounts.map(({ id, name }) => [id, name]),
  );
  return (
    row: Awaited<ReturnType<typeof profileMailHistory>>['rows'][number],
  ): ModuleRow => ({
    id: row.id,
    mailSource: {
      id: row.id,
      account: row.account,
      revision: row.revision,
      profileId,
    },
    name: row.subject,
    instant: row.received,
    sender: row.address,
    alias: row.alias,
    account: accounts.get(row.account),
  });
}

export async function moduleDesk(
  ctx: Context,
  scope: Scope,
  input: z.infer<typeof moduleQuery>,
): Promise<ModuleView> {
  if (ctx.actor.via || ctx.actor.origin) deny();
  const profile = activeRecordProfile(scope, input.profileId);
  if (profile.revision !== input.profileRevision) conflict();
  if (
    input.relatedPage !== undefined &&
    (!input.id || input.module === 'mail' || input.module === 'cases')
  )
    throw new CrmError('invalidInput');
  if (
    input.linkAnchor &&
    (!input.id ||
      input.module === 'mail' ||
      input.module === 'cases' ||
      (input.linkAnchor.kind === 'mail' && !input.mailPage))
  )
    throw new CrmError('invalidInput');
  if (input.mailOrigin && (input.module !== 'mail' || !input.id))
    throw new CrmError('invalidInput');
  if (
    input.mailPage &&
    (!input.id || input.module === 'mail' || input.module === 'cases')
  )
    throw new CrmError('invalidInput');
  if (input.companyId && input.module !== 'acquisition')
    throw new CrmError('invalidInput');
  if (
    (input.caseFiles ||
      input.caseOriginal ||
      input.reviewCopy ||
      input.caseSearch) &&
    input.module !== 'cases'
  )
    throw new CrmError('invalidInput');
  if (input.list && (input.id || !hasModulePages(input.module)))
    throw new CrmError('invalidInput');
  if (input.kind && input.module !== 'chatSources')
    throw new CrmError('invalidInput');
  if (profile.personalOnly && input.module === 'acquisition') deny();
  const records = scopedRecordRows(scope, profile);
  let noticeSource: SourceRows[number] | undefined;
  let rows: ModuleRow[];
  let extra: Omit<ModuleView, 'rows' | 'truncated'> = {};
  switch (input.module) {
    case 'cases': {
      if (input.id || input.search) throw new CrmError('invalidInput');
      const native = await readProfile(
        ctx.service.database,
        ctx.actor,
        profile.id,
      );
      if (native.revision !== profile.revision) conflict();
      if (
        input.reviewCopy &&
        (input.caseFiles || input.caseOriginal || native.role !== 'Eigentümer')
      )
        deny();
      if (
        input.caseSearch &&
        (input.caseFiles ||
          input.caseOriginal ||
          input.reviewCopy ||
          native.role !== 'Eigentümer')
      )
        deny();
      if (input.caseFiles && input.caseOriginal) deny();
      if (input.caseFiles) {
        const access = await archiveAccess(
          ctx.service.database,
          ctx.actor,
          profile.id,
        );
        if (
          native.role !== 'Eigentümer' ||
          !native.canReadTables ||
          access?.role !== native.role
        )
          deny();
        extra = {
          caseFiles: await caseCopies(
            ctx.service.database,
            ctx.actor,
            profile.id,
          ),
        };
        rows = [];
        break;
      }
      const search = input.caseSearch && {
        ...input.caseSearch,
        hits: new WeakSet<import('./office-fall-profile.js').CaseRow>(),
      };
      const cases = await readCases(
        ctx.service.database,
        ctx.actor,
        native,
        input.reviewCopy ?? input.caseOriginal?.rowId ?? search?.rowId,
        search,
      );
      // A case view is not a fallback for other bound purposes or screens.
      const visible = cases.filter((r) => r.binding?.views.includes(9));
      if (
        input.reviewCopy &&
        !visible.some(
          (r) => r.id === input.reviewCopy && r.source.startsWith('archive:'),
        )
      )
        deny();
      if (search) {
        const ids = new Set(visible.map((row) => row.id));
        if (ids.size !== visible.length) deny();
        const checked = visible.filter(
          (row) =>
            !row.evidenceIssue &&
            row.proof &&
            row.copyDigest &&
            row.expires > Date.now(),
        );
        const batch = search.batch;
        if (!(batch ? visible : checked).some((row) => row.id === search.rowId))
          deny();
        if (
          batch?.some(({ rowId, digest }) =>
            checked.some(
              (row) => row.id === rowId && digest && row.copyDigest !== digest,
            ),
          )
        )
          conflict();
        const matches = checked.filter((row) => search.hits.has(row));
        extra = {
          caseMatches: {
            checked: checked.length,
            total: visible.length,
            hits: matches.map((row) => row.id),
            ...(batch && {
              proofs: matches.map((row) =>
                caseCopyProof.parse({
                  rowId: row.id,
                  fileId: row.source.slice('archive:'.length),
                  version: row.version,
                  digest: row.copyDigest,
                  name: row.proof?.name,
                  pages: row.proof?.pages,
                }),
              ),
            }),
          },
        };
        rows = [];
        break;
      }
      if (input.caseOriginal) {
        const { rowId, fileId, version, digest } = input.caseOriginal;
        const row = visible.find(
          (r) =>
            r.id === rowId &&
            r.source === 'archive:' + fileId &&
            r.version === version &&
            r.copyDigest === digest &&
            r.proof,
        );
        if (!row || native.role !== 'Eigentümer') deny();
        const original = await caseOriginal(
          ctx.service.database,
          ctx.actor,
          profile.id,
          fileId,
          version,
          digest,
        );
        const access = await archiveAccess(
          ctx.service.database,
          ctx.actor,
          profile.id,
        );
        if (
          !original ||
          access?.role !== native.role ||
          row.expires <= Date.now()
        )
          deny();
        extra = { caseOriginal: original };
      } else
        extra = {
          cases: visible,
          ...(native.role === 'Eigentümer' &&
            visible.some((r) => r.evidenceIssue === 'pending') && {
              canReviewCopies: true as const,
            }),
        };
      rows = [];
      break;
    }
    case 'tasks':
    case 'calendar':
      rows = await taskRows(ctx, records, input.module === 'calendar');
      break;
    case 'acquisition': {
      const companies = records
        .filter((record) => record.kind === 'companies')
        .map(({ id, name }) => ({ id, name }));
      if (
        input.companyId &&
        !companies.some(({ id }) => id === input.companyId)
      )
        deny();
      rows = await acquisitionPeople(ctx, scope, profile, records, input);
      extra = { companies };
      if (input.companyId) {
        try {
          const detail = await profileRecords(ctx, scope, {
            action: 'records',
            profileId: profile.id,
            id: input.companyId,
          });
          if ('rules' in detail[0]) extra.rules = detail[0].rules;
        } catch (error) {
          // Rule settings can have narrower grants than the acquisition view.
          if (!(error instanceof CrmError) || error.status !== 403) throw error;
        }
      }
      break;
    }
    case 'mail': {
      const history = await profileMailHistory(ctx, scope, profile.id);
      if (!input.id && !history.complete) extra.incomplete = true;
      const project = mailRow(scope, profile.id);
      rows = history.rows.map((row) => {
        if (row.id !== input.id) return project(row);
        if (
          input.mailOrigin &&
          (input.mailOrigin.account !== row.account ||
            input.mailOrigin.revision !== row.revision)
        )
          deny();
        const link = history.links.get(row);
        if (link)
          extra.related = records
            .filter((r) =>
              r.kind === 'contacts'
                ? r.id === link.contactId
                : r.kind === 'companies' && r.id === link.companyId,
            )
            .map(({ id, name, kind }) => ({ id, name, kind }));
        return project(row);
      });
      break;
    }
    case 'chatSources':
      rows = records.map(({ id, name, kind }) => ({
        id,
        name,
        category: kind,
      }));
      break;
    case 'notifications':
      rows = await noticeRows(ctx, records, input, (row) => {
        noticeSource = row;
      });
      break;
  }
  const search = input.search?.trim().toLowerCase();
  rows = rows.filter(
    (row) =>
      (!input.id || input.id === row.id) &&
      (!input.kind || input.kind === row.category) &&
      (!search ||
        [row.name, row.sender].some((value) =>
          value?.toLowerCase().includes(search),
        )),
  );
  if (input.id) {
    if (rows.length !== 1) deny();
    if (input.module !== 'mail') {
      const row = rows[0];
      const source =
        input.module === 'notifications'
          ? noticeSource
          : records.find((r) => r.id === row.id && r.kind === row.category);
      if (!source) deny();
      if (input.mailPage) {
        if (source.kind === 'tasks') throw new CrmError('invalidInput');
        const history = await profileMailHistory(ctx, scope, profile.id);
        const linked = history.rows.filter((row) => {
          const link = history.links.get(row);
          return source.kind === 'contacts'
            ? link?.contactId === source.id
            : link?.companyId === source.id;
        });
        const size = 10;
        const total = Math.max(1, Math.ceil(linked.length / size));
        const anchor = input.linkAnchor;
        const index =
          anchor?.kind === 'mail'
            ? linked.findIndex(
                (row) =>
                  row.id === anchor.id &&
                  row.account === anchor.account &&
                  row.revision === anchor.revision,
              )
            : -1;
        const current =
          index < 0
            ? Math.min(total, input.mailPage)
            : Math.floor(index / size) + 1;
        const project = mailRow(scope, profile.id);
        extra.linkedMail = {
          rows: linked.slice((current - 1) * size, current * size).map(project),
          current,
          total,
          incomplete: !history.complete,
        };
      }
      if (
        source.kind === 'contacts' &&
        (await phoneAvailable(ctx, scope, profile, source.id))
      )
        extra.canEditPhone = true;
      Object.assign(
        extra,
        recordContext(
          scope,
          profile,
          records,
          source,
          input.relatedPage,
          input.linkAnchor?.kind === 'mail' ? undefined : input.linkAnchor,
        ),
      );
    }
  }
  const latest = await ctx.q
    .selectFrom('officeProfileData')
    .select('revision')
    .where('ownerId', '=', ctx.actor.id)
    .where('profileId', '=', profile.id)
    .executeTakeFirst();
  if (!latest || Number(latest.revision) !== profile.revision) conflict();
  if (input.list) {
    const { anchor, pageSize } = input.list;
    const index = anchor
      ? rows.findIndex((row) => matchesModuleAnchor(row, anchor))
      : -1;
    const lastPage = Math.max(0, Math.ceil(rows.length / pageSize) - 1);
    const pageIndex =
      index < 0
        ? Math.min(input.list.pageIndex, lastPage)
        : Math.floor(index / pageSize);
    const offset = pageIndex * pageSize;
    return {
      ...extra,
      rows: rows.slice(offset, offset + pageSize),
      list: { pageIndex, count: rows.length },
      truncated: false,
    };
  }
  return {
    ...extra,
    rows: rows.slice(0, limit),
    truncated: rows.length > limit,
  };
}
