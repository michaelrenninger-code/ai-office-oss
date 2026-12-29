// @vitest-environment node
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { databaseManagerToken } from '@nocobase/db';
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type { Profile } from '../../client/c-contract.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { digest } from '../../server/providers/crm/c-profile.js';
import { reviewEvidence } from '../../server/providers/crm/office-business-review.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import type { OriginalContext } from '../../server/providers/crm/office-original-contract.js';
import { collectOriginals } from '../../server/providers/crm/office-originals.js';
import { readMailOriginals } from '../../server/providers/crm/office-original-mail.js';
import { mandate, setup } from '../playwright/c-access-backend.mts';
import { mutate } from '../playwright/office-editor-lifecycle-api.js';
import {
  mailContextData,
  profileDraft,
} from './helpers/coding06-mail-context.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');

it('pins an exact reply to the saved local campaign and keeps its classification open on replay', async () => {
  const b = await setup('crm-sales-representative');
  try {
    const [accountId, otherAccount] = b.accounts;
    const { container } = b.app.application;
    const authz = container.resolve(authorizationToken);
    const permissionSet = (await authz.permissionSets.get(
      'crm-sales-representative',
    ))!;
    await authz.permissionSets.update(permissionSet.key, {
      ...permissionSet,
      grants: [
        ...permissionSet.grants,
        {
          resource: { type: 'crm', id: 'settings' },
          actions: [{ action: 'manage' }],
        },
      ],
    });
    const actor = crmActor(authz, b.actor.user);
    const db = container.resolve(databaseManagerToken);
    const q = db.query();
    const { id: companyId } = await mailContextData<{ id: string }>(
      mutate(b.actor, '/companies', { name: 'Synthetische Kampagnenfirma' }),
      201,
    );
    const address = 'buyer@example.test';
    const { id: contactId } = await mailContextData<{ id: string }>(
      mutate(b.actor, '/contacts', {
        companyId,
        name: 'Synthetischer Einkauf',
        email: address,
        employed: true,
      }),
      201,
    );
    await q
      .insertInto('officeAcqMembers')
      .values({
        id: randomUUID(),
        mandateId: mandate,
        companyId,
        externalId: randomUUID(),
        industry: 'print',
      })
      .execute();
    await q
      .insertInto('officeAcqPeople')
      .values({
        id: randomUUID(),
        mandateId: mandate,
        companyId,
        contactId,
        externalId: randomUUID(),
      })
      .execute();
    const profile = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(accountId, 'Synthetischer Kampagnenrücklauf'),
        accounts: b.accounts,
        companies: [companyId],
        contacts: [contactId],
      },
    });
    const sentAt = '2026-03-25T01:30:00.000Z';
    const received = '2026-03-29T01:30:00.000Z';
    await q
      .insertInto('userPreferences')
      .values({
        id: randomUUID(),
        userId: actor.id,
        createdAt: received,
        updatedAt: received,
        key: profileRightsKey(profile.id),
        value: JSON.stringify({
          'Rolle der Testperson': 'Leser',
          'Aktionen je Profil': 'Tabelle lesen, Mailtext',
        }),
      })
      .execute();
    const originalId = await b.addMail('Synthetischer Erstversand', 0, sentAt);
    const anchor = `<${originalId}@example.test>`;
    await q
      .updateTable('mailMessages')
      .set({
        sentAt,
        receivedAt: null,
        sender: JSON.stringify({ address: 'browser-0@example.test' }),
        recipients: JSON.stringify({ to: [{ address }], cc: [], bcc: [] }),
        providerConversationId: 'native-thread',
      })
      .where('id', '=', originalId)
      .execute();
    await q
      .insertInto('mailFolders')
      .values({
        id: randomUUID(),
        accountId,
        providerFolderId: 'SENT',
        type: 'sent',
        name: 'Sent',
        kind: 'folder',
      })
      .execute();
    await q
      .updateTable('mailMessageFolders')
      .set({ providerFolderId: 'SENT' })
      .where('messageId', '=', originalId)
      .execute();
    const campaignId = randomUUID();
    const command = (value: object) =>
      mailContextData(mutate(b.actor, '/officeCampaigns/workspace', value));
    await command({
      type: 'save',
      id: campaignId,
      title: 'Synthetische Kampagne',
      targets: [{ contactId, originalId }],
    });
    const addReply = async ({
      account = 0,
      parent = anchor,
      subject = 'Re: Synthetischer Erstversand',
      values,
    }: {
      account?: number;
      parent?: string;
      subject?: string;
      values?: Record<string, unknown>;
    } = {}) => {
      const messageId = await b.addMail(subject, account, received);
      const box = b.accounts[account];
      await q
        .updateTable('mailMessages')
        .set({
          inReplyTo: parent,
          text: 'Bitte nicht mehr kontaktieren.',
          providerConversationId: 'native-thread',
          starred: true,
          todo: true,
          ...values,
        })
        .where('id', '=', messageId)
        .execute();
      await q
        .insertInto('officeMessageTargets')
        .values({
          id: digest(actor.id, box, messageId),
          ownerId: actor.id,
          accountId: box,
          messageId,
          profileId: profile.id,
          revision: 1,
          selection: JSON.stringify({ contactId, companyId }),
          operationId: randomUUID(),
          at: received,
          due: '',
          zone: '',
        })
        .execute();
      return messageId;
    };
    const messageId = await addReply();
    const wrongChain = await addReply({ parent: '<wrong@example.test>' });
    const wrongBox = await addReply({ account: 1 });
    const context: OriginalContext = {
      db,
      actor,
      profileId: profile.id,
      check: 'akquise-ruecklauf',
      mailText: true,
    };
    const party = { accountId, contactId, campaignId };
    const candidates = await readMailOriginals(context);
    expect(candidates).toMatchObject([
      {
        id: messageId,
        refs: [messageId, originalId],
        mail: {
          accountId,
          messageId,
          excerpt: 'Bitte nicht mehr kontaktieren.',
        },
        fields: {
          ...party,
          replies: [
            { ...party, messageId, confirmed: false, kind: 'ambiguous' },
          ],
        },
      },
    ]);
    expect(
      await readMailOriginals({ ...context, mail: { accountId, messageId } }),
    ).toEqual(candidates);
    expect(
      await readMailOriginals({
        ...context,
        mail: { accountId, messageId: wrongChain },
      }),
    ).toEqual([]);
    expect(
      await readMailOriginals({
        ...context,
        mail: { accountId: otherAccount, messageId: wrongBox },
      }),
    ).toEqual([]);
    const reviewed = await reviewEvidence(
      { id: 'akquise-ruecklauf', version: 1 },
      JSON.stringify(candidates[0]!.fields),
    );
    expect(reviewed?.review.branch).toBe('review');
    expect(JSON.parse(reviewed!.review.result)).toMatchObject({
      steps: [{ state: 'review', count: 0 }],
    });
    const marker = await q
      .selectFrom('mailMessages')
      .select(['starred', 'todo'])
      .where('id', '=', messageId)
      .executeTakeFirst();
    expect(marker).toEqual({ starred: true, todo: true });

    const duplicate = await addReply();
    await q
      .updateTable('mailMessages')
      .set({ internetMessageId: `<${messageId}@example.test>` })
      .where('id', '=', duplicate)
      .execute();
    expect(await readMailOriginals(context)).toEqual([]);
    await q.deleteFrom('mailMessages').where('id', '=', duplicate).execute();
    expect(await readMailOriginals(context)).toEqual(candidates);
    const locate = (messageId: string) => ({
      ...context,
      mail: { accountId, messageId },
    });
    const to = { address: 'browser-0@example.test' };
    const extraRecipient = { address: 'other@example.test' };
    const dsn = `Final-Recipient: rfc822; ${address}\nAction: failed\nStatus: 5.1.1\nOriginal-Message-ID: ${anchor}`;
    const daemon = JSON.stringify({ address: 'mailer-daemon@example.test' });
    const bounce = await addReply({
      subject: 'Delivery Status Notification (Failure)',
      values: {
        sender: daemon,
        text: dsn,
        references: JSON.stringify([anchor]),
      },
    });
    const [bounceProof] = await readMailOriginals(locate(bounce));
    expect(bounceProof).toMatchObject({
      id: bounce,
      refs: [bounce, originalId],
      fields: {
        ...party,
        replies: [
          { ...party, messageId: bounce, kind: 'ambiguous', confirmed: false },
        ],
      },
    });
    expect(Object.keys(bounceProof.fields).sort()).toEqual([
      'accountId',
      'campaignId',
      'contactId',
      'replies',
    ]);
    expect(await collectOriginals(locate(messageId))).toMatchObject([
      {
        id: messageId,
        fields: {
          ...party,
          replies: [
            { ...party, messageId, kind: 'ambiguous', confirmed: false },
          ],
        },
      },
    ]);
    expect(await collectOriginals(locate(bounce))).toEqual([]);

    const blocked = [
      await addReply({
        subject: 'AW: Automatische Antwort: Synthetischer Erstversand',
      }),
      await addReply({ values: { text: 'Ich bin derzeit nicht im Büro.' } }),
      await addReply({ subject: 'AW: WG: Synthetischer Erstversand' }),
      await addReply({
        values: {
          recipients: JSON.stringify({
            to: [extraRecipient],
            cc: [to],
            bcc: [],
          }),
        },
      }),
      await addReply({
        values: {
          recipients: JSON.stringify({
            to: [to, extraRecipient],
            cc: [],
            bcc: [],
          }),
        },
      }),
      await addReply({
        values: {
          recipients: JSON.stringify({
            to: [to],
            cc: [extraRecipient],
            bcc: [],
          }),
        },
      }),
      await addReply({
        values: {
          recipients: JSON.stringify({
            to: [to],
            cc: [],
            bcc: [extraRecipient],
          }),
        },
      }),
      await addReply({
        values: {
          references: JSON.stringify([anchor, '<another@example.test>']),
        },
      }),
      await addReply({ values: { replyTo: JSON.stringify([extraRecipient]) } }),
      await addReply({ values: { text: dsn } }),
      await addReply({
        values: {
          sender: daemon,
          text: dsn.replace(address, extraRecipient.address),
        },
      }),
      await addReply({
        values: { sender: daemon, text: dsn.replace('5.1.1', '4.1.1') },
      }),
      await addReply({
        values: {
          sender: daemon,
          text: dsn.replace(anchor, '<another@example.test>'),
        },
      }),
      await addReply({
        values: {
          sender: daemon,
          text: dsn + '\nFinal-Recipient: rfc822; ' + extraRecipient.address,
        },
      }),
      await addReply({
        values: {
          sender: daemon,
          text: dsn + '\nOriginal-Recipient: rfc822; ' + extraRecipient.address,
        },
      }),
    ];
    for (const id of blocked) {
      expect(await readMailOriginals(locate(id))).toEqual([]);
    }
    expect(
      (await readMailOriginals(context)).map(({ id }) => id).sort(),
    ).toEqual([messageId, bounce].sort());
    const role = (await authz.permissionSets.get('crm-sales-representative'))!;
    await authz.permissionSets.update(role.key, {
      ...role,
      grants: role.grants.filter(
        ({ resource }) => resource.id !== 'mail.workspace',
      ),
    });
    expect(
      await readMailOriginals({
        ...context,
        actor: crmActor(authz, b.actor.user),
      }),
    ).toEqual([]);
  } finally {
    await b.close();
  }
}, 40_000);
