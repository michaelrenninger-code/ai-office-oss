// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { ledgerHead } from '../../server/providers/crm/office-editor-store.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { readCampaignDecisions } from '../../server/providers/crm/office-original-crm-campaign.js';
import type { OriginalCandidate } from '../../server/providers/crm/office-original-contract.js';
import { returnDigest } from '../../server/providers/crm/office-return-store.js';
import { mandate, setup } from '../playwright/c-access-backend.mts';
import {
  editorSession,
  mutate,
} from '../playwright/office-editor-lifecycle-api.js';
import { mailContextData as data } from './helpers/coding06-mail-context.js';

register();
const mailbox = 'browser-0@example.test';
const recipient = 'contact@example.test';
const path = '/officeCampaigns/workspace';
const at = (day: number) => new Date(Date.UTC(2025, 5, day)).toISOString();

it('rereads confirmed campaign signals and the authorized stop without affecting mail or the CRM', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(Error('offline synthetic fixture'));
  let fixture: Awaited<ReturnType<typeof setup>> | undefined;
  try {
    fixture = await setup();
    const {
      app,
      accounts: [accountId, otherAccount],
    } = fixture;
    const session = await editorSession(app);
    const crm = app.application.container.resolve(crmToken);
    const actor = () => crmActor(crm.authz, session.user);
    const q = app.database.query();
    const ownerId = session.user.id;
    const recordOwner = fixture.actor.user.id;
    await q
      .updateTable('mailAccounts')
      .set({ userId: ownerId })
      .where('id', '=', accountId)
      .execute();
    const { id: companyId } = await data<{ id: string }>(
      mutate(session, '/companies', {
        name: 'Synthetische Firma',
        ownerId: recordOwner,
      }),
      201,
    );
    const { id: contactId } = await data<{ id: string }>(
      mutate(session, '/contacts', {
        name: 'Synthetische Person',
        ownerId: recordOwner,
        companyId,
        email: recipient,
        employed: true,
      }),
      201,
    );
    const profileId = randomUUID();
    await q
      .insertInto('officeProfileBindings')
      .values({
        id: profileId,
        ownerId,
        scope: mandate,
        revision: 1,
        config: JSON.stringify({
          id: profileId,
          scope: mandate,
          companies: [companyId],
          contacts: [contactId],
          draft: false,
        }),
      })
      .execute();
    await q
      .insertInto('officeProfileData')
      .values({
        ownerId,
        profileId,
        revision: 1,
        model: JSON.stringify({ tables: [], receipts: [] }),
      })
      .execute();
    const profileKey = profileRightsKey(profileId);
    const setRights = (rights: string) =>
      app.application.container
        .resolve(userPreferencesServiceToken)
        .set(ownerId, profileKey, {
          'Rolle der Testperson': 'Leser',
          'Aktionen je Profil': rights,
        });
    await setRights('Tabelle lesen, Mailtext');
    await q
      .insertInto('officeAcqMembers')
      .values({
        id: randomUUID(),
        companyId,
        mandateId: mandate,
        externalId: companyId,
        industry: 'Synthetisch',
      })
      .execute();
    const member = randomUUID();
    await q
      .insertInto('officeAcqPeople')
      .values({
        id: member,
        companyId,
        contactId,
        mandateId: mandate,
        externalId: contactId,
      })
      .execute();
    const originalId = randomUUID();
    const campaignId = randomUUID();
    const internetId = (id: string) => '<' + id + '@example.test>';
    async function addMessage(
      day: number,
      sender = recipient,
      outbound = false,
    ) {
      const id = outbound ? originalId : randomUUID();
      await q
        .insertInto('mailMessages')
        .values({
          id,
          accountId,
          providerMessageId: id,
          internetMessageId: internetId(id),
          providerConversationId: originalId,
          inReplyTo: outbound ? null : internetId(originalId),
          references: '[]',
          sender: JSON.stringify({ address: sender }),
          recipients: JSON.stringify({
            to: [{ address: outbound ? recipient : mailbox }],
            cc: [],
            bcc: [],
          }),
          replyTo: '[]',
          attachments: '[]',
          subject: 'Synthetische Kampagnenmail',
          text: 'Synthetischer Originaltext',
          contentStatus: 'complete',
          sentAt: outbound ? at(day) : null,
          receivedAt: outbound ? null : at(day),
          sortAt: at(day),
          createdAt: at(day),
          updatedAt: at(day),
        })
        .execute();
      return id;
    }
    await addMessage(1, mailbox, true);
    async function createCampaign(id: string) {
      await data(
        mutate(session, path, {
          type: 'save',
          id,
          title: 'Synthetische Kampagne',
          targets: [{ contactId, originalId }],
        }),
      );
    }
    await createCampaign(campaignId);
    const enquiry = await addMessage(2);
    const unrelated = await addMessage(3, 'foreign@example.test');
    const objection = await addMessage(4);
    const selected = (
      messageId: string,
      campaign = campaignId,
    ): OriginalCandidate => {
      const identity = { accountId, contactId, campaignId: campaign };
      return {
        kind: 'mail',
        id: messageId,
        label: 'Synthetisch',
        refs: [messageId],
        version: messageId,
        mail: { accountId, messageId },
        fields: {
          ...identity,
          replies: [
            { ...identity, messageId, confirmed: false, kind: 'ambiguous' },
          ],
        },
      };
    };
    const read = (
      message: OriginalCandidate,
      reader = actor(),
      register?: Parameters<typeof readCampaignDecisions>[2],
    ) =>
      readCampaignDecisions(
        {
          db: app.database,
          actor: reader,
          profileId,
          check: 'akquise-ruecklauf',
          mail: message.mail,
        },
        message,
        register,
      );
    async function readWithProof(message: OriginalCandidate) {
      const registered: (() => Promise<boolean>)[] = [];
      const decision = await read(message, actor(), (verify) =>
        registered.push(verify),
      );
      expect(registered).toHaveLength(1);
      return { decision, verify: registered[0] };
    }
    const confirm = (messageId: string, kind: string) =>
      data(
        mutate(session, path, {
          type: 'target',
          id: campaignId,
          contactId,
          action: {
            type: 'feedback',
            messageId,
            confirmed: true,
            response: { kind },
          },
        }),
      );
    const unclassified = await readWithProof(selected(enquiry));
    expect(unclassified.decision?.fields.replies).toMatchObject([
      { kind: 'ambiguous', confirmed: false },
    ]);
    expect(await unclassified.verify()).toBe(true);
    expect(await read(selected(unrelated))).toBeUndefined();
    expect(
      await read({
        ...selected(enquiry),
        mail: { accountId: otherAccount, messageId: enquiry },
      }),
    ).toBeUndefined();
    await confirm(enquiry, 'inquiry');
    expect(await unclassified.verify()).toBe(false);
    const inquiry = await readWithProof(selected(enquiry));
    await confirm(enquiry, 'inquiry');
    expect(await inquiry.verify()).toBe(true);
    expect((await read(selected(enquiry)))?.fields.replies).toMatchObject([
      { kind: 'inquiry', confirmed: true },
    ]);
    await q
      .updateTable('mailMessages')
      .set({ text: 'Erneuerter Originaltext' })
      .where('id', '=', enquiry)
      .execute();
    const renewedText = await read(selected(enquiry));
    expect(renewedText?.fields.replies).toMatchObject([
      { messageId: enquiry, kind: 'ambiguous', confirmed: false },
    ]);
    expect((await read(selected(objection)))?.fields.replies).toMatchObject([
      { messageId: enquiry, kind: 'ambiguous', confirmed: false },
      { messageId: objection, kind: 'ambiguous', confirmed: false },
    ]);
    await q
      .updateTable('mailMessages')
      .set({ text: 'Synthetischer Originaltext' })
      .where('id', '=', enquiry)
      .execute();
    await q
      .updateTable('mailMessages')
      .set({ inReplyTo: internetId(unrelated) })
      .where('id', '=', enquiry)
      .execute();
    expect(await read(selected(objection))).toBeUndefined();
    await q
      .updateTable('mailMessages')
      .set({ inReplyTo: internetId(originalId) })
      .where('id', '=', enquiry)
      .execute();
    const beforeStop = await readWithProof(selected(objection));
    expect(await beforeStop.verify()).toBe(true);
    expect(beforeStop.decision?.fields.replies).toMatchObject([
      { messageId: enquiry, kind: 'inquiry', confirmed: true },
      { messageId: objection, kind: 'ambiguous', confirmed: false },
    ]);
    await confirm(objection, 'optOut');
    expect(await beforeStop.verify()).toBe(false);
    expect(await inquiry.verify()).toBe(false);
    const key = returnDigest('office-campaign-return', contactId);
    const ledger = await ledgerHead(q, key);
    const stopped = await read(selected(objection));
    expect(stopped?.fields).toMatchObject({
      suppressed: 'optOut',
      replies: [
        { messageId: enquiry, kind: 'inquiry', confirmed: true },
        { messageId: objection, kind: 'optOut', confirmed: true },
      ],
    });
    expect(stopped?.version).not.toBe(beforeStop.decision?.version);
    expect(await read(selected(objection))).toEqual(stopped);
    expect(await ledgerHead(q, key)).toEqual(ledger);
    const stored = ledger?.entry as {
      feedback: Array<{
        id: string;
        sourceRevision?: string;
        response: { kind: string };
      }>;
    };
    expect(stored.feedback).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: enquiry,
          sourceRevision: expect.stringMatching(/^[a-f0-9]{64}$/u),
        }),
        expect.objectContaining({
          id: objection,
          sourceRevision: expect.stringMatching(/^[a-f0-9]{64}$/u),
        }),
      ]),
    );
    await q
      .updateTable('officeEditorLedger')
      .set({
        entry: JSON.stringify({
          ...stored,
          feedback: stored.feedback.map(
            ({ sourceRevision: _, ...decision }) => decision,
          ),
        }),
      })
      .where('stream', '=', key)
      .where('revision', '=', ledger!.revision)
      .execute();
    const legacy = await read(selected(objection));
    expect(legacy?.fields).toMatchObject({
      suppressed: 'optOut',
      replies: [
        { messageId: enquiry, kind: 'ambiguous', confirmed: false },
        { messageId: objection, kind: 'ambiguous', confirmed: false },
      ],
    });
    const contradictory = {
      ...stored,
      feedback: [
        ...stored.feedback,
        {
          ...stored.feedback.find(({ id }) => id === enquiry)!,
          response: { kind: 'interest' },
        },
      ],
    };
    await q
      .updateTable('officeEditorLedger')
      .set({ entry: JSON.stringify(contradictory) })
      .where('stream', '=', key)
      .where('revision', '=', ledger!.revision)
      .execute();
    expect(await read(selected(objection))).toBeUndefined();
    await q
      .updateTable('officeEditorLedger')
      .set({ entry: JSON.stringify(stored) })
      .where('stream', '=', key)
      .where('revision', '=', ledger!.revision)
      .execute();
    expect(await read(selected(objection))).toEqual(stopped);
    const sibling = randomUUID();
    await createCampaign(sibling);
    expect((await read(selected(objection, sibling)))?.fields).toMatchObject({
      suppressed: 'optOut',
      replies: [{ messageId: objection, kind: 'ambiguous', confirmed: false }],
    });
    const duplicateProof = await readWithProof(selected(enquiry));
    expect(await duplicateProof.verify()).toBe(true);
    const copied = await addMessage(5);
    await q
      .updateTable('mailMessages')
      .set({ internetMessageId: internetId(enquiry) })
      .where('id', '=', copied)
      .execute();
    expect(await read(selected(copied))).toBeUndefined();
    expect(await read(selected(enquiry))).toBeUndefined();
    expect(await duplicateProof.verify()).toBe(false);
    await q
      .updateTable('mailMessages')
      .set({ internetMessageId: internetId(copied) })
      .where('id', '=', copied)
      .execute();
    expect(await duplicateProof.verify()).toBe(true);
    expect(await read(selected(objection))).toEqual(stopped);
    await data(
      mutate(session, path, { type: 'stop', id: sibling, confirmed: true }),
    );
    expect(
      (await read(selected(objection, sibling)))?.fields.campaignStopped,
    ).toBe(true);
    const stopProof = await readWithProof(selected(objection));
    expect(await stopProof.verify()).toBe(true);
    const unrelatedChecks: (() => Promise<boolean>)[] = [];
    expect(
      await read(selected(unrelated), actor(), (verify) =>
        unrelatedChecks.push(verify),
      ),
    ).toBeUndefined();
    expect(unrelatedChecks).toEqual([]);
    await setRights('Tabelle lesen');
    expect(await stopProof.verify()).toBe(false);
    expect(await read(selected(objection))).toBeUndefined();
    await setRights('Mailtext');
    expect(await read(selected(objection))).toBeUndefined();
    await setRights('Tabelle lesen, Mailtext');
    const currentStop = await readWithProof(selected(objection));
    const originalStop = currentStop.decision;
    expect(await currentStop.verify()).toBe(true);
    expect(originalStop?.fields.suppressed).toBe('optOut');
    const setBinding = (draft: boolean, revision: number) =>
      q
        .updateTable('officeProfileBindings')
        .set({
          config: {
            id: profileId,
            scope: mandate,
            companies: [companyId],
            contacts: [contactId],
            draft,
          },
          revision,
        })
        .where('id', '=', profileId)
        .execute();
    const changingProfile = actor();
    const can = changingProfile.scope.can.bind(changingProfile.scope);
    let pageChecks = 0;
    const access = vi
      .spyOn(changingProfile.scope, 'can')
      .mockImplementation(async (request) => {
        if (request.resource.id === 'crm-record' && ++pageChecks === 2)
          await setBinding(true, 2);
        return can(request);
      });
    expect(await read(selected(objection), changingProfile)).toBeUndefined();
    expect(pageChecks).toBe(2);
    access.mockRestore();
    expect(await read(selected(objection))).toBeUndefined();
    await setBinding(false, 3);
    const reopenedStop = await read(selected(objection));
    expect(reopenedStop?.fields).toEqual(originalStop?.fields);
    expect(reopenedStop?.version).not.toBe(originalStop?.version);
    await q.deleteFrom('officeAcqPeople').where('id', '=', member).execute();
    expect(await currentStop.verify()).toBe(false);
    expect(await read(selected(objection))).toBeUndefined();
    expect(await ledgerHead(q, key)).toEqual(ledger);
    expect(offline).not.toHaveBeenCalled();
  } finally {
    await fixture?.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
});
