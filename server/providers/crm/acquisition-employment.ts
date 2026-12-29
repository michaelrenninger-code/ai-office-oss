import type { QueryAdapter, Row } from '@nocobase/db';
import { object, toText, type CrmRecord } from './schema.js';
import { jsonValue } from './values.js';
import type { Employment } from './acquisition-model.js';

// Preserve an explicit cleared flag when following the ledger. It counts
// as active in the CRM, but is a different recorded state from true.
function employmentFlag(value: unknown) {
  return value == null ? null : value !== false && value !== 0;
}

// The CRM change ledger records observed assignments, never an inferred hire
// date. A missing creation record leaves the first start date unknown.
export async function employmentByCompany(
  q: QueryAdapter,
  contacts: CrmRecord[],
  visible: Set<string>,
) {
  const result = new Map<string, Employment[]>();
  const byPerson = new Map<string, Row[]>();
  for (let i = 0; i < contacts.length; i += 400) {
    const rows = await q
      .selectFrom('crmHistory')
      .select(['id', 'recordId', 'createdAt', 'changes', 'previous', 'action'])
      .where('entity', '=', 'contacts')
      .where('action', 'in', ['created', 'updated', 'employed'])
      .where(
        'recordId',
        'in',
        contacts.slice(i, i + 400).map((p) => p.id),
      )
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .execute();
    for (const row of rows) {
      const id = toText(row.recordId);
      const history = byPerson.get(id) ?? [];
      history.push(row);
      byPerson.set(id, history);
    }
  }
  for (const person of contacts) {
    let company = toText(person.companyId),
      flag: boolean | null | undefined = employmentFlag(person.employed);
    let until: string | null = null;
    function emit(start: string | null, id: string) {
      if (flag === false || flag === undefined || !visible.has(company)) return;
      const periods = result.get(company) ?? [];
      periods.push({
        id,
        contactId: person.id,
        name: person.name,
        validFrom: start,
        validTo: until,
      });
      result.set(company, periods);
    }
    const dates = new Map<
      string,
      { id: string; created: boolean; fields: Row; previous: Row }[]
    >();
    for (const row of byPerson.get(person.id) ?? []) {
      const fields = object(jsonValue(row.changes));
      const created = row.action === 'created';
      if (!created && !('companyId' in fields || 'employed' in fields))
        continue;
      const date = toText(row.createdAt);
      const changes = dates.get(date) ?? [];
      changes.push({
        id: toText(row.id),
        created,
        fields,
        previous: object(jsonValue(row.previous) ?? {}),
      });
      dates.set(date, changes);
    }
    for (const [date, changes] of dates) {
      // UUIDs give a stable order but carry no chronology. At a shared
      // timestamp, walk backward through the recorded before/after states.
      const updates = changes.filter((change) => !change.created);
      while (updates.length) {
        const index = updates.findIndex(
          ({ fields }) =>
            (!('companyId' in fields) ||
              toText(fields.companyId) === company) &&
            (!('employed' in fields) ||
              employmentFlag(fields.employed) === flag),
        );
        if (index < 0) break;
        const [{ id, fields, previous }] = updates.splice(index, 1);
        const priorCompany =
          'companyId' in fields ? toText(previous.companyId) : company;
        // A missing before-image cannot establish an earlier active period.
        const priorFlag: boolean | null | undefined = !('employed' in fields)
          ? flag
          : 'employed' in previous
            ? employmentFlag(previous.employed)
            : undefined;
        const wasActive = priorFlag !== false && priorFlag !== undefined;
        const active = flag !== false && flag !== undefined;
        if (company !== priorCompany || active !== wasActive) {
          emit(date, id);
          until = date;
        }
        company = priorCompany;
        flag = priorFlag;
      }
      const creation = changes.find((change) => change.created);
      if (creation) {
        emit(date, creation.id);
        flag = false;
        break;
      }
    }
    emit(null, person.id);
  }
  return result;
}
