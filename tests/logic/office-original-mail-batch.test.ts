// @vitest-environment node
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { databaseManagerToken } from '@nocobase/db';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type { Profile } from '../../client/c-contract.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { digest } from '../../server/providers/crm/c-profile.js';
import { reviewEvidence } from '../../server/providers/crm/office-business-review.js';
import * as orderDocument from '../../server/providers/crm/office-b-order-document.js';
import { commercialOriginals } from '../../server/providers/crm/office-original-commercial.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import type { OriginalContext } from '../../server/providers/crm/office-original-contract.js';
import {
  batchMailDocument,
  declaresMailCertificate,
} from '../../server/providers/crm/office-original-mail-batch.js';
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

function sampleDocx(sections: readonly (readonly string[])[]) {
  const fixture = fileURLToPath(
    new URL('../fixtures/office-beleg-linux-sample.docx', import.meta.url),
  );
  return execFileSync(
    '/usr/bin/python3',
    [
      '-I',
      '-c',
      `
import io, json, sys, zipfile
from xml.sax.saxutils import escape
sections=json.load(sys.stdin)
body='<w:p><w:r><w:br w:type="page"/></w:r></w:p>'.join(''.join('<w:p><w:r><w:t>'+escape(line)+'</w:t></w:r></w:p>' for line in lines) for lines in sections)
text='<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+body+'</w:body></w:document>'
out=io.BytesIO()
with zipfile.ZipFile(sys.argv[1]) as source, zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as target:
 for name in source.namelist():
  target.writestr(name,text if name=='word/document.xml' else source.read(name))
sys.stdout.buffer.write(out.getvalue())`,
      fixture,
    ],
    { input: JSON.stringify(sections) },
  );
}

it('matches only the exact charge and requires confirmation for multiple local certificate editions', async () => {
  const b = await setup('crm-sales-representative');
  try {
    const [accountId] = b.accounts;
    const { container } = b.app.application;
    const db = container.resolve(databaseManagerToken);
    const q = db.query();
    const actor = crmActor(container.resolve(authorizationToken), b.actor.user);
    const mail = container.resolve(mailServiceToken);
    const downloads = vi.spyOn(mail, 'getAttachment');
    const { id: companyId } = await mailContextData<{ id: string }>(
      mutate(b.actor, '/companies', { name: 'Synthetische Chargenfirma' }),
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
        ...profileDraft(accountId, 'Synthetische Chargenprüfung'),
        companies: [companyId],
      },
    });
    const archive = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(accountId, 'Synthetische Prüfzeugnisse'),
        accounts: [],
      },
    });
    const now = '2026-03-29T01:30:00.000Z';
    const orderId = 'purchase-6137';
    const messageId = await b.addMail('Synthetische Prüfzeugnisse', 0);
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
        selection: JSON.stringify({ companyId }),
        operationId,
        at: now,
        due: '',
        zone: '',
      })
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
        createdAt: now,
        snapshot: null,
      })
      .execute();
    const grantId = randomUUID();
    await q
      .insertInto('userPreferences')
      .values({
        id: grantId,
        userId: actor.id,
        createdAt: now,
        updatedAt: now,
        key: profileRightsKey(archive.id),
        value: JSON.stringify({
          'Rolle der Testperson': 'Leser',
          'Aktionen je Profil': 'Tabelle lesen, Anhänge',
        }),
      })
      .execute();
    const copyAttachment = (
      providerAttachmentId: string,
      format: 'pdf' | 'docx',
      bytes: Buffer,
    ) => {
      const file = {
        providerAttachmentId,
        fileName: `${providerAttachmentId}.${format}`,
        contentType:
          format === 'docx'
            ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            : 'application/pdf',
        size: bytes.length,
        inline: false,
      };
      const nativeId = `${messageId}:${file.providerAttachmentId}`;
      const copy = {
        id: randomUUID(),
        historyId,
        source: digest(accountId, messageId, nativeId),
        version: digest({ ...file, id: nativeId, messageId }),
        name: file.fileName,
        size: bytes.length,
        payload: JSON.stringify({
          base64: bytes.toString('base64'),
          sha256: createHash('sha256').update(bytes).digest('hex'),
        }),
      };
      return { file, copy, nativeId };
    };
    const attachment = (
      certificateId: string,
      version: string,
      batch: string,
      format: 'pdf' | 'docx' = 'pdf',
    ) => {
      const title = `Pruefzeugnis: ${certificateId}`;
      const lines = [
        `Bestellnummer: ${orderId}`,
        `Fassung: ${version}`,
        `2 A9 ${batch}`,
      ];
      return copyAttachment(
        `${certificateId}-${version}`,
        format,
        format === 'docx'
          ? sampleDocx([[title, ...lines]])
          : samplePdf(title, lines),
      );
    };
    const pdfRows = (lines: string[]) => lines.join(') Tj 0 -14 Td (');
    const exact = copyAttachment(
      'Z4-v1',
      'pdf',
      samplePdf(
        pdfRows([
          'Pruefzeugnis: Z4',
          `Bestellnummer: ${orderId}`,
          'Fassung: v1',
          'Lieferscheinnummer: L1',
        ]),
        [
          pdfRows([
            'Lieferschein-Nr.: L1',
            'Position Artikel Charge',
            '1 A9 C3',
            'Seite 2 von 3',
          ]),
          pdfRows([
            'Delivery note no.: L1',
            '002 A9 C3',
            '2 A90 C3',
            'Seite 3 von 3',
          ]),
        ],
      ),
    );
    const similar = attachment('Z5', 'v1', 'C30');
    const revised = attachment('Z4', 'v2', 'C3');
    const absent = attachment('Z9', 'v1', 'C3');
    const later = copyAttachment(
      'Z24-v1',
      'docx',
      sampleDocx([
        [
          'Inspection certificate: Z24',
          `Order number: ${orderId}`,
          'Version: v1',
          'Delivery note number: L10',
          'Position Article Batch',
          '2 A90 C3',
        ],
        [
          'Inspection certificate: Z24',
          'Lieferschein Nr.: L10',
          'Position Article Batch',
          '2 A9 C3',
          'Section 2 of 2',
        ],
      ]),
    );
    const extras = [
      attachment('Z20', 'v1', 'C20'),
      attachment('Z21', 'v1', 'C21', 'docx'),
      attachment('Z22', 'v1', 'C22'),
      later,
    ];
    const complete = [exact, similar, ...extras];
    const setAttachments = (files: (typeof exact.file)[]) =>
      q
        .updateTable('mailMessages')
        .set({ attachments: JSON.stringify(files) })
        .where('id', '=', messageId)
        .execute();
    await q
      .updateTable('mailMessages')
      .set({
        attachments: JSON.stringify(complete.map(({ file }) => file)),
        text: 'Pruefzeugnis: behauptete Rohdaten',
      })
      .where('id', '=', messageId)
      .execute();
    await q
      .insertInto('officeProfileAttachments')
      .values(complete.map(({ copy }) => copy))
      .execute();
    const context: OriginalContext = {
      db,
      actor,
      profileId: profile.id,
      check: 'np-batch',
      attachments: true,
      mail: { accountId, messageId },
    };
    const load = () => readMailOriginals(context);
    type Confirmation = {
      documentId: string;
      version: string;
      reference: string;
    };
    const reviewFrom = async (
      candidates: Awaited<ReturnType<typeof load>>,
      charge: string,
      confirmedVersion?: Confirmation,
      deliveryNumber = 'L1',
      deliveryRequired = false,
    ) => {
      const [bound] = commercialOriginals(
        'np-batch',
        [
          {
            kind: 'crm',
            id: 'target-position',
            version: '1',
            refs: ['target-position'],
            label: 'Synthetische Lieferposition',
            fields: {
              companyId,
              orderId,
              position: 2,
              article: 'A9',
              batch: charge,
              confirmedVersion,
              deliveryNumber,
              deliveryRequired,
            },
          },
        ],
        candidates,
      );
      if (bound)
        return reviewEvidence(
          { id: 'np-batch', version: 1 },
          JSON.stringify(bound.fields),
          true,
        );
    };
    const candidates = await load();
    const rowRef = `${exact.nativeId}#p3l2`;
    expect(candidates.map(({ id }) => id)).toEqual(
      complete.map(({ nativeId }) => nativeId),
    );
    const docxMatch = (
      await reviewFrom(candidates, 'C3', undefined, 'L10', true)
    )?.review;
    expect(docxMatch).toMatchObject({
      branch: 'match',
      references: [later.nativeId, `${later.nativeId}#p2l4`],
    });
    expect(JSON.parse(docxMatch!.result)).toMatchObject({
      location: 'Abschnitt 2, Zeile 4',
    });
    expect(candidates[0]).toMatchObject({
      mail: { accountId, messageId, attachmentId: exact.nativeId },
      refs: [
        messageId,
        exact.nativeId,
        `${exact.nativeId}#p2l3`,
        rowRef,
        `${exact.nativeId}#p3l3`,
      ],
      fields: {
        companyId,
        orderId,
        documents: [
          {
            id: 'Z4',
            version: 'v1',
            deliveryNumber: 'L1',
            reference: exact.nativeId,
            rows: [
              {
                position: 1,
                article: 'A9',
                batch: 'C3',
                location: 'Seite 2, Zeile 3',
                reference: `${exact.nativeId}#p2l3`,
              },
              {
                position: 2,
                article: 'A9',
                batch: 'C3',
                location: 'Seite 3, Zeile 2',
                reference: rowRef,
              },
              {
                position: 2,
                article: 'A90',
                batch: 'C3',
                location: 'Seite 3, Zeile 3',
                reference: `${exact.nativeId}#p3l3`,
              },
            ],
          },
        ],
      },
    });
    expect(JSON.stringify(candidates)).not.toContain('behauptete Rohdaten');
    expect(
      await reviewFrom(candidates, 'C3', undefined, 'L100', true),
    ).toBeUndefined();
    expect(
      (await reviewFrom(candidates, 'C3', undefined, 'L1', true))?.review,
    ).toMatchObject({
      branch: 'match',
      references: [exact.nativeId, rowRef],
    });
    expect((await reviewFrom(candidates, 'C30'))?.review).toMatchObject({
      branch: 'match',
      references: [similar.nativeId, `${similar.nativeId}#p4l1`],
    });
    expect((await reviewFrom(candidates, 'C'))?.review.branch).toBe(
      'clarification',
    );

    await q
      .insertInto('officeProfileAttachments')
      .values(revised.copy)
      .execute();
    await setAttachments([...complete, revised].map(({ file }) => file));
    const editions = await load();
    expect((await reviewFrom(editions, 'C3'))?.review.branch).toBe(
      'clarification',
    );
    expect(
      (
        await reviewFrom(editions, 'C3', {
          documentId: 'Z4',
          version: 'v2',
          reference: revised.nativeId,
        })
      )?.review.branch,
    ).toBe('match');
    for (const [documentId, version] of [
      ['Z4', 'v3'],
      ['Z-FREMD', 'v2'],
    ]) {
      const mismatch = await reviewFrom(editions, 'C3', {
        documentId,
        version,
        reference: 'crm:confirmed-edition',
      });
      expect(mismatch?.review.branch).toBe('clarification');
      expect(JSON.parse(mismatch!.review.result)).toMatchObject({
        missing: true,
        matches: [],
      });
    }
    await q
      .updateTable('officeProfileAttachments')
      .set({
        payload: JSON.stringify({ base64: 'Zg==', sha256: 'a'.repeat(64) }),
      })
      .where('id', '=', revised.copy.id)
      .execute();
    await expect(load()).rejects.toMatchObject({ status: 409 });
    await setAttachments([...complete, absent].map(({ file }) => file));
    await expect(load()).rejects.toMatchObject({ status: 409 });

    const partial = copyAttachment(
      'partial',
      'pdf',
      samplePdf(
        pdfRows(['Position Artikel Charge', '2 A9 C3', 'Seite 2 von 2']),
      ),
    );
    await q
      .insertInto('officeProfileAttachments')
      .values(partial.copy)
      .execute();
    await setAttachments([...complete, partial].map(({ file }) => file));
    await expect(load()).rejects.toMatchObject({ status: 409 });

    const secondArchive = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(accountId, 'Synthetische zweite Ablage'),
        accounts: [],
      },
    });
    const secondHistory = randomUUID();
    await q
      .insertInto('officeProfileHistory')
      .values({
        id: secondHistory,
        ownerId: actor.id,
        sourceId: profile.id,
        profileId: secondArchive.id,
        sourceOperation: operationId,
        target: assignmentId,
        mode: 'copy',
        createdAt: now,
        snapshot: null,
      })
      .execute();
    await q
      .insertInto('userPreferences')
      .values({
        id: randomUUID(),
        userId: actor.id,
        createdAt: now,
        updatedAt: now,
        key: profileRightsKey(secondArchive.id),
        value: JSON.stringify({
          'Rolle der Testperson': 'Leser',
          'Aktionen je Profil': 'Tabelle lesen, Anhänge',
        }),
      })
      .execute();
    const corruptDuplicate = {
      ...exact.copy,
      historyId: secondHistory,
      id: randomUUID(),
      payload: '{}',
    };
    await q
      .insertInto('officeProfileAttachments')
      .values(corruptDuplicate)
      .execute();
    await setAttachments(complete.map(({ file }) => file));
    await expect(load()).rejects.toMatchObject({ status: 409 });
    await q
      .deleteFrom('officeProfileAttachments')
      .where('id', '=', corruptDuplicate.id)
      .execute();
    await setAttachments(
      Array.from({ length: 25 }, (_, index) => ({
        ...absent.file,
        providerAttachmentId: `overflow-${index}`,
      })),
    );
    await expect(load()).rejects.toMatchObject({ status: 409 });
    await setAttachments(complete.map(({ file }) => file));

    const rejectChangedScan = async (
      change: () => Promise<unknown>,
      policyChanged = false,
    ) => {
      let entered!: () => void;
      let resume!: () => void;
      const reading = new Promise<void>((complete) => {
        entered = complete;
      });
      const hold = new Promise<void>((complete) => {
        resume = complete;
      });
      const inspect = orderDocument.readOrderDocumentText;
      const spy = vi
        .spyOn(orderDocument, 'readOrderDocumentText')
        .mockImplementationOnce(async (...args) => {
          entered();
          await hold;
          return inspect(...args);
        });
      try {
        const pending = load();
        await reading;
        try {
          await change();
        } finally {
          resume();
        }
        if (policyChanged) await expect(pending).resolves.toEqual([]);
        else await expect(pending).rejects.toMatchObject({ status: 409 });
      } finally {
        spy.mockRestore();
      }
    };
    await rejectChangedScan(() =>
      setAttachments(
        complete
          .filter((candidate) => candidate !== later)
          .map(({ file }) => file),
      ),
    );
    const shortened = await load();
    expect(shortened.map(({ id }) => id)).toEqual(
      complete
        .filter((candidate) => candidate !== later)
        .map(({ nativeId }) => nativeId),
    );
    await setAttachments(complete.map(({ file }) => file));
    const sourceGrant = {
      id: randomUUID(),
      userId: actor.id,
      createdAt: now,
      updatedAt: now,
      key: profileRightsKey(profile.id),
      value: JSON.stringify({
        'Rolle der Testperson': 'Leser',
        'Aktionen je Profil': 'Tabelle lesen, Anhänge',
      }),
    };
    await q.insertInto('userPreferences').values(sourceGrant).execute();
    await rejectChangedScan(
      () =>
        q
          .deleteFrom('userPreferences')
          .where('id', '=', sourceGrant.id)
          .execute(),
      true,
    );
    await rejectChangedScan(() =>
      q.deleteFrom('userPreferences').where('id', '=', grantId).execute(),
    );
    expect(await load()).toEqual([]);
    await setAttachments([absent.file]);
    expect(await load()).toEqual([]);
    expect(await readMailOriginals({ ...context, attachments: false })).toEqual(
      [],
    );
    expect(downloads).not.toHaveBeenCalled();
  } finally {
    await b.close();
  }
}, 40_000);

const completeFirstPage =
  'Pruefzeugnis: Z4\nBestellnummer: purchase-6137\nFassung: v1\nPosition Artikel Charge\n1 A9 C3';
it.each([
  ['document identity', 'Pruefzeugnis: Z5\nPosition Artikel Charge\n2 A9 C3'],
  [
    'order identity',
    'Bestellnummer: anderer-auftrag\nPosition Artikel Charge\n2 A9 C3',
  ],
  ['edition', 'Fassung: v2\nPosition Artikel Charge\n2 A9 C3'],
  ['broken continuation row', 'Position Artikel Charge\n2 A9'],
  ['missing declared page', 'Position Artikel Charge\n2 A9 C3\nSeite 2 von 3'],
  ['wrong page number', 'Position Artikel Charge\n2 A9 C3\nSeite 3 von 2'],
  ['wrong leading columns', 'Position Charge Artikel\n2 C3 A9'],
  ['empty continuation', ''],
  ['invalid position', 'Position Artikel Charge\n000 A9 C3'],
])('withholds the whole certificate on %s', (_case, second) => {
  expect(
    batchMailDocument([completeFirstPage, second], 'company', 'file', 'pdf'),
  ).toBeUndefined();
});

it('requires identity before the first row and retains the exact normalized section and line', () => {
  const header = 'Position Article Batch';
  expect(declaresMailCertificate(header)).toBe(true);
  expect(
    batchMailDocument([header + '\n2 A9 C3'], 'company', 'file', 'docx'),
  ).toBeUndefined();
  const parsed = batchMailDocument(
    [
      completeFirstPage,
      'Inspection certificate: Z4\n\nVersion: v1\n' +
        header +
        '\n002 A9 C3\nSection 2 of 2',
    ],
    'company',
    'file',
    'docx',
  );
  expect(parsed?.documents[0].rows[1]).toEqual({
    position: 2,
    article: 'A9',
    batch: 'C3',
    location: 'Abschnitt 2, Zeile 5',
    reference: 'file#p2l5',
  });
});

it.each([
  ['Lieferscheinnummer: L1', 'Delivery note number: L1', 'L1'],
  ['Lieferschein-Nr.: L10', 'Lieferschein Nr.: L10', 'L10'],
  ['Delivery note no.: L-0001', 'Lieferschein: L-0001', 'L-0001'],
  ['Delivery note # 00001', 'Delivery note #: 00001', '00001'],
])(
  'preserves the exact bilingual delivery identifier %s',
  (first, repeated, expected) => {
    const parsed = batchMailDocument(
      [
        first + '\n' + completeFirstPage,
        repeated + '\nPosition Article Batch\n2 A9 C3',
      ],
      'company',
      'file',
      'docx',
    );
    expect(parsed?.documents[0].deliveryNumber).toBe(expected);
    expect(parsed?.documents[0].rows[1].reference).toBe('file#p2l3');
  },
);

it.each([
  'Delivery note number: L10',
  'Delivery note number: l1',
  'Lieferscheinnummer: L1 / L10',
  'Lieferschein-Nr.:',
])('withholds a repeated conflicting delivery header %s', (second) => {
  expect(
    batchMailDocument(
      [
        'Lieferscheinnummer: L1\n' + completeFirstPage,
        second + '\nPosition Article Batch\n2 A9 C3',
      ],
      'company',
      'file',
      'pdf',
    ),
  ).toBeUndefined();
});

it('keeps certificate-only history compatible but does not bind it retroactively to a delivery', () => {
  const legacy = batchMailDocument(
    [completeFirstPage],
    'company',
    'file',
    'pdf',
  );
  expect(legacy?.documents[0]).toMatchObject({ id: 'Z4', version: 'v1' });
  expect(legacy?.documents[0]).not.toHaveProperty('deliveryNumber');
  expect(
    batchMailDocument(
      [
        completeFirstPage,
        'Delivery note number: L1\nPosition Article Batch\n2 A9 C3',
      ],
      'company',
      'file',
      'pdf',
    ),
  ).toBeUndefined();
});
