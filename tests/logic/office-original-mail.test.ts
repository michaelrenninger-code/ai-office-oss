// @vitest-environment node
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { databaseManagerToken } from '@nocobase/db';
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type { Profile } from '../../client/c-contract.js';
import { digest } from '../../server/providers/crm/c-profile.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import type { OriginalContext } from '../../server/providers/crm/office-original-contract.js';
import { readMailOriginals } from '../../server/providers/crm/office-original-mail.js';
import { setup } from '../playwright/c-access-backend.mts';
import { profileDraft } from './helpers/coding06-mail-context.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');

it('selects only exact assigned local inbox originals and invalidates their version when the content changes', async () => {
  const b = await setup('crm-sales-representative');
  try {
    const [accountId, otherAccount] = b.accounts;
    const subject = 'Synthetische Zeichnungsanfrage';
    const messageId = await b.addMail(subject, 0);
    const lookalike = await b.addMail(subject, 0);
    const otherMessage = await b.addMail(subject, 1);
    const { container } = b.app.application;
    const authz = container.resolve(authorizationToken);
    const db = container.resolve(databaseManagerToken);
    const mail = container.resolve(mailServiceToken);
    const q = db.query();
    const p = await b.call<Profile>('save', {
      profile: profileDraft(accountId, 'Synthetische Zeichnungen'),
    });
    const sibling = await b.call<Profile>('save', {
      profile: profileDraft(accountId, 'Synthetisches anderes Profil'),
    });
    const row = (await b.list()).rows.find((item) => item.id === messageId)!;
    await b.call(
      'confirm',
      await b.call<object>('preview', {
        selection: {
          id: row.id,
          revision: row.revision,
          profileId: p.id,
          profileRevision: p.revision,
        },
      }),
    );
    const providerCalls = [
      vi.spyOn(mail, 'getMessage'),
      vi.spyOn(mail, 'getAttachment'),
    ];
    const nativeAttachment = {
      providerAttachmentId: 'original-1',
      fileName: 'Zeichnung C.pdf',
      contentType: 'application/pdf',
      size: 834,
      inline: false,
    };
    const updateMessage = (values: Record<string, unknown>) =>
      q
        .updateTable('mailMessages')
        .set(values)
        .where('id', '=', messageId)
        .execute();
    await updateMessage({
      contentStatus: 'complete',
      attachments: JSON.stringify([
        nativeAttachment,
        { ...nativeAttachment, providerAttachmentId: 'inline', inline: true },
        { ...nativeAttachment, providerAttachmentId: 'duplicate' },
        { ...nativeAttachment, providerAttachmentId: 'duplicate' },
      ]),
    });
    const context: OriginalContext = {
      db,
      actor: crmActor(authz, b.actor.user),
      profileId: p.id,
      check: 'demometal-project',
      mailText: true,
      mail: { accountId, messageId },
      attachments: true,
    };
    const old = await readMailOriginals(context);
    const attachmentId = `${messageId}:original-1`;
    expect(old).toMatchObject([
      {
        kind: 'mail',
        id: messageId,
        label: subject,
        refs: [messageId],
        mail: { accountId, messageId },
        fields: {},
      },
      {
        kind: 'mail',
        id: attachmentId,
        label: nativeAttachment.fileName,
        refs: [messageId, attachmentId],
        mail: { accountId, messageId, attachmentId },
        fields: {},
      },
    ]);
    expect(await readMailOriginals({ ...context, mail: undefined })).toEqual(
      old,
    );
    expect(await readMailOriginals({ ...context, attachments: false })).toEqual(
      [old[0]],
    );
    expect(
      await readMailOriginals({ ...context, profileId: sibling.id }),
    ).toEqual([]);
    expect(
      await readMailOriginals({
        ...context,
        mail: { accountId, messageId: lookalike },
      }),
    ).toEqual([]);
    expect(
      await readMailOriginals({
        ...context,
        mail: { accountId: otherAccount, messageId: otherMessage },
      }),
    ).toEqual([]);

    await updateMessage({ text: 'Neue Originalfassung' });
    const current = await readMailOriginals(context);
    expect(current.map(({ id }) => id)).toEqual(old.map(({ id }) => id));
    expect(current.map(({ version }) => version)).not.toEqual(
      old.map(({ version }) => version),
    );
    await updateMessage({ contentStatus: 'deferred' });
    expect(await readMailOriginals(context)).toEqual([]);
    await updateMessage({ contentStatus: 'complete' });
    await q
      .insertInto('mailFolders')
      .values({
        id: randomUUID(),
        accountId,
        providerFolderId: 'TRASH',
        type: 'trash',
        name: 'Trash',
        kind: 'folder',
      })
      .execute();
    await q
      .insertInto('mailMessageFolders')
      .values({ accountId, messageId, providerFolderId: 'TRASH' })
      .execute();
    expect(await readMailOriginals(context)).toEqual([]);
    await q
      .deleteFrom('mailMessageFolders')
      .where('providerFolderId', '=', 'TRASH')
      .execute();
    expect(await readMailOriginals(context)).toHaveLength(2);
    const received = '2026-03-29T01:30:00.000Z';
    const extra = [];
    for (let index = 0; index < 320; index++) {
      const id = await b.addMail(
        `Synthetische Seitenprüfung ${index}`,
        0,
        received,
      );
      extra.push({
        id: digest(context.actor.id, accountId, id),
        messageId: id,
        accountId,
        ownerId: context.actor.id,
        profileId: p.id,
        revision: 1,
        selection: '{}',
        operationId: randomUUID(),
        at: received,
        due: '',
        zone: '',
      });
    }
    await q
      .insertInto('officeMessageTargets')
      .values(extra.slice(0, -1))
      .execute();
    const full = await readMailOriginals({ ...context, mail: undefined });
    expect(new Set(full.map(({ id }) => id))).toEqual(
      new Set([
        messageId,
        attachmentId,
        ...extra.slice(0, -1).map((row) => row.messageId),
      ]),
    );
    expect(full).toHaveLength(321);
    expect(
      full
        .filter(({ id }) => id !== messageId && id !== attachmentId)
        .map(({ id }) => id),
    ).toEqual(
      extra
        .slice(0, -1)
        .map((row) => row.messageId)
        .sort(),
    );
    await q
      .insertInto('officeMessageTargets')
      .values(extra[extra.length - 1])
      .execute();
    await expect(
      readMailOriginals({ ...context, mail: undefined }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await readMailOriginals(context)).toHaveLength(2);
    await q
      .deleteFrom('officeMessageTargets')
      .where(
        'id',
        'in',
        extra.map(({ id }) => id),
      )
      .execute();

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
    expect((await b.effects()).targets).toHaveLength(1);
    for (const call of providerCalls) expect(call).not.toHaveBeenCalled();
  } finally {
    await b.close();
  }
}, 40_000);
