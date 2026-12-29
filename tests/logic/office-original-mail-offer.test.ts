// @vitest-environment node
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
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
import { offerMailDocument } from '../../server/providers/crm/office-original-mail-offer.js';
import { readMailOriginals } from '../../server/providers/crm/office-original-mail.js';
import { mandate, setup } from '../playwright/c-access-backend.mts';
import { mutate } from '../playwright/office-editor-lifecycle-api.js';
import {
  mailContextData,
  profileDraft,
} from './helpers/coding06-mail-context.js';
import { samplePdf } from './office-beleg-fixtures.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');

it('takes only entitled exact offers into the internal comparison, with no draft or price after the grant is removed', async () => {
  const b = await setup('crm-sales-representative');
  try {
    const [accountId] = b.accounts;
    const { container } = b.app.application;
    const db = container.resolve(databaseManagerToken);
    const q = db.query();
    const actor = crmActor(container.resolve(authorizationToken), b.actor.user);
    const mail = container.resolve(mailServiceToken);
    const calls = [
      vi.spyOn(mail, 'getAttachment'),
      vi.spyOn(mail, 'saveDraft'),
    ];
    const { id: companyId } = await mailContextData<{ id: string }>(
      mutate(b.actor, '/companies', { name: 'Synthetische DEMOPOLY-Angebote' }),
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
    const { id: otherCompanyId } = await mailContextData<{ id: string }>(
      mutate(b.actor, '/companies', { name: 'Synthetische zweite Firma' }),
      201,
    );
    await q
      .insertInto('officeAcqMembers')
      .values({
        id: randomUUID(),
        mandateId: mandate,
        companyId: otherCompanyId,
        externalId: randomUUID(),
        industry: 'print',
      })
      .execute();
    const profile = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(accountId, 'Synthetischer Preisvergleich'),
        companies: [companyId, otherCompanyId],
      },
    });
    const archive = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(accountId, 'Synthetische Angebotsablage'),
        accounts: [],
      },
    });
    const now = '2026-04-23T12:00:00.000Z';
    const orderId = 'purchase-6137';
    const from = '2026-04-20T00:00:00Z';
    const until = '2026-04-30T00:00:00Z';
    const at = '2026-04-29T12:00:00Z';
    const offer = (
      id: string,
      rate: string,
      expiry: string,
      condition: string,
    ) => [
      `Angebot: ${id}`,
      `Bestellnummer: ${orderId}`,
      'Fassung: v1',
      `Gueltig ab: ${from}`,
      `Gueltig bis: ${expiry}`,
      `Preis: ${rate}`,
      condition,
    ];
    const newMessage = async (text: string, company = companyId) => {
      const messageId = await b.addMail(
        'Synthetischer Einkaufspreis 9999 EUR',
        0,
        now,
      );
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
          at: now,
          due: '',
          zone: '',
        })
        .execute();
      return { messageId, assignmentId, operationId };
    };
    const a1 = offer(
      'a1',
      '438,50 EUR je 1 t netto',
      until,
      'Bedingungen: Keine',
    );
    const a = await newMessage(
      a1.join('\n') + '\n\n> Preis: 111.00 EUR je 1 t netto',
    );
    const b1 = offer(
      'b1',
      '4.322,50 EUR je 10 t netto',
      'Unbefristet',
      'Bedingung: three-trucks | Drei LKW bestaetigt',
    );
    const attached = await newMessage('Angebot siehe bestätigte Anlage.');
    const quoted = await newMessage(a1.map((line) => '> ' + line).join('\n'));
    const foreign = await newMessage(a1.join('\n'), randomUUID());
    const invalid = await newMessage(
      offer(
        'unbekannt',
        '22.80 AAA je 1 t netto',
        '30.04.2026',
        'Bedingungen: Keine',
      )
        .join('\n')
        .replace(orderId, 'anderer-auftrag'),
    );
    const [first, ...more] = b1;
    const bytes = samplePdf(first, more);
    const historyId = randomUUID();
    const attachment = (providerAttachmentId: string, pdf: Buffer) => {
      const file = {
        providerAttachmentId,
        fileName: `${providerAttachmentId}.pdf`,
        contentType: 'application/pdf',
        size: pdf.length,
        inline: false,
      };
      const id = `${attached.messageId}:${providerAttachmentId}`;
      return {
        file,
        id,
        copy: {
          id: randomUUID(),
          historyId,
          source: digest(accountId, attached.messageId, id),
          version: digest({ ...file, id, messageId: attached.messageId }),
          name: file.fileName,
          size: pdf.length,
          payload: JSON.stringify({
            base64: pdf.toString('base64'),
            sha256: createHash('sha256').update(pdf).digest('hex'),
          }),
        },
      };
    };
    const selected = attachment('original-b1', bytes);
    const attachmentId = selected.id;
    const complete = [
      ...Array.from({ length: 5 }, (_, index) =>
        attachment(
          `info-${index}`,
          samplePdf('Synthetische Begleitinformation ' + index),
        ),
      ),
      selected,
    ];
    const setAttachments = (files: (typeof selected.file)[]) =>
      q
        .updateTable('mailMessages')
        .set({ attachments: JSON.stringify(files) })
        .where('id', '=', attached.messageId)
        .execute();
    await setAttachments(complete.map(({ file }) => file));
    await q
      .insertInto('officeProfileHistory')
      .values({
        id: historyId,
        ownerId: actor.id,
        sourceId: profile.id,
        profileId: archive.id,
        sourceOperation: attached.operationId,
        target: attached.assignmentId,
        mode: 'copy',
        createdAt: now,
        snapshot: null,
      })
      .execute();
    await q
      .insertInto('officeProfileAttachments')
      .values(complete.map(({ copy }) => copy))
      .execute();
    const grant = (profileId: string, actions: string) => ({
      id: randomUUID(),
      userId: actor.id,
      createdAt: now,
      updatedAt: now,
      key: profileRightsKey(profileId),
      value: JSON.stringify({
        'Rolle der Testperson': 'Leser',
        'Aktionen je Profil': actions,
      }),
    });
    const priceGrant = grant(
      profile.id,
      'Tabelle lesen, Mailtext, Anhänge, Preis',
    );
    const archiveGrant = grant(archive.id, 'Tabelle lesen, Anhänge, Preis');
    const context: OriginalContext = {
      db,
      actor,
      profileId: profile.id,
      check: 'np-antwort',
      attachments: true,
      mailText: true,
    };
    expect(await readMailOriginals(context)).toEqual([]);
    await q
      .insertInto('userPreferences')
      .values([priceGrant, archiveGrant])
      .execute();
    const alternatives = await readMailOriginals(context);
    expect(new Set(alternatives.map(({ id }) => id))).toEqual(
      new Set([a.messageId, attachmentId]),
    );
    expect(JSON.stringify(alternatives)).not.toMatch(
      /9999 EUR|111\.00|unbekannt/u,
    );
    expect(
      await readMailOriginals({
        ...context,
        mail: { accountId, messageId: quoted.messageId },
      }),
    ).toEqual([]);
    expect(
      await readMailOriginals({
        ...context,
        mail: { accountId, messageId: foreign.messageId },
      }),
    ).toEqual([]);
    expect(
      await readMailOriginals({
        ...context,
        mail: { accountId, messageId: invalid.messageId },
      }),
    ).toEqual([]);
    expect(alternatives.find(({ id }) => id === attachmentId)).toMatchObject({
      mail: { accountId, messageId: attached.messageId, attachmentId },
      fields: {
        companyId,
        orderId,
        offers: [
          {
            id: 'b1',
            version: 'v1',
            offer: {
              price: '4322.50',
              basis: 10,
              unit: 't',
              currency: 'EUR',
              conditions: [{ id: 'three-trucks' }],
            },
          },
        ],
      },
    });
    const attachedCover = (text: string) =>
      q
        .updateTable('mailMessages')
        .set({ text })
        .where('id', '=', attached.messageId)
        .execute();
    await attachedCover('Bestellnummer: eigener-auftrag\nAnlagen zur Prüfung.');
    await setAttachments([
      ...complete.map(({ file }) => file),
      {
        ...selected.file,
        providerAttachmentId: 'without-copy',
      },
    ]);
    await expect(readMailOriginals(context)).rejects.toMatchObject({
      status: 409,
    });
    await setAttachments(complete.map(({ file }) => file));
    expect(
      (await readMailOriginals(context)).find(({ id }) => id === attachmentId)
        ?.fields,
    ).toMatchObject({ orderId });
    await attachedCover('Angebot siehe bestätigte Anlage.');

    const textOnly = { ...context, attachments: false };
    const bodyOffers = alternatives.filter(({ id }) => id !== attachmentId);
    const uncertain = await newMessage(
      `Bestellnummer: ${orderId}\nFassung: v1\nPreis: noch nicht verfügbar`,
      otherCompanyId,
    );
    expect(await readMailOriginals(textOnly)).toEqual(bodyOffers);
    const linkUncertain = (selection: Record<string, string>) =>
      q
        .updateTable('officeMessageTargets')
        .set({ selection: JSON.stringify(selection) })
        .where('id', '=', uncertain.assignmentId)
        .execute();
    await linkUncertain({});
    await expect(readMailOriginals(textOnly)).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      readMailOriginals({
        ...textOnly,
        context: { entity: 'companies', id: companyId },
      }),
    ).rejects.toMatchObject({ status: 409 });
    await q
      .updateTable('mailMessages')
      .set({
        text: 'Bestellnummer: eigener-auftrag\nFassung: v1\nPreis: noch nicht verfügbar',
      })
      .where('id', '=', uncertain.messageId)
      .execute();
    expect(await readMailOriginals(textOnly)).toEqual(bodyOffers);
    await linkUncertain({ companyId: otherCompanyId });
    const liveOffer = a1.join('\n');
    const oldPrice = 'Preis: 111.00 EUR je 1 t netto';
    const liveHtml = a1.map((line) => `<p>${line}</p>`).join('\n');
    const setOfferMail = (text: string, html: string | null) =>
      q
        .updateTable('mailMessages')
        .set({ text, html })
        .where('id', '=', a.messageId)
        .execute();
    await setOfferMail(
      `${liveOffer}\n${oldPrice}`,
      `${liveHtml}<blockquote><p>${oldPrice}</p></blockquote>`,
    );
    const [ownOffer] = await readMailOriginals({
      ...context,
      mail: { accountId, messageId: a.messageId },
    });
    expect(ownOffer).toMatchObject({
      id: a.messageId,
      fields: { offers: [{ offer: { price: '438.50' } }] },
    });
    await setOfferMail(liveOffer, liveHtml.replace('438,50', '111,00'));
    await expect(readMailOriginals(context)).rejects.toMatchObject({
      status: 409,
    });
    await setOfferMail(`${liveOffer}\n\n> ${oldPrice}`, null);
    const input = {
      orderId,
      at,
      offers: alternatives.flatMap(({ fields }) => fields.offers),
    };
    const check = (conditions: string[], at = input.at) =>
      reviewEvidence(
        { id: 'np-antwort', version: 1 },
        JSON.stringify({ ...input, at, conditions }),
      );
    expect(JSON.parse((await check([]))!.review.result)).toMatchObject({
      internalSelection: 'a1',
      perUnit: '438.50',
      customerDraft: null,
    });
    expect(
      JSON.parse((await check(['three-trucks']))!.review.result),
    ).toMatchObject({
      internalSelection: 'b1',
      perUnit: '432.25',
      customerDraft: null,
    });
    expect((await check([], until))?.review.branch).toBe(
      'conditions-unconfirmed',
    );
    await q
      .updateTable('mailMessages')
      .set({ text: a1.join('\n').replace('438,50', '438,51') })
      .where('id', '=', a.messageId)
      .execute();
    const changed = await readMailOriginals(context);
    expect(changed.find(({ id }) => id === a.messageId)?.version).not.toBe(
      alternatives.find(({ id }) => id === a.messageId)?.version,
    );
    expect(
      await readMailOriginals({ ...context, mailText: false }),
    ).toMatchObject([{ id: attachmentId }]);
    const duplicate = await newMessage(
      b1
        .join('\n')
        .replace('4.322,50', '4322.5000')
        .replace(from, '2026-04-20T02:00:00+02:00'),
    );
    const duplicateRead = await readMailOriginals(context);
    expect(
      duplicateRead.find(({ id }) => id === duplicate.messageId)?.fields,
    ).toEqual(duplicateRead.find(({ id }) => id === attachmentId)?.fields);
    const reviewCopies = (
      sources: Awaited<ReturnType<typeof readMailOriginals>>,
    ) =>
      reviewEvidence(
        { id: 'np-antwort', version: 1 },
        JSON.stringify({
          ...input,
          offers: sources.flatMap(({ fields }) => fields.offers),
          conditions: ['three-trucks'],
        }),
        true,
      );
    expect(
      JSON.parse((await reviewCopies(duplicateRead))!.review.result),
    ).toMatchObject({ internalSelection: 'b1', perUnit: '432.25' });
    const changeDuplicate = (text: string) =>
      q
        .updateTable('mailMessages')
        .set({ text })
        .where('id', '=', duplicate.messageId)
        .execute();
    for (const conflictText of [
      b1.join('\n').replace('4.322,50', '4.222,50'),
      b1.join('\n').replace('netto', 'brutto'),
      b1.join('\n').replace('EUR', 'USD'),
      b1.join('\n').replace('10 t', '1000 kg'),
      b1.join('\n').replace(from, '2026-04-21T00:00:00Z'),
      b1.join('\n') + '\nPreis: 4.100,00 EUR je 10 t netto',
    ]) {
      await changeDuplicate(conflictText);
      await expect(readMailOriginals(context)).rejects.toMatchObject({
        status: 409,
      });
    }
    await changeDuplicate(b1.join('\n').replace('Fassung: v1', 'Fassung: v2'));
    await expect(
      reviewCopies(await readMailOriginals(context)),
    ).resolves.toBeUndefined();
    await changeDuplicate('Synthetische Begleitnotiz ohne Angebotsbeleg.');
    const damaged = attachment(
      'damaged',
      samplePdf('Angebot: Ersatz', [
        `Bestellnummer: ${orderId}`,
        'Preis: Menge und Preis fehlen',
      ]),
    );
    await q
      .insertInto('officeProfileAttachments')
      .values(damaged.copy)
      .execute();
    await setAttachments([...complete, damaged].map(({ file }) => file));
    await expect(readMailOriginals(context)).rejects.toMatchObject({
      status: 409,
    });
    await setAttachments(complete.map(({ file }) => file));
    const mirror = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(accountId, 'Synthetische zweite Angebotsablage'),
        accounts: [],
      },
    });
    const mirrorHistory = randomUUID();
    await q
      .insertInto('officeProfileHistory')
      .values({
        id: mirrorHistory,
        ownerId: actor.id,
        sourceId: profile.id,
        profileId: mirror.id,
        sourceOperation: attached.operationId,
        target: attached.assignmentId,
        mode: 'copy',
        createdAt: now,
        snapshot: null,
      })
      .execute();
    const mirrorFile = randomUUID();
    await q
      .insertInto('officeProfileAttachments')
      .values({
        ...selected.copy,
        id: mirrorFile,
        historyId: mirrorHistory,
      })
      .execute();
    const mirrorGrant = grant(mirror.id, 'Tabelle lesen, Anhänge, Preis');
    await q.insertInto('userPreferences').values(mirrorGrant).execute();
    const exactContext = {
      ...context,
      mail: { accountId, messageId: attached.messageId },
    };
    const [agreed] = await readMailOriginals(exactContext);
    expect(agreed?.mail).toEqual({
      accountId,
      messageId: attached.messageId,
      attachmentId,
    });
    expect(agreed?.version).not.toBe(
      alternatives.find(({ id }) => id === attachmentId)?.version,
    );
    const inspect = orderDocument.readOrderDocumentText;
    let entered!: () => void;
    let resume!: () => void;
    const reading = new Promise<void>((complete) => {
      entered = complete;
    });
    const hold = new Promise<void>((complete) => {
      resume = complete;
    });
    let paused = false;
    const spy = vi
      .spyOn(orderDocument, 'readOrderDocumentText')
      .mockImplementation(async (name, payload) => {
        if (name === selected.file.fileName && !paused) {
          paused = true;
          entered();
          await hold;
        }
        return inspect(name, payload);
      });
    const currentOffer = readMailOriginals(exactContext).catch(
      (error: unknown) => error,
    );
    const swapped = samplePdf(
      first,
      more.map((line) => line.replace('4.322,50', '4.222,50')),
    );
    try {
      expect(await Promise.race([reading, currentOffer])).toBeUndefined();
      expect(swapped.length).toBe(bytes.length);
      await q
        .updateTable('officeProfileAttachments')
        .set({
          payload: JSON.stringify({
            base64: swapped.toString('base64'),
            sha256: createHash('sha256').update(swapped).digest('hex'),
          }),
        })
        .where('id', '=', selected.copy.id)
        .execute();
      await q
        .updateTable('officeProfileAttachments')
        .set({
          payload: JSON.stringify({
            base64: bytes.toString('base64'),
            sha256: createHash('sha256').update(bytes).digest('hex'),
            surplus: 'ä'.repeat(2048),
          }),
        })
        .where('id', '=', mirrorFile)
        .execute();
      expect(await readMailOriginals(exactContext)).toEqual([]);
      await q
        .deleteFrom('userPreferences')
        .where('id', '=', mirrorGrant.id)
        .execute();
      const [fresh] = await readMailOriginals(exactContext);
      expect(fresh).toMatchObject({
        id: attachmentId,
        mail: agreed?.mail,
        fields: { offers: [{ offer: { price: '4222.50' } }] },
      });
    } finally {
      resume();
      spy.mockRestore();
      expect(await currentOffer).toMatchObject({ status: 409 });
    }
    const [fresh] = await readMailOriginals({
      ...context,
      mail: { accountId, messageId: attached.messageId },
    });
    expect(fresh).toMatchObject({
      id: attachmentId,
      fields: { offers: [{ offer: { price: '4222.50' } }] },
    });
    expect(fresh?.version).not.toBe(
      alternatives.find(({ id }) => id === attachmentId)?.version,
    );
    await q
      .updateTable('userPreferences')
      .set({
        value: JSON.stringify({
          'Rolle der Testperson': 'Leser',
          'Aktionen je Profil': 'Tabelle lesen, Anhänge',
        }),
      })
      .where('id', '=', archiveGrant.id)
      .execute();
    await expect(readMailOriginals(context)).rejects.toMatchObject({
      status: 409,
    });
    expect(
      await readMailOriginals({
        ...context,
        mail: { accountId, messageId: a.messageId },
      }),
    ).toMatchObject([{ id: a.messageId }]);
    await q
      .deleteFrom('userPreferences')
      .where('id', '=', priceGrant.id)
      .execute();
    expect(await readMailOriginals(context)).toEqual([]);
    for (const call of calls) expect(call).not.toHaveBeenCalled();
  } finally {
    await b.close();
  }
}, 60_000);

const offerFields = (
  terms: string,
  start = '2026-04-20T00:00:00Z',
  until = '2026-04-30T00:00:00+02:00',
) =>
  [
    'Offer: exact',
    'Order number: purchase-6137',
    'Version: v1',
    `Valid from: ${start}`,
    `Valid until: ${until}`,
    `Price: ${terms}`,
    'Conditions: None',
  ].join('\n');

it('retains the exact amount, integer price quantity, tax basis, currency and absolute validity', () => {
  const parsed = offerMailDocument(
    offerFields('999.999.999,123456 CHF je 1000000 kg brutto'),
    'test-company',
  );
  expect(parsed?.offers[0]).toMatchObject({
    from: '2026-04-20T00:00:00.000Z',
    until: '2026-04-29T22:00:00.000Z',
    offer: {
      price: '999999999.123456',
      currency: 'CHF',
      basis: 1000000,
      unit: 'kg',
      priceBasis: 'gross',
    },
  });
  expect(
    offerMailDocument(
      offerFields('4,320.000015 USD per 10 t net'),
      'test-company',
    )?.offers[0].offer.price,
  ).toBe('4320.000015');
});

it.each([
  ['ambiguous grouping', '1.250 EUR je 1 t netto'],
  ['ambiguous English grouping', '1,250 EUR per 1 t net'],
  ['currency symbol', '438,50 € je 1 t netto'],
  ['fractional basis', '438,50 EUR je 1,5 t netto'],
  ['excessive basis', '438,50 EUR je 1000001 t netto'],
  ['compound unit', '438,50 EUR je 1 t/LKW netto'],
  ['omitted tax basis', '438,50 EUR je 1 t'],
])('withholds offers with %s', (_case, terms) => {
  expect(offerMailDocument(offerFields(terms), 'test-company')).toBeUndefined();
});

it.each([
  ['missing time zone', '2026-04-20T00:00:00', 'Open-ended'],
  ['sub-millisecond precision', '2026-04-20T00:00:00.0001Z', 'Open-ended'],
  ['end equals start', '2026-04-20T02:00:00+02:00', '2026-04-20T00:00:00Z'],
  [
    'end precedes start',
    '2026-04-20T02:00:00+02:00',
    '2026-04-20T01:00:00+02:00',
  ],
])('withholds offers with %s', (_case, from, until) => {
  expect(
    offerMailDocument(
      offerFields('438.50 EUR per 1 t net', from, until),
      'test-company',
    ),
  ).toBeUndefined();
});

it('ranks the remaining micro-price difference across price quantities before an exact validity boundary', async () => {
  const first = offerMailDocument(
    offerFields('438,500001 EUR je 1 t netto'),
    'test-company',
  );
  const second = offerMailDocument(
    offerFields(
      '438.500002 EUR per 1000 kg net',
      '2026-04-20T00:00:00Z',
      'Open-ended',
    ).replace('Offer: exact', 'Offer: other'),
    'test-company',
  );
  const checkAt = (at: string) =>
    reviewEvidence(
      { id: 'np-antwort', version: 1 },
      JSON.stringify({
        orderId: 'purchase-6137',
        at,
        offers: [...first!.offers, ...second!.offers],
        conditions: [],
        comparison: { currency: 'EUR', unit: 't', priceBasis: 'net' },
      }),
      true,
    );
  const before = await checkAt('2026-04-29T21:59:59.999Z');
  expect(JSON.parse(before!.review.result)).toMatchObject({
    internalSelection: 'exact',
    perUnit: '438.500001',
    customerDraft: null,
  });
  const atEnd = await checkAt('2026-04-29T22:00:00Z');
  expect(JSON.parse(atEnd!.review.result)).toMatchObject({
    internalSelection: 'other',
    customerDraft: null,
  });
});
