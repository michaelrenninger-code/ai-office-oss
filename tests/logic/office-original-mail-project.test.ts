// @vitest-environment node
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import { databaseManagerToken } from '@nocobase/db';
import { createHash, randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type { Profile } from '../../client/c-contract.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { digest } from '../../server/providers/crm/c-profile.js';
import * as orderDocument from '../../server/providers/crm/office-b-order-document.js';
import { pdfReviewByteLimit } from '../../server/providers/crm/office-beleg-extract.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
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

it('takes drawing and revision only from the authorized message or its exact retained local attachment', async () => {
  const b = await setup('crm-sales-representative');
  try {
    const [accountId] = b.accounts;
    const { container } = b.app.application;
    const db = container.resolve(databaseManagerToken);
    const mail = container.resolve(mailServiceToken);
    const providerReads = [
      vi.spyOn(mail, 'getMessage'),
      vi.spyOn(mail, 'getAttachment'),
    ];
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
    const profile = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(accountId, 'Synthetische Projektanfragen'),
        companies: [companyId],
      },
    });
    const archive = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(accountId, 'Synthetische Fachablage'),
        accounts: [],
      },
    });
    const messageId = await b.addMail('Synthetische Zeichnungsanfrage', 0);
    const actor = crmActor(container.resolve(authorizationToken), b.actor.user);
    const current: OriginalContext = {
      db,
      actor,
      profileId: profile.id,
      check: 'demometal-project',
      mailText: true,
      mail: { accountId, messageId },
      attachments: true,
    };
    const body =
      'Bitte prüfen Sie die offene Menge.\nZeichnungsnummer: Z42\nZeichnungsindex: C';
    const now = '2026-03-29T01:30:00.000Z';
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
    const change = (text: string) =>
      q
        .updateTable('mailMessages')
        .set({ text })
        .where('id', '=', messageId)
        .execute();
    await change(body + '\n\n> Zeichnungsindex: D');
    expect(await readMailOriginals(current)).toMatchObject([
      {
        fields: {
          request: {
            companyId,
            ref: messageId,
            drawingNumber: 'Z42',
            revision: 'C',
          },
        },
      },
    ]);
    expect(
      (await readMailOriginals({ ...current, mailText: true }))[0]?.mail
        ?.excerpt,
    ).toBe(body);
    expect(
      (await readMailOriginals({ ...current, mailText: false }))[0]?.mail
        ?.excerpt,
    ).toBeUndefined();
    await change(body + '\n' + 'x'.repeat(2_050));
    const excerpt = (await readMailOriginals({ ...current, mailText: true }))[0]
      ?.mail?.excerpt;
    expect(excerpt?.length).toBe(2_000);
    expect(excerpt?.endsWith('\n[…]')).toBe(true);
    const withoutText = (
      await readMailOriginals({ ...current, mailText: false })
    )[0];
    expect(withoutText?.fields.request).toBeUndefined();
    expect(withoutText?.label).toBe(messageId);
    const oldDrawing = 'Drawing No.: ALT-17\nDrawing Rev.: B';
    for (const [text, drawingNumber, revision] of [
      ['Zeichnungs-Nr. = Z42-A/01\r\nÄnderungsstand: C.2', 'Z42-A/01', 'C.2'],
      ['Dwg. # Z42-A/01\nDwg. Rev. = 02_A', 'Z42-A/01', '02_A'],
      [
        'Drawing ID： Z42\nRevision: C\nZeichnungsnummer: Z42\nIndex: C',
        'Z42',
        'C',
      ],
      [
        'Zeichnung Nr.: Z42\nZeichnungs-Index: C\n--- Original-Nachricht ---\n' +
          oldDrawing,
        'Z42',
        'C',
      ],
      [
        'Drawing number: Z42\nDrawing revision: C\nOn Tue, Testperson\nwrote:\n' +
          oldDrawing,
        'Z42',
        'C',
      ],
    ]) {
      await change(text);
      const [candidate] = await readMailOriginals(current);
      expect(candidate.fields.request).toEqual({
        companyId,
        ref: messageId,
        drawingNumber,
        revision,
      });
      expect(candidate.mail?.excerpt).not.toContain('ALT-17');
    }
    for (const text of [
      'Anfrage siehe Vorgang\n> Zeichnungsnummer: Z42\n> Zeichnungsindex: C',
      body + '\nDrawing rev.: D',
      body + '\nDwg # ALT-17',
      body + '\nÄnderungsstand:',
      body.replace('C', 'C oder D'),
      body.replace('C', 'C/D'),
      'Drawing number: Z42\nVon: Testperson\nZeichnungsrevision: C',
      'Bitte prüfen.\nFrom: Testperson\n' + oldDrawing,
      'Bitte prüfen.\nBegin forwarded message:\n' + oldDrawing,
      'Bitte prüfen.\nAm 29. März, Testperson\nschrieb:\n' + oldDrawing,
    ]) {
      await change(text);
      expect((await readMailOriginals(current))[0]?.fields).toEqual({});
    }
    const html = (value: string | Buffer | null) =>
      q
        .updateTable('mailMessages')
        .set({ html: value })
        .where('id', '=', messageId)
        .execute();
    const documentHtml = (text: string) =>
      text
        .split('\n')
        .map((line) => `<p>${line}</p>`)
        .join('\n');
    await change(`${body}\n${oldDrawing}`);
    await html(
      `${documentHtml(body)}<div class=gmail_quote>${documentHtml(oldDrawing)}</div>`,
    );
    expect((await readMailOriginals(current))[0]).toMatchObject({
      fields: { request: { drawingNumber: 'Z42', revision: 'C' } },
    });
    expect((await readMailOriginals(current))[0]?.mail?.excerpt).not.toContain(
      'ALT-17',
    );
    await change(body);
    await html(documentHtml(body.replace('index: C', 'index: D')));
    expect((await readMailOriginals(current))[0]).toMatchObject({ fields: {} });
    expect(
      (await readMailOriginals(current))[0]?.mail?.excerpt,
    ).toBeUndefined();
    if (db.connection().dialect === 'sqlite') {
      await html(Buffer.from(documentHtml(body)));
      expect((await readMailOriginals(current))[0]).toMatchObject({
        fields: {},
      });
      expect(
        (await readMailOriginals(current))[0]?.mail?.excerpt,
      ).toBeUndefined();
    }
    await html(null);
    const subject = (subject: string) =>
      q
        .updateTable('mailMessages')
        .set({ subject })
        .where('id', '=', messageId)
        .execute();
    await change(body);
    await subject('AW: Re: WG: Synthetische Zeichnungsanfrage');
    expect((await readMailOriginals(current))[0]).toMatchObject({
      fields: {},
      mail: { accountId, messageId },
    });
    expect(
      (await readMailOriginals(current))[0]?.mail?.excerpt,
    ).toBeUndefined();
    await subject('Synthetische Zeichnungsanfrage');

    const bytes = samplePdf('Drawing No.: Z42', ['Drawing Rev.: C']);
    const native = {
      providerAttachmentId: 'original-42',
      fileName: 'Zeichnung C.pdf',
      contentType: 'application/pdf',
      size: bytes.length,
      inline: false,
    };
    const attachmentId = `${messageId}:${native.providerAttachmentId}`;
    await change('Bitte prüfen Sie die Zeichnung im Anhang.');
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
        createdAt: now,
        snapshot: null,
      })
      .execute();
    const preferenceId = randomUUID();
    await q
      .insertInto('userPreferences')
      .values({
        id: preferenceId,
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
    const fileId = '10000000-0000-4000-8000-000000000001';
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
    const found = await readMailOriginals(current);
    expect(found).toMatchObject([
      { id: messageId, fields: {} },
      {
        id: attachmentId,
        mail: { accountId, messageId, attachmentId },
        fields: {
          request: {
            companyId,
            ref: attachmentId,
            drawingNumber: 'Z42',
            revision: 'C',
          },
        },
      },
    ]);
    await change('Drawing No.: Z42\nDrawing Rev.: D');
    expect(await readMailOriginals(current)).toMatchObject([
      { id: messageId, fields: { request: { ref: messageId, revision: 'D' } } },
      {
        id: attachmentId,
        fields: { request: { ref: attachmentId, revision: 'C' } },
      },
    ]);
    expect(
      await readMailOriginals({ ...current, attachments: false }),
    ).toHaveLength(1);
    const changeAttachment = async (contentType: string, payload: Buffer) => {
      const metadata = { ...native, contentType, size: payload.length };
      await q
        .updateTable('mailMessages')
        .set({ attachments: JSON.stringify([metadata]) })
        .where('id', '=', messageId)
        .execute();
      await q
        .updateTable('officeProfileAttachments')
        .set({
          version: digest({ ...metadata, id: attachmentId, messageId }),
          size: payload.length,
          payload: JSON.stringify({
            base64: payload.toString('base64'),
            sha256: createHash('sha256').update(payload).digest('hex'),
          }),
        })
        .where('id', '=', fileId)
        .execute();
    };
    await changeAttachment('Application/PDF; name="Zeichnung C.pdf"', bytes);
    expect((await readMailOriginals(current))[1]).toMatchObject({
      id: attachmentId,
      fields: { request: { drawingNumber: 'Z42', revision: 'C' } },
    });
    const extract = vi.spyOn(orderDocument, 'readOrderDocumentText');
    try {
      for (const [mime, payload] of [
        ['application/octet-stream', bytes],
        [
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          bytes,
        ],
        ['application/pdf', Buffer.alloc(pdfReviewByteLimit + 1)],
      ] as const) {
        await changeAttachment(mime, payload);
        expect((await readMailOriginals(current))[1]).toMatchObject({
          id: attachmentId,
          fields: {},
        });
      }
      expect(extract).not.toHaveBeenCalled();
    } finally {
      extract.mockRestore();
    }
    await changeAttachment(native.contentType, bytes);
    expect((await readMailOriginals(current))[1]?.fields.request).toMatchObject(
      {
        revision: 'C',
      },
    );
    const setAttachments = (files: unknown[]) =>
      q
        .updateTable('mailMessages')
        .set({ attachments: JSON.stringify(files) })
        .where('id', '=', messageId)
        .execute();
    const candidatesForMessage = () =>
      readMailOriginals({
        ...current,
        mail: { accountId, messageId },
      });
    const parser = vi.spyOn(orderDocument, 'readOrderDocumentText');
    try {
      for (const duplicate of [
        native,
        { providerAttachmentId: native.providerAttachmentId },
        { providerAttachmentId: attachmentId, inline: true },
        { ...native, fileName: 'Zeichnung andere Fassung.pdf' },
      ]) {
        await setAttachments([native, duplicate]);
        expect(await candidatesForMessage()).toMatchObject([
          { id: messageId, fields: { request: { revision: 'D' } } },
        ]);
        expect(await candidatesForMessage()).toHaveLength(1);
      }
      expect(parser).not.toHaveBeenCalled();
    } finally {
      parser.mockRestore();
    }

    await setAttachments([native]);
    const parse = orderDocument.readOrderDocumentText;
    let entered!: () => void;
    let resume!: () => void;
    const reading = new Promise<void>((complete) => {
      entered = complete;
    });
    const hold = new Promise<void>((complete) => {
      resume = complete;
    });
    const isolatedParser = vi
      .spyOn(orderDocument, 'readOrderDocumentText')
      .mockImplementation(async (name, payload) => {
        entered();
        await hold;
        return parse(name, payload);
      });
    const stale = candidatesForMessage().catch((error: unknown) => error);
    try {
      expect(await Promise.race([reading, stale])).toBeUndefined();
      await setAttachments([
        native,
        { providerAttachmentId: native.providerAttachmentId },
      ]);
      expect(await candidatesForMessage()).toMatchObject([
        { id: messageId, fields: { request: { revision: 'D' } } },
      ]);
      expect(isolatedParser).toHaveBeenCalledTimes(1);
    } finally {
      resume();
      isolatedParser.mockRestore();
      expect(await stale).toMatchObject({ status: 409 });
    }
    await setAttachments([native]);
    expect((await candidatesForMessage())[1]?.fields.request).toMatchObject({
      revision: 'C',
    });
    if (db.connection().dialect === 'sqlite') {
      const exactPayload = JSON.stringify({
        base64: bytes.toString('base64'),
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
      const serializedLimit = Math.ceil(bytes.length / 3) * 4 + 1024;
      const sqliteWrapper =
        JSON.stringify(exactPayload).length - exactPayload.length;
      const updatePayload = (payload: string) =>
        q
          .updateTable('officeProfileAttachments')
          .set({ payload })
          .where('id', '=', fileId)
          .execute();
      // A valid JSON envelope still has the same decoded length at both sizes.
      // SQLite preserves the stored spaces, so this exercises the SQL boundary.
      await updatePayload(exactPayload.padEnd(serializedLimit - sqliteWrapper));
      expect((await candidatesForMessage())[1]?.fields.request).toMatchObject({
        revision: 'C',
      });
      await updatePayload(
        exactPayload.padEnd(serializedLimit - sqliteWrapper + 1),
      );
      const oversizeParser = vi.spyOn(orderDocument, 'readOrderDocumentText');
      try {
        expect((await candidatesForMessage())[1]).toMatchObject({
          id: attachmentId,
          fields: {},
        });
        expect(oversizeParser).not.toHaveBeenCalled();
      } finally {
        oversizeParser.mockRestore();
      }
      await updatePayload(exactPayload);
      await q
        .updateTable('officeProfileAttachments')
        .set({ size: Buffer.from(String(bytes.length)) })
        .where('id', '=', fileId)
        .execute();
      expect((await candidatesForMessage())[1]).toMatchObject({
        id: attachmentId,
        fields: {},
      });
      await q
        .updateTable('officeProfileAttachments')
        .set({ size: bytes.length })
        .where('id', '=', fileId)
        .execute();
    }
    const original = (await candidatesForMessage())[1]!;
    const mirror = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(accountId, 'Synthetische zweite Fachablage'),
        accounts: [],
      },
    });
    const mirrorHistory = randomUUID();
    const mirrorRights = randomUUID();
    const mirrorFile = '00000000-0000-4000-8000-000000000001';
    const primary = await q
      .selectFrom('officeProfileAttachments')
      .selectAll()
      .where('id', '=', fileId)
      .executeTakeFirstOrThrow();
    await q
      .insertInto('officeProfileHistory')
      .values({
        id: mirrorHistory,
        ownerId: actor.id,
        sourceId: profile.id,
        profileId: mirror.id,
        sourceOperation: operationId,
        target: assignmentId,
        mode: 'copy',
        createdAt: now,
        snapshot: null,
      })
      .execute();
    await q
      .insertInto('officeProfileAttachments')
      .values({
        ...primary,
        id: mirrorFile,
        historyId: mirrorHistory,
      })
      .execute();
    await q
      .insertInto('userPreferences')
      .values({
        id: mirrorRights,
        userId: actor.id,
        createdAt: now,
        updatedAt: now,
        key: profileRightsKey(mirror.id),
        value: JSON.stringify({
          'Rolle der Testperson': 'Leser',
          'Aktionen je Profil': 'Tabelle lesen, Anhänge',
        }),
      })
      .execute();
    const agreed = (await candidatesForMessage())[1]!;
    expect(agreed.mail).toEqual(original.mail);
    expect(agreed.fields).toEqual(original.fields);
    expect(agreed.version).not.toBe(original.version);
    expect((await candidatesForMessage())[1]).toEqual(agreed);
    const competing = samplePdf('Drawing No.: Z42', ['Drawing Rev.: E']);
    expect(competing.length).toBe(bytes.length);
    await q
      .updateTable('officeProfileAttachments')
      .set({
        payload: JSON.stringify({
          base64: competing.toString('base64'),
          sha256: createHash('sha256').update(competing).digest('hex'),
        }),
      })
      .where('id', '=', mirrorFile)
      .execute();
    const conflictingParser = vi.spyOn(orderDocument, 'readOrderDocumentText');
    try {
      expect((await candidatesForMessage())[1]).toMatchObject({
        id: attachmentId,
        fields: {},
      });
      expect(conflictingParser).not.toHaveBeenCalled();
    } finally {
      conflictingParser.mockRestore();
    }
    await q
      .deleteFrom('userPreferences')
      .where('id', '=', mirrorRights)
      .execute();
    expect((await candidatesForMessage())[1]).toEqual(original);
    const binding = await q
      .selectFrom('officeProfileBindings')
      .select('revision')
      .where('id', '=', profile.id)
      .executeTakeFirstOrThrow();
    const profileRevision = Number(binding.revision);
    expect(Number.isSafeInteger(profileRevision)).toBe(true);
    const lateProof: Array<() => Promise<boolean>> = [];
    let workspaceChecks = 0;
    const lateScope = {
      ...current.actor.scope,
      can: async (
        capability: Parameters<typeof current.actor.scope.can>[0],
      ) => {
        const allowed = await current.actor.scope.can(capability);
        if (capability === MAIL_ACCESS.workspace && ++workspaceChecks === 3)
          await q
            .updateTable('officeProfileBindings')
            .set({ revision: profileRevision + 1 })
            .where('id', '=', profile.id)
            .execute();
        return allowed;
      },
    };
    const lateContext = {
      ...current,
      actor: { ...current.actor, scope: lateScope },
    };
    const beforeProfileSwitch = await readMailOriginals(lateContext, (verify) =>
      lateProof.push(verify),
    );
    expect(beforeProfileSwitch).toMatchObject([
      { id: messageId },
      { id: attachmentId },
    ]);
    expect(lateProof).toHaveLength(1);
    await expect(lateProof[0]()).resolves.toBe(false);
    expect(workspaceChecks).toBe(3);
    const reopenedProof: Array<() => Promise<boolean>> = [];
    const reopened = await readMailOriginals(current, (verify) =>
      reopenedProof.push(verify),
    );
    expect(reopened[1].fields).toEqual(beforeProfileSwitch[1].fields);
    expect(reopened[1].mail).toEqual(beforeProfileSwitch[1].mail);
    expect(reopened[1].version).not.toBe(beforeProfileSwitch[1].version);
    await expect(reopenedProof[0]()).resolves.toBe(true);
    await expect(lateProof[0]()).resolves.toBe(false);
    const deferred: Array<() => Promise<boolean>> = [];
    const extractOnce = vi.spyOn(orderDocument, 'readOrderDocumentText');
    try {
      expect(
        await readMailOriginals(current, (verify) => deferred.push(verify)),
      ).toMatchObject([{ id: messageId }, { id: attachmentId }]);
      expect(deferred).toHaveLength(1);
      await q
        .selectFrom('crmCompanies')
        .select('id')
        .where('id', '=', companyId)
        .executeTakeFirstOrThrow();
      await expect(deferred[0]()).resolves.toBe(true);
      await q
        .updateTable('officeProfileAttachments')
        .set({ name: 'Andere Zeichnung.pdf' })
        .where('id', '=', fileId)
        .execute();
      await expect(deferred[0]()).resolves.toBe(false);
      await q
        .updateTable('officeProfileAttachments')
        .set({ name: native.fileName })
        .where('id', '=', fileId)
        .execute();
      await q
        .deleteFrom('userPreferences')
        .where('id', '=', preferenceId)
        .execute();
      await expect(deferred[0]()).resolves.toBe(false);
      expect(extractOnce).toHaveBeenCalledTimes(1);
    } finally {
      extractOnce.mockRestore();
    }

    expect(
      (await readMailOriginals(current))[1]?.fields.request,
    ).toBeUndefined();
    await q
      .deleteFrom('officeAcqMembers')
      .where('companyId', '=', companyId)
      .execute();
    expect(await readMailOriginals(current)).toEqual([]);
    for (const call of providerReads) expect(call).not.toHaveBeenCalled();
  } finally {
    await b.close();
  }
}, 40_000);
