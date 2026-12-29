import {z} from 'zod';
import { historyGroups } from './next-archive.js';
import { createHash } from 'node:crypto';
import { statfsSync } from 'node:fs';
import type { QueryAdapter, Row } from '@nocobase/db';
import { CrmError, toText } from './schema.js';
import { ROOT_SET, requireCapability, type Actor } from './authorization.js';
import type { CrmService } from './service.js';
import { zoneOffsetMinutes } from './zone-time.js';

export const versions: Record<string, string> = {
  crm: '2c3296cdaa03a9039fe3f1d46112190ffb9f2c75eb0a50c8f39c0c4c8b9f62a6',
  cases: 'b34c92a68b740fc2bdf0247a47405b43fbe1f1b710440f6a8f24fd725acc46fd',
  research: '9e0ca8616b011d15c06b8f270cb3de2f67d964137f6f833023a6d18e627721d9',
  parts: 'acebd99178302007e88cb39ccf9fa5c2837b2131b53f34035cb2cda8d1e02741',
  mail: '4648f2356ded195d0c7064511833ba9e2eaa4cb5bf3f83ff83f8599df8aa5059',
  tracking: '6673b6c87a00ba4c8254b90a123343a703bc2d4bc94572b8564daf58a7be84ad',
  sales: '6aa9a08276cffc69b6baf57c2f8cbb7bfa91dabe02968b868f572c41f4498758',
  tasks: '2e715052588666e68ea99d20935ed72322ba7ef3f76dac5d1fd82005c26fdb41',
  timeline: '9cb911c734d9b4a25e416c9c1b7c139c8b984a191e4f8f645938c40bf80f17ce',
  reference: '61b3a0c6dc346d2765df34c88e1682058b8704db2a3eb2844bbe28374d9f8076',
};
type Sheet = {
  name: string;
  src: string;
  stamp: string;
  headers: string[];
  rows: [number, string, unknown[]][];
};
const hash = (v: string) => createHash('sha256').update(v).digest('hex');
function check(ok: unknown): asserts ok {
  if (!ok) throw new CrmError('conflict', 409);
}
export async function nextAccess(service: CrmService, a: Actor) {
  if (
    a.origin ||
    a.via ||
    process.env.APP_SAMPLE_DATA !== 'false' ||
    process.env.OFFICE_SAMPLE_ROUND !== '0' ||
    process.env.AI_OFFICE_PREVIEW_AUTOLOGIN !== 'false' ||
    process.env.OFFICE_ACQUISITION_MANDATE !== 'demometal' ||
    process.env.OFFICE_ACQUISITION_IMPORT !== '1'
  )
    throw new CrmError('forbidden', 403);
  const env = process.env;
  const railway =
    env.RAILWAY_SERVICE_ID === '2a2730e1-1cb7-4b2e-a45f-757b657200d1' &&
    env.RAILWAY_ENVIRONMENT_ID === 'e775e1c1-5627-45b8-bb22-7f3a9422ce77' &&
    env.DB_FILENAME === '/data/storage/crm.sqlite' &&
    env.AI_OFFICE_DATA_MODE === 'demometal';
  const mac =
    process.platform === 'darwin' &&
    env.APP_SERVER_HOST === '127.0.0.1' &&
    env.DB_FILENAME?.endsWith('/demometal-private/storage/crm.sqlite');
  if (!railway && !mac) throw new CrmError('forbidden', 403);
  await requireCapability(a, 'manage', 'settings');
  if (
    !(await service.authz.permissionSets.listAssignments(ROOT_SET)).some(
      (p) => p.subject.type === 'user' && p.subject.id === a.id,
    )
  )
    throw new CrmError('forbidden', 403);
  return exclusiveMandate(service.database.query(), a.id);
}

// Recheck on the actual transaction connection, not a second connection.
export async function exclusiveMandate(q: QueryAdapter, actorId: string) {
  const users = await q
    .selectFrom('user')
    .select('id')
    .where('deletedAt', 'is', null)
    .where('disabledAt', 'is', null)
    .execute();
  check(users.length === 1 && String(users[0].id) === actorId);
  const m = await q
    .selectFrom('officeAcqMandates')
    .selectAll()
    .execute();
  check(m.length === 1 && m[0].slug === 'demometal' && m[0].ownerId === actorId);
  return toText(m[0].id);
}
// The workspace must follow the same private gate as the data itself.
// A second active account or mandate can close it without any role change.
export async function visiblePrivateMandate(service: CrmService, actor: Actor) {
  if (process.env.OFFICE_ACQUISITION_MANDATE !== 'demometal') return null;
  try {
    return await nextAccess(service, actor);
  } catch (error) {
    if (error instanceof CrmError && [403, 409].includes(error.status)) return null;
    throw error;
  }
}
function capacity() {
  const disk = statfsSync(process.env.DB_FILENAME!);
  return {
    free: disk.bavail * disk.bsize,
    used: (disk.blocks - disk.bfree) * disk.bsize,
  };
}
function due(value: string) {
  const date = new Date(
    value.replace(' 00:00:00', ' 23:59:59.999').replace(' ', 'T') + 'Z',
  );
  return new Date(
    date.getTime() - zoneOffsetMinutes('Europe/Berlin', date) * 60000,
  ).toISOString();
}
const asMap = (rows: Row[], key = 'id') =>
  new Map(rows.map((r) => [toText(r[key]), r]));
const marker =
  /TEST-[FK]-|demometal-beispiel|\bsynthetisch|fiktiv|\.invalid\b|@example\.|Testprofil|Teststatus|Testunternehmen/i;
export async function reconcile(
  q: QueryAdapter,
  mid: string,
  owner: string,
  domain: string,
  raw: string,
  confirmation?: string,
) {
  check(
    Object.hasOwn(versions, domain) &&
      hash(raw) === versions[domain] &&
      !marker.test(raw),
  );
  const tables = JSON.parse(raw) as Sheet[];
  const before = capacity();
  const load = (table: string) => q.selectFrom(table).selectAll().execute();
  const allMembers = await load('officeAcqMembers'),
    allPeople = await load('officeAcqPeople');
  check(allMembers.length === 815 && allPeople.length === 698);
  const members = asMap(allMembers, 'externalId'),
    people = asMap(allPeople, 'externalId');
  const companies = asMap(await load('crmCompanies')),
    contacts = asMap(await load('crmContacts'));
  check(
    members.size === 815 &&
      people.size === 698 &&
      companies.size === 815 &&
      contacts.size === 698,
  );
  const F = (k: string) => toText(members.get(k)?.companyId),
    K = (k: string) => toText(people.get(k)?.contactId);
  check(
    new Set([...members.keys()].map(F)).size === 815 &&
      new Set([...people.keys()].map(K)).size === 698,
  );
  for (const [key, r] of [...members, ...people]) {
    const native = key.startsWith('F-')
      ? companies.get(F(key))
      : contacts.get(K(key));
    check(
      native &&
        r.mandateId === mid &&
        !marker.test(JSON.stringify(native)) &&
        (!r.contactId || native.companyId === r.companyId),
    );
  }
  const read = () =>
    q
      .selectFrom('officeNextEvidence')
      .selectAll()
      .where('domain', '=', domain)
      .execute();
  const old = asMap(await read()),
    rows: Row[] = [],
    updates: Row[] = [],
    companyUpdates: Row[] = [],
    creates: Row[] = [];
  const nativeTable = domain === 'tasks' ? 'crmTasks' : 'crmOpportunities';
  const existing = asMap(await load(nativeTable));
  const cases = asMap(
    await q
      .selectFrom('officeNextEvidence')
      .selectAll()
      .where('sheet', '=', 'VORGÄNGE')
      .execute(),
    'sourceKey',
  );
  if (!['crm', 'cases'].includes(domain)) check(cases.size === 591);
  if (domain !== 'crm')
    check(
      (
        await q
          .selectFrom('officeNextEvidence')
          .select('id')
          .where('domain', '=', 'crm')
          .execute()
      ).length === 1513,
    );
  const byName = new Map(
    tables.map((t) => [t.name, new Map(t.rows.map(([, key, r]) => [key, r]))]),
  );
  const now = new Date().toISOString();
  const coverage: Record<
    string,
    {
      rows: number;
      populated: number;
      companies: number;
      contacts: number;
      native: number;
    }
  > = {};
  const stats: Record<string, number> = {};
  const pending = new Set<string>();
  let unresolved = 0,
    historical = 0;
  for (const { name: sheet, headers, src, stamp, rows: input } of tables) {
    const info = (coverage[sheet] = {
      rows: input.length,
      populated: 0,
      companies: 0,
      contacts: 0,
      native: 0,
    });
    for (const [line, sourceKey, values] of input) {
      info.populated += values.filter((x) => x != null && x !== '').length;
      const val = (i: number) => toText(values[i]);
      const field = (pattern: RegExp) =>
        val(headers.findIndex((h) => pattern.test(h)));
      const id = hash(JSON.stringify([mid, sheet, sourceKey]));
      const caseKey =
        sheet === 'NEXT Verlauf'
          ? val(15)
          : field(/^(Datensatz-ID|Vorgang-ID|D-ID)$/);
      const trackingKey =
        sheet === 'NEXT Verlauf' ? val(16) : field(/^(Tracking-ID|T-ID)$/);
      const linked = cases.get(caseKey);
      const fk = field(/^(Firma-ID|F-ID|Eigene F-ID)( |$)/);
      const kk =
        sheet === 'NEXT Verlauf' ? val(7) : field(/^(Kontakt-ID|K-ID)( |$)/);
      let companyId = F(fk),
        contactId = K(kk),
        nativeId = '';
      if (kk && !contactId) unresolved++;
      else if (fk && !companyId) pending.add(id);
      if (!fk) companyId = toText(linked?.companyId);
      if (!kk && companyId && linked?.companyId === companyId)
        contactId = toText(linked.contactId);
      if (sheet === 'FIRMEN') {
        const company = companies.get(companyId);
        check(company);
        const patch: Row = { id: companyId };
        if (val(2) && !company.website) {
          const url = new URL('https://' + val(2));
          check(!url.username && !url.password && url.hostname.includes('.'));
          patch.website = 'https://' + val(2);
        }
        if (val(5) && !company.description) patch.description = val(5);
        if (Object.keys(patch).length > 1) {
          check(!old.has(id));
          companyUpdates.push(patch);
        }
      }
      if (sheet === 'KONTAKTE') {
        const c = contacts.get(contactId);
        check(c && companyId && c.companyId === companyId);
        const left = /histor/i.test(val(13)) || val(30) === 'Ausgeschieden';
        if (left) historical++;
        const patch: Row = { id: contactId };
        if (val(4) && !c.jobTitle) patch.jobTitle = val(4);
        if (val(7) && !c.phone) patch.phone = val(7);
        if (val(7) && c.phone) check(val(7) === c.phone);
        if (left && c.employed) {
          check(
            !c.updatedAt ||
              !c.createdAt ||
              toText(c.updatedAt) === toText(c.createdAt),
          );
          patch.employed = false;
        }
        // A stored recipient requires manual adjudication. Source addresses are never send targets.
        check(!c.email);
        if (Object.keys(patch).length > 1) {
          check(!old.has(id));
          updates.push(patch);
        }
      }
      if (sheet === 'POSITIONEN' || sheet === 'ANGEBOTE') {
        const rfq =
          sheet === 'POSITIONEN'
            ? val(1)
            : toText(byName.get('POSITIONEN')?.get(val(1))?.[1]);
        companyId = F(toText(byName.get('ANFRAGEN')?.get(rfq)?.[1]));
      }
      if (sheet === 'AUFGABEN' || sheet === 'CHANCEN') {
        const task = sheet === 'AUFGABEN';
        nativeId = 'hv15-' + id.slice(0, 31);
        const status = val(9);
        if (task)
          check(
            ['Offen', 'In Arbeit', 'Wartet DEMOMETAL', 'Verworfen'].includes(status),
          );
        else check(val(7) === 'Qualifizierung' && companyId);
        const record: Row = {
          id: nativeId,
          ownerId: owner,
          createdById: owner,
          companyId: companyId || null,
          createdAt: now,
          updatedAt: now,
          ...(task
            ? {
                name: val(4).slice(0, 255),
                description: val(4) + '\n' + val(5) + ' · ' + status,
                result: val(11),
                status: status === 'Verworfen' ? 'cancelled' : 'open',
                priority: val(6).toLowerCase(),
                dueAt: due(val(7)),
              }
            : {
                name: val(3),
                stage: 'qualification',
                source: 'other',
                description: val(11),
              }),
        };
        const current = existing.get(nativeId);
        if (current)
          check(old.has(id) && current.companyId === record.companyId);
        else {
          check(!old.has(id));
          creates.push(record);
        }
      }
      const taskKey = field(/^(A-ID|Aufgabe)( |$)/);
      const eventKey = field(/^TL-ID/);
      const mailKey =
        sheet === 'KORRESPONDENZ'
          ? val(12)
          : sheet === 'MAILJOURNAL 2027'
            ? val(9)
            : field(/^Gmail-ID$/);
      const row: Row = {
        id,
        mandateId: mid,
        domain,
        companyId,
        contactId,
        otherCompanyId: F(field(/^F-ID (B|Ziel)$/)),
        otherContactId: K(field(/^K-ID neu$/)),
        nativeId,
        sheet,
        sourceKey,
        taskKey,
        caseKey,
        trackingKey,
        eventKey,
        mailKey,
        payload: JSON.stringify({ src, stamp, line, headers, values }),
      };
      info.contacts += Number(Boolean(contactId));
      info.companies += Number(Boolean(companyId));
      info.native += Number(Boolean(nativeId));
      rows.push(row);
    }
  }
  let archived = 0;
  if (pending.size) {
    const groups = await historyGroups(q, mid, { domain, rows });
    for (const group of groups)
      for (const row of group.rows)
        if (pending.delete(toText(row.id))) archived++;
    unresolved += pending.size;
  }
  if (domain === 'crm') {
    check(historical === 127);
    const contactsInput = tables[1].rows;
    for (const [name, index] of [
      ['phones', 7],
      ['originalEmails', 8],
      ['candidates', 9],
      ['emailStatus', 10],
      ['personStatus', 13],
    ] as const)
      stats[name] = contactsInput.filter(([, , r]) => !!r[index]).length;
    stats.locations = tables[0].rows.filter(([, , r]) => !!r[31]).length;
    check(
      stats.phones === 205 &&
        stats.originalEmails === 600 &&
        stats.candidates === 18 &&
        stats.emailStatus === 698 &&
        stats.personStatus === 698 &&
        stats.locations === 419,
    );
  }
  if (domain === 'mail') {
    stats.uniqueReferences = new Set(
      rows.map((r) => r.mailKey).filter(Boolean),
    ).size;
    stats.originals = tables[0].rows.filter(
      ([, , v]) => v[23] === 'ORIGINAL',
    ).length;
  }
  if (domain === 'timeline') {
    const events = await q
      .selectFrom('officeAcqEvents')
      .selectAll()
      .where('mandateId', '=', mid)
      .execute();
    const links = await q
      .selectFrom('officeAcqEventPeople')
      .selectAll()
      .where('mandateId', '=', mid)
      .execute();
    const byKey = new Map(
      events.map((r) => [z.object({externalId:z.string()}).parse(JSON.parse(toText(r.payload))).externalId, r]),
    );
    const byLink = new Map(
      links.map((r) => [z.object({externalId:z.string()}).parse(JSON.parse(toText(r.payload))).externalId, r]),
    );
    stats.events = events.length;
    stats.people = links.length;
    stats.eventMatches = rows.filter(
      (r) =>
        r.sheet === 'NEXT Verlauf' &&
        byKey.get(toText(r.sourceKey))?.companyId === r.companyId,
    ).length;
    stats.personMatches = rows.filter(
      (r) =>
        r.sheet === 'NEXT Personen' &&
        byLink.get(toText(r.sourceKey))?.contactId === r.contactId,
    ).length;
    const tasks = await q
      .selectFrom('officeNextEvidence')
      .select(['taskKey', 'nativeId'])
      .where('sheet', '=', 'AUFGABEN')
      .execute();
    const keys = new Set(tasks.filter((t) => t.nativeId).map((t) => t.taskKey));
    const mail = await q
      .selectFrom('officeNextEvidence')
      .select('mailKey')
      .where('domain', '=', 'mail')
      .execute();
    const gmail = new Set(mail.map((m) => m.mailKey));
    stats.taskLinks = rows.filter(
      (r) => r.sheet === 'NEXT Verlauf' && r.taskKey && keys.has(r.taskKey),
    ).length;
    stats.mailLinks = rows.filter(
      (r) => r.sheet === 'NEXT Verlauf' && r.mailKey && gmail.has(r.mailKey),
    ).length;
  }
  const same = (a: Row, b?: Row) =>
    b && Object.keys(a).every((k) => a[k] === b[k]);
  check(
    old.size === 0 ||
      (old.size === rows.length &&
        rows.every((r) => same(r, old.get(String(r.id))))),
  );
  if (domain === 'tasks' || domain === 'sales')
    check(existing.size + creates.length === (domain === 'tasks' ? 186 : 1));
  const token = hash(
    JSON.stringify([
      mid,
      versions[domain],
      old.size,
      companyUpdates,
      updates,
      creates.map((r) => r.id),
      rows.map((r) => [r.companyId, r.contactId]),
    ]),
  );
  if (confirmation !== undefined) {
    check(
      token === confirmation &&
        before.free > 64 * 1024 * 1024 + Buffer.byteLength(raw) * 6,
    );
    if (!old.size)
      for (let i = 0; i < rows.length; i += 40)
        await q
          .insertInto('officeNextEvidence')
          .values(rows.slice(i, i + 40))
          .execute();
    for (const { id, ...patch } of companyUpdates)
      await q
        .updateTable('crmCompanies')
        .set(patch)
        .where('id', '=', String(id))
        .execute();
    for (const { id, ...patch } of updates)
      await q
        .updateTable('crmContacts')
        .set(patch)
        .where('id', '=', String(id))
        .execute();
    for (const record of creates)
      await q.insertInto(nativeTable).values(record).execute();
    const saved = asMap(await read());
    check(
      saved.size === rows.length &&
        rows.every((r) => same(r, saved.get(String(r.id)))),
    );
    const reread = asMap(await load(nativeTable));
    for (const record of creates) {
      const actual = reread.get(String(record.id));
      check(actual);
      for (const [key, v] of Object.entries(record))
        check(toText(actual[key]) === toText(v));
    }
    if (domain === 'crm') {
      const writtenCompanies = asMap(await load('crmCompanies'));
      for (const patch of companyUpdates)
        check(same(patch, writtenCompanies.get(String(patch.id))));
      const result = asMap(await load('crmContacts'));
      for (const [, key, v] of tables[1].rows) {
        const c = result.get(K(key));
        check(
          c &&
            c.companyId === F(toText(v[1])) &&
            (!v[7] || c.phone === v[7]) &&
            !c.email,
        );
        if (/histor/i.test(toText(v[13])) || v[30] === 'Ausgeschieden')
          check(!c.employed);
      }
      for (const patch of updates) {
        const actual = result.get(String(patch.id));
        check(
          actual &&
            (!patch.jobTitle || actual.jobTitle === patch.jobTitle) &&
            (!patch.phone || actual.phone === patch.phone) &&
            (patch.employed !== false || !actual.employed),
        );
      }
    }
  }
  return {
    token,
    coverage,
    stats,
    before,
    after: capacity(),
    rows: rows.length,
    unresolved,
    archived,
    historical,
    updates: updates.length + companyUpdates.length,
    creates: creates.length,
    inserted: rows.length - old.size,
    committed: confirmation !== undefined,
  };
}
