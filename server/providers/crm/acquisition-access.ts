import type { QueryAdapter, Row } from '@nocobase/db';
import type { Actor } from './authorization.js';
import { CrmError, toText } from './schema.js';
import { roleKey, ROOT_SET } from './roles.js';
import { SAMPLE_MANDATE } from './acquisition-sample.js';

export const mandatePrefix = 'office-acq-';
const day = () => new Date().toISOString().slice(0, 10);
export function activeMandateRole(key: string) {
  return (
    !key.startsWith(mandatePrefix + 'cover-') ||
    key.startsWith(mandatePrefix + 'cover-' + day() + '-')
  );
}
export function mandateOptions(row: Row) {
  const id = toText(row.id),
    title = toText(row.slug) + ' · ' + id.slice(0, 8);
  return [
    { value: mandatePrefix + 'read-' + id, label: title + ' · Lesen' },
    { value: mandatePrefix + 'import-' + id, label: title + ' · Import' },
    {
      value: mandatePrefix + 'cover-' + day() + '-' + id,
      label: title + ' · Importvertretung bis ' + day() + ' 24:00 UTC',
    },
  ];
}
export async function assignmentOptions(q: QueryAdapter) {
  const rows = await q
    .selectFrom('officeAcqMandates')
    .select(['id', 'slug'])
    .where('slug', '!=', SAMPLE_MANDATE)
    .orderBy('slug')
    .execute();
  return rows.flatMap(mandateOptions);
}
export function legacyEnabled(slug: string) {
  return (
    process.env.APP_SAMPLE_DATA !== 'true' &&
    process.env.OFFICE_ACQUISITION_IMPORT === '1' &&
    process.env.OFFICE_ACQUISITION_MANDATE === slug
  );
}
// Explicit user assignments only. A page grant alone never admits a reader.
// Resolve again inside the mutation transaction, including during recovery.
export async function mandateAccess(q: QueryAdapter, actor: Actor) {
  const assignments = await q
    .selectFrom('authorizationPermissionSetAssignments')
    .select(['permissionSetKey', 'id'])
    .where('subjectType', '=', 'user')
    .where('subjectId', '=', actor.id)
    .orderBy('permissionSetKey')
    .execute();
  const held = new Set(assignments.map((r) => toText(r.permissionSetKey)));
  const seller =
    held.has(roleKey('sales-manager')) ||
    held.has(roleKey('sales-representative'));
  const root = held.has(ROOT_SET);
  const privateImport =
    root &&
    process.env.OFFICE_ACQUISITION_IMPORT === '1' &&
    (
      await q
        .selectFrom('user')
        .select('id')
        .where('deletedAt', 'is', null)
        .where('disabledAt', 'is', null)
        .limit(2)
        .execute()
    ).length === 1;
  const operational =
    seller &&
    process.env.APP_SAMPLE_DATA === 'false' &&
    !actor.via &&
    !actor.origin;
  const assignedIds = [...held]
    .filter((key) => key.startsWith(mandatePrefix) && activeMandateRole(key))
    .map((key) => key.slice(-64));
  const read: Row[] = [],
    write = new Set<string>();
  if (!root && (!operational || !assignedIds.length))
    return { read, write, seller, root, privateImport, assignments };
  const data = await q
    .selectFrom('officeAcqMandates')
    .selectAll()
    .where((eb) =>
      eb.or([
        ...(root ? [eb('ownerId', '=', actor.id)] : []),
        ...(assignedIds.length ? [eb('id', 'in', assignedIds)] : []),
      ]),
    )
    .orderBy('slug')
    .execute();
  for (const m of data) {
    const [reader, writer, cover] = mandateOptions(m);
    const own = root && m.ownerId === actor.id;
    const delegated =
      operational &&
      m.slug !== SAMPLE_MANDATE &&
      (held.has(writer.value) || held.has(cover.value));
    if (own || delegated || (operational && held.has(reader.value)))
      read.push(m);
    if (
      delegated ||
      (own && seller && privateImport && legacyEnabled(toText(m.slug)))
    )
      write.add(toText(m.id));
  }
  return { read, write, seller, root, privateImport, assignments };
}
export async function importTarget(
  q: QueryAdapter,
  actor: Actor,
  slug: string,
  privateId: string,
  sample: boolean,
) {
  const access = await mandateAccess(q, actor);
  const matches = access.read.filter((m) => m.slug === slug);
  if (matches.length > 1) throw new CrmError('conflict', 409);
  const id = matches.length ? toText(matches[0].id) : privateId;
  const legacy =
    access.root &&
    id === privateId &&
    (sample
      ? slug === SAMPLE_MANDATE &&
        process.env.APP_SAMPLE_DATA === 'true' &&
        process.env.OFFICE_SAMPLE_ROUND === '1'
      : access.privateImport && legacyEnabled(slug));
  if (!legacy && !access.write.has(id)) throw new CrmError('forbidden', 403);
  if (!access.seller) throw new CrmError('invalidOwner', 400, 'ownerId');
  const currentUser = await q
    .selectFrom('user')
    .select('id')
    .where('id', '=', actor.id)
    .where('disabledAt', 'is', null)
    .where('deletedAt', 'is', null)
    .executeTakeFirst();
  if (!currentUser) throw new CrmError('forbidden', 403);
  const versions = await q
    .selectFrom('authorizationPermissionSets')
    .select(['key', 'revision'])
    .where('key', 'in', [
      'member',
      ...access.assignments.map((a) => toText(a.permissionSetKey)),
    ])
    .orderBy('key')
    .execute();
  return { id, assignments: [access.assignments, versions] };
}
