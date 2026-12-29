// @vitest-environment node
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import {
  officeCampaign,
  officeCampaignOutcomes,
  type CampaignRequest,
} from '../../server/providers/crm/office-campaign.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import { profileDraft } from './helpers/coding06-mail-context.js';
import { chatProjectSnapshot } from '../../server/providers/crm/office-chat-project.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: {
      secret: 'synthetic-campaign-test-secret-at-least-32-characters',
      trustedOrigins: ['http://localhost'],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    notification: {
      channels: {
        'system-email': {
          type: 'smtp',
          host: 'localhost',
          port: 465,
          secure: true,
          auth: { user: 'test@example.test', pass: 'test-password' },
        },
      },
    },
  },
});

test('W3.2 serializes duplicate-address starts and retains late suppression after alias rotation', async ({
  app,
  testApp,
  connection: { query },
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const mandateId = randomUUID().replaceAll('-', '').repeat(2);
  await query
    .insertInto('officeAcqMandates')
    .values({
      id: mandateId,
      slug: 'synthetic-campaign-projects',
      label: 'Synthetic campaign projects',
      ownerId: admin.user.id,
      programIndustries: '[]',
    })
    .execute();
  const credentials = {
    email: 'campaign-race@example.test',
    password: 'synthetic-campaign-race-password',
  };
  const creation = await admin.fetch('/users', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
      Origin: 'http://localhost',
    },
    body: JSON.stringify({
      ...credentials,
      name: 'Synthetic operator',
      roleScopes: {
        app: ['crm-sales-representative', 'office-acq-read-' + mandateId],
      },
    }),
  });
  expect(creation.status).toBe(201);
  const user = await query
    .selectFrom('user')
    .select('id')
    .where('email', '=', credentials.email)
    .executeTakeFirstOrThrow();
  const crm = app.container.resolve(crmToken);
  const actor = crmActor(crm.authz, { id: user.id });
  const mailService = app.container.resolve(mailServiceToken);
  const send = vi
    .spyOn(mailService, 'sendMessage')
    .mockRejectedValue(new Error('Unexpected send'));
  const saveDraft = vi
    .spyOn(mailService, 'saveDraft')
    .mockRejectedValue(new Error('Unexpected draft'));
  const start = Date.UTC(2027, 0, 10, 12);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(start);
  const iso = (offset: number) =>
    new Date(start + offset * 86_400_000).toISOString();
  const address = 'shared-recipient@example.test';
  const alias = 'first-alias@example.test';
  const newAlias = 'replacement-alias@example.test';
  async function mailbox(address: string) {
    const id = randomUUID();
    await query
      .insertInto('mailAccounts')
      .values({
        id,
        userId: actor.id,
        providerType: 'synthetic',
        providerName: 'synthetic',
        credentialReference: 'fixture-no-credential',
        address,
        scopes: '[]',
        status: 'active',
        createdAt: iso(-10),
        updatedAt: iso(-10),
      })
      .execute();
    return { id, address };
  }
  async function nativeMessage(
    accountId: string,
    sender: string,
    to: string,
    at: string,
    parent?: string,
  ) {
    const id = randomUUID();
    await query
      .insertInto('mailMessages')
      .values({
        id,
        accountId,
        providerMessageId: id,
        internetMessageId: '<' + id + '@example.test>',
        providerConversationId: parent ?? id,
        inReplyTo: parent ? '<' + parent + '@example.test>' : null,
        references: '[]',
        sender: JSON.stringify({ address: sender }),
        recipients: JSON.stringify({ to: [{ address: to }], cc: [], bcc: [] }),
        replyTo: '[]',
        attachments: '[]',
        subject: 'Synthetic original or reply on the same address',
        sortAt: at,
        sentAt: parent ? null : at,
        receivedAt: parent ? at : null,
        createdAt: at,
        updatedAt: at,
      })
      .execute();
    await query
      .insertInto('mailMessageParticipants')
      .values({
        accountId,
        messageId: id,
        address: to,
        role: 'to',
        domain: 'example.test',
      })
      .execute();
    return id;
  }
  const run = (command: CampaignRequest) => officeCampaign(crm, actor, command);
  type Target = { id: string; contactId: string; originalId: string };
  type Action = Extract<CampaignRequest, { type: 'target' }>['action'];
  async function act({ id, contactId }: Target, action: Action) {
    const result = await run({ type: 'target', id, contactId, action });
    if (result.type !== 'target') throw new Error('Expected campaign target');
    return result;
  }
  async function approval(target: Target) {
    const { outcome } = await act(target, { type: 'preview' });
    if (outcome.state !== 'ready' || !outcome.approval)
      throw new Error(`Expected approval, received ${outcome.state}`);
    return outcome.approval;
  }
  async function configure(
    contactId: string,
    originalId: string,
  ): Promise<Target> {
    const id = randomUUID();
    await run({
      type: 'save',
      id,
      title: 'Synthetic campaign',
      targets: [{ contactId, originalId }],
    });
    return { id, contactId, originalId };
  }
  const handoff = (target: Target, approval: string) =>
    act(target, { type: 'handoff', approval, confirmed: true });

  try {
    const first = await mailbox('first-mailbox@example.test');
    const second = await mailbox('second-mailbox@example.test');
    const aliasId = randomUUID();
    await query
      .insertInto('mailIdentities')
      .values({
        id: aliasId,
        accountId: first.id,
        address: alias,
        canSend: true,
      })
      .execute();
    const firmA = await crm.save(actor, 'companies', {
      name: 'First synthetic company',
    });
    const firmB = await crm.save(actor, 'companies', {
      name: 'Second synthetic company',
    });
    const contactA = await crm.save(actor, 'contacts', {
      name: 'First relationship',
      companyId: firmA.id,
      email: address,
      employed: true,
    });
    const contactB = await crm.save(actor, 'contacts', {
      name: 'Second relationship',
      companyId: firmB.id,
      email: address.toUpperCase(),
      employed: true,
    });
    const a = await configure(
      contactA.id,
      await nativeMessage(first.id, alias, address, iso(-6)),
    );
    const b = await configure(
      contactB.id,
      await nativeMessage(second.id, second.address, address, iso(-5)),
    );

    const initial = await approval(b);
    const earlierReply = await nativeMessage(
      first.id,
      address,
      alias,
      iso(-5.5),
      a.originalId,
    );
    expect((await handoff(b, initial)).outcome).toMatchObject({
      state: 'review',
      reason: 'unclassifiedReply',
    });
    await query
      .deleteFrom('mailMessages')
      .where('id', '=', earlierReply)
      .execute();

    const awayProof = await nativeMessage(
      first.id,
      address,
      alias,
      iso(-1),
      a.originalId,
    );
    expect((await handoff(b, initial)).outcome).toMatchObject({
      state: 'review',
      reason: 'unclassifiedReply',
    });
    expect(
      (
        await act(a, {
          type: 'feedback',
          confirmed: true,
          messageId: awayProof,
          response: { kind: 'away', returnOn: '2027-01-12' },
        })
      ).outcome,
    ).toMatchObject({ state: 'recorded', kind: 'away' });
    expect((await handoff(b, initial)).outcome).toMatchObject({
      state: 'wait',
      reason: 'dueOrContactGap',
    });

    vi.setSystemTime(start + 3 * 86_400_000);
    const [approvedA, approvedB] = await Promise.all([
      approval(a),
      approval(b),
    ]);
    const attempts = await Promise.all([
      handoff(a, approvedA),
      handoff(b, approvedB),
    ]);
    expect(attempts.map(({ outcome }) => outcome.state).sort()).toEqual([
      'prepared',
      'wait',
    ]);

    const winner = attempts[0].outcome.state === 'prepared' ? a : b;
    const overlappingStep = await configure(
      winner.contactId,
      winner.originalId,
    );
    vi.setSystemTime(start + 6 * 86_400_000);
    expect(
      (await act(overlappingStep, { type: 'preview' })).outcome,
    ).toMatchObject({
      state: 'blocked',
      reason: 'stepAlreadyPrepared',
    });

    await query
      .updateTable('mailIdentities')
      .set({ address: newAlias })
      .where('id', '=', aliasId)
      .execute();
    expect((await act(a, { type: 'preview' })).outcome).toMatchObject({
      state: 'review',
      reason: 'originalUnclear',
    });
    const stopProof = await nativeMessage(
      first.id,
      address,
      alias,
      iso(3),
      a.originalId,
    );
    const next = await configure(contactB.id, b.originalId);
    vi.setSystemTime(start + 6 * 86_400_000);
    expect((await handoff(next, approvedB)).outcome).toMatchObject({
      state: 'review',
      reason: 'unclassifiedReply',
    });
    const stop = {
      type: 'feedback',
      confirmed: true,
      messageId: stopProof,
      response: { kind: 'optOut' },
    } as const;
    expect((await act(a, { type: 'preview' })).evidence).toContainEqual(
      expect.objectContaining({ id: stopProof, exact: true }),
    );
    const transient = Object.assign(
      new Error('Synthetic stale write transaction'),
      { code: 'SQLITE_BUSY_SNAPSHOT' },
    );
    const mutation = vi.spyOn(crm, 'mutate').mockRejectedValueOnce(transient);
    try {
      expect((await act(a, stop)).outcome).toMatchObject({
        state: 'recorded',
        kind: 'optOut',
        replayed: false,
      });
      expect(mutation).toHaveBeenCalledTimes(2);
    } finally {
      mutation.mockRestore();
    }
    expect((await act(a, stop)).outcome).toMatchObject({
      state: 'recorded',
      kind: 'optOut',
      replayed: true,
    });
    const laterAway = await nativeMessage(
      second.id,
      address,
      second.address,
      iso(5),
      b.originalId,
    );
    expect(
      (
        await act(b, {
          type: 'feedback',
          confirmed: true,
          messageId: laterAway,
          response: { kind: 'away', returnOn: '2027-01-21' },
        })
      ).outcome,
    ).toMatchObject({ state: 'recorded', kind: 'away' });
    const freshOriginal = await nativeMessage(
      first.id,
      newAlias,
      address,
      iso(6),
    );
    const fresh = await configure(contactB.id, freshOriginal);
    expect((await act(fresh, { type: 'preview' })).outcome).toMatchObject({
      state: 'blocked',
      reason: 'optOut',
    });
    expect((await act(next, { type: 'preview' })).outcome).toMatchObject({
      state: 'blocked',
      reason: 'optOut',
    });
    expect((await handoff(b, approvedB)).outcome).toMatchObject({
      state: 'blocked',
      reason: 'optOut',
    });
    const profileId = randomUUID();
    await query
      .insertInto('officeProfileBindings')
      .values({
        id: profileId,
        scope: mandateId,
        ownerId: actor.id,
        revision: 1,
        config: JSON.stringify({
          ...profileDraft('mail', 'Synthetic campaigns'),
          id: profileId,
          scope: mandateId,
          companies: [firmA.id],
          contacts: [contactA.id],
          accounts: [first.id],
        }),
      })
      .execute();
    await query
      .insertInto('officeAcqMembers')
      .values({
        id: 'm'.repeat(64),
        externalId: 'company',
        mandateId,
        companyId: firmA.id,
        industry: 'Synthetic',
      })
      .execute();
    await query
      .insertInto('officeAcqPeople')
      .values({
        id: 'p'.repeat(64),
        externalId: 'contact',
        mandateId,
        companyId: firmA.id,
        contactId: contactA.id,
      })
      .execute();
    const [projectA, projectB] = [randomUUID(), randomUUID()];
    const flowId = randomUUID();
    for (const [index, id] of [projectA, projectB].entries()) {
      const sourceId = randomUUID().replaceAll('-', '').repeat(2);
      await query
        .insertInto('officeAcqSources')
        .values({
          id: sourceId,
          mandateId,
          source: 'Synthetic evidence ' + index,
          locator: 'Original ' + index,
        })
        .execute();
      await query
        .insertInto('officeAcqFacts')
        .values({
          id: sourceId,
          mandateId,
          companyId: firmA.id,
          contactId: contactA.id,
          sourceId,
          termId: '',
          factKey: sourceId,
          kind: 'part',
          grade: 'A',
          scope: 'company',
          state: 'verified',
          label: 'Synthetic proof',
          detail: '',
          address: '',
          pattern: '',
          observedAt: iso(-5),
          createdAt: iso(-5),
          revision: 1,
        })
        .execute();
      await query
        .insertInto('officeAcqProjects')
        .values({
          id,
          ownerId: actor.id,
          profileId,
          mandateId,
          nameKey: 'project-' + index,
          status: 'active',
          revision: 1,
          definition: JSON.stringify({
            name: 'Project ' + index,
            description: '',
            goal: '',
            filter: { industry: '', country: '', search: '' },
            classifications: ['company', 'contact', 'evidence'],
            companies: [firmA.id],
            contacts: [contactA.id],
            sources: [sourceId],
            chats: [flowId],
          }),
          history: '[]',
        })
        .execute();
    }
    const projectEvidence = (projectId: string) =>
      chatProjectSnapshot(
        query,
        actor,
        {
          profileId,
          mandateId,
          projectId,
          flowId,
          instruction: '',
          choice: {
            id: 'f'.repeat(64),
            kind: 'specialist',
            name: 'Fachchat',
            profile: 'Synthetic',
          },
        },
        crm,
      );
    const snapshotA = await projectEvidence(projectA);
    const snapshotB = await projectEvidence(projectB);
    expect(snapshotA?.data.companies).toEqual(snapshotB?.data.companies);
    expect(snapshotA?.data.contacts).toEqual(snapshotB?.data.contacts);
    expect(snapshotA?.data.sources).toMatchObject([{ locator: 'Original 0' }]);
    expect(snapshotB?.data.sources).toMatchObject([{ locator: 'Original 1' }]);
    expect((await projectEvidence(projectA))?.proof).toBe(snapshotA?.proof);
    expect(snapshotA?.proof).not.toBe(snapshotB?.proof);

    const campaignId = randomUUID();
    const originalA = await nativeMessage(first.id, newAlias, address, iso(5));
    const originalB = await nativeMessage(
      first.id,
      newAlias,
      address,
      iso(5.5),
    );
    const save = {
      type: 'save',
      projectId: projectA,
      profileId,
      id: campaignId,
      title: 'Project A wave',
      targets: [{ contactId: contactA.id, originalId: originalA }],
    } as const;
    await expect(
      run({ ...save, targets: [...save.targets] }),
    ).resolves.toMatchObject({
      type: 'campaign',
      campaign: { id: campaignId },
      targets: [{ id: contactA.id }],
    });
    await expect(
      run({
        ...save,
        targets: [...save.targets],
        projectId: projectB,
        id: randomUUID(),
      }),
    ).rejects.toMatchObject({ status: 409 });
    const list = (projectId: string) =>
      run({ type: 'list', projectId, profileId, page: 1 });
    expect(await list(projectB)).toEqual({
      type: 'list',
      campaigns: [],
      more: false,
    });
    await expect(
      run({ type: 'read', projectId: projectB, profileId, id: campaignId }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(run({ type: 'list', page: 1 })).rejects.toMatchObject({
      status: 403,
    });
    const originals = await run({
      type: 'originals',
      projectId: projectB,
      profileId,
      contactId: contactA.id,
      page: 1,
    });
    expect(originals).toMatchObject({
      type: 'originals',
      originals: expect.arrayContaining([
        expect.objectContaining({ id: originalB }),
      ]),
    });
    expect(originals).not.toMatchObject({
      originals: expect.arrayContaining([
        expect.objectContaining({ id: originalA }),
      ]),
    });
    expect(
      (
        await officeCampaignOutcomes(crm, actor, {
          projectId: projectA,
          profileId,
          campaignId,
        })
      ).stages.every((stage) => !stage.companies.length),
    ).toBe(true);
    const session = await signIn(testApp, credentials);
    const reportPath =
      '/officeCampaigns/outcomes?' +
      new URLSearchParams({
        projectId: projectA,
        profileId,
        campaignId,
      }).toString();
    const reportResponse = await session.fetch(reportPath);
    expect(reportResponse.status).toBe(200);
    expect(reportResponse.headers.get('Cache-Control')).toContain('no-store');
    expect((await reportResponse.json()).data.stages).toHaveLength(7);
    expect(
      (await session.fetch(reportPath.replace(projectA, projectB))).status,
    ).toBe(404);
    const replyId = await nativeMessage(
      first.id,
      address,
      newAlias,
      iso(5.8),
      originalA,
    );
    const review = {
      type: 'target',
      id: campaignId,
      contactId: contactA.id,
      projectId: projectA,
      profileId,
      action: {
        type: 'feedback',
        confirmed: true,
        messageId: replyId,
        response: { kind: 'personalReply' },
      },
    } as const;
    await expect(run(review)).resolves.toMatchObject({
      outcome: { state: 'recorded', replayed: false },
    });
    await expect(run(review)).resolves.toMatchObject({
      outcome: { state: 'recorded', replayed: true },
    });
    const updatedReport = await (await session.fetch(reportPath)).json();
    expect(
      updatedReport.data.stages.find(
        ({ stage }: { stage: string }) => stage === 'personalReply',
      ).companies,
    ).toMatchObject([
      {
        id: firmA.id,
        proofs: [{ reference: replyId, source: 'reviewedReply' }],
      },
    ]);
    await query
      .updateTable('officeAcqProjects')
      .set({ status: 'archived' })
      .where('id', '=', projectA)
      .execute();
    await expect(list(projectA)).rejects.toMatchObject({ status: 403 });
    await expect(
      officeCampaignOutcomes(crm, actor, {
        projectId: projectA,
        profileId,
        campaignId,
      }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(projectEvidence(projectA)).rejects.toMatchObject({
      status: 403,
    });
    expect(await list(projectB)).toEqual({
      type: 'list',
      campaigns: [],
      more: false,
    });

    expect(
      await query
        .selectFrom('officeEditorLedger')
        .select('kind')
        .where('kind', '=', 'handoff')
        .execute(),
    ).toHaveLength(1);
    expect(
      await query.selectFrom('mailSubmissions').select('id').execute(),
    ).toEqual([]);
    expect(send).not.toHaveBeenCalled();
    expect(saveDraft).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    send.mockRestore();
    saveDraft.mockRestore();
  }
}, 30_000);
