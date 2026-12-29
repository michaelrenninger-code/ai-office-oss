// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type {
  ArchiveAttachment,
  ArchiveDownload,
  AssignedMail,
  AssignedMailSource,
  Decision,
  MailDetail,
  MailRow,
  Profile,
  Receipt,
} from '../../client/c-contract.js';
import { deskPath, mandate, setup } from '../playwright/c-access-backend.mts';
import {
  editorSession,
  mutate,
} from '../playwright/office-editor-lifecycle-api.js';
import {
  seedAssignedAttachments,
  syntheticAttachment,
  syntheticAttachmentContent,
} from './helpers/coding06-assigned-attachments.js';
import {
  mailContextData as data,
  profileDraft,
} from './helpers/coding06-mail-context.js';

register();

type Backend = Awaited<ReturnType<typeof setup>>;
type MailWithFiles = AssignedMail & {
  attachments?: ArchiveAttachment[];
  omittedAttachments?: number;
};
const primaryBytes = Buffer.from('Synthetische Nutzdaten A');
const secondaryBytes = Buffer.from('Synthetische Nutzdaten B · zweite Datei');
const primaryFile = syntheticAttachment('fixture-a', primaryBytes);
const secondaryFile = syntheticAttachment('fixture-b', secondaryBytes);

async function isolated(
  run: (
    backend: Backend,
    getAttachment: ReturnType<typeof mockAttachment>,
  ) => Promise<void>,
) {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(Error('Offline fixture'));
  let backend: Backend | undefined;
  try {
    backend = await setup();
    const service = backend.app.application.container.resolve(mailServiceToken);
    const guards = (
      [
        'getManagedAttachment',
        'startSync',
        'sendMessage',
        'moveMessage',
        'deleteMessage',
      ] as const
    ).map((method) =>
      vi
        .spyOn(service, method)
        .mockRejectedValue(Error('Unexpected mail operation: ' + method)),
    );
    await run(backend, mockAttachment(backend));
    expect(offline).not.toHaveBeenCalled();
    for (const guard of guards) expect(guard).not.toHaveBeenCalled();
  } finally {
    try {
      await backend?.close();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  }
}

function mockAttachment(backend: Backend) {
  const service = backend.app.application.container.resolve(mailServiceToken);
  return vi
    .spyOn(service, 'getAttachment')
    .mockRejectedValue(Error('Unexpected attachment read'));
}

async function createProfile(backend: Backend, account: string, name: string) {
  return backend.call<Profile>('save', {
    profile: profileDraft(account, name),
  });
}

async function assignMail(backend: Backend, profile: Profile, id: string) {
  const detail = await backend.call<MailDetail>('detail', { id });
  const decision = await backend.call<Decision>('preview', {
    selection: {
      id,
      revision: detail.revision,
      profileId: profile.id,
      profileRevision: profile.revision,
    },
  });
  await backend.call<Receipt>('confirm', decision);
  const history = await backend.history(profile);
  const row = history.find((entry) => entry.id === id);
  if (!row) throw Error('Missing assigned message');
  return {
    id,
    account: row.account,
    revision: row.revision,
    profileId: profile.id,
  };
}

function attachment(
  backend: Backend,
  source: AssignedMailSource,
  attachmentId: string,
) {
  return mutate(backend.actor, deskPath, {
    action: 'assignedAttachment',
    source,
    attachmentId,
  });
}

async function blocked(request: Promise<Response>) {
  const response = await request;
  const payload = await response.text();
  expect([403, 409]).toContain(response.status);
  expect(payload).not.toContain(primaryFile.fileName);
  expect(payload).not.toContain(primaryBytes.toString('base64'));
  expect(payload).not.toContain(secondaryBytes.toString('base64'));
}

async function document(backend: Backend, source: AssignedMailSource) {
  const mail = await backend.call<MailWithFiles>('assignedMail', { source });
  const item = mail.attachments?.[0];
  if (!item) throw Error('Missing authorized attachment metadata');
  return item;
}

it('lists two equal names with independent bindings, omits unsafe files, and downloads only the exact authorized bytes', async () => {
  await isolated(async (backend, getAttachment) => {
    const [account, otherAccount] = backend.accounts;
    const profile = await createProfile(
      backend,
      account,
      'Synthetische Anlage Nord',
    );
    const sameAccountForeignProfile = await createProfile(
      backend,
      account,
      'Synthetische Anlage Süd',
    );
    const otherProfile = await createProfile(
      backend,
      otherAccount,
      'Synthetische Anlage West',
    );
    const id = await backend.addMail('Synthetische Nachricht mit Anlagen', 0);
    const otherId = await backend.addMail('Andere synthetische Nachricht', 1);
    await seedAssignedAttachments(backend, id, [
      primaryFile,
      secondaryFile,
      syntheticAttachment('inline', primaryBytes, {
        inline: true,
        fileName: 'inline.png',
      }),
      syntheticAttachment('oversized', primaryBytes, {
        size: 1024 * 1024 + 1,
        fileName: 'oversized.pdf',
      }),
      syntheticAttachment('duplicate', primaryBytes, {
        fileName: 'duplicate-a.pdf',
      }),
      syntheticAttachment('duplicate', secondaryBytes, {
        fileName: 'duplicate-b.pdf',
      }),
    ]);
    await seedAssignedAttachments(backend, otherId, [primaryFile]);
    const source = await assignMail(backend, profile, id);
    const otherSource = await assignMail(backend, otherProfile, otherId);
    const effectsBefore = await backend.effects();
    const query = backend.app.database.query();
    const messages = () =>
      query.selectFrom('mailMessages').selectAll().orderBy('id').execute();
    const nativeBefore = await messages();

    const original = await backend.call<MailWithFiles>('assignedMail', {
      source,
    });
    expect(original.attachments).toHaveLength(2);
    expect(original.omittedAttachments).toBe(3);
    for (const file of original.attachments ?? []) {
      expect(file).toEqual({
        id: expect.any(String),
        name: primaryFile.fileName,
        size: expect.any(Number),
      });
      expect(file.id).not.toContain(id);
      expect(file.id).not.toContain(primaryFile.providerAttachmentId);
    }
    const [first, second] = original.attachments ?? [];
    expect(first.id).not.toBe(second.id);
    expect([first.size, second.size].sort()).toEqual([
      primaryFile.size,
      secondaryFile.size,
    ]);
    const otherFile = await document(backend, otherSource);
    expect(otherFile.id).not.toBe(first.id);
    expect(getAttachment).not.toHaveBeenCalled();

    for (const [invalidSource, invalidId] of [
      [source, otherFile.id],
      [otherSource, first.id],
      [{ ...source, id: otherId }, first.id],
      [{ ...source, account: otherAccount }, first.id],
      [{ ...source, revision: 'stale-revision' }, first.id],
      [{ ...source, profileId: sameAccountForeignProfile.id }, first.id],
    ] as const)
      await blocked(attachment(backend, invalidSource, invalidId));
    expect(
      (
        await attachment(
          backend,
          source,
          `${id}:${primaryFile.providerAttachmentId}`,
        )
      ).status,
    ).toBe(400);
    expect(getAttachment).not.toHaveBeenCalled();

    const nativeFiles = new Map([
      [
        `${id}:${primaryFile.providerAttachmentId}`,
        syntheticAttachmentContent(primaryFile, primaryBytes),
      ],
      [
        `${id}:${secondaryFile.providerAttachmentId}`,
        syntheticAttachmentContent(secondaryFile, secondaryBytes),
      ],
    ]);
    getAttachment.mockImplementation(
      async (context, accountId, messageId, nativeId) => {
        expect([context.actorId, accountId, messageId]).toEqual([
          backend.actor.user.id,
          account,
          id,
        ]);
        const content = nativeFiles.get(nativeId);
        if (!content) throw Error('Unexpected attachment identity');
        return content;
      },
    );
    const downloads = await Promise.all(
      [first, second].map(({ id }) =>
        data<ArchiveDownload>(attachment(backend, source, id)),
      ),
    );
    expect(downloads).toEqual(
      [first, second].map(({ size }) => ({
        name: primaryFile.fileName,
        base64: (size === primaryFile.size
          ? primaryBytes
          : secondaryBytes
        ).toString('base64'),
      })),
    );
    expect(getAttachment).toHaveBeenCalledTimes(2);
    expect(await backend.effects()).toEqual(effectsBefore);
    expect(await messages()).toEqual(nativeBefore);
  });
}, 60000);

it('rejects mismatched provider names and lengths without publishing bytes or changing the message', async () => {
  await isolated(async (backend, getAttachment) => {
    const profile = await createProfile(
      backend,
      backend.accounts[0],
      'Synthetische Größenprüfung',
    );
    const id = await backend.addMail('Synthetische Anlagenprüfung', 0);
    await seedAssignedAttachments(backend, id, [primaryFile]);
    const source = await assignMail(backend, profile, id);
    const item = await document(backend, source);
    const effects = await backend.effects();
    const messages = () =>
      backend.app.database
        .query()
        .selectFrom('mailMessages')
        .selectAll()
        .execute();
    const originals = await messages();
    getAttachment.mockResolvedValueOnce(
      syntheticAttachmentContent(primaryFile, primaryBytes, {
        fileName: 'abgewandelter-name.txt',
      }),
    );
    await blocked(attachment(backend, source, item.id));
    getAttachment.mockResolvedValueOnce(
      syntheticAttachmentContent(primaryFile, primaryBytes, {
        size: primaryBytes.byteLength + 1,
      }),
    );
    await blocked(attachment(backend, source, item.id));
    getAttachment.mockResolvedValueOnce(
      syntheticAttachmentContent(primaryFile, primaryBytes.subarray(0, -1), {
        size: undefined,
      }),
    );
    await blocked(attachment(backend, source, item.id));
    getAttachment.mockResolvedValueOnce(
      syntheticAttachmentContent(primaryFile, new Uint8Array(1024 * 1024 + 1), {
        size: undefined,
      }),
    );
    await blocked(attachment(backend, source, item.id));
    const pull = vi.fn();
    const cancel = vi.fn();
    getAttachment.mockResolvedValueOnce({
      ...syntheticAttachmentContent(primaryFile, primaryBytes),
      size: primaryBytes.byteLength - 1,
      stream: new ReadableStream<Uint8Array>(
        { pull, cancel },
        { highWaterMark: 0 },
      ),
    });
    await blocked(attachment(backend, source, item.id));
    expect(pull).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    for (const mismatch of [
      { fileName: primaryFile.fileName + '.' },
      { contentType: 'application/pdf' },
    ]) {
      getAttachment.mockResolvedValueOnce(
        syntheticAttachmentContent(primaryFile, primaryBytes, mismatch),
      );
      await blocked(attachment(backend, source, item.id));
    }
    const cancellation = Promise.withResolvers<void>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    getAttachment.mockResolvedValueOnce({
      ...syntheticAttachmentContent(primaryFile, primaryBytes),
      size: primaryBytes.byteLength + 1,
      stream: new ReadableStream<Uint8Array>(
        {
          cancel: () => cancellation.promise,
        },
        { highWaterMark: 0 },
      ),
    });
    try {
      await blocked(
        Promise.race([
          attachment(backend, source, item.id),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(Error('Cancellation kept the response open')),
              1000,
            );
          }),
        ]),
      );
    } finally {
      clearTimeout(timer);
      cancellation.resolve();
    }
    expect(getAttachment).toHaveBeenCalledTimes(8);
    expect(await backend.effects()).toEqual(effects);
    expect(await messages()).toEqual(originals);
  });
}, 60000);

it('separates the owner, delegated processor and inactive mailbox', async () => {
  await isolated(async (backend, getAttachment) => {
    const [account] = backend.accounts;
    const ownerProfile = await createProfile(
      backend,
      account,
      'Persönliche Anlage',
    );
    const id = await backend.addMail(
      'Synthetische Originalanlage der Eigentümerin',
      0,
    );
    await seedAssignedAttachments(backend, id, [primaryFile]);
    const source = await assignMail(backend, ownerProfile, id);
    const file = await document(backend, source);
    const request = {
      action: 'assignedAttachment',
      source,
      attachmentId: file.id,
    };
    const admin = await editorSession(backend.app);
    const credentials = {
      email: 'synthetic-attachment-delegate@example.test',
      password: randomUUID(),
    };
    await data(
      mutate(admin, '/users', {
        ...credentials,
        name: 'Synthetische Delegation',
        roleScopes: {
          app: ['crm-sales-manager', 'office-acq-import-' + mandate],
        },
      }),
      201,
    );
    const delegate = await editorSession(backend.app, credentials);
    const call = <T>(action: string, values: object = {}) =>
      data<T>(mutate(delegate, deskPath, { action, ...values }));
    await blocked(mutate(delegate, deskPath, request));

    const { permissionSets } =
      backend.app.application.container.resolve(authorizationToken);
    const permissionSet = 'synthetic-assigned-attachment-team';
    await permissionSets.create({
      key: permissionSet,
      title: 'Synthetische gemeinsame Mailbearbeitung',
      grants: [
        {
          resource: MAIL_ACCESS.teamView.resource,
          actions: [MAIL_ACCESS.teamView, MAIL_ACCESS.teamProcess].map(
            ({ action }) => ({ action }),
          ),
        },
      ],
    });
    await permissionSets.assign({
      permissionSet,
      subject: { type: 'user', id: delegate.user.id },
    });
    await backend.call('responsibility', {
      account,
      delegate: delegate.user.id,
    });
    await blocked(mutate(delegate, deskPath, request));

    const teamProfile = await call<Profile>('save', {
      profile: profileDraft(account, 'Delegiertes synthetisches Profil'),
    });
    const teamId = await backend.addMail(
      'Synthetische Mail zur gemeinsamen Bearbeitung',
      0,
    );
    await seedAssignedAttachments(backend, teamId, [secondaryFile]);
    const detail = await call<MailDetail>('detail', { id: teamId });
    const preview = await call<Decision>('preview', {
      selection: {
        id: teamId,
        revision: detail.revision,
        profileId: teamProfile.id,
        profileRevision: teamProfile.revision,
      },
    });
    await call<Receipt>('confirm', preview);
    const [teamRow] = await call<MailRow[]>('history', {
      profileId: teamProfile.id,
    });
    expect(teamRow.id).toBe(teamId);
    const teamSource = {
      id: teamRow.id,
      account,
      revision: teamRow.revision,
      profileId: teamProfile.id,
    };
    const teamOriginal = await call<MailWithFiles>('assignedMail', {
      source: teamSource,
    });
    expect(teamOriginal.body).toBe('Nur synthetischer Nachrichteninhalt');
    expect(teamOriginal.attachments ?? []).toEqual([]);
    expect(JSON.stringify(teamOriginal)).not.toContain(secondaryFile.fileName);
    await blocked(
      mutate(delegate, deskPath, { ...request, source: teamSource }),
    );

    const query = backend.app.database.query();
    const inactive = await query
      .updateTable('mailAccounts')
      .set({ status: 'disconnected' })
      .where('id', '=', account)
      .execute();
    expect(inactive.updatedCount).toBe(1);
    await blocked(attachment(backend, source, file.id));
    expect(getAttachment).not.toHaveBeenCalled();
  });
}, 60000);

async function openWhile(
  backend: Backend,
  getAttachment: ReturnType<typeof mockAttachment>,
  source: AssignedMailSource,
  file: ArchiveAttachment,
  change: () => Promise<void>,
) {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  getAttachment.mockImplementationOnce(
    async (context, account, id, nativeId) => {
      expect([context.actorId, account, id, nativeId]).toEqual([
        backend.actor.user.id,
        source.account,
        source.id,
        `${source.id}:${primaryFile.providerAttachmentId}`,
      ]);
      return {
        fileName: primaryFile.fileName,
        contentType: primaryFile.contentType,
        size: primaryFile.size,
        stream: new ReadableStream(
          {
            async pull(controller) {
              started.resolve();
              await release.promise;
              controller.enqueue(primaryBytes);
              controller.close();
            },
          },
          { highWaterMark: 0 },
        ),
      };
    },
  );
  const response = attachment(backend, source, file.id);
  try {
    await Promise.race([
      started.promise,
      response.then((result) => {
        throw Error(
          `The download ended before its stream started with HTTP ${result.status}`,
        );
      }),
    ]);
    await change();
  } finally {
    release.resolve();
    // Let the server release the stream before the test fixture closes.
    await response.catch(() => undefined);
  }
  await blocked(response);
  expect(getAttachment).toHaveBeenCalledTimes(1);
}

it.each(['mandate grant', 'profile revision', 'native attachment metadata'])(
  'revalidates the %s after the provider stream has started',
  async (change) => {
    await isolated(async (backend, getAttachment) => {
      const profile = await createProfile(
        backend,
        backend.accounts[0],
        'Synthetischer Anhang unter Änderung',
      );
      const id = await backend.addMail('Synthetische Anlagenquelle', 0);
      await seedAssignedAttachments(backend, id, [primaryFile]);
      const source = await assignMail(backend, profile, id);
      const file = await document(backend, source);
      let effects = await backend.effects();
      await openWhile(backend, getAttachment, source, file, async () => {
        if (change === 'mandate grant') {
          const removed = await backend.app.database
            .query()
            .deleteFrom('authorizationPermissionSetAssignments')
            .where('permissionSetKey', '=', 'office-acq-import-' + mandate)
            .where('subjectId', '=', backend.actor.user.id)
            .execute();
          expect(removed.deletedCount).toBe(1);
        } else if (change === 'profile revision') {
          const renamed = await backend.call<Profile>('save', {
            profile: {
              ...profile,
              name: 'Synthetische Anlagenquelle umbenannt',
            },
          });
          expect(renamed.revision).toBe(profile.revision + 1);
          effects = await backend.effects();
        } else {
          await seedAssignedAttachments(backend, id, [
            { ...primaryFile, fileName: 'Geänderte Anlagenquelle.txt' },
          ]);
        }
      });
      await blocked(attachment(backend, source, file.id));
      expect(getAttachment).toHaveBeenCalledTimes(1);
      expect(await backend.effects()).toEqual(effects);
    });
  },
  60000,
);

it('rejects the old profile source when the message moves during a download, then exposes a newly bound attachment', async () => {
  await isolated(async (backend, getAttachment) => {
    const [account] = backend.accounts;
    const from = await createProfile(
      backend,
      account,
      'Synthetisches Ursprungsprofil',
    );
    const to = await createProfile(
      backend,
      account,
      'Synthetisches Zielprofil',
    );
    const id = await backend.addMail(
      'Synthetische Nachricht zum Verschieben',
      0,
    );
    await seedAssignedAttachments(backend, id, [primaryFile]);
    const source = await assignMail(backend, from, id);
    const file = await document(backend, source);
    const messages = () =>
      backend.app.database
        .query()
        .selectFrom('mailMessages')
        .selectAll()
        .execute();
    const originals = await messages();
    let changed: Awaited<ReturnType<Backend['effects']>> | undefined;
    await openWhile(backend, getAttachment, source, file, async () => {
      const [row] = await backend.call<MailRow[]>('history', {
        profileId: from.id,
        moves: true,
      });
      expect(row.move?.targets.map(({ id }) => id)).toContain(to.id);
      const preview = await backend.call<Decision>('preview', {
        selection: {
          id,
          revision: row.revision,
          moveFrom: row.move?.from,
          profileId: to.id,
          profileRevision: to.revision,
        },
      });
      await backend.call<Receipt>('confirm', preview);
      changed = await backend.effects();
    });
    expect(await backend.effects()).toEqual(changed);
    expect(await messages()).toEqual(originals);
    expect(await backend.history(from)).toEqual([]);
    const [current] = await backend.history(to);
    const next = { id, account, revision: current.revision, profileId: to.id };
    const nextFile = await document(backend, next);
    expect(nextFile.id).not.toBe(file.id);
    await blocked(attachment(backend, next, file.id));
    expect(getAttachment).toHaveBeenCalledTimes(1);
    getAttachment.mockResolvedValueOnce(
      syntheticAttachmentContent(primaryFile, primaryBytes),
    );
    expect(
      await data<ArchiveDownload>(attachment(backend, next, nextFile.id)),
    ).toEqual({
      name: primaryFile.fileName,
      base64: primaryBytes.toString('base64'),
    });
    expect(await backend.effects()).toEqual(changed);
  });
}, 60000);
