// @vitest-environment node
import { register } from 'tsx/esm/api';
import { randomUUID } from 'node:crypto';
import {
  userManagementServiceToken,
  userPreferencesServiceToken,
} from '@nocobase/app-plugin-users/server';
import { expect, it } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import {
  manualRequest,
  officeManualContext,
} from '../../server/providers/crm/office-manual-context.js';
import { recordActivation } from '../../server/providers/crm/office-modul-activation.js';
import {
  inspectPreferenceImpact,
  preparePreferenceImpact,
} from '../../server/providers/crm/office-preference-impact.js';
import { startEditorTestApp } from '../playwright/office-editor-lifecycle-api.js';

register();

it('W1.R discloses only open, currently authorized manual runs with observed preference keys', async () => {
  const app = await startEditorTestApp();
  try {
    const { container } = app.application;
    const users = container.resolve(userManagementServiceToken);
    const preferences = container.resolve(userPreferencesServiceToken);
    const { authz, database } = container.resolve(crmToken);
    const q = database.query();
    const makeOwner = (label: string) =>
      users.create({
        email: label + '@example.test',
        name: label,
        password: 'synthetic-impact-session-password',
        roleScopes: { app: ['root'] },
      });
    const first = await makeOwner('impact-first');
    const second = await makeOwner('impact-second');
    const profileId = randomUUID();
    const prefix = 'office.r14.' + profileId + '.';
    const rights = prefix + '5.0';
    const sender = prefix + '3.0';
    const unread = prefix + '3.1';
    const absent = prefix + '7.0';
    const unknown = { coverage: 'unknown', items: [] };
    const item = (id: string) => ({
      id,
      title: `Vorgang ${id.slice(0, 8)} · Ablaufrevision 1`,
    });

    async function setup(ownerId: string, mandateId: string, label: string) {
      const flowId = randomUUID();
      const companyId = randomUUID();
      const now = new Date().toISOString();
      const flow = { profileId, flowId, revision: 1, sequence: 1 };
      const definition = flowDefinition.parse({
        profileId,
        profileName: 'Synthetic impact',
        name: 'Private synthetic flow title',
        instructions: 'Private synthetic instruction',
        goals: ['O1'],
        kind: 'automation',
        event: '',
        mapping: [],
        start: 'manual',
        sourceSettings: {
          akLabel: '',
          akView: '9',
          akChat: false,
          origin: 'Tabelle',
          view: 'Auswahl',
          secondary: false,
          depth: 1,
          readTables: ['crm:crmCompanies'],
          parts: [],
          before: '',
          after: '',
          time: '09:00',
          repeat: 'Einmalig',
          wait: 1,
          conditions: [],
          logic: 'Alle',
          filter: '',
          except: '',
        },
      });
      await q
        .insertInto('officeAcqMandates')
        .values({
          id: mandateId,
          ownerId,
          slug: label,
          label: 'Synthetic mandate',
          programIndustries: '[]',
        })
        .execute();
      await q
        .insertInto('crmCompanies')
        .values({
          id: companyId,
          ownerId,
          name: 'Private synthetic company',
          city: 'Private synthetic city',
          status: 'active',
          source: 'other',
          createdById: ownerId,
          createdAt: now,
          updatedAt: now,
        })
        .execute();
      await q
        .insertInto('officeAcqMembers')
        .values({
          id: randomUUID(),
          companyId,
          mandateId,
          externalId: label,
          industry: 'Test',
        })
        .execute();
      await q
        .insertInto('officeProfileData')
        .values({
          ownerId,
          profileId,
          revision: 1,
          model: JSON.stringify({
            info: { name: 'Private synthetic model', kind: 0, private: true },
            tables: [],
            receipts: [],
          }),
        })
        .execute();
      await q
        .insertInto('officeFlowVersions')
        .values({
          id: randomUUID(),
          ownerId,
          flowId,
          revision: 1,
          definition: JSON.stringify(definition),
          savedAt: now,
        })
        .execute();
      await q
        .insertInto('officeFlowStates')
        .values({
          ownerId,
          flowId,
          revision: 1,
          sequence: 1,
          state: 'active',
          changedAt: now,
        })
        .execute();
      await preferences.set(ownerId, rights, {
        'Rolle der Testperson': 'Leser',
        'Aktionen je Profil': 'Tabelle lesen',
      });
      await preferences.set(ownerId, sender, {
        Signatur: 'Private synthetic signature',
      });
      await preferences.set(ownerId, unread, {
        Sprache: 'Private synthetic value',
      });
      await recordActivation(
        q,
        ownerId,
        flow,
        {
          ok: true,
          foreign: true,
          ambiguous: true,
          duplicate: true,
          empty: true,
          revoked: true,
        } as never,
        [],
        definition,
      );
      const actor = () => crmActor(authz, { id: ownerId });
      const request = () =>
        manualRequest.parse({
          ...flow,
          start: 'manual',
          startView: 9,
          context: { entity: 'companies', id: companyId },
          fields: ['name', 'city'],
          goals: ['O1'],
          selection: { mode: 'marked', ids: [companyId] },
          payload: 'Private synthetic request',
          operationId: randomUUID(),
        });
      return { actor, request, companyId, mandateId };
    }

    const own = await setup(first.id, 'a'.repeat(64), 'first');
    const foreign = await setup(second.id, 'b'.repeat(64), 'second');
    const inspect = (key = rights) =>
      inspectPreferenceImpact(q, own.actor(), key);
    const run = (request = own.request()) =>
      officeManualContext(database, own.actor(), { action: 'start', request });
    const legacy = own.request();
    await run(legacy);
    // Retain the real old-format receipt and remove only its new side index.
    await q
      .deleteFrom('officeEditorLedger')
      .where('kind', 'in', ['manual-impact-binding', 'manual-impact-link'])
      .execute();
    expect(await inspect()).toEqual(unknown);
    await officeManualContext(database, own.actor(), {
      action: 'resume',
      request: legacy,
      expectedRevision: 1,
    });
    expect(await inspect()).toEqual(unknown);

    const otherRun = await officeManualContext(database, foreign.actor(), {
      action: 'start',
      request: foreign.request(),
    });
    expect(await inspect()).toEqual(unknown);
    const request = own.request();
    const opened = await run(request);
    const id = opened.receipt.runId;
    const expected = {
      coverage: 'partial',
      items: [item(id)],
    };
    expect(await run(request)).toMatchObject({
      receipt: opened.receipt,
      replay: true,
    });
    const resumed = await officeManualContext(database, own.actor(), {
      action: 'resume',
      request,
      expectedRevision: 1,
    });
    expect(resumed.receipt).toMatchObject({
      status: 'resumed',
      revision: 2,
      stamp: opened.receipt.stamp,
    });
    expect(await inspect()).toEqual(expected);
    expect(await inspect(sender)).toEqual(expected);
    expect(await inspect(unread)).toEqual(unknown);
    expect(await inspect(absent)).toEqual(unknown);
    expect(await inspect('office.r14.personal')).toEqual(unknown);
    expect(await inspect('office.r14.' + randomUUID() + '.5.0')).toEqual(
      unknown,
    );
    expect(
      await inspectPreferenceImpact(q, foreign.actor(), rights),
    ).toMatchObject({
      items: [{ id: otherRun.receipt.runId }],
    });
    const metadata = await q
      .selectFrom('officeEditorLedger')
      .select('entry')
      .where('kind', 'in', ['manual-impact-binding', 'manual-impact-link'])
      .execute();
    expect(metadata).toHaveLength(6);
    expect(JSON.stringify(metadata)).not.toContain('Private synthetic');

    await q
      .updateTable('officeAcqMembers')
      .set({ mandateId: foreign.mandateId })
      .where('companyId', '=', own.companyId)
      .execute();
    expect(await inspect()).toEqual(unknown);
    await q
      .updateTable('officeAcqMembers')
      .set({ mandateId: own.mandateId })
      .where('companyId', '=', own.companyId)
      .execute();
    expect(await inspect()).toEqual(expected);
    await q
      .updateTable('officeAcqMandates')
      .set({ ownerId: second.id })
      .where('id', '=', own.mandateId)
      .execute();
    expect(await inspect()).toEqual(unknown);
    await q
      .updateTable('officeAcqMandates')
      .set({ ownerId: first.id })
      .where('id', '=', own.mandateId)
      .execute();

    const cancel = () =>
      officeManualContext(database, own.actor(), {
        action: 'cancel',
        operationId: request.operationId,
        expectedRevision: 2,
      });
    const cancelled = await cancel();
    expect(cancelled.receipt.status).toBe('cancelled');
    expect(await cancel()).toMatchObject({
      receipt: cancelled.receipt,
      replay: true,
    });
    expect(await inspect(sender)).toEqual(unknown);

    const withinWrite = await preparePreferenceImpact(q, own.actor(), rights);
    const current = await run();
    expect(await inspect()).toMatchObject({
      items: [{ id: current.receipt.runId }],
    });
    const rollback = new Error('Rollback synthetic authorization change');
    await expect(
      database.transaction(async ({ query: tx }) => {
        await tx
          .deleteFrom('authorizationPermissionSetAssignments')
          .where('subjectType', '=', 'user')
          .where('subjectId', '=', first.id)
          .where('permissionSetKey', '=', 'root')
          .execute();
        expect(await withinWrite(tx)).toEqual(unknown);
        throw rollback;
      }),
    ).rejects.toBe(rollback);

    const replacement = { Signatur: 'Synthetic replacement' };
    const beforeWrite = await database.transaction(async (transaction) => {
      const currentImpact = await withinWrite(transaction.query);
      await preferences.set(first.id, sender, replacement, transaction);
      return currentImpact;
    });
    expect(beforeWrite).toEqual({
      coverage: 'partial',
      items: [item(current.receipt.runId)],
    });
    expect(await preferences.get(first.id, sender)).toEqual(replacement);

    await q
      .deleteFrom('authorizationPermissionSetAssignments')
      .where('subjectType', '=', 'user')
      .where('subjectId', '=', first.id)
      .where('permissionSetKey', '=', 'root')
      .execute();
    expect(
      await inspectPreferenceImpact(
        q,
        {
          ...own.actor(),
          capabilities: { 'settings.manage': true },
        },
        rights,
      ),
    ).toEqual(unknown);
  } finally {
    await app.close();
  }
}, 30_000);
