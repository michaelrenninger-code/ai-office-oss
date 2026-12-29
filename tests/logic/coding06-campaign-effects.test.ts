// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import type { Knex } from 'knex';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { isolatedAcquisitionReview } from '../../server/providers/crm/office-acquisition-review.js';
import {
  effectKey,
  loadAcquisitionDecision,
} from '../../server/providers/crm/office-acquisition-review-store.js';
import type { CampaignResponse } from '../../server/providers/crm/office-campaign.js';
import { ledgerHead } from '../../server/providers/crm/office-editor-store.js';
import { returnDigest } from '../../server/providers/crm/office-return-store.js';
import { recipientStamp } from '../../server/providers/crm/plans/mail-recipients.js';
import { setup } from '../playwright/c-access-backend.mts';
import { mutate } from '../playwright/office-editor-lifecycle-api.js';
import { mailContextData as data } from './helpers/coding06-mail-context.js';

register();

const campaignPath = '/officeCampaigns/workspace';
const mailbox = 'browser-0@example.test';
const prospect = 'synthetic-buyer@example.test';
const inquirySubject = 'Anfrage · vertraulicher Betreff';
const inquiryText = 'Bitte senden Sie ein Angebot für 18 Stück.';
const stopSubject = 'Widerspruch · vertraulicher Betreff';
const stopText = 'Bitte kontaktieren Sie uns nicht mehr.';

it('F14.03–04 preserves personal Mail labels and recovers a missing acknowledgement without lifting the stop', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(Error('offline fixture'));
  let fixture: Awaited<ReturnType<typeof setup>> | undefined;
  try {
    fixture = await setup();
    const {
      app,
      actor: session,
      accounts: [accountId],
    } = fixture;
    const query = app.database.query();
    const nativeMail = app.application.container.resolve(mailServiceToken);
    const crm = app.application.container.resolve(crmToken);
    const currentActor = () => crmActor(crm.authz, session.user);
    const actor = currentActor();
    const context = { actorId: actor.id };
    const external = (
      [
        'sendMessage',
        'sendBulk',
        'saveDraft',
        'startSync',
        'moveMessage',
        'deleteMessage',
      ] as const
    ).map((method) =>
      vi
        .spyOn(nativeMail, method)
        .mockRejectedValue(Error('Unexpected mail operation: ' + method)),
    );
    await query
      .updateTable('mailAccounts')
      .set({
        providerType: 'synthetic',
        providerName: 'synthetic',
        credentialReference: 'fixture-no-credential',
      })
      .where('id', '=', accountId)
      .execute();

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2025-06-11T12:00:00.000Z'));
    const company = await data<{ id: string }>(
      mutate(session, '/companies', { name: 'Synthetische Nord GmbH' }),
      201,
    );
    const { id: contactId } = await data<{ id: string }>(
      mutate(session, '/contacts', {
        companyId: company.id,
        name: 'Synthetischer Einkauf',
        email: prospect,
        employed: true,
      }),
      201,
    );
    const campaignId = randomUUID();
    const originalId = randomUUID();
    async function message(
      id: string,
      day: number,
      subject: string,
      text: string,
    ) {
      const sent = id === originalId;
      const at = new Date(Date.UTC(2025, 5, day, 9)).toISOString();
      await query
        .insertInto('mailMessages')
        .values({
          id,
          accountId,
          providerMessageId: id,
          internetMessageId: '<' + id + '@example.test>',
          providerConversationId: originalId,
          inReplyTo: sent ? null : '<' + originalId + '@example.test>',
          references: '[]',
          sender: JSON.stringify({ address: sent ? mailbox : prospect }),
          recipients: JSON.stringify({
            to: [{ address: sent ? prospect : mailbox }],
            cc: [],
            bcc: [],
          }),
          replyTo: '[]',
          attachments: '[]',
          subject,
          text,
          contentStatus: 'complete',
          sentAt: sent ? at : null,
          receivedAt: sent ? null : at,
          sortAt: at,
          createdAt: at,
          updatedAt: at,
        })
        .execute();
    }
    await message(originalId, 1, 'Erstkontakt', 'Synthetische Ausgangsmail');
    await data(
      mutate(session, campaignPath, {
        type: 'save',
        id: campaignId,
        title: 'Synthetische Kampagne',
        targets: [{ contactId, originalId }],
      }),
    );

    const source = (messageId: string) => ({
      campaignId,
      contactId,
      accountId,
      messageId,
    });
    const target = (action: object) =>
      mutate(session, campaignPath, {
        type: 'target',
        id: campaignId,
        contactId,
        action,
      });
    const requestPreview = () => target({ type: 'preview' });
    async function outcome(response: Promise<Response>) {
      const result = await data<CampaignResponse>(response);
      if (result.type !== 'target') throw Error('Expected campaign target');
      return result.outcome;
    }
    const preview = () => outcome(requestPreview());
    const campaignLedger = () =>
      ledgerHead(query, returnDigest('office-campaign-return', contactId));
    const linkedRecipient = () =>
      recipientStamp(
        crm,
        actor,
        query,
        { to: [prospect], cc: [] },
        { entity: 'contacts', id: contactId },
      );
    const before = await preview();
    expect(before.state).toBe('ready');
    if (!before.approval) throw Error('Missing continuation proof');
    const handoff = () =>
      outcome(
        target({ type: 'handoff', approval: before.approval, confirmed: true }),
      );
    await expect(linkedRecipient()).resolves.toMatch(/^[a-f0-9]{64}$/u);

    const personal = await nativeMail.createLabel(context, {
      name: 'Persönliche Markierung',
    });
    const inquiryLabel = await nativeMail.createLabel(context, {
      name: 'Anfrage',
    });
    const stopLabel = await nativeMail.createLabel(context, {
      name: 'Widerspruch',
    });
    const inquiryId = randomUUID();
    await message(inquiryId, 5, inquirySubject, inquiryText);
    const ownMark = (messageId: string) =>
      nativeMail.updateMessageLabels(context, {
        accountId,
        messageId,
        addLabelIds: [personal.id],
      });
    await ownMark(inquiryId);
    const labels = async (messageId: string) =>
      [
        ...((await nativeMail.getMessage(context, accountId, messageId))
          ?.labelIds ?? []),
      ].sort();
    const updates = vi.spyOn(nativeMail, 'updateMessageLabels');
    const getMessage = vi.spyOn(nativeMail, 'getMessage');
    const reader = vi.fn(async ({ subject }: { subject: string }) => {
      if (subject === inquirySubject)
        return { response: { kind: 'inquiry' }, evidenceLines: [1] };
      if (subject === stopSubject)
        return { response: { kind: 'optOut' }, evidenceLines: [1] };
      throw Error('Unexpected classification request');
    });
    const policy = {
      readerRevision: 'synthetic-f14',
      labels: { inquiry: inquiryLabel.id, optOut: stopLabel.id },
    };
    const review = () =>
      isolatedAcquisitionReview(
        crm,
        currentActor(),
        nativeMail,
        reader,
        policy,
      );
    async function approval(messageId: string, handler = review()) {
      const checked = await handler.review(source(messageId));
      if (checked.state !== 'confirmation')
        throw Error('Expected confirmation');
      return { reviewId: checked.reviewId, confirmed: true as const };
    }

    const previousHandler = review();
    const old = await approval(inquiryId, previousHandler);
    expect(await labels(inquiryId)).toEqual([personal.id]);
    expect(updates).not.toHaveBeenCalled();
    expect(await campaignLedger()).toBeUndefined();
    expect(await handoff()).toEqual({
      state: 'review',
      reason: 'unclassifiedReply',
    });

    const set = await crm.authz.permissionSets.get('crm-sales-manager');
    if (!set) throw Error('Missing fixture role');
    await crm.authz.permissionSets.update(set.key, {
      ...set,
      grants: set.grants.filter(
        ({ resource }) =>
          resource.type !== 'page' || resource.id !== 'mail.workspace',
      ),
    });
    getMessage.mockClear();
    reader.mockClear();
    await expect(review().review(source(inquiryId))).rejects.toMatchObject({
      status: 403,
    });
    await expect(review().confirm(old)).rejects.toMatchObject({ status: 403 });
    await expect(
      previousHandler.review(source(inquiryId)),
    ).rejects.toMatchObject({ status: 403 });
    await expect(previousHandler.confirm(old)).rejects.toMatchObject({
      status: 403,
    });
    const denied = await requestPreview();
    expect(denied.status).toBe(403);
    const denial = await denied.text();
    for (const secret of [inquirySubject, inquiryText, inquiryId])
      expect(denial).not.toContain(secret);
    expect(getMessage).not.toHaveBeenCalled();
    expect(reader).not.toHaveBeenCalled();
    expect(updates).not.toHaveBeenCalled();
    await crm.authz.permissionSets.update(set.key, set);
    await expect(review().confirm(old)).rejects.toMatchObject({ status: 409 });

    const accepted = await approval(inquiryId);
    const receipt = { accountId, messageId: inquiryId, id: inquiryLabel.id };
    expect(await review().confirm(accepted)).toMatchObject({
      state: 'recorded',
      kind: 'inquiry',
      replayed: false,
      label: receipt,
    });
    expect(await review().confirm(accepted)).toMatchObject({
      state: 'recorded',
      kind: 'inquiry',
      replayed: true,
      label: receipt,
    });
    expect(updates).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining(context),
      {
        accountId,
        messageId: inquiryId,
        addLabelIds: [inquiryLabel.id],
      },
    );
    expect(await labels(inquiryId)).toEqual(
      [personal.id, inquiryLabel.id].sort(),
    );
    expect(await handoff()).toEqual({
      state: 'paused',
      reason: 'personalReply',
    });
    expect(await campaignLedger()).toMatchObject({
      revision: 1,
      entry: {
        feedback: [{ id: inquiryId, response: { kind: 'inquiry' } }],
        receipts: [],
      },
    });

    const stopId = randomUUID();
    await message(stopId, 10, stopSubject, stopText);
    await ownMark(stopId);
    updates.mockClear();
    const stopApproval = await approval(stopId);
    const stopStream = effectKey(actor.id, source(stopId));
    const sqlite = await app.database.connection().client<Knex>();
    // Interrupt only the final acknowledgement. SQLite has already committed
    // both the campaign suppression and the actual Mail label by this point.
    await sqlite.raw(`
      CREATE TRIGGER interrupt_campaign_effect_receipt BEFORE INSERT ON office_editor_ledger
      WHEN NEW.stream = '${stopStream}' AND NEW.revision = 3
      BEGIN SELECT RAISE(ABORT, 'isolated campaign receipt interrupted'); END
    `);
    try {
      await expect(review().confirm(stopApproval)).rejects.toThrow(
        'isolated campaign receipt interrupted',
      );
      expect(await loadAcquisitionDecision(query, stopStream)).toMatchObject({
        revision: 2,
        value: { status: 'labelAttempted' },
      });
      expect(await preview()).toEqual({ state: 'blocked', reason: 'optOut' });
      expect(await handoff()).toEqual({ state: 'blocked', reason: 'optOut' });
      await expect(linkedRecipient()).rejects.toMatchObject({
        status: 403,
        code: 'forbidden',
      });
      expect(await labels(stopId)).toEqual([personal.id, stopLabel.id].sort());
      expect(updates).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining(context),
        {
          accountId,
          messageId: stopId,
          addLabelIds: [stopLabel.id],
        },
      );
    } finally {
      await sqlite.raw('DROP TRIGGER interrupt_campaign_effect_receipt');
    }

    const later = randomUUID();
    await message(
      later,
      11,
      'Spätere Anfrage',
      'Bitte schicken Sie Unterlagen.',
    );
    reader.mockClear();
    getMessage.mockClear();
    await expect(review().review(source(later))).resolves.toEqual({
      state: 'blocked',
      reason: 'optOut',
    });
    expect(reader).not.toHaveBeenCalled();
    expect(getMessage).not.toHaveBeenCalled();
    const recovered = {
      state: 'recorded',
      kind: 'optOut',
      replayed: true,
      label: { accountId, messageId: stopId, id: stopLabel.id },
    };
    expect(await review().confirm(stopApproval)).toMatchObject(recovered);
    expect(await review().confirm(stopApproval)).toMatchObject(recovered);
    expect(updates).toHaveBeenCalledTimes(1);
    expect(await loadAcquisitionDecision(query, stopStream)).toMatchObject({
      revision: 3,
      value: { status: 'completed' },
    });
    expect(await campaignLedger()).toMatchObject({
      revision: 2,
      entry: {
        feedback: [
          { id: inquiryId, response: { kind: 'inquiry' } },
          { id: stopId, response: { kind: 'optOut' } },
        ],
        receipts: [],
      },
    });
    expect(await labels(inquiryId)).toEqual(
      [personal.id, inquiryLabel.id].sort(),
    );
    expect(await labels(stopId)).toEqual([personal.id, stopLabel.id].sort());
    for (const guard of external) expect(guard).not.toHaveBeenCalled();
    expect(offline).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    try {
      await fixture?.close();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  }
}, 60_000);
