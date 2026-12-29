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
import type { OriginalContext } from '../../server/providers/crm/office-original-contract.js';
import * as returnMail from '../../server/providers/crm/office-return-mail.js';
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

it('separates exact personal replies, contact objections and automated mail using the same evidence in both DEMOMETAL checks', async () => {
  const b = await setup('crm-sales-representative');
  try {
    const [accountId, otherAccountId] = b.accounts;
    const { container } = b.app.application;
    const authz = container.resolve(authorizationToken);
    const db = container.resolve(databaseManagerToken);
    const q = db.query();
    const { id: companyId } = await mailContextData<{ id: string }>(
      mutate(b.actor, '/companies', { name: 'Synthetische Firma Nord' }),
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
    const person = async (name: string, email: string) => {
      const { id } = await mailContextData<{ id: string }>(
        mutate(b.actor, '/contacts', { name, companyId, email }),
        201,
      );
      await q
        .insertInto('officeAcqPeople')
        .values({
          id: randomUUID(),
          mandateId: mandate,
          companyId,
          contactId: id,
          externalId: randomUUID(),
        })
        .execute();
      return { id, email };
    };
    const buyer = await person('Synthetischer Einkauf', 'buyer@example.test');
    const other = await person('Synthetische Vertretung', 'other@example.test');
    const profile = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(accountId, 'Synthetische DEMOMETAL-Korrespondenz'),
        accounts: b.accounts,
        companies: [companyId],
        contacts: [buyer.id, other.id],
      },
    });
    const account = 'browser-0@example.test';
    const sender = (address: string) => JSON.stringify({ address });
    const envelope = (to: string) =>
      JSON.stringify({ to: [{ address: to }], cc: [], bcc: [] });
    const sentAt = '2026-06-01T10:00:00.000Z';
    const received = '2026-06-05T10:00:00.000Z';
    const original = await b.addMail('Synthetische Anfrage', 0, sentAt);
    const anchor = `<${original}@example.test>`;
    await q
      .updateTable('mailMessages')
      .set({
        sender: sender(account),
        recipients: envelope(buyer.email),
        sentAt,
      })
      .where('id', '=', original)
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
      .where('messageId', '=', original)
      .execute();

    const addReply = async ({
      subject = 'Re: Synthetische Anfrage',
      text,
      address = buyer.email,
      contactId = buyer.id,
      parent = anchor,
      at = received,
      mailbox = 0,
      html = null,
      replyTo = '[]',
      references = '[]',
    }: {
      subject?: string;
      text: string;
      address?: string;
      contactId?: string;
      parent?: string;
      at?: string;
      mailbox?: number;
      html?: string | null;
      replyTo?: string;
      references?: string;
    }) => {
      const accountId = b.accounts[mailbox];
      const messageId = await b.addMail(subject, mailbox, at);
      await q
        .updateTable('mailMessages')
        .set({
          sender: sender(address),
          text,
          html,
          inReplyTo: parent,
          replyTo,
          references,
        })
        .where('id', '=', messageId)
        .execute();
      await q
        .insertInto('officeMessageTargets')
        .values({
          id: digest(b.actor.user.id, accountId, messageId),
          ownerId: b.actor.user.id,
          accountId,
          messageId,
          profileId: profile.id,
          revision: 1,
          selection: JSON.stringify({ contactId, companyId }),
          operationId: randomUUID(),
          at,
          due: '',
          zone: '',
        })
        .execute();
      return messageId;
    };
    const objection = await addReply({
      text: 'Guten Tag,\nbitte kontaktieren Sie mich nicht mehr.\nDanke.',
    });
    const reply = await addReply({
      text: 'Der Einkauf kann das Angebot am Dienstag prüfen.\n\n> Bitte kontaktieren Sie mich nicht mehr.',
    });
    const auto = await addReply({
      subject: 'Automatische Antwort: Synthetische Anfrage',
      text: 'Ich bin derzeit nicht im Büro.',
    });
    const wrongIdentity = await addReply({
      text: 'Bitte kontaktieren Sie mich nicht mehr.',
      address: other.email,
    });
    const otherContact = await addReply({
      text: 'Bitte kontaktieren Sie mich nicht mehr.',
      address: other.email,
      contactId: other.id,
    });
    const ambiguous = await addReply({
      text: 'Anbei die Antwort der Vertretung.',
      parent: '<unbekannt@example.test>',
    });
    const forwarded = await addReply({
      subject: 'WG: Synthetische Anfrage',
      text: 'Bitte kontaktieren Sie mich nicht mehr.',
    });
    // The objection is behind >40 newer assigned messages even for this exact contact.
    for (let index = 0; index < 45; index++) {
      await addReply({
        text: 'Synthetische Nachricht ohne bestätigten Antwortbezug.',
        parent: `<unbekannt-${index}@example.test>`,
        at: '2026-06-06T10:00:00.000Z',
      });
    }
    const context: OriginalContext = {
      db,
      actor: crmActor(authz, b.actor.user),
      profileId: profile.id,
      check: 'demometal-follow-up',
      mailText: true,
      context: { entity: 'contacts', id: buyer.id },
    };
    const candidates = await readMailOriginals(context);
    expect(new Set(candidates.map(({ id }) => id))).toEqual(
      new Set([objection, reply, auto]),
    );
    expect(
      candidates.find(({ id }) => id === objection)?.fields.messages,
    ).toEqual([
      {
        ref: objection,
        contactId: buyer.id,
        companyId,
        date: '2026-06-05',
        kind: 'objection',
      },
    ]);
    expect(candidates.find(({ id }) => id === reply)).toMatchObject({
      refs: [reply, original],
      fields: { messages: [{ ref: reply, kind: 'reply' }] },
    });
    expect(candidates.find(({ id }) => id === auto)?.fields).toMatchObject({
      messages: [{ ref: auto, kind: 'automatic' }],
    });
    for (const messageId of [wrongIdentity, otherContact, ambiguous, forwarded])
      expect(
        await readMailOriginals({ ...context, mail: { accountId, messageId } }),
      ).toEqual([]);
    expect(
      await readMailOriginals({ ...context, check: 'demometal-employer' }),
    ).toEqual(candidates);
    for (const id of ['demometal-employer', 'demometal-follow-up'] as const) {
      const reviewed = await reviewEvidence(
        { id, version: 1 },
        JSON.stringify({
          contactId: buyer.id,
          companyId,
          messages: candidates.flatMap(({ fields }) => fields.messages),
          ...(id === 'demometal-employer' && { roles: [] }),
        }),
      );
      expect(reviewed?.review.references).toContain(objection);
      expect(JSON.parse(reviewed!.review.result)).toMatchObject({
        contactStop: { blocked: true, ref: objection },
      });
    }
    const stop = 'Bitte kontaktieren Sie mich nicht mehr.';
    const personal = 'Der Einkauf kann das Angebot am Dienstag prüfen.';
    const longBody = `${'Sachlicher eigener Absatz mit vertraeglichen Details.\n'.repeat(120)}${stop}`;
    const cases = [
      { messageId: await addReply({ text: longBody }), expected: 'objection' },
      {
        messageId: await addReply({ text: `${longBody}\n${'x'.repeat(8001)}` }),
      },
      {
        messageId: await addReply({ text: `${personal}\n-- \n${stop}` }),
        expected: 'reply',
      },
      {
        messageId: await addReply({
          text: `${personal}\nAm 2. Juni 2026 schrieb:\n${stop}`,
        }),
        expected: 'reply',
      },
      {
        messageId: await addReply({
          text: `${personal}\n${stop}`,
          html: `<p>${personal}</p><blockquote><p>${stop}</p></blockquote>`,
        }),
        expected: 'reply',
      },
      {
        messageId: await addReply({
          text: `${stop}\n${personal}`,
          html: `<p>${stop}</p><blockquote><p>${personal}</p></blockquote>`,
        }),
        expected: 'objection',
      },
      {
        messageId: await addReply({
          text: `Guten Tag,\n${stop}`,
          html: `<p>Guten Tag,</p><blockquote><p>${stop}</p></blockquote>`,
        }),
      },
      {
        messageId: await addReply({
          text: `Guten Tag,\nIch bin derzeit nicht im Büro.\n${stop}`,
        }),
        expected: 'automatic',
      },
      {
        messageId: await addReply({
          subject: 'AW[2]: Automatische Abwesenheitsnotiz: Nord',
          text: stop,
        }),
        expected: 'automatic',
      },
      {
        messageId: await addReply({
          text: stop,
          replyTo: JSON.stringify([{ address: other.email }]),
        }),
      },
      {
        messageId: await addReply({
          text: personal,
          references: '["<anderer-vorgang@example.test>"]',
        }),
      },
      {
        messageId: await addReply({ text: personal, mailbox: 1 }),
        mailboxId: otherAccountId,
      },
    ];
    for (const { messageId, mailboxId, expected } of cases) {
      for (const check of ['demometal-employer', 'demometal-follow-up'] as const) {
        const result = await readMailOriginals({
          ...context,
          check,
          mail: { accountId: mailboxId ?? accountId, messageId },
        });
        if (expected) {
          expect(result).toMatchObject([
            { id: messageId, fields: { messages: [{ kind: expected }] } },
          ]);
        } else {
          expect(result).toEqual([]);
        }
      }
    }
    const newAddress = 'buyer-new@example.test';
    const changedAddress = await addReply({
      text: stop,
      address: newAddress,
      mailbox: 1,
      parent: '',
    });
    const changeBuyer = (email: string) =>
      q
        .updateTable('crmContacts')
        .set({ email })
        .where('id', '=', buyer.id)
        .execute();
    await changeBuyer(newAddress);
    for (const check of ['demometal-employer', 'demometal-follow-up'] as const) {
      expect(
        await readMailOriginals({
          ...context,
          check,
          mail: { accountId, messageId: objection },
        }),
      ).toEqual([]);
      expect(
        await readMailOriginals({
          ...context,
          check,
          mail: { accountId: otherAccountId, messageId: changedAddress },
        }),
      ).toMatchObject([
        {
          id: changedAddress,
          fields: { messages: [{ kind: 'objection', contactId: buyer.id }] },
        },
      ]);
    }
    await changeBuyer(buyer.email);
    const inactiveInbox = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(accountId, 'Synthetische getrennte Wiedervorlage'),
        companies: [companyId],
        contacts: [buyer.id, other.id],
      },
    });
    const mutableContext = {
      ...context,
      profileId: inactiveInbox.id,
      context: { entity: 'contacts' as const, id: buyer.id },
    };
    const originalEmpty: Array<() => Promise<boolean>> = [];
    expect(
      await readMailOriginals(mutableContext, (verify) =>
        originalEmpty.push(verify),
      ),
    ).toEqual([]);
    expect(originalEmpty).toHaveLength(1);
    await expect(originalEmpty[0]()).resolves.toBe(true);
    mutableContext.context.id = other.id;
    await expect(originalEmpty[0]()).resolves.toBe(false);
    mutableContext.context.id = buyer.id;
    await expect(originalEmpty[0]()).resolves.toBe(true);
    const assignTo = (profileId: string) =>
      q
        .updateTable('officeMessageTargets')
        .set({ profileId })
        .where('messageId', 'in', [objection, auto])
        .execute();
    await assignTo(inactiveInbox.id);
    await expect(originalEmpty[0]()).resolves.toBe(false);
    expect(
      new Set((await readMailOriginals(mutableContext)).map(({ id }) => id)),
    ).toEqual(new Set([objection, auto]));
    await assignTo(profile.id);
    const missing: Array<() => Promise<boolean>> = [];
    const ambiguousContext = {
      ...context,
      mail: { accountId, messageId: ambiguous },
    };
    expect(
      await readMailOriginals(ambiguousContext, (verify) =>
        missing.push(verify),
      ),
    ).toEqual([]);
    expect(missing).toHaveLength(1);
    await q
      .selectFrom('crmContacts')
      .select('id')
      .where('id', '=', buyer.id)
      .executeTakeFirstOrThrow();
    await expect(missing[0]()).resolves.toBe(true);
    const setParent = (inReplyTo: string) =>
      q
        .updateTable('mailMessages')
        .set({ inReplyTo })
        .where('id', '=', ambiguous)
        .execute();
    await setParent(anchor);
    await expect(missing[0]()).resolves.toBe(false);
    expect(await readMailOriginals(ambiguousContext)).toMatchObject([
      { id: ambiguous, refs: [ambiguous, original] },
    ]);
    await setParent('<unbekannt@example.test>');
    const assigned: Array<() => Promise<boolean>> = [];
    const objectionContext = {
      ...context,
      mail: { accountId, messageId: objection },
    };
    expect(
      await readMailOriginals(objectionContext, (verify) =>
        assigned.push(verify),
      ),
    ).toMatchObject([{ id: objection }]);
    expect(assigned).toHaveLength(1);
    await expect(assigned[0]()).resolves.toBe(true);
    const inspect = returnMail.campaignOriginal;
    let entered!: () => void;
    let resume!: () => void;
    const enteredParent = new Promise<void>((complete) => {
      entered = complete;
    });
    const holdParent = new Promise<void>((complete) => {
      resume = complete;
    });
    const spy = vi
      .spyOn(returnMail, 'campaignOriginal')
      .mockImplementationOnce(async (...args) => {
        const parent = await inspect(...args);
        entered();
        await holdParent;
        return parent;
      });
    const selectReply = { ...context, mail: { accountId, messageId: reply } };
    const pending = readMailOriginals(selectReply);
    await enteredParent;
    try {
      await q
        .updateTable('mailMessages')
        .set({ recipients: envelope(other.email) })
        .where('id', '=', original)
        .execute();
    } finally {
      resume();
    }
    await expect(pending).rejects.toMatchObject({ status: 409 });
    spy.mockRestore();
    expect(await readMailOriginals(selectReply)).toEqual([]);
    await q
      .deleteFrom('officeAcqPeople')
      .where('contactId', '=', buyer.id)
      .execute();
    expect(await readMailOriginals(context)).toEqual([]);
    expect(
      await readMailOriginals({ ...context, check: 'demometal-employer' }),
    ).toEqual([]);
  } finally {
    await b.close();
  }
}, 40_000);
