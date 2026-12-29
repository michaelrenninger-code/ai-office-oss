// @vitest-environment node
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
  type Row,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import acquisition from '../../database/main/migrations/202612240001_office_acquisition.js';
import bindings from '../../database/main/migrations/202612260023_office_profile_bindings.js';
import business from '../../database/main/migrations/202612280004_office_business_records.js';
import follow from '../../database/main/migrations/202612290003_office_acq_follow.js';
import native from '../../database/main/migrations/202612280005_office_native_records.js';
import { mandateOptions } from '../../server/providers/crm/acquisition-access.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import {
  calloffCheck,
  priceCheck,
} from '../../server/providers/crm/office-commercial-checks.js';
import { visitBatchCheck } from '../../server/providers/crm/office-visit-batch-checks.js';
import { demometalCheck } from '../../server/providers/crm/office-demometal-checks.js';
import { fenceBusinessProfile } from '../../server/providers/crm/office-business-records.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { readCrmOriginals } from '../../server/providers/crm/office-original-crm.js';

it('resolves exact contacts within an authorized profile, versions the source and honors revoked access', async () => {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  try {
    await db.connect();
    const builder = db.builder();
    for (const migration of [
      profiles,
      ledger,
      acquisition,
      bindings,
      business,
      native,
      follow,
    ])
      await migration.up({ builder } as never);
    for (const [table, fields] of Object.entries({
      user: ['id', 'disabledAt', 'deletedAt'],
      authorizationPermissionSetAssignments: [
        'id',
        'subjectId',
        'subjectType',
        'permissionSetKey',
      ],
      authorizationPermissionSets: ['key', 'revision'],
      userPreferences: ['userId', 'key', 'value', 'updatedAt'],
      crmCompanies: ['id', 'name', 'updatedAt'],
      crmOpportunities: ['id', 'companyId', 'contacts', 'updatedAt'],
      crmTasks: [
        'id',
        'name',
        'companyId',
        'opportunityId',
        'leadId',
        'status',
        'followUp',
        'updatedAt',
      ],
      crmContacts: [
        'id',
        'name',
        'companyId',
        'jobTitle',
        'ownerId',
        'employed',
        'email',
        'updatedAt',
      ],
    }))
      await builder.createCollection(table, (collection) => {
        for (const field of fields) {
          if (field === 'employed') collection.boolean(field);
          else collection.string(field);
        }
      });
    const q = db.query();
    const insert = (table: string, value: Row) =>
      q.insertInto(table).values(value).execute();
    const id = randomUUID();
    const profileId = randomUUID();
    const mandateId = 'a'.repeat(64);
    const otherMandate = 'b'.repeat(64);
    const mandate = {
      id: mandateId,
      ownerId: id,
      slug: 'synthetic',
      label: 'Synthetisch',
      programIndustries: [],
    };
    await insert('user', { id });
    await insert('officeAcqMandates', mandate);
    await insert('officeAcqMandates', {
      ...mandate,
      id: otherMandate,
      slug: 'foreign',
    });
    for (const key of [
      'crm-sales-representative',
      mandateOptions(mandate)[0].value,
    ]) {
      await insert('authorizationPermissionSets', { key, revision: '1' });
      await insert('authorizationPermissionSetAssignments', {
        id: randomUUID(),
        permissionSetKey: key,
        subjectId: id,
        subjectType: 'user',
      });
    }
    await insert('officeProfileData', {
      ownerId: id,
      profileId,
      revision: 1,
      model: { tables: [], receipts: [] },
    });
    await insert('userPreferences', {
      userId: id,
      key: profileRightsKey(profileId),
      value: JSON.stringify({
        'Rolle der Testperson': 'Leser',
        'Aktionen je Profil': 'Tabelle lesen, Mailtext',
      }),
    });

    const updatedAt = '2026-04-04T10:00:00.000Z';
    const company = randomUUID();
    const otherCompany = randomUUID();
    const hiddenCompany = randomUUID();
    for (const [companyId, scope, name] of [
      [company, mandateId, 'Testfirma'],
      [otherCompany, mandateId, 'Zweite Firma'],
      [hiddenCompany, otherMandate, 'Fremder Bereich'],
    ]) {
      await insert('crmCompanies', { id: companyId, name, updatedAt });
      await insert('officeAcqMembers', {
        id: randomUUID(),
        companyId,
        mandateId: scope,
        externalId: companyId,
        industry: 'Test',
      });
    }
    const contact = randomUUID();
    const sameName = randomUUID();
    const otherContact = randomUUID();
    const hiddenContact = randomUUID();
    const staleContact = randomUUID();
    for (const [contactId, companyId, scope, assignedCompany] of [
      [contact, company, mandateId, company],
      [sameName, company, mandateId, company],
      [otherContact, otherCompany, mandateId, otherCompany],
      [hiddenContact, hiddenCompany, otherMandate, hiddenCompany],
      [staleContact, otherCompany, mandateId, company],
    ]) {
      await insert('crmContacts', {
        id: contactId,
        name: 'Fiktive Person',
        companyId,
        jobTitle: 'Einkauf',
        employed: true,
        ownerId: id,
        email: 'private@example.invalid',
        updatedAt,
      });
      await insert('officeAcqPeople', {
        id: randomUUID(),
        companyId: assignedCompany,
        mandateId: scope,
        externalId: contactId,
        contactId,
      });
    }
    const previousTask = randomUUID(),
      visitTask = randomUUID(),
      followingTask = randomUUID(),
      exactTask = randomUUID();
    const marks = {
      companies: [company, otherCompany],
      contacts: [contact, sameName, otherContact, staleContact],
      tasks: [previousTask, visitTask, followingTask, exactTask],
    };
    await insert('officeProfileBindings', {
      id: profileId,
      ownerId: id,
      scope: mandateId,
      revision: 1,
      config: { ...marks, id: profileId, scope: mandateId, draft: false },
    });
    let fields = [
      'id',
      'name',
      'companyId',
      'updatedAt',
      'jobTitle',
      'email',
      'ownerId',
      'contacts',
      'opportunityId',
      'leadId',
      'followUp',
      'status',
    ];
    let deniedContact: string | undefined;
    let deniedCompany: string | undefined;
    let deniedTask: string | undefined;
    let crmPage = true;
    let checkingCrmPage: (() => Promise<void>) | undefined;
    let authorizing: ((resource: string) => Promise<void>) | undefined;
    const actor = {
      id,
      locale: 'de-DE',
      scope: {
        identity: { principal: { type: 'user', id } },
        can: async ({ resource }: { resource: { id: string } }) => {
          if (resource.id !== 'crm-record') return true;
          await checkingCrmPage?.();
          return crmPage;
        },
        authorize: async ({ resource }: { resource: { id: string } }) => {
          const hidden =
            resource.id === 'crmContacts'
              ? deniedContact
              : resource.id === 'crmCompanies'
                ? deniedCompany
                : resource.id === 'crmTasks'
                  ? deniedTask
                  : undefined;
          await authorizing?.(resource.id);
          return {
            effect: 'conditional',
            conditions: {
              type: 'database',
              fields,
              scope: hidden
                ? {
                    root: {
                      kind: 'group',
                      logic: 'and',
                      items: [
                        {
                          kind: 'condition',
                          path: ['id'],
                          operator: '$ne',
                          value: hidden,
                        },
                      ],
                    },
                  }
                : true,
            },
          };
        },
      },
    } as unknown as Actor;
    const request = { db, actor, profileId, check: 'demometal-employer' as const };
    const companyContext = {
      ...request,
      context: { entity: 'companies' as const, id: company },
    };
    const contactContext = {
      ...request,
      context: { entity: 'contacts' as const, id: contact },
    };
    async function readWithProof(
      request: Parameters<typeof readCrmOriginals>[0],
      drawing?: string,
    ) {
      const verifiers: (() => Promise<boolean>)[] = [];
      const selected = await readCrmOriginals(request, drawing, (verify) =>
        verifiers.push(verify),
      );
      expect(verifiers).toHaveLength(1);
      return { selected, verify: verifiers[0] };
    }
    function changeAtOutput(change: () => void | Promise<void>) {
      let checks = 0;
      checkingCrmPage = async () => {
        if (++checks !== 2) return;
        checkingCrmPage = undefined;
        await change();
      };
    }
    const discovered = await readCrmOriginals(request);
    expect(discovered.map((row) => row.id).sort()).toEqual(
      [contact, sameName, otherContact].sort(),
    );
    const scoped = await readCrmOriginals(companyContext);
    expect(scoped.map((row) => row.id).sort()).toEqual(
      [contact, sameName].sort(),
    );
    const [original] = await readCrmOriginals(contactContext);
    expect(original).toMatchObject({
      id: contact,
      label: 'Fiktive Person · Testfirma · Einkauf',
      kind: 'crm',
      fields: {
        contactId: contact,
        companyId: company,
        identityRef: `crm:contacts:${contact}`,
        roles: [],
      },
      refs: [`crm:contacts:${contact}`, `crm:companies:${company}`],
    });
    expect(JSON.stringify(discovered)).not.toContain('private@example.invalid');
    expect(await readCrmOriginals(contactContext)).toEqual([original]);
    await q
      .updateTable('crmContacts')
      .set({
        jobTitle: 'Leitung Einkauf',
        updatedAt: '2026-04-05T10:00:00.000Z',
      })
      .where('id', '=', contact)
      .execute();
    const [revised] = await readCrmOriginals(contactContext);
    expect(revised.version).not.toEqual(original.version);
    expect(revised.label).toContain('Leitung Einkauf');
    fields = fields.filter((field) => field !== 'jobTitle');
    const [restricted] = await readCrmOriginals(contactContext);
    expect(restricted.label).toBe('Fiktive Person · Testfirma');
    expect(restricted.version).not.toEqual(revised.version);
    const employers = randomUUID();
    const roles = randomUUID();
    const field = (
      name: string,
      type: string,
      fieldEN: string,
      visible = ['Vertrieb', 'Leitung'],
    ) => ({
      name,
      type,
      id: randomUUID(),
      read: true,
      write: true,
      options: {
        fieldEN,
        choices: '',
        currency: '',
        relation: '',
        mandatory: false,
        initial: '',
        recordValue: '',
        visible,
        legacy: false,
      },
    });
    const companyField = field('Firma', 'Beziehung', 'employment.company');
    const roleField = field('Rolle', 'Text', 'employment.role');
    const from = field('Beginn', 'Datum', 'employment.start');
    const until = field('Ende', 'Datum', 'employment.end');
    const model = {
      tables: [
        {
          id: employers,
          kind: 'Eigene Tabelle',
          name: 'Arbeitgeber',
          fields: [
            {
              id: randomUUID(),
              name: 'Vermerk',
              type: 'Text',
              read: true,
              write: true,
            },
          ],
        },
        {
          id: roles,
          kind: 'Eigene Tabelle',
          name: 'Rollenakte',
          fields: [
            {
              ...companyField,
              options: {
                ...companyField.options,
                relation: 'Arbeitgeber',
                relationTableId: employers,
              },
            },
            roleField,
            from,
            until,
          ],
        },
      ],
      receipts: [],
    };
    await q
      .updateTable('officeProfileData')
      .set({ model, revision: 2 })
      .where('profileId', '=', profileId)
      .execute();
    const businessRow = {
      ownerId: id,
      profileId,
      scopeId: mandateId,
      revision: 1,
      schemaRevision: 2,
      name: 'Synthetische Originalzeile',
    };
    async function employerLink(nativeCompanyId: string) {
      const record = randomUUID();
      await insert('officeBusinessRecords', {
        ...businessRow,
        id: record,
        tableId: employers,
        nativeEntity: 'companies',
        nativeId: nativeCompanyId,
        nativeCompanyId,
        values: {},
      });
      return record;
    }
    const firstEmployer = await employerLink(otherCompany);
    const currentEmployer = await employerLink(company);
    const hiddenEmployer = await employerLink(hiddenCompany);
    async function roleRecord(
      nativeId: string,
      employerRecord: string,
      title: string,
      start: string,
      end?: string,
    ) {
      const record = randomUUID();
      await insert('officeBusinessRecords', {
        ...businessRow,
        id: record,
        tableId: roles,
        nativeEntity: 'contacts',
        nativeId,
        nativeCompanyId: company,
        values: {
          [companyField.id]: employerRecord,
          [roleField.id]: title,
          [from.id]: start,
          ...(end && { [until.id]: end }),
        },
      });
      return record;
    }
    const previousRole = await roleRecord(
      contact,
      firstEmployer,
      'Projektleitung',
      '2022-01-03',
      '2025-03-31',
    );
    const currentRole = await roleRecord(
      contact,
      currentEmployer,
      'Leitung Einkauf',
      '2025-04-01',
    );
    await roleRecord(
      sameName,
      currentEmployer,
      'Fremder Kontakt',
      '2025-04-01',
    );
    const [periods] = await readCrmOriginals(contactContext);
    expect(periods.fields.roles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          companyId: otherCompany,
          contactId: contact,
          role: 'Projektleitung',
          from: '2022-01-03',
          until: '2025-03-31',
        }),
        expect.objectContaining({
          companyId: company,
          contactId: contact,
          role: 'Leitung Einkauf',
          from: '2025-04-01',
        }),
      ]),
    );
    expect(periods.fields.roles).toHaveLength(2);
    expect(periods.refs).toContain(
      `profile:records:${profileId}:${roles}:${previousRole}`,
    );
    const assessEmployer = (source: typeof periods) =>
      demometalCheck('demometal-employer', {
        ...source.fields,
        messages: [
          {
            contactId: contact,
            companyId: company,
            date: '2026-06-05',
            kind: 'objection',
            ref: 'W4',
          },
          {
            contactId: sameName,
            companyId: company,
            date: '2026-06-06',
            kind: 'reply',
            ref: 'W5',
          },
        ],
      });
    expect(assessEmployer(periods)).toMatchObject({
      branch: 'employer-change-supported',
      values: {
        contactStop: { ref: 'W4', blocked: true },
        history: [expect.objectContaining({ companyId: otherCompany })],
        currentRole: { companyId: company, role: 'Leitung Einkauf' },
      },
    });
    const chronologicalProof = await readWithProof(contactContext);
    expect(chronologicalProof.selected).toEqual([periods]);
    expect(await chronologicalProof.verify()).toBe(true);
    const otherPersonContext = {
      ...contactContext,
      context: { entity: 'contacts' as const, id: otherContact },
    };
    const noHistoryProof = await readWithProof(otherPersonContext);
    expect(noHistoryProof.selected[0].fields.roles).toEqual([]);
    const firstObservedRole = await roleRecord(
      otherContact,
      firstEmployer,
      'Erste belegte Rolle',
      '2025-04-01',
    );
    await q
      .updateTable('officeBusinessRecords')
      .set({ nativeCompanyId: otherCompany })
      .where('id', '=', firstObservedRole)
      .execute();
    expect(await noHistoryProof.verify()).toBe(false);
    expect(
      (await readCrmOriginals(otherPersonContext))[0].fields.roles,
    ).toHaveLength(1);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', firstObservedRole)
      .execute();
    expect(await noHistoryProof.verify()).toBe(true);
    const earlierRole = await roleRecord(
      contact,
      currentEmployer,
      'Technische Leitung',
      '2019-01-03',
      '2021-12-31',
    );
    expect(await chronologicalProof.verify()).toBe(false);
    const [threeSequential] = await readCrmOriginals(contactContext);
    expect(assessEmployer(threeSequential)).toMatchObject({
      branch: 'employer-change-supported',
      values: {
        history: [
          expect.objectContaining({ role: 'Technische Leitung' }),
          expect.objectContaining({ role: 'Projektleitung' }),
        ],
      },
    });
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', earlierRole)
      .execute();
    expect(await chronologicalProof.verify()).toBe(true);
    let overlap = '';
    changeAtOutput(async () => {
      overlap = await roleRecord(
        contact,
        firstEmployer,
        'Fortgesetzte Altrolle',
        '2024-01-01',
        '2025-04-01',
      );
    });
    const [changedDuringRead] = await readCrmOriginals(contactContext);
    expect(changedDuringRead.fields.roles).toEqual([]);
    expect(assessEmployer(changedDuringRead)).toMatchObject({
      branch: 'employer-change-unconfirmed',
      values: { contactStop: { ref: 'W4', blocked: true } },
    });
    expect(await chronologicalProof.verify()).toBe(false);
    const [overlapped] = await readCrmOriginals(contactContext);
    expect(overlapped.fields.roles).toHaveLength(3);
    expect(assessEmployer(overlapped)).toMatchObject({
      branch: 'employer-change-unconfirmed',
      values: { contactStop: { ref: 'W4', blocked: true } },
    });
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', overlap)
      .execute();
    expect(await chronologicalProof.verify()).toBe(true);
    const duplicate = await roleRecord(
      contact,
      currentEmployer,
      'Leitung Einkauf',
      '2025-04-01',
    );
    expect(await chronologicalProof.verify()).toBe(false);
    const [duplicated] = await readCrmOriginals(contactContext);
    expect(duplicated.fields.roles).toHaveLength(3);
    expect(assessEmployer(duplicated)?.branch).toBe(
      'employer-change-unconfirmed',
    );
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', duplicate)
      .execute();

    const transferredPrior = {
      [companyField.id]: currentEmployer,
      [roleField.id]: 'Projektleitung',
      [from.id]: '2022-01-03',
      [until.id]: '2025-03-31',
    };
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: transferredPrior })
      .where('id', '=', previousRole)
      .execute();
    await q
      .updateTable('officeBusinessRecords')
      .set({
        values: {
          [companyField.id]: firstEmployer,
          [roleField.id]: 'Leitung Einkauf',
          [from.id]: '2025-04-01',
        },
      })
      .where('id', '=', currentRole)
      .execute();
    const [differentCurrentEmployer] = await readCrmOriginals(contactContext);
    expect(assessEmployer(differentCurrentEmployer)).toMatchObject({
      branch: 'employer-change-supported',
      values: {
        currentRole: { companyId: otherCompany },
        contactStop: { ref: 'W4' },
      },
    });
    await q
      .updateTable('officeBusinessRecords')
      .set({
        values: { ...transferredPrior, [companyField.id]: firstEmployer },
      })
      .where('id', '=', previousRole)
      .execute();
    await q
      .updateTable('officeBusinessRecords')
      .set({
        values: {
          [companyField.id]: currentEmployer,
          [roleField.id]: 'Leitung Einkauf',
          [from.id]: '2025-04-01',
        },
      })
      .where('id', '=', currentRole)
      .execute();

    const [afterRollback] = await readCrmOriginals(contactContext);
    expect(afterRollback).toEqual(periods);
    await q
      .updateTable('officeBusinessRecords')
      .set({ nativeCompanyId: otherCompany })
      .where('id', '=', previousRole)
      .execute();
    const [staleBinding] = await readCrmOriginals(contactContext);
    expect(staleBinding.fields.roles).toEqual([]);
    expect(assessEmployer(staleBinding)?.branch).toBe(
      'employer-change-unconfirmed',
    );
    await q
      .updateTable('officeBusinessRecords')
      .set({ nativeCompanyId: company })
      .where('id', '=', previousRole)
      .execute();
    deniedCompany = otherCompany;
    const [withdrawnHistory] = await readCrmOriginals(contactContext);
    expect(withdrawnHistory.fields.roles).toEqual([]);
    expect(withdrawnHistory.refs).toEqual([
      `crm:contacts:${contact}`,
      `crm:companies:${company}`,
    ]);
    expect(assessEmployer(withdrawnHistory)).toMatchObject({
      branch: 'employer-change-unconfirmed',
      values: { contactStop: { ref: 'W4' } },
    });
    deniedCompany = undefined;
    expect(await readCrmOriginals(contactContext)).toEqual([periods]);
    await q
      .updateTable('officeBusinessRecords')
      .set({ revision: 2 })
      .where('id', '=', previousRole)
      .execute();
    expect((await readCrmOriginals(contactContext))[0].version).not.toEqual(
      periods.version,
    );
    const crossMandate = await roleRecord(
      contact,
      hiddenEmployer,
      'Fremder Arbeitgeber',
      '2020-04-01',
      '2021-04-01',
    );
    expect((await readCrmOriginals(contactContext))[0].fields.roles).toEqual(
      [],
    );
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', crossMandate)
      .execute();
    const roleTable = model.tables.find(({ id }) => id === roles)!;
    const competingModel = {
      ...model,
      tables: [
        ...model.tables,
        {
          ...roleTable,
          id: randomUUID(),
          name: 'Weitere Rollenakte',
          restricted: 'Eigentümer',
          fields: roleTable.fields.map((item) => ({
            ...item,
            id: randomUUID(),
          })),
        },
      ],
    };
    await q
      .updateTable('officeProfileData')
      .set({ model: competingModel, revision: 3 })
      .where('profileId', '=', profileId)
      .execute();
    const [partialHistory] = await readCrmOriginals(contactContext);
    expect(partialHistory.fields.roles).toEqual([]);
    expect(assessEmployer(partialHistory)?.branch).toBe(
      'employer-change-unconfirmed',
    );
    await q
      .updateTable('officeProfileData')
      .set({
        revision: 3,
        model: {
          ...model,
          tables: model.tables.map((table) => ({
            ...table,
            fields: table.fields.map((item) =>
              item.id === until.id ? { ...until, read: false } : item,
            ),
          })),
        },
      })
      .where('profileId', '=', profileId)
      .execute();
    expect((await readCrmOriginals(contactContext))[0].fields.roles).toEqual(
      [],
    );

    const exactDeal = randomUUID();
    const ambiguousDeal = randomUUID();

    for (const [deal, participants] of [
      [exactDeal, [contact]],
      [ambiguousDeal, [contact, sameName]],
    ] as const)
      await insert('crmOpportunities', {
        id: deal,
        companyId: company,
        updatedAt,
        contacts: JSON.stringify(
          participants.map((contactId) => ({ contactId })),
        ),
      });
    for (const [taskId, opportunityId, status, followUp] of [
      [exactTask, exactDeal, 'open', 'revisit'],
      [randomUUID(), exactDeal, 'completed', 'revisit'],
      [randomUUID(), exactDeal, 'open', 'regularTask'],
      [randomUUID(), ambiguousDeal, 'open', 'revisit'],
      [randomUUID(), null, 'open', 'revisit'],
    ])
      await insert('crmTasks', {
        id: taskId,
        companyId: company,
        opportunityId,
        status,
        updatedAt,
        followUp,
      });
    const followRequest = {
      ...contactContext,
      check: 'demometal-follow-up' as const,
    };
    const [followUp] = await readCrmOriginals(followRequest);
    expect(followUp.fields).toEqual({
      contactId: contact,
      companyId: company,
      identityRef: `crm:contacts:${contact}`,
      messages: [],
      responsibility: {
        contactId: contact,
        companyId: company,
        userId: id,
        ref: `crm:contacts:${contact}`,
      },
      tasks: {
        ref: `crm:tasks:${exactTask}`,
        items: [
          {
            id: exactTask,
            contactId: contact,
            companyId: company,
            ref: `crm:tasks:${exactTask}`,
            open: true,
          },
        ],
      },
    });
    expect(followUp.refs).toContain(`crm:opportunities:${exactDeal}`);
    const assessFollowUp = (source: typeof followUp, refusal = false) =>
      demometalCheck('demometal-follow-up', {
        ...source.fields,
        messages: [
          {
            contactId: contact,
            companyId: company,
            date: '2026-06-08',
            kind: 'reply',
            ref: 'W5',
          },
          {
            contactId: refusal ? contact : sameName,
            companyId: company,
            date: '2026-06-05',
            kind: 'objection',
            ref: 'W4',
          },
        ],
      });
    expect(assessFollowUp(followUp)).toMatchObject({
      branch: 'follow-up-existing-task',
      values: { taskIds: [exactTask], ownerId: id, lastReply: { ref: 'W5' } },
    });
    expect(assessFollowUp(followUp, true)?.branch).toBe('follow-up-stopped');
    const followProof = await readWithProof(followRequest);
    expect(followProof.selected).toEqual([followUp]);
    expect(await followProof.verify()).toBe(true);
    const setTasks = (tasks: string[]) =>
      q
        .updateTable('officeProfileBindings')
        .set({
          config: {
            ...marks,
            id: profileId,
            scope: mandateId,
            draft: false,
            tasks,
          },
        })
        .where('id', '=', profileId)
        .execute();
    await setTasks([]);
    expect(await followProof.verify()).toBe(false);
    expect(
      (await readCrmOriginals(followRequest))[0].fields.tasks,
    ).toBeUndefined();
    await setTasks(marks.tasks);
    expect(await followProof.verify()).toBe(true);
    deniedTask = exactTask;
    expect(await followProof.verify()).toBe(false);
    deniedTask = undefined;
    expect(await followProof.verify()).toBe(true);
    deniedContact = contact;
    expect(await followProof.verify()).toBe(false);
    deniedContact = undefined;
    expect(await followProof.verify()).toBe(true);
    crmPage = false;
    expect(await followProof.verify()).toBe(false);
    crmPage = true;
    expect(await followProof.verify()).toBe(true);
    const newOwner = randomUUID();
    await insert('user', { id: newOwner });
    const employerBeforeMove = await readWithProof(contactContext);
    async function transferContact(
      target: string,
      ownerId: string,
      email: string,
    ) {
      await q
        .updateTable('crmContacts')
        .set({ companyId: target, ownerId, email })
        .where('id', '=', contact)
        .execute();
    }
    await transferContact(
      otherCompany,
      newOwner,
      'new-private@example.invalid',
    );
    expect(await followProof.verify()).toBe(false);
    expect(await employerBeforeMove.verify()).toBe(false);
    expect(await readCrmOriginals(followRequest)).toEqual([]);
    const setAssignment = (target: string) =>
      q
        .updateTable('officeAcqPeople')
        .set({ companyId: target })
        .where('contactId', '=', contact)
        .execute();
    await setAssignment(otherCompany);
    const [movedFollowUp] = await readCrmOriginals(followRequest);
    expect(movedFollowUp.fields).toMatchObject({
      companyId: otherCompany,
      responsibility: { companyId: otherCompany, userId: newOwner },
    });
    expect(movedFollowUp.fields.tasks).toBeUndefined();
    expect(movedFollowUp.refs).not.toContain(`crm:tasks:${exactTask}`);
    expect(assessFollowUp(movedFollowUp)?.branch).toBe(
      'follow-up-reply-question',
    );
    const [movedEmployer] = await readCrmOriginals(contactContext);
    expect(movedEmployer.fields.roles).toEqual([]);
    expect(JSON.stringify([movedFollowUp, movedEmployer])).not.toContain(
      'private@example.invalid',
    );
    await transferContact(company, id, 'private@example.invalid');
    await setAssignment(company);
    expect(await followProof.verify()).toBe(true);
    expect(await employerBeforeMove.verify()).toBe(true);
    const editDeal = (contactIds: string[]) =>
      q
        .updateTable('crmOpportunities')
        .set({
          contacts: JSON.stringify(
            contactIds.map((contactId) => ({ contactId })),
          ),
        })
        .where('id', '=', exactDeal)
        .execute();
    await editDeal([contact, contact]);
    const [repeatedContact] = await readCrmOriginals(followRequest);
    expect(repeatedContact.fields).toEqual(followUp.fields);
    expect(repeatedContact.version).not.toBe(followUp.version);
    await editDeal([contact, sameName]);
    const [ambiguousFollowUp] = await readCrmOriginals(followRequest);
    expect(ambiguousFollowUp.fields.tasks).toBeUndefined();
    expect(assessFollowUp(ambiguousFollowUp)?.branch).toBe(
      'follow-up-tasks-question',
    );
    expect(ambiguousFollowUp.refs).not.toContain(`crm:tasks:${exactTask}`);
    await editDeal([contact]);
    await q
      .updateTable('crmTasks')
      .set({ status: 'completed' })
      .where('id', '=', exactTask)
      .execute();
    const [closedFollowUp] = await readCrmOriginals(followRequest);
    expect(assessFollowUp(closedFollowUp)?.branch).toBe(
      'follow-up-tasks-question',
    );
    await q
      .updateTable('crmTasks')
      .set({ status: 'open', updatedAt: 'unbekannt' })
      .where('id', '=', exactTask)
      .execute();
    const [undatedFollowUp] = await readCrmOriginals(followRequest);
    expect(undatedFollowUp.fields.tasks).toBeUndefined();
    await q
      .updateTable('crmTasks')
      .set({ updatedAt })
      .where('id', '=', exactTask)
      .execute();

    let taskReads = 0;
    authorizing = async (resource) => {
      if (resource !== 'crmTasks' || ++taskReads !== 1) return;
      deniedTask = exactTask;
      authorizing = undefined;
    };
    const [withdrawnTask] = await readCrmOriginals(followRequest);
    expect(taskReads).toBe(1);
    expect(withdrawnTask.fields.tasks).toBeUndefined();
    expect(assessFollowUp(withdrawnTask)?.branch).toBe(
      'follow-up-tasks-question',
    );
    expect(withdrawnTask.refs).not.toContain(`crm:tasks:${exactTask}`);
    deniedTask = undefined;
    expect(await readCrmOriginals(followRequest)).toEqual([followUp]);

    authorizing = async (resource) => {
      if (resource !== 'crmTasks') return;
      fields = fields.filter((name) => name !== 'ownerId');
      authorizing = undefined;
    };
    const [withdrawnOwner] = await readCrmOriginals(followRequest);
    expect(withdrawnOwner.fields.tasks).toEqual(followUp.fields.tasks);
    expect(withdrawnOwner.fields.responsibility).toBeUndefined();
    expect(assessFollowUp(withdrawnOwner)?.branch).toBe(
      'follow-up-owner-question',
    );
    fields.push('ownerId');
    for (const context of [contactContext, followRequest]) {
      const [before] = await readCrmOriginals(context);
      let reads = 0;
      authorizing = async (target) => {
        if (target !== 'crmContacts' || ++reads !== 2) return;
        authorizing = undefined;
        await q
          .updateTable('crmCompanies')
          .set({ name: 'Umbenannte Firma' })
          .where('id', '=', company)
          .execute();
      };
      expect(await readCrmOriginals(context)).toEqual([]);
      const [fresh] = await readCrmOriginals(context);
      expect(fresh.label).toContain('Umbenannte Firma');
      expect(fresh.version).not.toBe(before.version);
      await q
        .updateTable('crmCompanies')
        .set({ name: 'Testfirma' })
        .where('id', '=', company)
        .execute();
      expect(await readCrmOriginals(context)).toEqual([before]);
    }
    const setBinding = (draft: boolean, revision: number) =>
      q
        .updateTable('officeProfileBindings')
        .set({
          config: { ...marks, id: profileId, scope: mandateId, draft },
          revision,
        })
        .where('id', '=', profileId)
        .execute();
    let bindingRevision = 1;
    for (const context of [contactContext, followRequest]) {
      const [before] = await readCrmOriginals(context);
      let pageChecks = 0;
      checkingCrmPage = async () => {
        if (++pageChecks !== 2) return;
        checkingCrmPage = undefined;
        await setBinding(true, ++bindingRevision);
      };
      expect(await readCrmOriginals(context)).toEqual([]);
      expect(await readCrmOriginals(context)).toEqual([]);
      await setBinding(false, ++bindingRevision);
      const [reopened] = await readCrmOriginals(context);
      expect(reopened.fields).toEqual(before.fields);
      expect(reopened.version).not.toBe(before.version);
    }
    fields.push('jobTitle');
    const beforeLateDenial = fields;
    for (const context of [contactContext, followRequest]) {
      const [before] = await readCrmOriginals(context);
      expect(before.label).toContain('Leitung Einkauf');
      changeAtOutput(() => {
        fields = fields.filter(
          (field) => !['jobTitle', 'ownerId'].includes(field),
        );
      });
      const [withdrawn] = await readCrmOriginals(context);
      expect(withdrawn.label).toBe('Fiktive Person · Testfirma');
      expect(withdrawn.fields.responsibility).toBeUndefined();
      expect(withdrawn.version).not.toBe(before.version);
      fields = beforeLateDenial;
      expect(await readCrmOriginals(context)).toEqual([before]);
    }
    changeAtOutput(() => {
      deniedTask = exactTask;
    });
    const [lateWithdrawnTask] = await readCrmOriginals(followRequest);
    expect(lateWithdrawnTask.fields.tasks).toBeUndefined();
    expect(lateWithdrawnTask.refs).not.toContain(`crm:tasks:${exactTask}`);
    expect(lateWithdrawnTask.refs).not.toContain(
      `crm:opportunities:${exactDeal}`,
    );
    expect(assessFollowUp(lateWithdrawnTask)?.branch).toBe(
      'follow-up-tasks-question',
    );
    deniedTask = undefined;
    expect((await readCrmOriginals(followRequest))[0].fields.tasks).toEqual(
      followUp.fields.tasks,
    );
    taskReads = 0;
    authorizing = async (target) => {
      if (target !== 'crmTasks' || ++taskReads !== 2) return;
      authorizing = undefined;
      deniedContact = contact;
    };
    expect(await readCrmOriginals(followRequest)).toEqual([]);
    expect(taskReads).toBe(2);
    deniedContact = undefined;
    fields = fields.filter((name) => name !== 'jobTitle');
    fields = fields.filter((name) => name !== 'status' && name !== 'ownerId');
    const [partial] = await readCrmOriginals(followRequest);
    expect(partial.fields).toEqual({
      contactId: contact,
      companyId: company,
      identityRef: `crm:contacts:${contact}`,
      messages: [],
    });
    expect(partial.version).not.toBe(followUp.version);
    const drawings = randomUUID();
    const projects = randomUUID();
    const drawingNumber = field('Zeichnung', 'Text', 'drawing.number');
    const drawingRevision = field('Index', 'Text', 'drawing.revision');
    const approvalDate = field('Freigabe', 'Datum', 'drawing.approvalDate');
    const projectNumber = field('Vorgang', 'Text', 'project.number');
    const projectDate = field('Projektbeginn', 'Datum', 'project.date');
    const projectStatus = field('Status', 'Text', 'project.status');
    const projectOpen = field(
      'Restmenge',
      'Dezimalzahl',
      'project.openQuantity',
    );
    const projectDrawing = field(
      'Zeichnungsbezug',
      'Beziehung',
      'project.drawing',
    );
    const projectTables = [
      {
        id: drawings,
        name: 'Zeichnungskartei',
        kind: 'Eigene Tabelle',
        fields: [drawingNumber, drawingRevision, approvalDate],
      },
      {
        id: projects,
        name: 'Vorgangsliste',
        kind: 'Eigene Tabelle',
        fields: [
          projectNumber,
          projectDate,
          projectStatus,
          projectOpen,
          {
            ...projectDrawing,
            options: {
              ...projectDrawing.options,
              relation: 'Zeichnungskartei',
              relationTableId: drawings,
            },
          },
        ],
      },
    ];
    const setProjectModel = (tables: typeof projectTables, revision: number) =>
      q
        .updateTable('officeProfileData')
        .set({ revision, model: { tables, receipts: [] } })
        .where('profileId', '=', profileId)
        .execute();
    await setProjectModel(projectTables, 4);
    async function projectRow(
      tableId: string,
      values: Row,
      nativeId = company,
    ) {
      const record = randomUUID();
      await insert('officeBusinessRecords', {
        ...businessRow,
        id: record,
        tableId,
        nativeEntity: 'companies',
        nativeId,
        nativeCompanyId: nativeId,
        values,
      });
      return record;
    }
    const projectRequest = {
      ...companyContext,
      check: 'demometal-project' as const,
    };
    const workRequest = {
      companyId: company,
      drawingNumber: 'Z42',
      revision: 'C',
      ref: 'synthetic-mail',
    };
    const [emptyProjects] = await readCrmOriginals(projectRequest, 'Z42');
    expect(emptyProjects).toMatchObject({
      fields: { companyId: company, projects: [], drawingRefs: [] },
      refs: [`crm:companies:${company}`],
    });
    expect(
      demometalCheck('demometal-project', {
        projects: emptyProjects.fields.projects,
        request: workRequest,
      })?.branch,
    ).toBe('project-question');
    const drawing = await projectRow(drawings, {
      [drawingNumber.id]: 'Z42',
      [drawingRevision.id]: 'C',
      [approvalDate.id]: '2026-03-20',
    });
    const firstProject = await projectRow(projects, {
      [projectNumber.id]: '11',
      [projectDate.id]: '2026-02-02',
      [projectStatus.id]: 'open',
      [projectOpen.id]: '12,5',
      [projectDrawing.id]: drawing,
    });
    const [companyProjects] = await readCrmOriginals(projectRequest);
    expect(companyProjects.refs).toEqual(
      expect.arrayContaining([
        `profile:records:${profileId}:${drawings}:${drawing}`,
        `profile:records:${profileId}:${projects}:${firstProject}`,
      ]),
    );
    const result = (candidate: typeof companyProjects) =>
      demometalCheck('demometal-project', {
        projects: candidate.fields.projects,
        request: workRequest,
        requireApprovalDate: true,
      });
    expect(result(companyProjects)).toMatchObject({
      branch: 'project-matched',
      values: { openQuantity: 12.5, approvalDate: '2026-03-20' },
    });
    const unrelatedDrawing = await projectRow(drawings, {
      [drawingNumber.id]: 'Z99',
      [drawingRevision.id]: 'A',
    });
    const unrelatedIds = Array.from(
      { length: 103 },
      (_, index) =>
        `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    );
    for (const id of unrelatedIds)
      await insert('officeBusinessRecords', {
        ...businessRow,
        id,
        tableId: projects,
        nativeEntity: 'companies',
        nativeId: company,
        nativeCompanyId: company,
        values: {
          [projectNumber.id]: id,
          [projectDate.id]: '2026-02-02',
          [projectStatus.id]: 'open',
          [projectDrawing.id]: unrelatedDrawing,
        },
      });
    const [targeted] = await readCrmOriginals(projectRequest, 'Z42');
    expect(result(targeted)?.branch).toBe('project-matched');
    expect(targeted.fields).toEqual(companyProjects.fields);
    expect(targeted.refs).toEqual(companyProjects.refs);
    async function bindDrawing(target: string) {
      await q
        .updateTable('officeBusinessRecords')
        .set({ nativeId: target, nativeCompanyId: target })
        .where('id', '=', drawing)
        .execute();
    }
    changeAtOutput(() => bindDrawing(hiddenCompany));
    expect(await readCrmOriginals(projectRequest, 'Z42')).toEqual([]);
    await bindDrawing(company);
    expect(await readCrmOriginals(projectRequest, 'Z42')).toEqual([targeted]);
    const projectProof = await readWithProof(projectRequest, 'Z42');
    expect(projectProof.selected).toEqual([targeted]);
    expect(await projectProof.verify()).toBe(true);
    await bindDrawing(hiddenCompany);
    expect(await projectProof.verify()).toBe(false);
    await bindDrawing(company);
    expect(await projectProof.verify()).toBe(true);
    deniedCompany = company;
    const mutableContext = {
      ...projectRequest,
      context: { ...companyContext.context },
    };
    const emptyProof = await readWithProof(mutableContext, 'Z42');
    expect(emptyProof.selected).toEqual([]);
    expect(await emptyProof.verify()).toBe(true);
    mutableContext.context.id = hiddenCompany;
    deniedCompany = undefined;
    expect(await emptyProof.verify()).toBe(false);
    deniedCompany = company;
    expect(await emptyProof.verify()).toBe(true);
    deniedCompany = undefined;
    let lateCompetitor = '';
    changeAtOutput(async () => {
      lateCompetitor = await projectRow(projects, {
        [projectNumber.id]: '12',
        [projectDate.id]: '2026-02-02',
        [projectStatus.id]: 'open',
        [projectDrawing.id]: drawing,
      });
    });
    expect(await readCrmOriginals(projectRequest, 'Z42')).toEqual([]);
    expect(
      result((await readCrmOriginals(projectRequest, 'Z42'))[0])?.branch,
    ).toBe('project-selection');
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', lateCompetitor)
      .execute();
    expect(await readCrmOriginals(projectRequest, 'Z42')).toEqual([targeted]);
    expect(
      (await readCrmOriginals(projectRequest, 'Z00'))[0]?.fields.projects,
    ).toEqual([]);
    const unknownId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    await insert('officeBusinessRecords', {
      ...businessRow,
      id: unknownId,
      tableId: projects,
      nativeEntity: null,
      nativeId: null,
      nativeCompanyId: null,
      values: {},
    });
    expect(await readCrmOriginals(projectRequest, 'Z42')).toEqual([]);
    expect(await readCrmOriginals(projectRequest, 'Z00')).toEqual([]);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', unknownId)
      .execute();
    expect(await readCrmOriginals(projectRequest, 'Z42')).toEqual([targeted]);
    let companyReads = 0;
    authorizing = async () => {
      if (++companyReads !== 2) return;
      authorizing = undefined;
      await db.transaction(async ({ query }) => {
        await fenceBusinessProfile(query, id, profileId);
        await query
          .insertInto('officeBusinessRecords')
          .values({
            ...businessRow,
            id: unknownId,
            tableId: projects,
            nativeEntity: null,
            nativeId: null,
            nativeCompanyId: null,
            values: {},
          })
          .execute();
      });
    };
    expect(await readCrmOriginals(projectRequest, 'Z42')).toEqual([]);
    expect(companyReads).toBe(2);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', unknownId)
      .execute();
    expect(await readCrmOriginals(projectRequest, 'Z42')).toEqual([targeted]);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', 'in', unrelatedIds)
      .execute();

    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', unrelatedDrawing)
      .execute();
    const mismatched = await projectRow(projects, {}, otherCompany);
    await q
      .updateTable('officeBusinessRecords')
      .set({ nativeCompanyId: company })
      .where('id', '=', mismatched)
      .execute();
    expect(await readCrmOriginals(projectRequest, 'Z42')).toEqual([]);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', mismatched)
      .execute();
    const restrictedTable = {
      ...projectTables[1],
      id: randomUUID(),
      name: 'Weitere Vorgänge',
      fields: projectTables[1].fields.map((item) => ({
        ...item,
        id: randomUUID(),
      })),
      restricted: 'Eigentümer',
    };
    await setProjectModel([...projectTables, restrictedTable], 5);
    expect(await readCrmOriginals(projectRequest, 'Z42')).toEqual([]);
    expect(await readCrmOriginals(projectRequest, 'Z00')).toEqual([]);
    await setProjectModel(projectTables, 6);
    expect((await readCrmOriginals(projectRequest, 'Z42'))[0]?.fields).toEqual(
      targeted.fields,
    );
    authorizing = async () => {
      deniedCompany = company;
      authorizing = undefined;
    };
    expect(await readCrmOriginals(projectRequest, 'Z42')).toEqual([]);
    deniedCompany = undefined;
    expect((await readCrmOriginals(projectRequest, 'Z42'))[0]?.fields).toEqual(
      targeted.fields,
    );
    const alternateDrawing = await projectRow(drawings, {
      [drawingNumber.id]: 'Z42',
      [drawingRevision.id]: 'B',
    });
    const alternateProject = await projectRow(projects, {
      [projectNumber.id]: '12',
      [projectDate.id]: '2026-02-03',
      [projectStatus.id]: 'open',
      [projectDrawing.id]: alternateDrawing,
    });
    const [ambiguous] = await readCrmOriginals(projectRequest);
    expect(result(ambiguous)).toMatchObject({
      branch: 'project-selection',
      values: {
        candidates: [
          { number: '11', revision: 'C' },
          { number: '12', revision: 'B' },
        ],
      },
    });
    expect(ambiguous.version).not.toBe(companyProjects.version);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', alternateProject)
      .execute();
    const inaccessibleDrawing = await projectRow(
      drawings,
      { [drawingNumber.id]: 'Z42', [drawingRevision.id]: 'C' },
      hiddenCompany,
    );
    const crossProject = await projectRow(projects, {
      [projectNumber.id]: '13',
      [projectDate.id]: '2026-02-03',
      [projectStatus.id]: 'open',
      [projectDrawing.id]: inaccessibleDrawing,
    });
    expect(await readCrmOriginals(projectRequest)).toEqual([]);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', crossProject)
      .execute();
    await setProjectModel(
      projectTables.map((table) => ({
        ...table,
        fields: table.fields.map((item) =>
          item.id === approvalDate.id ? { ...item, read: false } : item,
        ),
      })),
      7,
    );
    const [withoutApproval] = await readCrmOriginals(projectRequest);
    expect(result(withoutApproval)?.branch).toBe(
      'project-approval-date-missing',
    );
    await setProjectModel(
      projectTables.map((table) => ({
        ...table,
        fields: table.fields.map((item) =>
          item.id === drawingRevision.id ? { ...item, read: false } : item,
        ),
      })),
      8,
    );
    expect(await readCrmOriginals(projectRequest)).toEqual([]);
    const potentialTable = randomUUID();
    const claimField = field('Belegtyp', 'Text', 'potential.field');
    const claimValue = field('Belegwert', 'Text', 'potential.value');
    const claimGrade = field('Güte', 'Text', 'potential.grade');
    const claimScope = field('Geltungsbereich', 'Text', 'potential.scope');
    const reviewed = field('Geprüft', 'Ja/Nein', 'potential.reviewed');
    const potentialTables = [
      ...projectTables,
      {
        id: potentialTable,
        name: 'Fachnachweise',
        kind: 'Eigene Tabelle',
        fields: [claimField, claimValue, claimGrade, claimScope, reviewed],
      },
    ];
    await setProjectModel(potentialTables, 9);
    fields.push('industry', 'jobTitle', 'employed');
    const potentialRequest = {
      ...contactContext,
      check: 'demometal-potenzial' as const,
    };
    function proof(
      kind: string,
      value: string,
      quality: string,
      scope: string,
      confirmed = true,
    ) {
      return {
        [claimField.id]: kind,
        [claimValue.id]: value,
        [claimGrade.id]: quality,
        [claimScope.id]: scope,
        [reviewed.id]: confirmed,
      };
    }
    await projectRow(
      potentialTable,
      proof('industry', 'Maschinenbau', 'A', 'company'),
    );
    await projectRow(
      potentialTable,
      proof('industry', 'Ungeprüfte Behauptung', 'A', 'company', false),
    );
    await projectRow(
      potentialTable,
      proof('part-class', 'Andere Teileklasse', 'C', 'company'),
    );
    await projectRow(
      potentialTable,
      proof('part-class', 'Andere Teileklasse', 'A', 'group'),
    );
    async function contactProof(contactId: string, values: Row) {
      await insert('officeBusinessRecords', {
        ...businessRow,
        id: randomUUID(),
        tableId: potentialTable,
        nativeEntity: 'contacts',
        nativeId: contactId,
        nativeCompanyId: company,
        values,
      });
    }
    await contactProof(contact, proof('contact', 'confirmed', 'B', 'company'));
    await contactProof(sameName, proof('contact', 'uncertain', 'A', 'company'));
    await contactProof(contact, proof('purchasing', 'title', 'B', 'company'));
    const publication = randomUUID();
    const privateMail = randomUUID();
    await insert('officeAcqSources', {
      id: publication,
      mandateId,
      source: 'https://produkte.example.invalid/dokumentation',
      locator: 'Abschnitt 3',
    });
    await insert('officeAcqSources', {
      id: privateMail,
      mandateId,
      source: 'https://mail.example.invalid/akten',
      locator: 'Nur private Mail',
    });
    async function nativeFact(
      type: string,
      label: string,
      sourceId = publication,
      contactId = '',
      options: Row = {},
    ) {
      const id = randomUUID();
      await insert('officeAcqFacts', {
        id,
        mandateId,
        companyId: company,
        contactId,
        sourceId,
        termId: randomUUID(),
        factKey: randomUUID(),
        kind: type,
        grade: 'B',
        scope: 'company',
        state: 'verified',
        label,
        detail: '',
        address: 'private@example.invalid',
        pattern: '',
        observedAt: updatedAt,
        createdAt: updatedAt,
        revision: 1,
        ...options,
      });
      return id;
    }
    const program = await nativeFact('program', 'Verbindungselemente');
    const [withoutPart] = await readCrmOriginals(potentialRequest);
    expect(demometalCheck('demometal-potenzial', withoutPart.fields)?.branch).toBe(
      'potential-open',
    );
    expect(withoutPart.refs).not.toContain(`crm:acquisition-facts:${program}`);
    const partKey = randomUUID();
    const partPublication = randomUUID();
    await insert('officeAcqSources', {
      id: partPublication,
      mandateId,
      source: 'https://produkte.example.invalid/teileklasse',
      locator: 'Abschnitt 4',
    });
    const partFact = await nativeFact(
      'part',
      'Verbindungselemente',
      partPublication,
      '',
      {
        factKey: partKey,
      },
    );
    await nativeFact('customerIndustry', 'Private Behauptung', privateMail);
    await nativeFact(
      'purchasing',
      'Verantwortung für Warengruppe',
      publication,
      contact,
    );
    const [supported] = await readCrmOriginals(potentialRequest);
    expect(demometalCheck('demometal-potenzial', supported.fields)).toMatchObject({
      branch: 'potential-supported',
      values: {
        industry: 'Maschinenbau',
        partClass: 'Verbindungselemente',
        purchasingResponsibility: 'confirmed',
        contactQuality: 'confirmed',
      },
    });
    expect(supported.fields.claims).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          grade: 'C',
          scope: 'company',
          field: 'part-class',
        }),
        expect.objectContaining({
          grade: 'A',
          scope: 'group',
          field: 'part-class',
        }),
      ]),
    );
    expect(JSON.stringify(supported)).not.toMatch(
      /Private Behauptung|private@example.invalid|Ungeprüfte Behauptung/u,
    );
    const wrongOrigin = randomUUID();
    await insert('officeAcqSources', {
      id: wrongOrigin,
      mandateId,
      source: `crm:companies:${otherCompany}`,
      locator: 'Anderer Datensatz',
    });
    const foreignClaim = await nativeFact(
      'customerIndustry',
      'Andere Firma',
      wrongOrigin,
    );
    const [withoutForeign] = await readCrmOriginals(potentialRequest);
    expect(withoutForeign).toEqual(supported);
    expect(withoutForeign.refs).not.toContain(
      `crm:acquisition-facts:${foreignClaim}`,
    );
    const relinkPublication = async (scope: string) => {
      await q
        .updateTable('officeAcqSources')
        .set({ mandateId: scope })
        .where('id', '=', partPublication)
        .execute();
    };
    changeAtOutput(() => relinkPublication(otherMandate));
    expect(await readCrmOriginals(potentialRequest)).toEqual([]);
    expect(await readCrmOriginals(potentialRequest)).toEqual([]);
    await relinkPublication(mandateId);
    expect(await readCrmOriginals(potentialRequest)).toEqual([supported]);

    const changeFactScope = async (scope: 'company' | 'group') => {
      await q
        .updateTable('officeAcqFacts')
        .set({ scope })
        .where('id', '=', partFact)
        .execute();
    };
    changeAtOutput(() => changeFactScope('group'));
    expect(await readCrmOriginals(potentialRequest)).toEqual([]);
    const [groupPart] = await readCrmOriginals(potentialRequest);
    expect(demometalCheck('demometal-potenzial', groupPart.fields)).toMatchObject({
      branch: 'potential-open',
      values: { partClass: null },
    });
    changeAtOutput(() => changeFactScope('company'));
    expect(await readCrmOriginals(potentialRequest)).toEqual([]);
    expect(await readCrmOriginals(potentialRequest)).toEqual([supported]);

    const companyPotential = {
      ...potentialRequest,
      context: companyContext.context,
    };
    const companyProof = (await readCrmOriginals(companyPotential)).find(
      ({ id }) => id === company,
    );
    if (!companyProof) throw Error('Synthetischer Firmenbeleg fehlt');
    const moveContactLocator = async (locator: string) => {
      await q
        .updateTable('officeAcqSources')
        .set({ locator })
        .where('id', '=', publication)
        .execute();
    };
    changeAtOutput(() => moveContactLocator('mail:private'));
    const changedContactProofs = await readCrmOriginals(companyPotential);
    expect(changedContactProofs.find(({ id }) => id === company)).toEqual(
      companyProof,
    );
    expect(changedContactProofs.some(({ id }) => id === contact)).toBe(false);
    const [withHiddenCorrespondence] = await readCrmOriginals(potentialRequest);
    expect(
      demometalCheck('demometal-potenzial', withHiddenCorrespondence.fields),
    ).toMatchObject({
      branch: 'potential-supported',
      values: { purchasingResponsibility: 'open' },
    });
    await moveContactLocator('Abschnitt 3');
    expect(await readCrmOriginals(potentialRequest)).toEqual([supported]);

    const missingSource = await nativeFact(
      'part',
      'Andere Teileklasse',
      randomUUID(),
    );
    expect(await readCrmOriginals(potentialRequest)).toEqual([]);
    await q
      .deleteFrom('officeAcqFacts')
      .where('id', '=', missingSource)
      .execute();

    const competingHead = await nativeFact(
      'part',
      'Andere Teileklasse',
      publication,
      '',
      { factKey: partKey },
    );
    const [acquisitionConflict] = await readCrmOriginals(potentialRequest);
    expect(
      demometalCheck('demometal-potenzial', acquisitionConflict.fields),
    ).toMatchObject({
      branch: 'potential-open',
      values: { partClass: null },
    });
    await q
      .updateTable('officeAcqFacts')
      .set({ state: 'withdrawn' })
      .where('id', '=', competingHead)
      .execute();
    expect(await readCrmOriginals(potentialRequest)).toEqual([]);
    await q
      .deleteFrom('officeAcqFacts')
      .where('id', '=', competingHead)
      .execute();

    const rebound = await nativeFact(
      'part',
      'Verbindungselemente',
      publication,
      '',
      {
        factKey: partKey,
        revision: 2,
        companyId: otherCompany,
      },
    );
    const [withoutReboundFact] = await readCrmOriginals(potentialRequest);
    expect(
      demometalCheck('demometal-potenzial', withoutReboundFact.fields),
    ).toMatchObject({
      branch: 'potential-open',
      values: { partClass: null },
    });
    await q.deleteFrom('officeAcqFacts').where('id', '=', rebound).execute();

    const incompleteProfileProof = await projectRow(
      potentialTable,
      proof('part-class', '', 'A', 'company'),
    );
    expect(await readCrmOriginals(potentialRequest)).toEqual([]);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', incompleteProfileProof)
      .execute();

    const disconnectedRecord = await projectRow(
      potentialTable,
      proof('part-class', 'Andere Teileklasse', 'A', 'company'),
    );
    await q
      .updateTable('officeBusinessRecords')
      .set({ nativeEntity: null, nativeId: null })
      .where('id', '=', disconnectedRecord)
      .execute();
    expect(await readCrmOriginals(potentialRequest)).toEqual([]);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', disconnectedRecord)
      .execute();

    const revokedClaimModel = potentialTables.map((table) => ({
      ...table,
      fields: table.fields.map((item) =>
        item.id === claimGrade.id ? { ...item, read: false } : item,
      ),
    }));
    await setProjectModel(revokedClaimModel, 10);
    expect(await readCrmOriginals(potentialRequest)).toEqual([]);
    await setProjectModel(potentialTables, 11);
    expect((await readCrmOriginals(potentialRequest))[0]?.fields).toEqual(
      supported.fields,
    );

    await q
      .updateTable('crmContacts')
      .set({ employed: null })
      .where('id', '=', contact)
      .execute();
    const [unknownEmployment] = await readCrmOriginals(potentialRequest);
    expect(demometalCheck('demometal-potenzial', unknownEmployment.fields)).toMatchObject(
      {
        branch: 'potential-supported',
        values: { contactQuality: 'open', purchasingResponsibility: 'open' },
      },
    );
    await q
      .updateTable('crmContacts')
      .set({ employed: true })
      .where('id', '=', contact)
      .execute();

    let companyPolicyReads = 0;
    authorizing = async (target) => {
      if (target !== 'crmCompanies' || ++companyPolicyReads !== 4) return;
      fields = fields.filter((name) => name !== 'industry');
      authorizing = undefined;
    };
    expect(await readCrmOriginals(potentialRequest)).toEqual([]);
    expect(companyPolicyReads).toBe(4);
    fields.push('industry');
    const conflicting = await projectRow(
      potentialTable,
      proof('part-class', 'Andere Teileklasse', 'A', 'company'),
    );
    const [open] = await readCrmOriginals(potentialRequest);
    expect(demometalCheck('demometal-potenzial', open.fields)).toMatchObject({
      branch: 'potential-open',
      values: { partClass: null },
    });
    expect(open.version).not.toBe(supported.version);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', conflicting)
      .execute();
    fields = fields.filter((name) => name !== 'jobTitle');
    const [withoutRole] = await readCrmOriginals(potentialRequest);
    expect(
      demometalCheck('demometal-potenzial', withoutRole.fields)?.values
        .purchasingResponsibility,
    ).toBe('open');
    const emptyCompany = await readCrmOriginals({
      ...potentialRequest,
      context: { entity: 'companies', id: otherCompany },
    });
    expect(emptyCompany.find(({ id }) => id === otherCompany)?.fields).toEqual({
      companyId: otherCompany,
      claims: [],
    });
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', alternateDrawing)
      .execute();
    const [uniqueDrawing] = await readCrmOriginals(potentialRequest);
    expect(uniqueDrawing.fields.companyEvidence).toEqual({
      companyId: company,
      drawingNumber: 'Z42',
      ref: `profile:records:${profileId}:${drawings}:${drawing}`,
    });
    const orderTable = randomUUID();
    const lineTable = randomUUID();
    const cancelTable = randomUUID();
    const orderIdField = field('Abrufnummer', 'Text', 'calloff.orderId');
    const asOf = field('Stichtag', 'Datum und Uhrzeit', 'calloff.at');
    const zone = field('Zeitzone', 'Text', 'calloff.policy.timeZone');
    const policyFields = [
      'invoiceDays',
      'deliveryToleranceDays',
      'reportStartDay',
      'reportEndDay',
      'reportFreshMinutes',
    ].map((key) => field(key, 'Ganzzahl', `calloff.policy.${key}`));
    const relation = (
      name: string,
      key: string,
      target: string,
      table: string,
    ) => {
      const fieldValue = field(name, 'Beziehung', key);
      return {
        ...fieldValue,
        options: {
          ...fieldValue.options,
          relation: target,
          relationTableId: table,
        },
      };
    };
    const lineOrder = relation(
      'Abruf',
      'calloff.line.order',
      'Abrufe',
      orderTable,
    );
    const lineId = field('Position', 'Text', 'calloff.line.id');
    const lineQuantity = field('Menge', 'Dezimalzahl', 'calloff.line.quantity');
    const lineUnit = field('Einheit', 'Text', 'calloff.line.unit');
    const lineConfirmed = field(
      'Bestätigungsdatum',
      'Datum',
      'calloff.line.confirmedDate',
    );
    const lineCancellation = relation(
      'Storno',
      'calloff.line.cancellation',
      'Stornos',
      cancelTable,
    );
    const cancellationQuantity = field(
      'Stornomenge',
      'Dezimalzahl',
      'calloff.cancellation.quantity',
    );
    const cancellationAt = field(
      'Stornotag',
      'Datum und Uhrzeit',
      'calloff.cancellation.at',
    );
    const cancellationUnit = field(
      'Stornoeinheit',
      'Text',
      'calloff.cancellation.unit',
    );
    const calloffTables = [
      {
        id: orderTable,
        name: 'Abrufe',
        kind: 'Eigene Tabelle',
        fields: [orderIdField, asOf, zone, ...policyFields],
      },
      {
        id: lineTable,
        name: 'Positionen',
        kind: 'Eigene Tabelle',
        fields: [
          lineOrder,
          lineId,
          lineQuantity,
          lineUnit,
          lineConfirmed,
          lineCancellation,
        ],
      },
      {
        id: cancelTable,
        name: 'Stornos',
        kind: 'Eigene Tabelle',
        fields: [cancellationQuantity, cancellationAt, cancellationUnit],
      },
    ];
    await setProjectModel(calloffTables, 12);
    const calloffRequest = { ...companyContext, check: 'np-calloff' as const };
    const emptyCalloffs = await readWithProof(calloffRequest);
    expect(emptyCalloffs.selected).toEqual([]);
    expect(await emptyCalloffs.verify()).toBe(true);
    const orderValues = {
      [orderIdField.id]: 'Abruf-66',
      [asOf.id]: '2026-05-06T16:00',
      [zone.id]: 'Europe/Berlin',
      ...Object.fromEntries(
        policyFields.map(({ id }, index) => [
          id,
          ['7', '3', '1', '3', '60'][index],
        ]),
      ),
    };
    const orderRecord = await projectRow(orderTable, orderValues);
    const cancellationValues = {
      [cancellationQuantity.id]: '16',
      [cancellationAt.id]: '2026-04-22T13:00:00Z',
      [cancellationUnit.id]: 't',
    };
    const cancelRecord = await projectRow(cancelTable, cancellationValues);
    const foreignCancel = await projectRow(
      cancelTable,
      cancellationValues,
      hiddenCompany,
    );
    function line(number: string, cancellation?: string) {
      return {
        [lineOrder.id]: orderRecord,
        [lineId.id]: number,
        [lineQuantity.id]: '22',
        [lineUnit.id]: 't',
        [lineConfirmed.id]: '2026-04-29',
        ...(cancellation && { [lineCancellation.id]: cancellation }),
      };
    }
    const line01 = await projectRow(lineTable, line('01'));
    await projectRow(lineTable, line('02'));
    const line03 = await projectRow(lineTable, line('03', cancelRecord));
    await projectRow(lineTable, line('03', foreignCancel), hiddenCompany);
    const [orderOriginal] = await readCrmOriginals(calloffRequest);
    const rebindCancellation = async (target: string) => {
      await q
        .updateTable('officeBusinessRecords')
        .set({ nativeId: target, nativeCompanyId: target })
        .where('id', '=', cancelRecord)
        .execute();
    };
    changeAtOutput(() => rebindCancellation(hiddenCompany));
    expect(await readCrmOriginals(calloffRequest)).toEqual([]);
    expect(await readCrmOriginals(calloffRequest)).toEqual([]);
    await rebindCancellation(company);
    expect(await readCrmOriginals(calloffRequest)).toEqual([orderOriginal]);
    const cancellationRow = await q
      .selectFrom('officeBusinessRecords')
      .selectAll()
      .where('id', '=', cancelRecord)
      .executeTakeFirst();
    if (!cancellationRow) throw Error('Synthetisches Storno fehlt');
    changeAtOutput(async () => {
      await q
        .deleteFrom('officeBusinessRecords')
        .where('id', '=', cancelRecord)
        .execute();
    });
    expect(await readCrmOriginals(calloffRequest)).toEqual([]);
    await insert('officeBusinessRecords', cancellationRow);
    expect(await readCrmOriginals(calloffRequest)).toEqual([orderOriginal]);
    let lateOrder = '';
    changeAtOutput(async () => {
      lateOrder = await projectRow(orderTable, orderValues);
    });
    expect(await readCrmOriginals(calloffRequest)).toEqual([]);
    expect(await readCrmOriginals(calloffRequest)).toEqual([]);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', lateOrder)
      .execute();
    expect(await readCrmOriginals(calloffRequest)).toEqual([orderOriginal]);
    expect(orderOriginal).toMatchObject({
      id: orderRecord,
      fields: {
        companyId: company,
        orderId: 'Abruf-66',
        at: '2026-05-06T14:00:00.000Z',
        policy: {
          invoiceDays: 7,
          deliveryToleranceDays: 3,
          reportStartDay: 1,
          reportEndDay: 3,
          reportFreshMinutes: 60,
          timeZone: 'Europe/Berlin',
        },
      },
    });
    const lineSources = orderOriginal.fields.lines as {
      lineId: string;
      cancellation?: { ref: string };
    }[];
    expect(lineSources).toHaveLength(3);
    expect(
      lineSources.find((item) => item.lineId === '03')?.cancellation,
    ).toMatchObject({
      ref: `profile:records:${profileId}:${cancelTable}:${cancelRecord}`,
      at: '2026-04-22T13:00:00.000Z',
      quantity: 16,
    });
    const document = (id: string, original: string, kind = 'Lieferung') => ({
      id,
      version: '1',
      kind,
      original,
      received: '2026-05-04T10:00:00Z',
    });
    const { companyId: _, ...originalInput } = orderOriginal.fields;
    const documents = [
      document('L1', '01 22 t 2026-04-24'),
      document('L2', '02 12 t 2026-05-03'),
      document('L2-copy', '02 12 t 2026-05-03'),
      document('L3', '03 6 t 2026-04-21'),
      document('R1', '01 22 t 2026-05-04', 'Rechnung'),
      document('A1', '02 7 t 2026-05-05', 'Avis'),
    ];
    expect(await calloffCheck({ ...originalInput, documents })).toMatchObject({
      branch: 'open',
      values: {
        positions: expect.arrayContaining([
          expect.objectContaining({ lineId: '02', received: 12, open: 10 }),
          expect.objectContaining({
            lineId: '03',
            received: 6,
            open: 0,
            cancelled: 16,
          }),
        ]),
      },
    });
    const editLine01 = (values: Row) =>
      q
        .updateTable('officeBusinessRecords')
        .set({ values })
        .where('id', '=', line01)
        .execute();
    for (const invalid of [
      { [lineOrder.id]: '' },
      { [lineOrder.id]: randomUUID() },
      { [lineConfirmed.id]: false },
      { [lineQuantity.id]: '0' },
      { [lineQuantity.id]: '0,1234567890123456' },
      { [lineUnit.id]: '' },
      { [lineCancellation.id]: false },
    ]) {
      await editLine01({ ...line('01'), ...invalid });
      expect(await readCrmOriginals(calloffRequest)).toEqual([]);
    }
    await editLine01({ ...line('01'), [lineCancellation.id]: '' });
    expect((await readCrmOriginals(calloffRequest))[0]?.fields).toEqual(
      orderOriginal.fields,
    );
    await editLine01({ ...line('01'), [lineQuantity.id]: '22,5' });
    expect((await readCrmOriginals(calloffRequest))[0]?.fields.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          lineId: '01',
          quantity: 22.5,
          unit: 't',
          confirmedDate: '2026-04-29',
        }),
      ]),
    );
    await editLine01(line('01'));
    await q
      .updateTable('officeBusinessRecords')
      .set({ nativeId: null, nativeCompanyId: null, nativeEntity: null })
      .where('id', '=', line01)
      .execute();
    expect(await readCrmOriginals(calloffRequest)).toEqual([]);
    await q
      .updateTable('officeBusinessRecords')
      .set({
        nativeId: company,
        nativeCompanyId: company,
        nativeEntity: 'companies',
      })
      .where('id', '=', line01)
      .execute();
    expect(await readCrmOriginals(calloffRequest)).toEqual([orderOriginal]);

    const secondOrder = await projectRow(orderTable, {
      ...orderValues,
      [orderIdField.id]: 'Abruf-67',
    });
    const secondLine = await projectRow(lineTable, {
      ...line('01', cancelRecord),
      [lineOrder.id]: secondOrder,
    });
    expect(await readCrmOriginals(calloffRequest)).toEqual([]);
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: { ...line('01'), [lineOrder.id]: secondOrder } })
      .where('id', '=', secondLine)
      .execute();
    expect(
      (await readCrmOriginals(calloffRequest)).map(({ id }) => id).sort(),
    ).toEqual([orderRecord, secondOrder].sort());
    expect(await emptyCalloffs.verify()).toBe(false);
    const alternativeCalloffs = await readWithProof(calloffRequest);
    expect(alternativeCalloffs.selected.map(({ id }) => id).sort()).toEqual(
      [orderRecord, secondOrder].sort(),
    );
    expect(await alternativeCalloffs.verify()).toBe(true);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', 'in', [secondLine, secondOrder])
      .execute();
    const duplicateLine = await projectRow(lineTable, line('02'));
    expect(await readCrmOriginals(calloffRequest)).toEqual([]);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', duplicateLine)
      .execute();
    const duplicateOrder = await projectRow(orderTable, orderValues);
    expect(await readCrmOriginals(calloffRequest)).toEqual([]);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', duplicateOrder)
      .execute();
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: line('03', foreignCancel) })
      .where('id', '=', line03)
      .execute();
    expect(await readCrmOriginals(calloffRequest)).toEqual([]);
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: line('03', cancelRecord) })
      .where('id', '=', line03)
      .execute();
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: { ...cancellationValues, [cancellationUnit.id]: 'kg' } })
      .where('id', '=', cancelRecord)
      .execute();
    expect(await readCrmOriginals(calloffRequest)).toEqual([]);
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: cancellationValues, revision: 2 })
      .where('id', '=', cancelRecord)
      .execute();
    expect((await readCrmOriginals(calloffRequest))[0].version).not.toBe(
      orderOriginal.version,
    );
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: { ...orderValues, [asOf.id]: '2026-10-25T02:30' } })
      .where('id', '=', orderRecord)
      .execute();
    expect(await readCrmOriginals(calloffRequest)).toEqual([]);
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: orderValues })
      .where('id', '=', orderRecord)
      .execute();
    await setProjectModel(
      calloffTables.map((table) => ({
        ...table,
        fields: table.fields.map((item) =>
          item.id === lineConfirmed.id ? { ...item, read: false } : item,
        ),
      })),
      13,
    );
    expect(await readCrmOriginals(calloffRequest)).toEqual([]);
    await setProjectModel(calloffTables, 14);
    expect((await readCrmOriginals(calloffRequest))[0]?.fields).toEqual(
      orderOriginal.fields,
    );
    await setProjectModel(
      calloffTables.map((table) => ({
        ...table,
        fields: table.fields.map((item) =>
          item.id === lineCancellation.id ? { ...item, read: false } : item,
        ),
      })),
      15,
    );
    expect(await readCrmOriginals(calloffRequest)).toEqual([]);
    const tourTable = randomUUID(),
      placeTable = randomUUID(),
      stopTable = randomUUID(),
      travelTable = randomUUID(),
      windowTable = randomUUID();
    const tourEnd = field('Tourende', 'Datum und Uhrzeit', 'visit.tour.end');
    const tourZone = field('Tourzone', 'Text', 'visit.tour.zone');
    const tourPlace = relation(
      'Endort',
      'visit.tour.location',
      'Besuchsorte',
      placeTable,
    );
    const placeName = field('Ort', 'Text', 'visit.place.name');
    const stopTour = relation(
      'Tourbezug',
      'visit.stop.tour',
      'Besuchstouren',
      tourTable,
    );
    const stopKind = field('Haltart', 'Text', 'visit.stop.kind');
    const stopStart = field('Start', 'Datum und Uhrzeit', 'visit.stop.start');
    const stopPlace = relation(
      'Standort',
      'visit.stop.location',
      'Besuchsorte',
      placeTable,
    );
    const stopDuration = field('Dauer', 'Ganzzahl', 'visit.stop.duration');
    const stopBuffer = field('Puffer', 'Ganzzahl', 'visit.stop.buffer');
    const travelTour = relation(
      'Tourbezug',
      'visit.travel.tour',
      'Besuchstouren',
      tourTable,
    );
    const travelFrom = relation(
      'Von',
      'visit.travel.from',
      'Besuchsorte',
      placeTable,
    );
    const travelTo = relation(
      'Nach',
      'visit.travel.to',
      'Besuchsorte',
      placeTable,
    );
    const travelMinutes = field(
      'Fahrtzeit',
      'Ganzzahl',
      'visit.travel.minutes',
    );
    const windowTour = relation(
      'Tourbezug',
      'visit.window.tour',
      'Besuchstouren',
      tourTable,
    );
    const windowPlace = relation(
      'Ort',
      'visit.window.location',
      'Besuchsorte',
      placeTable,
    );
    const windowStart = field(
      'Beginn',
      'Datum und Uhrzeit',
      'visit.window.start',
    );
    const windowEnd = field('Ende', 'Datum und Uhrzeit', 'visit.window.end');
    const visitTables = [
      {
        id: tourTable,
        name: 'Besuchstouren',
        kind: 'Eigene Tabelle',
        fields: [tourEnd, tourZone, tourPlace],
      },
      {
        id: placeTable,
        name: 'Besuchsorte',
        kind: 'Eigene Tabelle',
        fields: [placeName],
      },
      {
        id: stopTable,
        name: 'Besuchspunkte',
        kind: 'Eigene Tabelle',
        fields: [
          stopTour,
          stopKind,
          stopStart,
          stopPlace,
          stopDuration,
          stopBuffer,
        ],
      },
      {
        id: travelTable,
        name: 'Fahrtzeiten',
        kind: 'Eigene Tabelle',
        fields: [travelTour, travelFrom, travelTo, travelMinutes],
      },
      {
        id: windowTable,
        name: 'Verfügbarkeit',
        kind: 'Eigene Tabelle',
        fields: [windowTour, windowPlace, windowStart, windowEnd],
      },
    ];
    await setProjectModel(visitTables, 16);
    fields.push('status');
    const placeA = await projectRow(placeTable, {
      [placeName.id]: 'Standort A',
    });
    const placeB = await projectRow(placeTable, {
      [placeName.id]: 'Standort B',
    });
    const placeC = await projectRow(placeTable, {
      [placeName.id]: 'Standort C',
    });
    const base = await projectRow(placeTable, {
      [placeName.id]: 'Betriebshof',
    });
    const externalPlace = await projectRow(
      placeTable,
      { [placeName.id]: 'Fremder Ort' },
      hiddenCompany,
    );
    const visitDay = '2026-05-06';
    const tourValues = {
      [tourEnd.id]: visitDay + 'T17:00',
      [tourZone.id]: 'Europe/Berlin',
      [tourPlace.id]: base,
    };
    const tourId = await projectRow(tourTable, tourValues);

    for (const id of [previousTask, visitTask, followingTask])
      await insert('crmTasks', {
        id,
        companyId: company,
        name: 'Synthetischer Termin',
        updatedAt,
        status: 'open',
      });
    async function stop(
      task: string,
      type: string,
      place: string,
      start: string,
      duration: string,
      buffer: string,
    ) {
      const record = randomUUID();
      await insert('officeBusinessRecords', {
        ...businessRow,
        id: record,
        tableId: stopTable,
        nativeEntity: 'tasks',
        nativeId: task,
        nativeCompanyId: company,
        values: {
          [stopTour.id]: tourId,
          [stopKind.id]: type,
          [stopPlace.id]: place,
          [stopStart.id]: visitDay + 'T' + start,
          [stopDuration.id]: duration,
          [stopBuffer.id]: buffer,
        },
      });
      return record;
    }
    await stop(previousTask, 'previous', placeA, '13:30', '25', '5');
    await stop(visitTask, 'confirmed', placeB, '15:00', '20', '5');
    const requestedStop = await stop(
      visitTask,
      'requested',
      placeB,
      '14:15',
      '20',
      '5',
    );
    const followingStop = await stop(
      followingTask,
      'following',
      placeC,
      '16:00',
      '25',
      '5',
    );
    const leg = (from: string, to: string, minutes: string) => ({
      [travelTour.id]: tourId,
      [travelFrom.id]: from,
      [travelTo.id]: to,
      [travelMinutes.id]: minutes,
    });
    const approaching = await projectRow(
      travelTable,
      leg(placeA, placeB, '40'),
    );
    await projectRow(travelTable, leg(placeB, placeC, '25'));
    const finalLeg = await projectRow(travelTable, leg(placeC, base, '30'));
    await projectRow(windowTable, {
      [windowTour.id]: tourId,
      [windowPlace.id]: placeB,
      [windowStart.id]: visitDay + 'T14:35',
      [windowEnd.id]: visitDay + 'T15:40',
    });
    const tasksBefore = await q
      .selectFrom('crmTasks')
      .selectAll()
      .orderBy('id')
      .execute();
    const visitRequest = {
      ...companyContext,
      check: 'np-visit-change' as const,
    };
    const [tourOriginal] = await readCrmOriginals(visitRequest);
    expect(tourOriginal).toMatchObject({
      id: tourId,
      fields: {
        confirmed: { id: visitTask },
        requested: { id: visitTask },
        previous: { id: previousTask, bufferMinutes: 5 },
        following: [{ id: followingTask }],
      },
    });
    expect(tourOriginal.refs).toContain(`crm:tasks:${visitTask}`);
    changeAtOutput(() => {
      deniedTask = followingTask;
    });
    expect(await readCrmOriginals(visitRequest)).toEqual([]);
    deniedTask = undefined;
    expect(await readCrmOriginals(visitRequest)).toEqual([tourOriginal]);
    async function bindTourPlace(target: string) {
      await q
        .updateTable('officeBusinessRecords')
        .set({ nativeId: target, nativeCompanyId: target })
        .where('id', '=', placeC)
        .execute();
    }
    changeAtOutput(() => bindTourPlace(hiddenCompany));
    expect(await readCrmOriginals(visitRequest)).toEqual([]);
    await bindTourPlace(company);
    expect(await readCrmOriginals(visitRequest)).toEqual([tourOriginal]);
    const resultOf = (candidate: typeof tourOriginal) =>
      visitBatchCheck('np-visit-change', candidate.fields);
    expect(resultOf(tourOriginal)).toMatchObject({
      branch: 'conflict',
      values: {
        missingMinutes: 25,
        earliestStart: '2026-05-06T12:40:00.000Z',
        alternatives: [
          expect.objectContaining({
            earliestStart: '2026-05-06T12:40:00.000Z',
          }),
        ],
      },
    });
    const requestTime = (time: string, buffer = '5') =>
      q
        .updateTable('officeBusinessRecords')
        .set({
          values: {
            [stopTour.id]: tourId,
            [stopKind.id]: 'requested',
            [stopPlace.id]: placeB,
            [stopStart.id]: time,
            [stopDuration.id]: '20',
            [stopBuffer.id]: buffer,
          },
        })
        .where('id', '=', requestedStop)
        .execute();
    await requestTime(visitDay + 'T14:45:00+02:00');
    const [availableTour] = await readCrmOriginals(visitRequest);
    expect(resultOf(availableTour)).toMatchObject({
      branch: 'available',
      values: {
        requested: { start: '2026-05-06T12:45:00.000Z', zone: 'Europe/Berlin' },
      },
    });
    await requestTime(visitDay + 'T14:45', '90');
    const [bufferConflict] = await readCrmOriginals(visitRequest);
    expect(resultOf(bufferConflict)).toMatchObject({ branch: 'conflict' });
    await requestTime(visitDay + 'T14:45', '5,0');
    expect(await readCrmOriginals(visitRequest)).toEqual([]);
    await requestTime('2026-10-25T02:30:00+02:00');
    expect(await readCrmOriginals(visitRequest)).toEqual([]);
    await requestTime(visitDay + 'T14:45');

    await q
      .updateTable('crmTasks')
      .set({ companyId: otherCompany })
      .where('id', '=', followingTask)
      .execute();
    await q
      .updateTable('officeBusinessRecords')
      .set({ nativeCompanyId: otherCompany })
      .where('id', '=', followingStop)
      .execute();
    await q
      .updateTable('officeBusinessRecords')
      .set({ nativeId: otherCompany, nativeCompanyId: otherCompany })
      .where('id', '=', placeC)
      .execute();
    const [crossCompanyTour] = await readCrmOriginals(visitRequest);
    expect(resultOf(crossCompanyTour)).toMatchObject({
      branch: 'available',
      values: { following: [{ id: followingTask, location: 'Standort C' }] },
    });
    expect(crossCompanyTour.refs).toContain(`crm:companies:${otherCompany}`);
    deniedCompany = otherCompany;
    expect(await readCrmOriginals(visitRequest)).toEqual([]);
    deniedCompany = undefined;
    deniedTask = followingTask;
    expect(await readCrmOriginals(visitRequest)).toEqual([]);
    deniedTask = undefined;
    await q
      .updateTable('crmTasks')
      .set({ status: 'completed' })
      .where('id', '=', followingTask)
      .execute();
    expect(await readCrmOriginals(visitRequest)).toEqual([]);
    await q
      .updateTable('crmTasks')
      .set({ status: 'open', companyId: company })
      .where('id', '=', followingTask)
      .execute();
    expect(await readCrmOriginals(visitRequest)).toEqual([]);
    await q
      .updateTable('officeBusinessRecords')
      .set({ nativeCompanyId: company })
      .where('id', '=', followingStop)
      .execute();
    await q
      .updateTable('officeBusinessRecords')
      .set({ nativeId: company, nativeCompanyId: company })
      .where('id', '=', placeC)
      .execute();
    const orphanLeg = await projectRow(travelTable, {
      ...leg(placeC, base, '30'),
      [travelTour.id]: randomUUID(),
    });
    expect(await readCrmOriginals(visitRequest)).toEqual([]);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', orphanLeg)
      .execute();
    const unavailableFields = [travelMinutes.id, windowEnd.id];
    await setProjectModel(
      visitTables.map((table) => ({
        ...table,
        fields: table.fields.map((item) =>
          unavailableFields.includes(item.id) ? { ...item, read: false } : item,
        ),
      })),
      17,
    );
    expect(await readCrmOriginals(visitRequest)).toEqual([]);
    await setProjectModel(visitTables, 18);
    expect((await readCrmOriginals(visitRequest))[0]?.fields).toEqual(
      availableTour.fields,
    );
    await requestTime(visitDay + 'T14:15');
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: leg(placeC, base, '40'), revision: 2 })
      .where('id', '=', finalLeg)
      .execute();
    const [withLaterConflict] = await readCrmOriginals(visitRequest);
    expect(resultOf(withLaterConflict)?.values.laterConflicts).toEqual([
      { from: followingTask, to: 'tour-end', missingMinutes: 10 },
    ]);
    expect(withLaterConflict.version).not.toBe(tourOriginal.version);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', approaching)
      .execute();
    const [missingTravel] = await readCrmOriginals(visitRequest);
    expect(resultOf(missingTravel)).toMatchObject({
      branch: 'clarification',
      values: { missingTravel: [{ from: 'Standort A', to: 'Standort B' }] },
    });
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: { ...tourValues, [tourPlace.id]: externalPlace } })
      .where('id', '=', tourId)
      .execute();
    expect(await readCrmOriginals(visitRequest)).toEqual([]);
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: { ...tourValues, [tourZone.id]: 'Zone/Invalid' } })
      .where('id', '=', tourId)
      .execute();
    expect(await readCrmOriginals(visitRequest)).toEqual([]);
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: tourValues })
      .where('id', '=', tourId)
      .execute();
    const conflictingStop = await stop(
      followingTask,
      'requested',
      placeB,
      '14:15',
      '20',
      '5',
    );
    expect(await readCrmOriginals(visitRequest)).toEqual([]);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', conflictingStop)
      .execute();
    fields = fields.filter((name) => name !== 'opportunityId');
    expect(await readCrmOriginals(visitRequest)).toEqual([]);
    expect(
      await q.selectFrom('crmTasks').selectAll().orderBy('id').execute(),
    ).toEqual(tasksBefore);
    const deliveryTable = randomUUID(),
      batchPositionTable = randomUUID(),
      articleTable = randomUUID(),
      lotTable = randomUUID(),
      confirmationTable = randomUUID();
    const deliveryNumber = field(
      'Lieferschein',
      'Text',
      'batch.delivery.number',
    );
    const deliveryOrder = relation(
      'Bestellung',
      'batch.delivery.order',
      'Abrufe',
      orderTable,
    );
    const batchPositionDelivery = relation(
      'Lieferschein',
      'batch.position.delivery',
      'Lieferscheine',
      deliveryTable,
    );
    const batchPositionNumber = field(
      'Positionsnummer',
      'Ganzzahl',
      'batch.position.number',
    );
    const positionArticle = relation(
      'Artikel',
      'batch.position.article',
      'Artikelstamm',
      articleTable,
    );
    const positionLot = relation(
      'Charge',
      'batch.position.batch',
      'Chargen',
      lotTable,
    );
    const positionConfirmation = relation(
      'Dokumentprüfung',
      'batch.position.confirmation',
      'Dokumentprüfungen',
      confirmationTable,
    );
    const articleNumber = field('Artikelnummer', 'Text', 'batch.article.id');
    const lotNumber = field('Chargennummer', 'Text', 'batch.lot.id');
    const lotArticle = relation(
      'Artikelbezug',
      'batch.lot.article',
      'Artikelstamm',
      articleTable,
    );
    const confirmDelivery = relation(
      'Lieferschein',
      'batch.confirmation.delivery',
      'Lieferscheine',
      deliveryTable,
    );
    const confirmDocument = field(
      'Dokumentkennung',
      'Text',
      'batch.confirmation.documentId',
    );
    const confirmVersion = field(
      'Dokumentfassung',
      'Text',
      'batch.confirmation.version',
    );
    const confirmFlag = field(
      'Fassung bestätigt',
      'Ja/Nein',
      'batch.confirmation.confirmed',
    );
    const batchTables = [
      calloffTables[0],
      {
        id: deliveryTable,
        kind: 'Eigene Tabelle',
        name: 'Lieferscheine',
        fields: [deliveryNumber, deliveryOrder],
      },
      {
        id: batchPositionTable,
        kind: 'Eigene Tabelle',
        name: 'Lieferpositionen',
        fields: [
          batchPositionDelivery,
          batchPositionNumber,
          positionArticle,
          positionLot,
          positionConfirmation,
        ],
      },
      {
        id: articleTable,
        kind: 'Eigene Tabelle',
        name: 'Artikelstamm',
        fields: [articleNumber],
      },
      {
        id: lotTable,
        kind: 'Eigene Tabelle',
        name: 'Chargen',
        fields: [lotNumber, lotArticle],
      },
      {
        id: confirmationTable,
        kind: 'Eigene Tabelle',
        name: 'Dokumentprüfungen',
        fields: [confirmDelivery, confirmDocument, confirmVersion, confirmFlag],
      },
    ];
    await setProjectModel(batchTables, 19);
    const updateRights = (rights: string) =>
      q
        .updateTable('userPreferences')
        .set({
          value: JSON.stringify({
            'Rolle der Testperson': 'Leser',
            'Aktionen je Profil': rights,
          }),
        })
        .where('userId', '=', id)
        .where('key', '=', profileRightsKey(profileId))
        .execute();
    await updateRights('Tabelle lesen, Anhänge');
    const delivery = await projectRow(deliveryTable, {
      [deliveryNumber.id]: 'LS-7',
      [deliveryOrder.id]: orderRecord,
    });
    const secondDelivery = await projectRow(deliveryTable, {
      [deliveryNumber.id]: 'LS-8',
      [deliveryOrder.id]: orderRecord,
    });
    const article = await projectRow(articleTable, {
      [articleNumber.id]: 'A9',
    });
    const foreignArticle = await projectRow(
      articleTable,
      { [articleNumber.id]: 'A9' },
      hiddenCompany,
    );
    const lot = await projectRow(lotTable, {
      [lotNumber.id]: 'C3',
      [lotArticle.id]: article,
    });
    const foreignLot = await projectRow(
      lotTable,
      { [lotNumber.id]: 'C3', [lotArticle.id]: foreignArticle },
      hiddenCompany,
    );
    const confirmationValues = {
      [confirmDelivery.id]: delivery,
      [confirmDocument.id]: 'Z4',
      [confirmVersion.id]: '1',
      [confirmFlag.id]: false,
    };
    const confirmation = await projectRow(
      confirmationTable,
      confirmationValues,
    );
    const positionValues = {
      [batchPositionDelivery.id]: delivery,
      [batchPositionNumber.id]: '2',
      [positionArticle.id]: article,
      [positionLot.id]: lot,
      [positionConfirmation.id]: confirmation,
    };
    const batchPosition = await projectRow(batchPositionTable, positionValues);
    const batchRequest = { ...companyContext, check: 'np-batch' as const };
    const [positionOriginal] = await readCrmOriginals(batchRequest);
    expect(positionOriginal).toMatchObject({
      id: batchPosition,
      fields: {
        companyId: company,
        orderId: 'Abruf-66',
        deliveryNumber: 'LS-7',
        deliveryRequired: true,
        article: 'A9',
        position: 2,
        batch: 'C3',
      },
    });
    expect(positionOriginal.fields.confirmedVersion).toBeUndefined();
    const cert = (id: string, version: string, batch: string) => ({
      id,
      version,
      reference: `${id}-${version}`,
      rows: [
        {
          position: 2,
          article: 'A9',
          batch,
          location: 'Seite 1',
          reference: `${id}-${version}-s1`,
        },
      ],
    });
    const certificates = [
      cert('Z4', '1', 'C3'),
      cert('Z5', '1', 'C30'),
      cert('Z4', '2', 'C3'),
    ];
    const batchOutcome = ({ fields }: typeof positionOriginal) => {
      const { position, article, batch, confirmedVersion } = fields;
      return visitBatchCheck('np-batch', {
        position,
        article,
        batch,
        confirmedVersion,
        documents: certificates,
      });
    };
    expect(batchOutcome(positionOriginal)).toMatchObject({
      branch: 'clarification',
      values: {
        matches: [
          { documentId: 'Z4', version: '1' },
          { documentId: 'Z4', version: '2' },
        ],
      },
    });
    await q
      .updateTable('officeBusinessRecords')
      .set({
        values: { ...confirmationValues, [confirmFlag.id]: true },
        revision: 2,
      })
      .where('id', '=', confirmation)
      .execute();
    const [confirmed] = await readCrmOriginals(batchRequest);
    expect(batchOutcome(confirmed)).toMatchObject({
      branch: 'match',
      values: { documentId: 'Z4', version: '1', batch: 'C3' },
    });
    await q
      .updateTable('officeBusinessRecords')
      .set({
        values: {
          ...confirmationValues,
          [confirmFlag.id]: true,
          [confirmVersion.id]: '2',
        },
        revision: 3,
      })
      .where('id', '=', confirmation)
      .execute();
    const [newEdition] = await readCrmOriginals(batchRequest);
    expect(batchOutcome(newEdition)).toMatchObject({
      branch: 'match',
      values: { documentId: 'Z4', version: '2' },
    });
    expect(newEdition.version).not.toBe(confirmed.version);
    const variantLot = await projectRow(lotTable, {
      [lotNumber.id]: 'C30',
      [lotArticle.id]: article,
    });
    const otherPosition = await projectRow(batchPositionTable, {
      ...positionValues,
      [batchPositionNumber.id]: '3',
      [positionLot.id]: variantLot,
    });
    const variantPosition = await projectRow(batchPositionTable, {
      [batchPositionDelivery.id]: secondDelivery,
      [batchPositionNumber.id]: '2',
      [positionArticle.id]: article,
      [positionLot.id]: variantLot,
    });
    const splitDeliveries = await readCrmOriginals(batchRequest);
    expect(splitDeliveries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: batchPosition,
          fields: expect.objectContaining({
            deliveryNumber: 'LS-7',
            batch: 'C3',
            position: 2,
          }),
        }),
        expect.objectContaining({
          id: otherPosition,
          fields: expect.objectContaining({
            deliveryNumber: 'LS-7',
            batch: 'C30',
            position: 3,
          }),
        }),
        expect.objectContaining({
          id: variantPosition,
          fields: expect.objectContaining({
            deliveryNumber: 'LS-8',
            batch: 'C30',
            position: 2,
          }),
        }),
      ]),
    );
    expect(splitDeliveries).toHaveLength(3);
    const repeatedPosition = await projectRow(batchPositionTable, {
      ...positionValues,
      [batchPositionNumber.id]: '02',
    });
    expect(
      (await readCrmOriginals(batchRequest)).map(({ id }) => id).sort(),
    ).toEqual([otherPosition, variantPosition].sort());
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', repeatedPosition)
      .execute();
    const duplicateDelivery = await projectRow(deliveryTable, {
      [deliveryNumber.id]: 'LS-7',
      [deliveryOrder.id]: orderRecord,
    });
    expect((await readCrmOriginals(batchRequest)).map(({ id }) => id)).toEqual([
      variantPosition,
    ]);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', duplicateDelivery)
      .execute();

    const otherOrderRecord = await projectRow(
      orderTable,
      orderValues,
      otherCompany,
    );
    const otherCompanyDelivery = await projectRow(
      deliveryTable,
      {
        [deliveryNumber.id]: 'LS-7',
        [deliveryOrder.id]: otherOrderRecord,
      },
      otherCompany,
    );
    const otherCompanyArticle = await projectRow(
      articleTable,
      { [articleNumber.id]: 'A9' },
      otherCompany,
    );
    const otherCompanyLot = await projectRow(
      lotTable,
      { [lotNumber.id]: 'C30', [lotArticle.id]: otherCompanyArticle },
      otherCompany,
    );
    const otherCompanyPosition = await projectRow(
      batchPositionTable,
      {
        [batchPositionDelivery.id]: otherCompanyDelivery,
        [batchPositionNumber.id]: '2',
        [positionArticle.id]: otherCompanyArticle,
        [positionLot.id]: otherCompanyLot,
      },
      otherCompany,
    );
    const foreignRequest = {
      ...batchRequest,
      context: { entity: 'companies' as const, id: otherCompany },
    };
    const [foreignOriginal] = await readCrmOriginals(foreignRequest);
    expect(foreignOriginal).toMatchObject({
      id: otherCompanyPosition,
      fields: {
        companyId: otherCompany,
        orderId: 'Abruf-66',
        deliveryNumber: 'LS-7',
        batch: 'C30',
      },
    });
    expect(foreignOriginal.fields.deliveryRequired).toBeUndefined();
    expect(foreignOriginal.refs).not.toContain(
      `profile:records:${profileId}:${confirmationTable}:${confirmation}`,
    );
    expect(
      (await readCrmOriginals(batchRequest)).map(({ id }) => id).sort(),
    ).toEqual([batchPosition, otherPosition, variantPosition].sort());
    const reusedNumberOrder = await projectRow(orderTable, {
      ...orderValues,
      [orderIdField.id]: 'Abruf-87',
    });
    const reusedNumberDelivery = await projectRow(deliveryTable, {
      [deliveryNumber.id]: 'LS-7',
      [deliveryOrder.id]: reusedNumberOrder,
    });
    const reusedNumberPosition = await projectRow(batchPositionTable, {
      [batchPositionDelivery.id]: reusedNumberDelivery,
      [batchPositionNumber.id]: '2',
      [positionArticle.id]: article,
      [positionLot.id]: variantLot,
    });
    expect(
      (await readCrmOriginals(batchRequest)).find(
        ({ id }) => id === reusedNumberPosition,
      )?.fields,
    ).toMatchObject({
      orderId: 'Abruf-87',
      deliveryNumber: 'LS-7',
      batch: 'C30',
    });
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', 'in', [
        otherPosition,
        variantPosition,
        otherCompanyPosition,
        otherCompanyLot,
        otherCompanyArticle,
        otherCompanyDelivery,
        otherOrderRecord,
        reusedNumberPosition,
        reusedNumberDelivery,
        reusedNumberOrder,
      ])
      .execute();

    await q
      .updateTable('officeBusinessRecords')
      .set({
        values: {
          ...confirmationValues,
          [confirmDelivery.id]: secondDelivery,
          [confirmFlag.id]: true,
        },
      })
      .where('id', '=', confirmation)
      .execute();
    expect(await readCrmOriginals(batchRequest)).toEqual([]);
    await q
      .updateTable('officeBusinessRecords')
      .set({
        values: {
          ...confirmationValues,
          [confirmFlag.id]: 'true',
        },
      })
      .where('id', '=', confirmation)
      .execute();
    expect(await readCrmOriginals(batchRequest)).toEqual([]);
    await q
      .updateTable('officeBusinessRecords')
      .set({
        values: {
          ...confirmationValues,
          [confirmFlag.id]: true,
          [confirmVersion.id]: '2',
        },
      })
      .where('id', '=', confirmation)
      .execute();
    expect(await readCrmOriginals(batchRequest)).toEqual([newEdition]);
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: { ...positionValues, [positionLot.id]: foreignLot } })
      .where('id', '=', batchPosition)
      .execute();
    expect(await readCrmOriginals(batchRequest)).toEqual([]);
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: positionValues })
      .where('id', '=', batchPosition)
      .execute();
    await updateRights('Tabelle lesen');
    expect(await readCrmOriginals(batchRequest)).toEqual([]);
    await updateRights('Tabelle lesen, Anhänge');
    await setProjectModel(
      batchTables.map((table) => ({
        ...table,
        fields: table.fields.map((item) =>
          item.id === confirmVersion.id ? { ...item, read: false } : item,
        ),
      })),
      20,
    );
    expect(await readCrmOriginals(batchRequest)).toEqual([]);
    const conditionTable = randomUUID();
    const answerAt = field('Preiszeitpunkt', 'Datum und Uhrzeit', 'answer.at');
    const answerZone = field('Preiszone', 'Text', 'answer.zone');
    const answerCurrency = field(
      'Abrechnungswährung',
      'Text',
      'answer.currency',
    );
    const answerUnit = field('Berechnungseinheit', 'Text', 'answer.unit');
    const answerBasis = field('Preisbasis', 'Text', 'answer.priceBasis');
    const conditionOrder = relation(
      'Bestellung',
      'answer.condition.order',
      'Abrufe',
      orderTable,
    );
    const conditionId = field('Kondition', 'Text', 'answer.condition.id');
    const conditionConfirmed = field(
      'Bestätigt',
      'Ja/Nein',
      'answer.condition.confirmed',
    );
    const conditionFrom = field(
      'Gültig ab',
      'Datum und Uhrzeit',
      'answer.condition.from',
    );
    const conditionUntil = field(
      'Gültig bis',
      'Datum und Uhrzeit',
      'answer.condition.until',
    );
    const answerTables = [
      {
        ...calloffTables[0],
        fields: [
          ...calloffTables[0].fields,
          answerAt,
          answerZone,
          answerCurrency,
          answerUnit,
          answerBasis,
        ],
      },
      {
        id: conditionTable,
        kind: 'Eigene Tabelle',
        name: 'Konditionsentscheidungen',
        fields: [
          conditionOrder,
          conditionId,
          conditionConfirmed,
          conditionFrom,
          conditionUntil,
        ],
      },
    ];
    await setProjectModel(answerTables, 21);
    await updateRights('Tabelle lesen, Mailtext, Preis');
    const answerValues = {
      ...orderValues,
      [answerAt.id]: '2026-04-29T14:00',
      [answerZone.id]: 'Europe/Berlin',
      [answerCurrency.id]: 'EUR',
      [answerUnit.id]: 't',
      [answerBasis.id]: 'net',
    };
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: answerValues })
      .where('id', '=', orderRecord)
      .execute();
    const conditionValue = {
      [conditionOrder.id]: orderRecord,
      [conditionId.id]: 'three-trucks',
      [conditionConfirmed.id]: false,
      [conditionFrom.id]: '2026-04-29T00:00:00Z',
      [conditionUntil.id]: '2026-05-01T00:00:00Z',
    };
    const condition = await projectRow(conditionTable, conditionValue);
    const answerRequest = { ...companyContext, check: 'np-antwort' as const };
    const [pendingCondition] = await readCrmOriginals(answerRequest);
    expect(pendingCondition).toMatchObject({
      id: orderRecord,
      fields: {
        companyId: company,
        orderId: 'Abruf-66',
        at: '2026-04-29T12:00:00.000Z',
        conditions: [],
        comparison: { currency: 'EUR', unit: 't', priceBasis: 'net' },
      },
    });
    const offer = (
      id: string,
      price: string,
      basis: number,
      hasCondition = false,
    ) => ({
      id,
      version: '1',
      from: '2026-04-20T00:00:00Z',
      ...(hasCondition ? {} : { until: '2026-04-30T00:00:00Z' }),
      offer: {
        orderId: 'Abruf-66',
        currency: 'EUR',
        price,
        basis,
        unit: 't',
        priceBasis: 'net',
        conditions: hasCondition
          ? [{ id: 'three-trucks', description: 'Drei LKW bestätigt' }]
          : [],
      },
    });
    const offers = [offer('a1', '438.50', 1), offer('b1', '4322.50', 10, true)];
    const answerOutcome = ({ fields }: typeof pendingCondition) =>
      priceCheck({
        orderId: fields.orderId,
        at: fields.at,
        conditions: fields.conditions,
        offers,
      });
    expect(answerOutcome(pendingCondition)).toMatchObject({
      branch: 'compared',
      values: {
        internalSelection: 'a1',
        perUnit: '438.50',
        customerDraft: null,
      },
    });
    await q
      .updateTable('officeBusinessRecords')
      .set({
        values: { ...conditionValue, [conditionConfirmed.id]: true },
        revision: 2,
      })
      .where('id', '=', condition)
      .execute();
    const [confirmedCondition] = await readCrmOriginals(answerRequest);
    expect(confirmedCondition.fields.conditions).toEqual(['three-trucks']);
    expect(answerOutcome(confirmedCondition)).toMatchObject({
      branch: 'compared',
      values: {
        internalSelection: 'b1',
        perUnit: '432.25',
        customerDraft: null,
      },
    });
    expect(confirmedCondition.version).not.toBe(pendingCondition.version);
    const multipleConditionsOffer = {
      ...offers[1],
      offer: {
        ...offers[1].offer,
        conditions: [
          ...offers[1].offer.conditions,
          { id: 'priority-window', description: 'Zeitfenster genehmigt' },
        ],
      },
    };
    const checkMultiple = ({ fields }: typeof confirmedCondition) =>
      priceCheck({
        orderId: fields.orderId,
        at: fields.at,
        conditions: fields.conditions,
        offers: [offers[0], multipleConditionsOffer],
      });
    expect(checkMultiple(confirmedCondition)?.values).toMatchObject({
      internalSelection: 'a1',
      customerDraft: null,
    });
    const priority = await projectRow(conditionTable, {
      ...conditionValue,
      [conditionId.id]: 'priority-window',
      [conditionConfirmed.id]: true,
      [conditionFrom.id]: '2026-04-29T12:00:00Z',
    });
    const [allConfirmed] = await readCrmOriginals(answerRequest);
    expect(allConfirmed.fields.conditions).toEqual([
      'priority-window',
      'three-trucks',
    ]);
    expect(checkMultiple(allConfirmed)?.values).toMatchObject({
      internalSelection: 'b1',
      customerDraft: null,
    });
    await q
      .updateTable('officeBusinessRecords')
      .set({
        values: {
          ...conditionValue,
          [conditionId.id]: 'priority-window',
          [conditionConfirmed.id]: true,
          [conditionUntil.id]: false,
        },
      })
      .where('id', '=', priority)
      .execute();
    const [invalidWindow] = await readCrmOriginals(answerRequest);
    expect(invalidWindow.fields.conditions).toEqual(['three-trucks']);
    expect(checkMultiple(invalidWindow)?.values).toMatchObject({
      internalSelection: 'a1',
      customerDraft: null,
    });
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', priority)
      .execute();

    const secondQuote = await projectRow(orderTable, {
      ...answerValues,
      [orderIdField.id]: 'Abruf-76',
    });
    const otherDecision = await projectRow(conditionTable, {
      ...conditionValue,
      [conditionOrder.id]: secondQuote,
      [conditionId.id]: 'priority-window',
      [conditionConfirmed.id]: true,
    });
    const quoteOrders = await readCrmOriginals(answerRequest);
    expect(quoteOrders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: orderRecord,
          fields: expect.objectContaining({
            orderId: 'Abruf-66',
            conditions: ['three-trucks'],
          }),
        }),
        expect.objectContaining({
          id: secondQuote,
          fields: expect.objectContaining({
            orderId: 'Abruf-76',
            conditions: ['priority-window'],
          }),
        }),
      ]),
    );
    const missingIdentity = await projectRow(conditionTable, {
      ...conditionValue,
      [conditionId.id]: '',
    });
    expect((await readCrmOriginals(answerRequest)).map(({ id }) => id)).toEqual(
      [secondQuote],
    );
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', missingIdentity)
      .execute();
    const orphanDecision = await projectRow(conditionTable, {
      ...conditionValue,
      [conditionOrder.id]: randomUUID(),
      [conditionConfirmed.id]: true,
    });
    expect(await readCrmOriginals(answerRequest)).toEqual([]);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', 'in', [orphanDecision, otherDecision, secondQuote])
      .execute();

    const sharedNumber = field(
      'Historische Bestellnummer',
      'Text',
      'calloff.orderId',
    );
    const sharedTable = {
      id: randomUUID(),
      name: 'Historische Aufträge',
      kind: 'Eigene Tabelle',
      fields: [sharedNumber],
    };
    await setProjectModel(
      [
        ...answerTables,
        ...calloffTables.slice(1),
        ...batchTables.slice(1),
        sharedTable,
      ],
      22,
    );
    await updateRights('Tabelle lesen, Mailtext, Preis, Anhänge');
    const historical = await projectRow(sharedTable.id, {
      [sharedNumber.id]: 'Abruf-66',
    });
    expect((await readCrmOriginals(answerRequest))[0]?.id).toBe(orderRecord);
    expect((await readCrmOriginals(calloffRequest))[0]?.id).toBe(orderRecord);
    expect((await readCrmOriginals(batchRequest))[0]?.id).toBe(batchPosition);
    for (const entry of [
      {
        context: calloffRequest,
        rowId: line01,
        values: { ...line('01'), [lineQuantity.id]: '23' },
      },
      {
        context: batchRequest,
        rowId: batchPosition,
        values: { ...positionValues, [positionLot.id]: variantLot },
      },
      { context: answerRequest, rowId: condition, values: conditionValue },
    ]) {
      const [before] = await readCrmOriginals(entry.context);
      const originalRow = await q
        .selectFrom('officeBusinessRecords')
        .select(['values', 'revision'])
        .where('id', '=', entry.rowId)
        .executeTakeFirst();
      if (!originalRow) throw Error('Synthetische Originalzeile fehlt');
      let companyReads = 0;
      authorizing = async (target) => {
        if (target !== 'crmCompanies' || ++companyReads !== 2) return;
        authorizing = undefined;
        await db.transaction(async ({ query }) => {
          await fenceBusinessProfile(query, id, profileId);
          await query
            .updateTable('officeBusinessRecords')
            .set({
              values: entry.values,
              revision: Number(originalRow.revision) + 1,
            })
            .where('id', '=', entry.rowId)
            .execute();
        });
      };
      expect(await readCrmOriginals(entry.context)).toEqual([]);
      expect(companyReads).toBe(2);
      expect((await readCrmOriginals(entry.context))[0]?.version).not.toBe(
        before.version,
      );
      await db.transaction(async ({ query }) => {
        await fenceBusinessProfile(query, id, profileId);
        await query
          .updateTable('officeBusinessRecords')
          .set({
            values: originalRow.values,
            revision: Number(originalRow.revision) + 2,
          })
          .where('id', '=', entry.rowId)
          .execute();
      });
      const [restored] = await readCrmOriginals(entry.context);
      expect(restored.fields).toEqual(before.fields);
      changeAtOutput(() => {
        deniedCompany = company;
      });
      expect(await readCrmOriginals(entry.context)).toEqual([]);
      expect(await readCrmOriginals(entry.context)).toEqual([]);
      deniedCompany = undefined;
      expect(await readCrmOriginals(entry.context)).toEqual([restored]);
    }
    const commercialRequests = [calloffRequest, batchRequest, answerRequest];
    const oldChoices = await Promise.all(
      commercialRequests.map((requested) => readCrmOriginals(requested)),
    );
    await q
      .updateTable('authorizationPermissionSets')
      .set({ revision: '2' })
      .where('key', '=', 'crm-sales-representative')
      .execute();
    const currentChoices = await Promise.all(
      commercialRequests.map((requested) => readCrmOriginals(requested)),
    );
    for (const [index, [changed]] of currentChoices.entries()) {
      expect(changed.fields).toEqual(oldChoices[index][0].fields);
      expect(changed.version).not.toEqual(oldChoices[index][0].version);
    }
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', historical)
      .execute();
    await setProjectModel(answerTables, 23);
    await updateRights('Tabelle lesen, Mailtext, Preis');

    const unrelated = await projectRow(
      conditionTable,
      {
        ...conditionValue,
        [conditionId.id]: 'foreign-cond',
        [conditionConfirmed.id]: true,
      },
      hiddenCompany,
    );
    expect(
      (await readCrmOriginals(answerRequest))[0].fields.conditions,
    ).toEqual(['three-trucks']);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', unrelated)
      .execute();
    const contradiction = await projectRow(conditionTable, conditionValue);
    expect(
      (await readCrmOriginals(answerRequest))[0].fields.conditions,
    ).toEqual([]);
    await q
      .deleteFrom('officeBusinessRecords')
      .where('id', '=', contradiction)
      .execute();
    await q
      .updateTable('officeBusinessRecords')
      .set({
        values: {
          ...conditionValue,
          [conditionConfirmed.id]: true,
          [conditionUntil.id]: '2026-04-30T00:00:00Z',
        },
        revision: 3,
      })
      .where('id', '=', condition)
      .execute();
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: { ...answerValues, [answerAt.id]: '2026-04-30T02:00' } })
      .where('id', '=', orderRecord)
      .execute();
    const [expired] = await readCrmOriginals(answerRequest);
    expect(expired.fields.conditions).toEqual([]);
    expect(answerOutcome(expired)).toMatchObject({
      branch: 'conditions-unconfirmed',
      values: { internalSelection: null, customerDraft: null },
    });
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: { ...answerValues, [answerUnit.id]: 'made-up-unit' } })
      .where('id', '=', orderRecord)
      .execute();
    expect(await readCrmOriginals(answerRequest)).toEqual([]);
    await q
      .updateTable('officeBusinessRecords')
      .set({ values: answerValues })
      .where('id', '=', orderRecord)
      .execute();
    await updateRights('Tabelle lesen, Mailtext');
    expect(await readCrmOriginals(answerRequest)).toEqual([]);
    await updateRights('Tabelle lesen, Mailtext, Preis');
    await setProjectModel(
      answerTables.map((table) => ({
        ...table,
        fields: table.fields.map((item) =>
          item.id === conditionConfirmed.id ? { ...item, read: false } : item,
        ),
      })),
      24,
    );
    expect(await readCrmOriginals(answerRequest)).toEqual([]);
    await setProjectModel(answerTables, 25);
    const [beforeWithdrawal] = await readCrmOriginals(answerRequest);
    expect(beforeWithdrawal.fields.conditions).toEqual(['three-trucks']);
    const profileRight = profileRightsKey(profileId);
    await q
      .deleteFrom('userPreferences')
      .where('userId', '=', id)
      .where('key', '=', profileRight)
      .execute();
    expect(await readCrmOriginals(answerRequest)).toEqual([]);
    await insert('userPreferences', {
      userId: id,
      key: profileRight,
      value: JSON.stringify({
        'Rolle der Testperson': 'Leser',
        'Aktionen je Profil': 'Tabelle lesen, Mailtext, Preis',
      }),
      updatedAt: '2026-04-04T11:00:00.000Z',
    });
    const [reopenedAnswer] = await readCrmOriginals(answerRequest);
    expect(reopenedAnswer.fields).toEqual(beforeWithdrawal.fields);
    expect(reopenedAnswer.version).not.toEqual(beforeWithdrawal.version);
    expect(await readCrmOriginals(answerRequest)).toEqual([reopenedAnswer]);

    const secondIndex = {
      ...drawingRevision,
      id: randomUUID(),
      name: 'Weiterer Index',
    };
    function duplicateBinding(archived: boolean) {
      return projectTables.map((table) =>
        table.id === drawings
          ? {
              ...table,
              fields: [
                ...table.fields,
                {
                  ...secondIndex,
                  archived,
                  read: archived ? false : secondIndex.read,
                },
              ],
            }
          : table,
      );
    }
    await setProjectModel(projectTables, 26);
    const [baselineProject] = await readCrmOriginals(projectRequest);
    expect(result(baselineProject)?.branch).toBe('project-matched');
    await setProjectModel(duplicateBinding(false), 27);
    expect(await readCrmOriginals(projectRequest)).toEqual([]);
    await setProjectModel(duplicateBinding(true), 28);
    const [reopenedProject] = await readCrmOriginals(projectRequest);
    expect(result(reopenedProject)?.branch).toBe('project-matched');
    expect(reopenedProject.fields).toEqual(baselineProject.fields);
    expect(reopenedProject.version).not.toBe(baselineProject.version);
    const profileProof = await readWithProof(projectRequest);
    await setBinding(true, ++bindingRevision);
    expect(await profileProof.verify()).toBe(false);
    await setBinding(false, ++bindingRevision);
    expect(await profileProof.verify()).toBe(false);
    const reopenedProfileProof = await readWithProof(projectRequest);
    expect(reopenedProfileProof.selected[0].fields).toEqual(
      reopenedProject.fields,
    );
    expect(reopenedProfileProof.selected[0].version).not.toBe(
      reopenedProject.version,
    );
    expect(await reopenedProfileProof.verify()).toBe(true);
    authorizing = async () => {
      authorizing = undefined;
      await updateRights('Preis, Mailtext');
    };
    expect(await readCrmOriginals(projectRequest)).toEqual([]);
    await updateRights('Tabelle lesen, Mailtext, Preis');
    deniedContact = contact;
    expect(await readCrmOriginals(contactContext)).toEqual([]);
    deniedContact = undefined;
    await setProjectModel([...projectTables, ...calloffTables], 29);
    const scopeProofs = await Promise.all([
      readWithProof(projectRequest),
      readWithProof(calloffRequest),
    ]);
    for (const proof of scopeProofs) {
      expect(proof.selected.length).toBeGreaterThan(0);
      expect(await proof.verify()).toBe(true);
    }
    const setMandate = (scope: string, revision: number) =>
      q
        .updateTable('officeProfileBindings')
        .set({
          scope,
          revision,
          config: { ...marks, id: profileId, scope, draft: false },
        })
        .where('id', '=', profileId)
        .execute();
    await setMandate(otherMandate, ++bindingRevision);
    for (const proof of scopeProofs) expect(await proof.verify()).toBe(false);
    expect(await readCrmOriginals(projectRequest)).toEqual([]);
    expect(await readCrmOriginals(calloffRequest)).toEqual([]);
    await setMandate(mandateId, ++bindingRevision);
    for (const [index, original] of [
      projectRequest,
      calloffRequest,
    ].entries()) {
      expect(await scopeProofs[index].verify()).toBe(false);
      const restored = await readWithProof(original);
      expect(restored.selected.map(({ fields }) => fields)).toEqual(
        scopeProofs[index].selected.map(({ fields }) => fields),
      );
      expect(restored.selected[0].version).not.toBe(
        scopeProofs[index].selected[0].version,
      );
      expect(await restored.verify()).toBe(true);
      changeAtOutput(async () => {
        await q
          .deleteFrom('officeAcqMandates')
          .where('id', '=', mandateId)
          .execute();
      });
      expect(await readCrmOriginals(original)).toEqual([]);
      await insert('officeAcqMandates', mandate);
      expect(await restored.verify()).toBe(true);
    }
    crmPage = false;
    expect(await readCrmOriginals(contactContext)).toEqual([]);
    crmPage = true;
    await q
      .deleteFrom('authorizationPermissionSetAssignments')
      .where('permissionSetKey', '=', mandateOptions(mandate)[0].value)
      .execute();
    expect(await readCrmOriginals(contactContext)).toEqual([]);
    expect(await readCrmOriginals(potentialRequest)).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
    await db.destroy();
  }
});
