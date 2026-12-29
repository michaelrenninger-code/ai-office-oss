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
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { potentialChoices } from '../../server/providers/crm/office-originals.js';
import type { OriginalContext } from '../../server/providers/crm/office-original-contract.js';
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

it('takes the drawing from scoped mail and requires matching current verified company claims', async () => {
  const b = await setup('crm-sales-representative');
  try {
    const [accountId] = b.accounts;
    const { container } = b.app.application;
    const db = container.resolve(databaseManagerToken);
    const q = db.query();
    const actor = crmActor(container.resolve(authorizationToken), b.actor.user);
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
    const profile = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(accountId, 'Synthetisches DEMOMETAL-Potenzial'),
        companies: [companyId],
      },
    });
    const received = '2026-03-29T01:30:00.000Z';
    const first =
      'Dwg. # Z42\nBranche: Maschinenbau\nTeileklasse: Verbindungselemente\nBelegqualität: A\nInterne Rohnotiz: nur synthetisch\nVon: Synthetischer Altstand\nDrawing ID: ALT-17\nBranche: Hydraulik';
    const add = async (text: string) => {
      const messageId = await b.addMail('Synthetischer Firmenbeleg', 0);
      await q
        .updateTable('mailMessages')
        .set({ text })
        .where('id', '=', messageId)
        .execute();
      const assignmentId = digest(actor.id, accountId, messageId);
      const operationId = randomUUID();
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
          at: received,
          due: '',
          zone: '',
        })
        .execute();
      const sourceId = randomUUID();
      await q
        .insertInto('officeAcqSources')
        .values({
          id: sourceId,
          mandateId: mandate,
          source: 'Mail',
          locator: `mail:${accountId}:${messageId}`,
        })
        .execute();
      return { messageId, sourceId, assignmentId, operationId };
    };
    const main = await add(first);
    const conflict = await add('Zeichnungsnummer: Z42\nBranche: Hydraulik');
    const group = await add('Geltung: Konzern\n' + first);
    const context: OriginalContext = {
      db,
      actor,
      profileId: profile.id,
      check: 'demometal-potenzial',
      mailText: true,
      context: { entity: 'companies', id: companyId },
    };
    const select = (messageId: string) =>
      readMailOriginals({ ...context, mail: { accountId, messageId } });
    const original = (await select(main.messageId))[0]!;
    expect(original.fields).toEqual({
      companyId,
      companyEvidence: { companyId, drawingNumber: 'Z42', ref: main.messageId },
      claims: [],
    });
    const fact = (
      sourceId: string,
      label: string,
      kind: string,
      grade: string,
      scope: string,
    ) => ({
      id: randomUUID(),
      mandateId: mandate,
      companyId,
      contactId: '',
      sourceId,
      termId: randomUUID(),
      factKey: randomUUID(),
      kind,
      grade,
      scope,
      state: 'verified',
      label,
      detail: 'Rohnotiz intern',
      address: '',
      pattern: '',
      observedAt: received,
      createdAt: received,
      revision: 1,
    });
    const industry = fact(
      main.sourceId,
      'Maschinenbau',
      'customerIndustry',
      'B',
      'company',
    );
    const part = fact(
      main.sourceId,
      'Verbindungselemente',
      'part',
      'A',
      'company',
    );
    const opposite = fact(
      conflict.sourceId,
      'Hydraulik',
      'customerIndustry',
      'A',
      'company',
    );
    await q
      .insertInto('officeAcqFacts')
      .values([
        industry,
        part,
        opposite,
        fact(group.sourceId, 'Maschinenbau', 'customerIndustry', 'A', 'group'),
        fact(main.sourceId, 'Andere Teileklasse', 'part', 'C', 'company'),
      ])
      .execute();
    const supported = (await select(main.messageId))[0]!;
    expect(supported.version).not.toBe(original.version);
    expect(supported.fields.claims).toEqual(
      expect.arrayContaining([
        {
          companyId,
          ref: main.messageId,
          grade: 'B',
          scope: 'company',
          field: 'industry',
          value: 'Maschinenbau',
        },
        {
          companyId,
          ref: main.messageId,
          grade: 'A',
          scope: 'company',
          field: 'part-class',
          value: 'Verbindungselemente',
        },
      ]),
    );
    expect(supported.fields.claims).toHaveLength(2);
    expect(JSON.stringify(supported)).not.toContain('Rohnotiz');
    const binding = { id: 'demometal-potenzial', version: 1 } as const;
    expect(
      (await reviewEvidence(binding, JSON.stringify(supported.fields)))?.review
        .branch,
    ).toBe('potential-supported');
    const negative = await add(
      'Zeichnungsnummer: Z42\nBranche: Kein Maschinenbau\nTeileklasse: Keine Verbindungselemente',
    );
    const mixed = await add(
      'Zeichnungsnummer: Z42\nBranche: Maschinenbau oder Hydraulik\nTeileklasse: Verbindungselemente\nTeileklasse: Keine Verbindungselemente',
    );
    const uncertain = await add(
      'Branche: möglicherweise Maschinenbau\nTeileklasse: nicht bestätigt',
    );
    await q
      .insertInto('officeAcqFacts')
      .values([
        fact(
          negative.sourceId,
          'Kein Maschinenbau',
          'customerIndustry',
          'A',
          'company',
        ),
        fact(
          negative.sourceId,
          'Keine Verbindungselemente',
          'part',
          'A',
          'company',
        ),
        fact(
          mixed.sourceId,
          'Maschinenbau',
          'customerIndustry',
          'B',
          'company',
        ),
        fact(mixed.sourceId, 'Verbindungselemente', 'part', 'A', 'company'),
        fact(
          uncertain.sourceId,
          'möglicherweise Maschinenbau',
          'customerIndustry',
          'C',
          'company',
        ),
      ])
      .execute();
    const negativeProof = (await select(negative.messageId))[0];
    const mixedProof = (await select(mixed.messageId))[0];
    expect(negativeProof.fields).toMatchObject({
      claims: [],
      unresolvedPotential: ['industry', 'part-class'],
    });
    expect(mixedProof.fields).toMatchObject({
      claims: [],
      unresolvedPotential: ['industry', 'part-class'],
    });
    expect((await select(uncertain.messageId))[0].fields).toEqual({
      companyId,
      claims: [],
    });
    const [joined] = potentialChoices([supported], [mixedProof]);
    expect(
      (await reviewEvidence(binding, JSON.stringify(joined.fields)))?.review
        .branch,
    ).toBe('potential-open');
    expect(joined.refs).toContain(mixed.messageId);

    const tied = { ...industry, id: randomUUID(), sourceId: conflict.sourceId };
    await q.insertInto('officeAcqFacts').values(tied).execute();
    expect((await select(main.messageId))[0].fields).toMatchObject({
      unresolvedPotential: ['industry'],
    });
    await q.deleteFrom('officeAcqFacts').where('id', '=', tied.id).execute();
    const alternate = (await select(conflict.messageId))[0]!;
    expect(
      (
        await reviewEvidence(
          binding,
          JSON.stringify({
            ...supported.fields,
            claims: [supported, alternate].flatMap(
              ({ fields }) => fields.claims,
            ),
          }),
        )
      )?.review.branch,
    ).toBe('potential-open');
    expect(await select(group.messageId)).toEqual([]);

    const archive = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(accountId, 'Synthetische Teilebelegherkunft'),
        accounts: [],
      },
    });
    const attached = await add('Beleg aus eigener Ablage.');
    const bytes = samplePdf('Dwg. # Z42', [
      'Teileklasse: Andere Teileklasse',
      'Scope: Company',
    ]);
    const native = {
      providerAttachmentId: 'company-part',
      fileName: 'Teilebeleg.pdf',
      contentType: 'application/pdf',
      size: bytes.length,
      inline: false,
    };
    const attachmentId = `${attached.messageId}:${native.providerAttachmentId}`;
    await q
      .updateTable('mailMessages')
      .set({ attachments: JSON.stringify([native]) })
      .where('id', '=', attached.messageId)
      .execute();
    const historyId = randomUUID();
    const grantId = randomUUID();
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
        createdAt: received,
        snapshot: null,
      })
      .execute();
    await q
      .insertInto('userPreferences')
      .values({
        id: grantId,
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
    await q
      .insertInto('officeProfileAttachments')
      .values({
        id: randomUUID(),
        historyId,
        source: digest(accountId, attached.messageId, attachmentId),
        version: digest({
          ...native,
          id: attachmentId,
          messageId: attached.messageId,
        }),
        name: native.fileName,
        size: native.size,
        payload: JSON.stringify({
          base64: bytes.toString('base64'),
          sha256: createHash('sha256').update(bytes).digest('hex'),
        }),
      })
      .execute();
    const archiveSource = randomUUID();
    const archiveLocator = `mail:${accountId}:${attached.messageId}:attachment:${encodeURIComponent(attachmentId)}:${digest(bytes.toString('base64'))}`;
    await q
      .insertInto('officeAcqSources')
      .values({
        id: archiveSource,
        mandateId: mandate,
        source: 'Mail',
        locator: archiveLocator.slice(0, -1) + 'x',
      })
      .execute();
    await q
      .insertInto('officeAcqFacts')
      .values(fact(archiveSource, 'Andere Teileklasse', 'part', 'A', 'company'))
      .execute();
    const listAttachment = () =>
      readMailOriginals({
        ...context,
        mailText: false,
        attachments: true,
        mail: { accountId, messageId: attached.messageId },
      });
    expect((await listAttachment())[0]?.fields.claims).toEqual([]);
    await q
      .updateTable('officeAcqSources')
      .set({ locator: archiveLocator })
      .where('id', '=', archiveSource)
      .execute();
    const [archived] = await listAttachment();
    expect(archived).toMatchObject({
      id: attachmentId,
      mail: { accountId, messageId: attached.messageId, attachmentId },
      fields: {
        companyId,
        claims: [
          {
            field: 'part-class',
            value: 'Andere Teileklasse',
            grade: 'A',
            ref: attachmentId,
          },
        ],
      },
    });
    const [differentParts] = potentialChoices([supported], [archived]);
    expect(
      (await reviewEvidence(binding, JSON.stringify(differentParts.fields)))
        ?.review.branch,
    ).toBe('potential-open');
    await q.deleteFrom('userPreferences').where('id', '=', grantId).execute();
    expect(await listAttachment()).toEqual([]);
    await q
      .insertInto('officeAcqFacts')
      .values({ ...industry, id: randomUUID(), grade: 'C', revision: 2 })
      .execute();
    const revoked = (await select(main.messageId))[0]!;
    expect(
      (await reviewEvidence(binding, JSON.stringify(revoked.fields)))?.review
        .branch,
    ).toBe('potential-open');
    expect(revoked.fields.claims).toHaveLength(1);
    await q
      .deleteFrom('officeAcqMembers')
      .where('companyId', '=', companyId)
      .execute();
    expect(await readMailOriginals(context)).toEqual([]);
  } finally {
    await b.close();
  }
}, 40_000);
