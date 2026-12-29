// @vitest-environment node
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { databaseManagerToken } from '@nocobase/db';
import { createHash, randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type { Profile } from '../../client/c-contract.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { digest } from '../../server/providers/crm/c-profile.js';
import { reviewEvidence } from '../../server/providers/crm/office-business-review.js';
import * as orderDocument from '../../server/providers/crm/office-b-order-document.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import type { OriginalContext } from '../../server/providers/crm/office-original-contract.js';
import { readMailOriginals } from '../../server/providers/crm/office-original-mail.js';
import { mandate, setup } from '../playwright/c-access-backend.mts';
import { mutate } from '../playwright/office-editor-lifecycle-api.js';
import { calloffInput } from './helpers/coding06-cases.js';
import {
  mailContextData,
  profileDraft,
} from './helpers/coding06-mail-context.js';
import { samplePdf } from './office-beleg-fixtures.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');

it('takes authorized positions from exact mail and copies, and stops conflicting versions of the same numbered document', async () => {
  const b = await setup('crm-sales-representative');
  try {
    const [accountId] = b.accounts;
    const { container } = b.app.application;
    const db = container.resolve(databaseManagerToken);
    const q = db.query();
    const actor = crmActor(container.resolve(authorizationToken), b.actor.user);
    const { id: companyId } = await mailContextData<{ id: string }>(
      mutate(b.actor, '/companies', { name: 'Synthetische DEMOPOLY-Abrufe' }),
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
    const profile = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(accountId, 'Synthetische Abrufe'),
        companies: [companyId],
      },
    });
    const archive = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(accountId, 'Synthetisches Belegarchiv'),
        accounts: [],
      },
    });
    const received = '2026-05-04T10:00:00.000Z';
    const orderId = 'purchase-6137';
    const messageSubject = 'Synthetischer Preis 999.55 EUR';
    const newMessage = async (
      text: string,
      company = companyId,
      at = received,
    ) => {
      const messageId = await b.addMail(messageSubject, 0, at);
      await q
        .updateTable('mailMessages')
        .set({ text })
        .where('id', '=', messageId)
        .execute();
      const operationId = randomUUID();
      const assignmentId = digest(actor.id, accountId, messageId);
      await q
        .insertInto('officeMessageTargets')
        .values({
          id: assignmentId,
          ownerId: actor.id,
          accountId,
          messageId,
          profileId: profile.id,
          revision: 1,
          selection: JSON.stringify({ companyId: company }),
          operationId,
          at,
          due: '',
          zone: '',
        })
        .execute();
      return { messageId, assignmentId, operationId };
    };
    const header = (kind: string, number: string) => [
      `Bestellnummer: ${orderId}`,
      `Belegart: ${kind}`,
      `Belegnummer: ${number}`,
      'Positionen:',
    ];
    const source = (kind: string, number: string, positions: string) =>
      [
        ...header(kind, number),
        positions,
        'Ende Positionen',
        'Interner Preis: 999.55 EUR',
      ].join('\n');
    await newMessage(
      source('Lieferung', 'LS-01', '01 22.000,00 kg 2026-04-24'),
    );
    const second = await newMessage(
      source('Lieferung', 'LS-02', '02 11,75 t 2026-05-03'),
    );
    await newMessage(source('Lieferung', 'LS-02', '02  11.7500\tt 2026-05-03'));
    await newMessage(source('Lieferung', 'LS-06', '02 250 kg 2026-05-03'));
    await newMessage(source('Lieferung', 'LS-03', '03 6 t 2026-04-21'));
    await newMessage(source('Avis', 'AV-02', '02 7 t 2026-05-05'));
    await newMessage(
      source('Lieferung', 'LS-04', '02 10 t 2026-05-07'),
      companyId,
      '2026-05-07T10:00:00.000Z',
    );
    const wrongFirm = await newMessage(
      source('Lieferung', 'LS-05', '02 10 t 2026-05-03'),
      randomUUID(),
    );
    const price = await newMessage('Interner Preis: 999.55 EUR');
    const { messageId, assignmentId, operationId } = await newMessage(
      'Rechnung aus lokaler Kopie.',
    );
    const [first, ...more] = [
      ...header('Rechnung', 'RE-01'),
      '01 22.000,0 kg 2026-05-04',
    ];
    const bytes = samplePdf(first, more);
    const native = {
      providerAttachmentId: 'original-RE-01',
      fileName: 'Rechnung.pdf',
      contentType: 'application/pdf',
      size: bytes.length,
      inline: false,
    };
    const attachmentId = `${messageId}:${native.providerAttachmentId}`;
    await q
      .updateTable('mailMessages')
      .set({ attachments: JSON.stringify([native]) })
      .where('id', '=', messageId)
      .execute();
    const historyId = randomUUID();
    await q
      .insertInto('officeProfileHistory')
      .values({
        id: historyId,
        ownerId: actor.id,
        sourceId: profile.id,
        profileId: archive.id,
        sourceOperation: operationId,
        target: assignmentId,
        mode: 'copy',
        createdAt: received,
        snapshot: null,
      })
      .execute();
    const preferenceId = randomUUID();
    await q
      .insertInto('userPreferences')
      .values({
        id: preferenceId,
        userId: actor.id,
        createdAt: received,
        updatedAt: received,
        key: profileRightsKey(archive.id),
        value: JSON.stringify({
          'Rolle der Testperson': 'Leser',
          'Aktionen je Profil': 'Tabelle lesen, Anhänge',
        }),
      })
      .execute();
    const fileId = randomUUID();
    await q
      .insertInto('officeProfileAttachments')
      .values({
        id: fileId,
        historyId,
        source: digest(accountId, messageId, attachmentId),
        version: digest({ ...native, id: attachmentId, messageId }),
        name: native.fileName,
        size: bytes.length,
        payload: JSON.stringify({
          base64: bytes.toString('base64'),
          sha256: createHash('sha256').update(bytes).digest('hex'),
        }),
      })
      .execute();
    const context: OriginalContext = {
      db,
      actor,
      profileId: profile.id,
      check: 'np-calloff',
      attachments: true,
      mailText: true,
    };
    const separated = await newMessage(
      'Bestellnummer: eigener-auftrag\nAnhang noch nicht verfügbar.',
    );
    await q
      .updateTable('mailMessages')
      .set({
        attachments: JSON.stringify([
          { ...native, providerAttachmentId: 'separate' },
        ]),
      })
      .where('id', '=', separated.messageId)
      .execute();
    // A newer page of assigned mail for the same company never replaces older
    // delivery and invoice evidence for this order.
    for (let index = 0; index < 45; index++) {
      await newMessage(
        `Bestellnummer: unabhängige-notiz-${index}`,
        companyId,
        '2026-05-09T10:00:00.000Z',
      );
    }
    const candidates = await readMailOriginals(context);
    expect(
      candidates.find(({ id }) => id === wrongFirm.messageId),
    ).toBeUndefined();
    expect(candidates.find(({ id }) => id === price.messageId)?.fields).toEqual(
      {},
    );
    expect(JSON.stringify(candidates)).not.toContain('999.55');
    expect(candidates.find(({ id }) => id === attachmentId)).toMatchObject({
      mail: { accountId, messageId, attachmentId },
      fields: {
        companyId,
        orderId,
        documents: [
          {
            id: attachmentId,
            kind: 'Rechnung',
            original: '01 22000 kg 2026-05-04',
            received,
          },
        ],
      },
    });
    const setInvoiceAttachments = (files: unknown[]) =>
      q
        .updateTable('mailMessages')
        .set({ attachments: JSON.stringify(files) })
        .where('id', '=', messageId)
        .execute();
    await setInvoiceAttachments([
      native,
      { providerAttachmentId: attachmentId },
    ]);
    const ambiguousInvoice = vi.spyOn(orderDocument, 'readOrderDocumentText');
    try {
      await expect(readMailOriginals(context)).rejects.toMatchObject({
        status: 409,
      });
      expect(ambiguousInvoice).not.toHaveBeenCalled();
    } finally {
      ambiguousInvoice.mockRestore();
    }
    await setInvoiceAttachments([native]);
    const validArchive = {
      base64: bytes.toString('base64'),
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
    const writeArchive = (value: unknown) =>
      q
        .updateTable('officeProfileAttachments')
        .set({ payload: JSON.stringify(value) })
        .where('id', '=', fileId)
        .execute();
    const invalidArchiveParser = vi.spyOn(
      orderDocument,
      'readOrderDocumentText',
    );
    try {
      for (const value of [
        null,
        { ...validArchive, base64: 42 },
        { ...validArchive, sha256: 'a'.repeat(64) },
        { ...validArchive, extra: true },
      ]) {
        await writeArchive(value);
        await expect(readMailOriginals(context)).rejects.toMatchObject({
          status: 409,
        });
      }
      expect(invalidArchiveParser).not.toHaveBeenCalled();
    } finally {
      invalidArchiveParser.mockRestore();
    }
    await writeArchive(validArchive);
    const setSeparatedAttachment = (contentType: string | undefined) =>
      q
        .updateTable('mailMessages')
        .set({
          attachments: JSON.stringify([
            { ...native, providerAttachmentId: 'separate', contentType },
          ]),
        })
        .where('id', '=', separated.messageId)
        .execute();
    await q
      .updateTable('mailMessages')
      .set({ text: `Bestellnummer: ${orderId}\nAnhang noch nicht verfügbar.` })
      .where('id', '=', separated.messageId)
      .execute();
    for (const mime of [
      'Application/PDF; name="Rechnung.pdf"',
      'application/octet-stream',
      undefined,
    ]) {
      await setSeparatedAttachment(mime);
      await expect(readMailOriginals(context)).rejects.toMatchObject({
        status: 409,
      });
    }
    await q
      .updateTable('mailMessages')
      .set({
        text: 'Bestellnummer: eigener-auftrag\nAnhang noch nicht verfügbar.',
      })
      .where('id', '=', separated.messageId)
      .execute();
    const setContentStatus = (contentStatus: string) =>
      q
        .updateTable('mailMessages')
        .set({ contentStatus })
        .where('id', '=', separated.messageId)
        .execute();
    await setContentStatus('deferred');
    await expect(readMailOriginals(context)).rejects.toMatchObject({
      status: 409,
    });
    await setContentStatus('complete');
    expect(
      (await readMailOriginals(context)).find(({ id }) => id === attachmentId)
        ?.fields,
    ).toEqual(candidates.find(({ id }) => id === attachmentId)?.fields);

    const invoiceCover = (text: string) =>
      q
        .updateTable('mailMessages')
        .set({ text })
        .where('id', '=', messageId)
        .execute();
    await invoiceCover('Bestellnummer: eigener-auftrag\nAnlagen zur Prüfung.');
    await setInvoiceAttachments([
      native,
      { ...native, providerAttachmentId: 'without-copy' },
    ]);
    await expect(readMailOriginals(context)).rejects.toMatchObject({
      status: 409,
    });
    await setInvoiceAttachments([native]);
    expect(
      (await readMailOriginals(context)).find(({ id }) => id === attachmentId)
        ?.fields,
    ).toMatchObject({ orderId });
    await invoiceCover('Rechnung aus lokaler Kopie.');

    const incompleteKind = await newMessage(
      `Bestellnummer: ${orderId}\nBelegart: Lieferung (Mengen folgen)`,
    );
    await expect(readMailOriginals(context)).rejects.toMatchObject({
      status: 409,
    });
    await q
      .updateTable('mailMessages')
      .set({ text: 'Synthetische Mitteilung.' })
      .where('id', '=', incompleteKind.messageId)
      .execute();
    const evaluate = (sources: Awaited<ReturnType<typeof readMailOriginals>>) =>
      reviewEvidence(
        { id: 'np-calloff', version: 1 },
        JSON.stringify({
          ...calloffInput,
          documents: sources.flatMap(({ fields }) => fields.documents ?? []),
        }),
        true,
      );
    const review = await evaluate(candidates);
    expect(review?.review.branch).toBe('open');
    const currentDelivery = source(
      'Lieferung',
      'LS-02',
      '02 11,75 t 2026-05-03',
    );
    const oldDelivery = source('Lieferung', 'LS-02', '02 90 t 2026-05-03');
    const asHtml = (text: string) =>
      text
        .split('\n')
        .map((line) => `<p>${line}</p>`)
        .join('\n');
    const setDeliveryMail = (
      text: string,
      html: string | null,
      subject = messageSubject,
    ) =>
      q
        .updateTable('mailMessages')
        .set({ text, html, subject })
        .where('id', '=', second.messageId)
        .execute();
    await setDeliveryMail(
      `${currentDelivery}\n${oldDelivery}`,
      `${asHtml(currentDelivery)}<blockquote>${asHtml(oldDelivery)}</blockquote>`,
    );
    const combined = await evaluate(await readMailOriginals(context));
    expect(combined?.review.branch).toBe('open');
    expect(JSON.parse(combined!.review.result).positions).toEqual(
      JSON.parse(review!.review.result).positions,
    );
    expect(combined?.review.digest).not.toBe(review?.review.digest);
    await setDeliveryMail(currentDelivery, asHtml(oldDelivery));
    await expect(readMailOriginals(context)).rejects.toMatchObject({
      status: 409,
    });
    await setDeliveryMail(
      oldDelivery,
      asHtml(oldDelivery),
      'AW[2]: WG: Synthetischer Abruf',
    );
    expect(
      (await readMailOriginals(context)).find(
        ({ id }) => id === second.messageId,
      )?.fields,
    ).toEqual({});
    await setDeliveryMail(currentDelivery, null);
    await q
      .updateTable('mailMessages')
      .set({
        html: '<p>Bestellnummer: eigener-auftrag</p><p>Abweichender Text</p>',
      })
      .where('id', '=', separated.messageId)
      .execute();
    expect(
      (await evaluate(await readMailOriginals(context)))?.review.branch,
    ).toBe('open');
    await q
      .updateTable('mailMessages')
      .set({ html: null })
      .where('id', '=', separated.messageId)
      .execute();
    let entered!: () => void;
    let resume!: () => void;
    const parsing = new Promise<void>((complete) => {
      entered = complete;
    });
    const paused = new Promise<void>((complete) => {
      resume = complete;
    });
    const inspect = orderDocument.readOrderDocumentText;
    vi.spyOn(orderDocument, 'readOrderDocumentText').mockImplementationOnce(
      async (...args) => {
        entered();
        await paused;
        return inspect(...args);
      },
    );
    const pending = readMailOriginals(context);
    await parsing;
    try {
      await q
        .updateTable('mailMessages')
        .set({ text: source('Lieferung', 'LS-02', '02 13 t 2026-05-03') })
        .where('id', '=', second.messageId)
        .execute();
    } finally {
      resume();
    }
    await expect(pending).rejects.toMatchObject({ status: 409 });
    vi.restoreAllMocks();
    await q
      .updateTable('mailMessages')
      .set({ text: source('Lieferung', 'LS-02', '02 11,75 t 2026-05-03') })
      .where('id', '=', second.messageId)
      .execute();

    await q
      .updateTable('mailMessages')
      .set({
        text: `${source('Lieferung', 'LS-02', '02 11,75 t 2026-05-03')}\n${'x'.repeat(8_100)}`,
      })
      .where('id', '=', second.messageId)
      .execute();
    await expect(readMailOriginals(context)).rejects.toMatchObject({
      status: 409,
    });
    await q
      .updateTable('mailMessages')
      .set({ text: source('Lieferung', 'LS-02', '02 11,75 t 2026-05-03') })
      .where('id', '=', second.messageId)
      .execute();
    const damaged = await newMessage('Nur eine synthetische Nachricht.');
    const updateDamaged = (text: string) =>
      q
        .updateTable('mailMessages')
        .set({ text })
        .where('id', '=', damaged.messageId)
        .execute();
    for (const badRow of [
      '03 6 2026-04-21',
      '03 1.250 kg 2026-04-21',
      '03 999.55 EUR 2026-04-21',
      '01 2 t 2026-04-20',
    ]) {
      await updateDamaged(
        source('Lieferung', 'LS-DAMAGED', '01 1 t 2026-04-20\n' + badRow),
      );
      await expect(readMailOriginals(context)).rejects.toMatchObject({
        status: 409,
      });
    }
    await updateDamaged(
      source('Lieferung', 'LS-DAMAGED', '01 1 t 2026-04-20').replace(
        'Ende Positionen',
        'Ende Positionen\n02 2,75 t 2026-04-20',
      ),
    );
    await expect(readMailOriginals(context)).rejects.toMatchObject({
      status: 409,
    });
    await updateDamaged(
      source('Rechnung', 'RE-ANDERE', '03 6 2026-04-21').replace(
        orderId,
        'anderer-auftrag',
      ),
    );
    await expect(
      evaluate(await readMailOriginals(context)),
    ).resolves.toMatchObject({ review: { branch: 'open' } });
    await updateDamaged(
      source('Lieferung', 'LS-FALSCHE-EINHEIT', '03 6 m 2026-04-21'),
    );
    const differentDimension = await evaluate(await readMailOriginals(context));
    expect(differentDimension?.review.branch).toBe('clarification');
    expect(
      JSON.parse(differentDimension!.review.result).positions[2],
    ).toMatchObject({ lineId: '03', open: null });
    await updateDamaged('Nur eine synthetische Nachricht.');

    const replaceInvoice = async (pdf: Buffer) => {
      const metadata = { ...native, size: pdf.length };
      await q
        .updateTable('mailMessages')
        .set({ attachments: JSON.stringify([metadata]) })
        .where('id', '=', messageId)
        .execute();
      await q
        .updateTable('officeProfileAttachments')
        .set({
          size: pdf.length,
          version: digest({ ...metadata, id: attachmentId, messageId }),
          payload: JSON.stringify({
            base64: pdf.toString('base64'),
            sha256: createHash('sha256').update(pdf).digest('hex'),
          }),
        })
        .where('id', '=', fileId)
        .execute();
    };
    await replaceInvoice(samplePdf(first, [...more, '02 19,25 2026-05-04']));
    await expect(readMailOriginals(context)).rejects.toMatchObject({
      status: 409,
    });
    await replaceInvoice(bytes);
    expect((await evaluate(await readMailOriginals(context)))?.review).toEqual(
      review?.review,
    );
    expect(JSON.parse(review!.review.result).positions).toMatchObject([
      { lineId: '01', received: 22, open: 0, unbilled: 0 },
      { lineId: '02', received: 12, open: 10, unbilled: 12 },
      { lineId: '03', received: 6, open: 0, unbilled: 6 },
    ]);
    expect(
      (
        await readMailOriginals({
          ...context,
          mailText: false,
          mail: { accountId, messageId: second.messageId },
        })
      )[0]?.fields,
    ).toEqual({});
    await q
      .deleteFrom('userPreferences')
      .where('id', '=', preferenceId)
      .execute();
    await expect(readMailOriginals(context)).rejects.toMatchObject({
      status: 409,
    });
    expect(
      (
        await readMailOriginals({ ...context, mail: { accountId, messageId } })
      ).find(({ id }) => id === attachmentId)?.fields,
    ).toEqual({});
    const altered = await newMessage(
      source('Lieferung', 'LS-02', '02 13 t 2026-05-03'),
    );
    await expect(readMailOriginals(context)).rejects.toMatchObject({
      status: 409,
    });
    expect(
      (
        await readMailOriginals({
          ...context,
          mail: { accountId, messageId: altered.messageId },
        })
      )[0]?.fields,
    ).toMatchObject({ documents: [{ original: '02 13 t 2026-05-03' }] });
    await q
      .deleteFrom('officeAcqMembers')
      .where('companyId', '=', companyId)
      .execute();
    expect(await readMailOriginals(context)).toEqual([]);
  } finally {
    await b.close();
  }
}, 40_000);
