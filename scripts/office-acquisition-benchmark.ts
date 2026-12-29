import assert from 'node:assert/strict';
import type { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { arch, platform } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createAppAuthorization } from '@nocobase/app-plugin-authorization/server';
import {
  createDatabaseManager,
  createMigrator,
  InMemoryCollectionMetadataStore,
  type QueryAdapter,
  type Row,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import {
  acquisitionTimeline,
  acquisitionView,
} from '../server/providers/crm/acquisition.js';
import {
  selectTimeline,
  type TimelineInput,
} from '../server/providers/crm/acquisition-timeline.js';
import {
  crmActor,
  registerCrmResources,
} from '../server/providers/crm/authorization.js';
import { entityGrant } from '../server/providers/crm/resources.js';
import { CrmService } from '../server/providers/crm/service.js';
import { scaleBundle } from '../tests/logic/acquisition-scale-fixture.js';

const fixture = scaleBundle();
const operator = 'synthetic-operator';
const foreignOwner = 'synthetic-colleague';
const mandate = 'a'.repeat(64);
const foreignMandate = 'b'.repeat(64);
const at = '2026-12-24T11:00:00.000Z';
const companyId = (copy: number, ref: string) => `company-${copy}-${ref}`;
const contactId = (copy: number, ref: string) => `contact-${copy}-${ref}`;
const resolve = createRequire(import.meta.url).resolve;
const nativeAuthorization = '@nocobase/app-plugin-authorization';

async function insert(q: QueryAdapter, table: string, rows: Row[]) {
  // 50 rows also fit SQLite builds with a 999-bind limit.
  for (let offset = 0; offset < rows.length; offset += 50)
    await q
      .insertInto(table)
      .values(rows.slice(offset, offset + 50))
      .execute();
}

function eventRow(
  id: string,
  eventKey: string,
  cid: string,
  payload: TimelineInput,
  revision = 1,
  mandateId = mandate,
) {
  return {
    id,
    eventKey,
    companyId: cid,
    mandateId,
    at: payload.at,
    revision,
    payload: JSON.stringify(payload),
  };
}

async function populate(q: QueryAdapter, copies: number) {
  await insert(q, 'officeAcqMandates', [
    {
      id: mandate,
      slug: fixture.mandate,
      ownerId: foreignOwner,
      label: fixture.label,
      programIndustries: JSON.stringify(fixture.programIndustries),
    },
    {
      id: foreignMandate,
      slug: 'foreign',
      ownerId: foreignOwner,
      label: 'Foreign synthetic mandate',
      programIndustries: '[]',
    },
  ]);
  let contacts = 0,
    facts = 0,
    participants = 0;
  for (let copy = 0; copy < copies; copy++) {
    const sourceId = 'synthetic-source';
    const nativeCompanies: Row[] = [],
      nativeContacts: Row[] = [],
      members: Row[] = [],
      people: Row[] = [],
      research: Row[] = [];
    for (const [index, company] of fixture.companies.entries()) {
      // F-1 is still in the active mandate but only the colleague can read it.
      const ownerId = index % 20 === 1 ? foreignOwner : operator;
      const id = companyId(copy, company.externalId);
      const ownership = {
        ownerId,
        createdById: ownerId,
        createdAt: at,
        updatedAt: at,
      };
      nativeCompanies.push({
        id,
        name: company.name,
        industry: company.industry,
        status: 'prospect',
        source: 'manual',
        ...ownership,
      });
      members.push({
        id,
        mandateId: mandate,
        companyId: id,
        externalId: `${copy}-${company.externalId}`,
        industry: company.industry,
      });
      for (const contact of company.contacts ?? []) {
        const pid = contactId(copy, contact.externalId);
        nativeContacts.push({
          id: pid,
          name: contact.name,
          jobTitle: contact.jobTitle,
          companyId: id,
          ...ownership,
        });
        people.push({
          id: pid,
          mandateId: mandate,
          companyId: id,
          contactId: pid,
          externalId: `${copy}-${contact.externalId}`,
        });
      }
      for (const fact of company.facts ?? []) {
        const key = `${id}-${fact.key}`;
        research.push({
          id: key,
          factKey: key,
          revision: 1,
          mandateId: mandate,
          companyId: id,
          contactId: fact.contactExternalId
            ? contactId(copy, fact.contactExternalId)
            : '',
          sourceId,
          termId: '',
          kind: fact.kind,
          grade: fact.grade,
          scope: fact.scope,
          state: fact.state,
          label: fact.label,
          detail: fact.detail ?? '',
          address: fact.address ?? '',
          pattern: fact.pattern ?? '',
          observedAt: at,
          createdAt: at,
        });
      }
    }
    await insert(q, 'crmCompanies', nativeCompanies);
    await insert(q, 'crmContacts', nativeContacts);
    await insert(q, 'officeAcqMembers', members);
    await insert(q, 'officeAcqPeople', people);
    await insert(q, 'officeAcqFacts', research);
    contacts += nativeContacts.length;
    facts += research.length;

    const events: Row[] = [],
      edges: Row[] = [];
    for (const event of fixture.events ?? []) {
      const key = `event-${copy}-${event.externalId}`;
      const cid = companyId(copy, event.companyExternalId ?? '');
      events.push(
        eventRow(key, key, cid, {
          ...event,
          kind: 'CRM',
          gmailId: '',
          threadId: '',
          externalId: key,
        }),
      );
      for (const person of event.people) {
        edges.push({
          id: `${copy}-${person.externalId}`,
          eventId: key,
          mandateId: mandate,
          contactId: contactId(copy, person.contactExternalId),
          companyId: companyId(copy, person.companyExternalId),
          payload: JSON.stringify(person),
        });
      }
    }
    await insert(q, 'officeAcqEvents', events);
    await insert(q, 'officeAcqEventPeople', edges);
    participants += edges.length;
  }
  await insert(q, 'officeAcqSources', [
    {
      id: 'synthetic-source',
      mandateId: mandate,
      source: 'https://example.invalid/synthetic',
      locator: 'fixture',
    },
  ]);
  const [event] = fixture.events ?? [];
  assert(event);
  const target = companyId(0, 'F-0');
  const moved = companyId(0, 'F-2');
  // Search a CRM note under the read-only mandate. Mail excerpts require
  // separate permission and an accessible original in the operator's mailbox.
  const marker = {
    ...event,
    kind: 'CRM',
    gmailId: '',
    threadId: '',
    title: 'Synthetic benchmark needle',
    people: [],
  };
  await insert(q, 'officeAcqEvents', [
    eventRow('moved-old', 'moved', target, {
      ...marker,
      title: 'Superseded revision marker',
    }),
    eventRow(
      'moved-new',
      'moved',
      moved,
      { ...marker, at: '2027-01-01T10:00' },
      2,
    ),
    eventRow('hidden-participant', 'hidden-participant', target, marker),
    eventRow('visible-participant', 'visible-participant', target, {
      ...marker,
      at: '2025-01-01T10:00',
    }),
    eventRow('foreign', 'foreign', target, marker, 1, foreignMandate),
  ]);
  const [person] = event.people;
  assert(person);
  await insert(q, 'officeAcqEventPeople', [
    {
      id: 'moved-old-link',
      eventId: 'moved-old',
      mandateId: mandate,
      contactId: contactId(0, 'K-2'),
      companyId: target,
      payload: JSON.stringify(person),
    },
    {
      id: 'hidden-link',
      eventId: 'hidden-participant',
      mandateId: mandate,
      contactId: contactId(0, 'K-1'),
      companyId: target,
      payload: JSON.stringify(person),
    },
    {
      id: 'visible-link',
      eventId: 'visible-participant',
      mandateId: mandate,
      contactId: contactId(0, 'K-2'),
      companyId: moved,
      payload: JSON.stringify(person),
    },
  ]);
  return {
    companies: copies * fixture.companies.length,
    contacts,
    facts,
    eventRevisions: copies * (fixture.events?.length ?? 0) + 5,
    participantEdges: participants + 3,
  };
}

function verifyMandateTimeline(
  events: Awaited<ReturnType<typeof acquisitionTimeline>>,
  copies: number,
) {
  const owns = (externalId: string) => Number(externalId.slice(2)) % 20 !== 1;
  const expected = Array.from({ length: copies }, (_, copy) =>
    (fixture.events ?? [])
      .filter(
        (event) =>
          owns(event.companyExternalId) &&
          event.people.every(
            (person) =>
              owns(person.companyExternalId) && owns(person.contactExternalId),
          ),
      )
      .map((event) => `event-${copy}-${event.externalId}`),
  )
    .flat()
    .sort((a, b) => a.localeCompare(b, 'en'));
  assert.equal(events.length, expected.length + 2);
  assert.equal(events[0]?.id, 'moved');
  assert.equal(events.at(-1)?.id, 'visible-participant');
  assert.equal(new Set(events.map(({ id }) => id)).size, events.length);
  for (const ascending of [true, false]) {
    const actual = selectTimeline(events, {
      query: 'Synthetic event',
      ascending,
    });
    const ordered = ascending ? expected : [...expected].reverse();
    assert.deepEqual(
      actual.map(({ id }) => id),
      ordered,
    );
    for (const offset of [0, 390, 420, ordered.length - 30])
      assert.deepEqual(
        actual.slice(offset, offset + 30).map(({ id }) => id),
        ordered.slice(offset, offset + 30),
      );
  }
  assert.deepEqual(
    selectTimeline(events, { query: 'Superseded revision marker' }),
    [],
  );
  const matches = selectTimeline(events, { query: 'benchmark needle' });
  assert.deepEqual(matches.map(({ id }) => id).sort(), [
    'moved',
    'visible-participant',
  ]);
  assert.equal(
    matches.find(({ id }) => id === 'moved')?.companyId,
    companyId(0, 'F-2'),
  );
  assert.equal(
    matches.find(({ id }) => id === 'visible-participant')?.people[0].contactId,
    contactId(0, 'K-2'),
  );
}

export async function benchmark(
  copies: number,
  scope: 'all' | 'timeline' = 'all',
) {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  try {
    const connection = await db.connect();
    await createMigrator({
      database: db,
      sources: [
        {
          packageName: nativeAuthorization,
          directory: join(
            dirname(resolve(nativeAuthorization + '/package.json')),
            'dist/database/migrations',
          ),
        },
      ],
    }).latest();
    const migrationDirectory = fileURLToPath(
      new URL('../database/main/migrations/', import.meta.url),
    );
    await db
      .createMigrator({ directory: migrationDirectory, packageName: 'crm' })
      .latest();
    const authz = createAppAuthorization({ connection });
    registerCrmResources(authz);
    for (const key of [
      'crm-sales-representative',
      'office-acq-read-' + mandate,
    ]) {
      await authz.permissionSets.create({
        key,
        title: key,
        grants: key.startsWith('crm-')
          ? (['companies', 'contacts', 'opportunities'] as const).map(
              (entity) =>
                entityGrant(entity, { view: { records: 'recordsIOwn' } }),
            )
          : [],
      });
      await authz.permissionSets.assign({
        permissionSet: key,
        subject: { type: 'user', id: operator },
      });
    }
    const sizes = await connection.transaction(({ query }) =>
      populate(query, copies),
    );
    const service = new CrmService(db, authz);
    const actor = crmActor(authz, { id: operator });
    const sql = await connection.client<Pick<EventEmitter, 'on'>>();
    let queries = 0,
      projectionQueries = 0,
      eventRows = 0,
      edgeRows = 0,
      nativeRows = 0,
      maxEventRows = 0,
      maxEdgeRows = 0,
      maxNativeRows = 0;
    sql.on('query', () => queries++);
    sql.on('query-response', (result: unknown, statement: { sql: string }) => {
      if (!Array.isArray(result)) return;
      const table = /\bfrom\s+["`](\w+)["`]/i
        .exec(statement.sql)?.[1]
        ?.replaceAll('_', '')
        .toLowerCase();
      if (table === 'officeacqevents') {
        projectionQueries++;
        eventRows += result.length;
        maxEventRows = Math.max(maxEventRows, result.length);
      }
      if (table === 'officeacqeventpeople') {
        projectionQueries++;
        edgeRows += result.length;
        maxEdgeRows = Math.max(maxEdgeRows, result.length);
      }
      if (
        (table === 'crmcompanies' || table === 'crmcontacts') &&
        !/\bcount\(/i.test(statement.sql)
      ) {
        projectionQueries++;
        nativeRows += result.length;
        maxNativeRows = Math.max(maxNativeRows, result.length);
      }
    });
    async function measure(name: string, read: () => Promise<object>) {
      global.gc?.();
      queries = projectionQueries = eventRows = edgeRows = nativeRows = 0;
      maxEventRows = maxEdgeRows = maxNativeRows = 0;
      const before = process.memoryUsage();
      const start = performance.now();
      const results = await read();
      const milliseconds = Number((performance.now() - start).toFixed(2));
      const after = process.memoryUsage();
      assert(queries > 0, 'Expected observed SQL statements');
      const deltaKiB = (first: number, last: number) =>
        Math.round((last - first) / 1024);
      return {
        name,
        milliseconds,
        heapDeltaKiB: deltaKiB(before.heapUsed, after.heapUsed),
        rssDeltaKiB: deltaKiB(before.rss, after.rss),
        queries,
        projectionQueries,
        eventRows,
        edgeRows,
        nativeRows,
        maxEventRows,
        maxEdgeRows,
        maxNativeRows,
        ...results,
      };
    }
    const cases: Awaited<ReturnType<typeof measure>>[] = [];
    if (scope === 'all')
      cases.push(
        await measure('mandate-list', async () => {
          const view = await acquisitionView(service, actor, fixture.mandate);
          assert.deepEqual(
            view.mandates.map(({ slug }) => slug),
            [fixture.mandate],
          );
          assert.equal(
            view.rows.length,
            copies * fixture.companies.filter((_, i) => i % 20 !== 1).length,
          );
          assert(!view.rows.some(({ id }) => id === companyId(0, 'F-1')));
          return { visible: view.rows.length };
        }),
      );
    let events: Awaited<ReturnType<typeof acquisitionTimeline>> = [];
    const mandateTimeline = await measure(
      'mandate-timeline-search',
      async () => {
        events = await acquisitionTimeline(service, actor, fixture.mandate);
        const matches = selectTimeline(events, { query: 'benchmark needle' });
        return { visible: events.length, matches: matches.length };
      },
    );
    cases.push(mandateTimeline);
    assert(
      mandateTimeline.maxEventRows > 0 && mandateTimeline.maxEventRows <= 400,
      `Expected at most 400 latest event rows per SQL response, saw ${mandateTimeline.maxEventRows}`,
    );
    assert(
      mandateTimeline.maxEdgeRows > 0 && mandateTimeline.maxEdgeRows <= 800,
    );
    assert(
      mandateTimeline.maxNativeRows > 0 && mandateTimeline.maxNativeRows <= 400,
    );
    assert.equal(
      mandateTimeline.eventRows,
      sizes.eventRevisions - 2,
      'Read only current revisions from the selected mandate',
    );
    assert.equal(
      mandateTimeline.edgeRows,
      sizes.participantEdges - 1,
      'Skip links of superseded revisions',
    );
    assert(
      mandateTimeline.projectionQueries <=
        10 * Math.ceil(mandateTimeline.eventRows / 400) + 1,
      `Unexpected per-record query growth: ${mandateTimeline.projectionQueries} data queries`,
    );
    verifyMandateTimeline(events, copies);
    const contact = contactId(0, 'K-2');
    let contactTimeline: Awaited<ReturnType<typeof acquisitionTimeline>> = [];
    const contactCase = await measure('contact-timeline', async () => {
      contactTimeline = await acquisitionTimeline(
        service,
        actor,
        fixture.mandate,
        undefined,
        contact,
      );
      return { visible: contactTimeline.length };
    });
    cases.push(contactCase);
    assert(contactCase.eventRows < mandateTimeline.eventRows);
    assert.deepEqual(
      contactTimeline,
      events.filter((event) =>
        event.people.some((person) => person.contactId === contact),
      ),
    );
    cases.push(
      await measure('foreign-mandate', async () => {
        await assert.rejects(acquisitionTimeline(service, actor, 'foreign'), {
          status: 403,
        });
        return { status: 403 };
      }),
    );
    const report = { copies, sizes, cases };
    if (scope === 'timeline') return report;
    cases.push(
      await measure('company-timeline-search', async () => {
        const events = await acquisitionTimeline(
          service,
          actor,
          fixture.mandate,
          companyId(0, 'F-0'),
        );
        const matches = selectTimeline(events, { query: 'benchmark needle' });
        assert.deepEqual(
          matches.map(({ id }) => id),
          ['visible-participant'],
        );
        assert.equal(matches[0].people[0].contactId, contactId(0, 'K-2'));
        return { visible: events.length, matches: matches.length };
      }),
    );
    const scoped = report.cases.find(
      ({ name }) => name === 'company-timeline-search',
    );
    assert(scoped);
    assert.deepEqual(
      [scoped.eventRows, scoped.edgeRows, scoped.nativeRows],
      [6, 5, 6],
    );
    assert(
      scoped.queries <= 10,
      'Company requests must query the local cohort',
    );
    assert.deepEqual(
      await acquisitionTimeline(
        service,
        actor,
        fixture.mandate,
        companyId(0, 'F-1'),
      ),
      [],
    );
    const linked = await acquisitionTimeline(
      service,
      actor,
      fixture.mandate,
      companyId(0, 'F-0'),
      contactId(0, 'K-2'),
    );
    assert.deepEqual(
      linked.map(({ id }) => id),
      ['visible-participant'],
    );
    return report;
  } finally {
    await db.destroy();
  }
}

if (import.meta.main) {
  assert(global.gc, 'Run with node --expose-gc --import tsx');
  process.env.APP_SAMPLE_DATA = 'false';
  process.env.OFFICE_ACQUISITION_IMPORT = '0';
  const option = process.argv[2];
  assert(
    option === undefined ||
      option === '--timeline' ||
      option === '--timeline-large',
  );
  const scope = option ? 'timeline' : 'all';
  const sizes = option === '--timeline-large' ? [10] : [1, 10];
  const workloads = [];
  for (const copies of sizes) workloads.push(await benchmark(copies, scope));
  console.log(
    JSON.stringify(
      {
        check: 'W7.1-acquisition-scale',
        platform: platform(),
        arch: arch(),
        node: process.version,
        workloads,
      },
      null,
      2,
    ),
  );
}
