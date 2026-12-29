import { createHmac, randomBytes } from 'node:crypto';
import type { DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { readableChain } from './office-modul-fields.js';
import { visibleRows } from './office-native-records.js';
import { businessScopeId } from './office-profile-mandate.js';
import type { officeProfileField, profileModel } from './office-profile.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

type ProfileModel = z.infer<typeof profileModel>;
const reviewKey = randomBytes(32);

export type LifecycleIssue =
  | 'relationshipTargetArchived'
  | 'fieldNameUnavailable'
  | 'activeTableFields'
  | 'tableDependency'
  | 'mandatoryFieldWrite'
  | 'mandatoryFieldValues'
  | 'invalidRetainedFieldValues';

export class ProfileLifecycleConflict extends CrmError {
  constructor(public readonly issue: LifecycleIssue) {
    super('conflict', 409, undefined, issue);
  }
}

type LifecycleLabel = {
  id: string;
  kind: string;
  active: boolean;
  related: string[];
};

type LifecycleChange = { id: string; kind: 'field' | 'area'; active: boolean };

// Native IDs and work-profile labels move together. Validate references against
// the complete proposed state, including every member of a reviewed group.
export function setLifecycleLabels<T extends LifecycleLabel>(
  labels: T[],
  changes: LifecycleChange[],
): T[] {
  const requested = new Map(changes.map((change) => [change.id, change]));
  const changed = new Set<string>();
  const next = labels.map((label) => {
    const change = requested.get(label.id);
    if (!change) return label;
    if (label.kind !== change.kind) throw new CrmError('conflict', 409);
    if (label.active === change.active) return label;
    changed.add(label.id);
    return { ...label, active: change.active };
  });
  if (!changed.size) return labels;
  const byId = new Map(next.map((label) => [label.id, label]));
  if (
    next.some(
      (label) =>
        label.active &&
        label.related.some(
          (id) =>
            (changed.has(label.id) || changed.has(id)) && !byId.get(id)?.active,
        ),
    )
  )
    throw new CrmError('conflict', 409);
  return next;
}

export function setLifecycleLabel<T extends LifecycleLabel>(
  labels: T[],
  id: string,
  kind: 'field' | 'area',
  active: boolean,
): T[] {
  return setLifecycleLabels(labels, [{ id, kind, active }]);
}

const lifecycleBinding = z.looseObject({
  id: z.uuid(),
  scope: z.string(),
  labels: z
    .array(
      z.looseObject({
        id: z.uuid(),
        kind: z.string(),
        active: z.boolean(),
        related: z.array(z.string()),
      }),
    )
    .optional(),
  revision: z.int().optional(),
});

export async function boundLifecycleConfig(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
  changes: LifecycleChange[],
  revision: number,
) {
  const row = await db
    .query()
    .selectFrom('officeProfileBindings')
    .select(['id', 'scope', 'config'])
    .where('id', '=', profileId)
    .where('ownerId', '=', actor.id)
    .executeTakeFirst();
  if (!row) return;
  const config = lifecycleBinding.safeParse(jsonValue(row.config));
  if (
    !config.success ||
    config.data.id !== profileId ||
    config.data.scope !== row.scope
  )
    throw new CrmError('conflict', 409);
  if (!config.data.labels) return;
  const labels = setLifecycleLabels(config.data.labels, changes);
  if (labels === config.data.labels) return;
  return { ...config.data, labels, revision };
}

async function retainedRows(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
  tableId: string,
) {
  const q = db.query();
  const scopeId = await businessScopeId(q, actor, profileId);
  const rows = await q
    .selectFrom('officeBusinessRecords')
    .where('ownerId', '=', actor.id)
    .where('profileId', '=', profileId)
    .where('tableId', '=', tableId)
    .selectAll()
    .orderBy('id')
    .execute();
  if (
    rows.some((row) => row.scopeId !== scopeId) ||
    (
      await visibleRows(
        q,
        actor,
        { mandate: scopeId, profileId: profileId },
        rows,
      )
    ).length !== rows.length
  )
    throw new CrmError('forbidden', 403);
  return { q, scopeId, rows };
}

export async function checkRetainedTableRows(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
  tableId: string,
) {
  const { rows } = await retainedRows(db, actor, profileId, tableId);
  const fingerprint = createHmac('sha256', reviewKey);
  for (const row of rows)
    fingerprint.update(
      JSON.stringify([
        row.id,
        row.revision,
        row.nativeId,
        jsonValue(row.values),
      ]),
    );
  return { retained: rows.length, fingerprint: fingerprint.digest('hex') };
}

export async function checkRetainedFieldValues(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
  current: { model: ProfileModel; role: string },
  table: ProfileModel['tables'][number],
  columns: z.infer<typeof officeProfileField>[],
  restoring: boolean,
) {
  const { businessRows, parseBusinessRecord, validBusinessValue } =
    await import('./office-business-records.js');
  const { q, scopeId, rows } = await retainedRows(
    db,
    actor,
    profileId,
    table.id,
  );
  if (
    restoring &&
    columns.some((column) => column.options?.mandatory && !column.write)
  )
    throw new ProfileLifecycleConflict('mandatoryFieldWrite');
  const checks = columns.map((column) => ({
    column,
    targets: new Set<string>(),
    retained: 0,
    fingerprint: createHmac('sha256', reviewKey),
  }));
  for (const row of rows) {
    let record: ReturnType<typeof parseBusinessRecord>;
    try {
      record = parseBusinessRecord(row);
    } catch (error) {
      if (!(error instanceof z.ZodError)) throw error;
      throw new ProfileLifecycleConflict('invalidRetainedFieldValues');
    }
    for (const check of checks) {
      const { column, targets, fingerprint } = check;
      const value = record.values[column.id];
      fingerprint.update(JSON.stringify([record.id, record.revision, value]));
      if (value !== undefined) check.retained += 1;
      if (!restoring) continue;
      if (
        column.options?.mandatory &&
        (value === undefined ||
          value === '' ||
          (Array.isArray(value) && !value.length))
      )
        throw new ProfileLifecycleConflict('mandatoryFieldValues');
      if (value !== undefined && !validBusinessValue(column, value))
        throw new ProfileLifecycleConflict('invalidRetainedFieldValues');
      if (column.type === 'Beziehung' && typeof value === 'string')
        targets.add(value);
    }
  }
  if (restoring) {
    for (const { column, targets, fingerprint } of checks) {
      if (column.type !== 'Beziehung') continue;
      const target = current.model.tables.find(
        ({ id }) => id === column.options?.relationTableId,
      );
      if (
        !target ||
        target.kind !== 'Eigene Tabelle' ||
        !readableChain(target, current.model.tables, current.role)
      )
        throw new CrmError('forbidden', 403);
      const ids = [...targets];
      for (let start = 0; start < ids.length; start += 400) {
        const batch = ids.slice(start, start + 400);
        const linked = await businessRows(
          q,
          actor.id,
          profileId,
          scopeId,
          target.id,
        )
          .where('id', 'in', batch)
          .selectAll()
          .orderBy('id')
          .execute();
        if (
          (
            await visibleRows(
              q,
              actor,
              { mandate: scopeId, profileId: profileId },
              linked,
            )
          ).length !== batch.length
        )
          throw new CrmError('forbidden', 403);
        for (const row of linked)
          fingerprint.update(
            JSON.stringify([row.id, row.revision, row.nativeId]),
          );
      }
    }
  }
  return checks.map(({ column, retained, fingerprint }) => ({
    id: column.id,
    retained,
    fingerprint: fingerprint.digest('hex'),
    mandatory: column.options?.mandatory === true,
    write: column.write,
  }));
}
