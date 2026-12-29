import { register } from 'tsx/esm/api';
import { createHash } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { databaseManagerToken } from '@nocobase/db';
import { it, expect, vi, afterEach } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import {
  editorSession,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { fixture } from './helpers/office-b-fixture.js';
import { mandateId, setupDelivery } from '../setup/office-delivery.js';
import {
  evidenceView,
  publishEvidence,
} from '../../server/providers/crm/office-beleg-target.js';
import { samplePdf } from './office-beleg-fixtures.js';
register();
afterEach(() => vi.unstubAllEnvs());
it.each([350, 600])(
  'K03.05 · stored 1 t order, 400 kg repeated, then %i kg',
  async (second) => {
    vi.stubEnv('APP_SAMPLE_DATA', 'false');
    const app = await startEditorTestApp();
    try {
      const session = await editorSession(app);
      const container = app.application.container;
      const actor = crmActor(
        container.resolve(authorizationToken),
        session.user,
      );
      await using f = await fixture(mandateId, {
        actor,
        db: container.resolve(databaseManagerToken),
      });
      const h = await setupDelivery(f, second);
      const first = await h.service().start();
      expect(await h.service().start()).toEqual(first);
      if (second === 350) {
        if (first.status !== 'waiting')
          throw Error('Expected the remaining delivery question');
        expect(first.question.reason).toContain('250 kg offen');
        expect(await h.receipts()).toHaveLength(0);
        const answer = {
          profileId: f.run.binding.profileId,
          subject: 'run',
          subjectId: f.run.runId,
          stepId: first.stepId,
          questionId: first.question.id,
          revision: first.question.revision,
          answerId: crypto.randomUUID(),
          optionIds: ['monitor'],
        };
        const result = await h.service().answer(answer);
        expect(result).toMatchObject({
          status: 'completed',
          decision: 'monitor',
          remaining: 250,
          unit: 'kg',
        });
        expect(await h.service().answer(answer)).toEqual(result);
      } else
        expect(first).toMatchObject({
          status: 'completed',
          decision: 'complete',
          remaining: 0,
          unit: 'kg',
        });
      expect(await h.receipts()).toHaveLength(1);
      expect(f.remote.prepare('select * from receipts').all()).toEqual([]);
    } finally {
      await app.close();
    }
  },
  60000,
);

it('K03.05 lets a named sales operator recover the same partial-delivery receipt only while the mandate allows it', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  const app = await startEditorTestApp();
  try {
    const admin = await editorSession(app);
    const credentials = {
      email: 'coding06-delivery-operator@example.test',
      password: crypto.randomUUID(),
    };
    const seller = 'crm-sales-representative';
    const mandate = 'office-acq-read-' + mandateId;
    const created = await mutate(admin, '/users', {
      ...credentials,
      name: 'Synthetische Sachbearbeitung',
      roleScopes: { app: [seller] },
    });
    expect(created.status).toBe(201);
    const operator = await editorSession(app, credentials);
    const scope = app.application.container;
    const actor = crmActor(scope.resolve(authorizationToken), operator.user);
    const db = scope.resolve(databaseManagerToken);
    await db
      .query()
      .insertInto('officeAcqMandates')
      .values({
        id: mandateId,
        ownerId: admin.user.id,
        slug: 'test-paper',
        label: 'Papier',
        programIndustries: '[]',
      })
      .execute();
    const updateRole = async (keys: string[]) => {
      const updated = await mutate(
        admin,
        '/users/' + operator.user.id,
        { roleScopes: { app: keys } },
        'PATCH',
      );
      expect(updated.status).toBe(200);
    };
    await updateRole([seller, mandate]);
    const role = 'coding06-delivery-author';
    const sets = '/authorization/permissionSets';
    expect(
      (
        await mutate(admin, sets, {
          key: role,
          title: 'Synthetische Ablaufvorbereitung',
          grants: [
            {
              resource: { type: 'crm', id: 'settings' },
              actions: [{ action: 'manage' }],
            },
          ],
        })
      ).status,
    ).toBe(201);
    const authorAssignment = await mutate(
      admin,
      `${sets}/${role}/assignments`,
      {
        subject: { type: 'user', id: operator.user.id },
      },
    );
    expect(authorAssignment.status).toBe(201);
    const {
      data: { id: authorId },
    } = await authorAssignment.json();
    await using f = await fixture(mandateId, { actor, db });
    const h = await setupDelivery(f, 350);
    const assignments = () =>
      db
        .query()
        .selectFrom('authorizationPermissionSetAssignments')
        .select('permissionSetKey')
        .where('subjectType', '=', 'user')
        .where('subjectId', '=', operator.user.id)
        .execute();
    const removed = await mutate(
      admin,
      `${sets}/${role}/assignments/${authorId}`,
      {},
      'DELETE',
    );
    expect([200, 204]).toContain(removed.status);
    expect(
      (await assignments()).map(({ permissionSetKey }) => permissionSetKey),
    ).toEqual(expect.arrayContaining([seller, mandate]));
    expect(
      (await assignments()).map(({ permissionSetKey }) => permissionSetKey),
    ).not.toContain(role);

    const opened = await h.service().start();
    if (opened.status !== 'waiting') throw Error('Expected partial delivery');
    expect(opened.question.reason).toContain('250 kg offen');
    const answer = {
      profileId: f.run.binding.profileId,
      subject: 'run',
      subjectId: f.run.runId,
      stepId: opened.stepId,
      questionId: opened.question.id,
      revision: opened.question.revision,
      answerId: crypto.randomUUID(),
      optionIds: ['monitor'],
    };
    await updateRole([seller]);
    await expect(h.service().answer(answer)).rejects.toMatchObject({
      status: 403,
    });
    expect(await h.receipts()).toEqual([]);
    await updateRole([seller, mandate]);
    const accepted = await h.service().answer(answer);
    expect(accepted).toMatchObject({
      status: 'completed',
      decision: 'monitor',
      remaining: 250,
      unit: 'kg',
    });
    expect(await h.service().inspect()).toEqual(accepted);
    expect(await h.service().answer(answer)).toEqual(accepted);
    expect(await h.receipts()).toHaveLength(1);
    await updateRole([seller]);
    await expect(h.service().inspect()).rejects.toMatchObject({ status: 403 });
    await expect(h.service().answer(answer)).rejects.toMatchObject({
      status: 403,
    });
    expect(await h.receipts()).toHaveLength(1);
    expect(f.remote.prepare('select * from receipts').all()).toEqual([]);
  } finally {
    await app.close();
  }
}, 60_000);

it('K03.05 withholds the previous quantity and pending decision when a late source adds an ambiguous unit', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  const app = await startEditorTestApp();
  try {
    const session = await editorSession(app);
    const container = app.application.container;
    const actor = crmActor(container.resolve(authorizationToken), session.user);
    await using f = await fixture(mandateId, {
      actor,
      db: container.resolve(databaseManagerToken),
    });
    const h = await setupDelivery(f, 350);
    const opening = await h.service().start();
    if (opening.status !== 'waiting') throw Error('Expected partial delivery');
    expect(opening.question.reason).toContain('250 kg offen');
    const orderId = f.run.effect.caseId;
    const view = () =>
      evidenceView(f.q(), h.evidence.scope, {
        phrase: '',
        party: '',
        commercial: { orderId, policy: h.source.policy },
      });
    expect((await view()).commercial?.lines[0].delivery.entries).toHaveLength(
      2,
    );

    const next = structuredClone(h.evidence);
    const file = next.files.find(({ id }) => id === 'delivery-e1')!;
    const message = next.messages.find(
      ({ messageId }) => messageId === file.messageId,
    )!;
    const fact = next.facts?.find(({ documentId }) => documentId === file.id);
    if (!fact?.source) throw Error('Expected the verified delivery source');
    const day = '1970-01-01';
    const bytes = samplePdf('POS3 100 Kiste ' + day);
    const digest = createHash('sha256').update(bytes).digest('hex');
    const documentId = 'delivery-late';
    const messageId = 'late-original';
    next.rows.push(documentId, messageId);
    next.files.push({
      ...file,
      id: documentId,
      messageId,
      name: 'Lieferung-spät.pdf',
      digest,
      base64: bytes.toString('base64'),
    });
    next.messages.push({
      ...message,
      messageId,
      text: 'Synthetischer verspäteter Lieferschein',
    });
    next.facts!.push({
      ...fact,
      documentId,
      quantity: 100,
      unit: 'Kiste',
      source: {
        ...fact.source,
        digest,
        positionId: 'POS3',
        fields: {
          quantity: { page: 1, line: 1, column: 2, raw: '100' },
          unit: { page: 1, line: 1, column: 3, raw: 'Kiste' },
          day: { page: 1, line: 1, column: 4, raw: day },
        },
      },
    });
    await publishEvidence(f.q(), next, 1);
    expect((await view()).commercial?.lines[0].delivery).toMatchObject({
      delivered: null,
      open: null,
      entries: [],
    });
    await expect(
      h.service().answer({
        profileId: f.run.binding.profileId,
        subject: 'run',
        subjectId: f.run.runId,
        stepId: opening.stepId,
        questionId: opening.question.id,
        revision: opening.question.revision,
        answerId: crypto.randomUUID(),
        optionIds: ['monitor'],
      }),
    ).rejects.toMatchObject({ status: expect.toBeOneOf([403, 409]) });
    expect(await h.receipts()).toEqual([]);
    expect(f.remote.prepare('select * from receipts').all()).toEqual([]);
  } finally {
    await app.close();
  }
}, 60_000);
