// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type { Profile } from '../../client/c-contract.js';
import { checksum } from '../../server/providers/crm/mail-eml.js';
import { openLocalMailArchive } from '../../server/providers/crm/mail-local-archive.js';
import { bindPrivateArchive } from '../../server/providers/crm/mail-transfer-session.js';
import {
  deskPath,
  mandate,
  origin,
  setup,
} from '../playwright/c-access-backend.mts';
import {
  editorSession,
  mutate,
} from '../playwright/office-editor-lifecycle-api.js';
import {
  mailContextData as data,
  profileDraft,
} from './helpers/coding06-mail-context.js';

register();

type Session = Awaited<ReturnType<typeof editorSession>>;
type Sources = {
  profiles: {
    id: string;
    name: string;
    revision: number;
    accounts: { id: string; address: string }[];
  }[];
};
type Preview = {
  runId: string;
  b: string;
  preview: {
    runId: string;
    targetId: string;
    count: number;
    distinct: number;
    coverage: string;
    providerChanges: boolean;
  };
};
type ApprovalB = {
  c: string;
  recovery: { restored: boolean; previous: string | null };
  assessment: { reconciled: boolean };
};

const path = '/officeMail/privateTransfer';
const label = 'Synthetisches Privatprofil';
const address = 'browser-1@example.test';

function post(session: Session, body: object, key = randomUUID()) {
  return session.fetch(path, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    },
    body: JSON.stringify({ expectedUserId: session.user.id, ...body }),
  });
}

function eml(recipient = address) {
  return Buffer.from(
    [
      'From: synthetic-sender@example.test',
      'To: ' + recipient,
      'Date: 21 Feb 2025 09:00:00 +0100',
      'Subject: Privater EML-Beleg',
      'Message-ID: <synthetic-private@example.test>',
      '',
      'Privater EML-Inhalt.',
    ].join('\r\n'),
  );
}

it('V07 separates preview, B recovery and C activation in the private HTTP transfer', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const root = await mkdtemp(
    join(await realpath(tmpdir()), 'office-private-transfer-api-'),
  );
  const network = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(Error('offline fixture'));
  let fixture: Awaited<ReturnType<typeof setup>> | undefined;
  let dispose: (() => void) | undefined;
  try {
    fixture = await setup();
    const { app, accounts, actor: foreign } = fixture;
    const [foreignAccount, accountId] = accounts;
    const query = app.database.query();
    const admin = await editorSession(app);
    const credentials = {
      email: 'private-test-owner@example.test',
      password: randomUUID(),
    };
    await data(
      mutate(admin, '/users', {
        ...credentials,
        name: 'Synthetische Privatperson',
        roleScopes: {
          app: ['crm-sales-manager', 'office-acq-import-' + mandate],
        },
      }),
      201,
    );
    const actor = await editorSession(app, credentials);
    const secondSession = await editorSession(app, credentials);
    expect(secondSession.user.id).toBe(actor.user.id);
    await query
      .updateTable('mailAccounts')
      .set({ userId: actor.user.id })
      .where('id', '=', accountId)
      .execute();

    const send = (body: object, key?: ReturnType<typeof randomUUID>) =>
      post(actor, body, key);
    const sourceAction = { action: 'sources' };
    await data(send(sourceAction), 403);
    const anonymous = await app.fetch(
      new Request(origin + app.publicBasePath + '/api' + path, {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          'Idempotency-Key': randomUUID(),
        },
        body: JSON.stringify({
          ...sourceAction,
          expectedUserId: actor.user.id,
        }),
      }),
    );
    expect(anonymous.status).toBe(401);
    dispose = bindPrivateArchive(app.database, root);
    const nativeMail = app.application.container.resolve(mailServiceToken);
    const guards = (
      [
        'startSync',
        'listFolderChoices',
        'getMessage',
        'getAttachment',
        'getOriginalMessage',
        'moveMessage',
        'sendMessage',
        'deleteMessage',
      ] as const
    ).map((method) =>
      vi
        .spyOn(nativeMail, method)
        .mockRejectedValue(new Error('Unexpected mail operation: ' + method)),
    );

    const draft = await data<Profile>(
      mutate(actor, deskPath, {
        action: 'save',
        profile: profileDraft(accountId, label, true),
      }),
    );
    expect((await data<Sources>(send(sourceAction))).profiles).toEqual([]);
    const profile = await data<Profile>(
      mutate(actor, deskPath, {
        action: 'save',
        profile: { ...draft, draft: false },
      }),
    );
    expect((await data<Sources>(send(sourceAction))).profiles).toEqual([
      {
        id: profile.id,
        revision: profile.revision,
        name: label,
        accounts: [{ id: accountId, address }],
      },
    ]);
    expect((await data<Sources>(post(foreign, sourceAction))).profiles).toEqual(
      [],
    );
    await data(
      post(foreign, { ...sourceAction, expectedUserId: actor.user.id }),
      403,
    );

    const selection = {
      accountId,
      profileId: profile.id,
      revision: profile.revision,
      source: 'local',
      direction: 'inbound',
      folder: 'Post',
      year: 2025,
      purpose: 'private-archive',
      processing: 'inventory-and-isolated-dry-run',
      confirm: true,
    };
    const raw = eml();
    const files = ['first.eml', 'copy.eml'].map((name) => ({
      name,
      base64: raw.toString('base64'),
    }));
    const previewAction = { action: 'preview', selection, files };
    for (const changed of [
      { accountId: foreignAccount },
      { year: 2026 },
      { direction: 'sent' },
    ]) {
      await data(
        send({ ...previewAction, selection: { ...selection, ...changed } }),
        403,
      );
    }
    await data(
      send({
        ...previewAction,
        files: [
          {
            ...files[0],
            base64: eml('elsewhere@example.test').toString('base64'),
          },
        ],
      }),
      403,
    );

    const previewKey = randomUUID();
    const [preview, replayedPreview] = await Promise.all([
      data<Preview>(send(previewAction, previewKey)),
      data<Preview>(send(previewAction, previewKey)),
    ]);
    expect(replayedPreview).toEqual(preview);
    await data(
      send(
        {
          ...previewAction,
          selection: { ...selection, folder: 'Anderer Ordner' },
        },
        previewKey,
      ),
      409,
    );
    expect(preview.preview).toMatchObject({
      runId: preview.runId,
      count: 2,
      distinct: 1,
      providerChanges: false,
      coverage: 'unverified',
    });
    expect(preview.b).toMatch(/^[a-f0-9]{64}$/u);
    expect(JSON.stringify(preview)).not.toContain('Privater EML');
    expect(JSON.stringify(preview)).not.toContain(root);
    expect(await readdir(root)).toEqual([]);

    const b = {
      action: 'approveB',
      runId: preview.runId,
      b: preview.b,
      confirm: true,
    };
    await data(send({ ...b, confirm: false }), 400);
    await data(post(secondSession, b), 403);
    await data(post(foreign, b), 403);
    await data(
      send({
        action: 'approveC',
        runId: preview.runId,
        c: preview.b,
        confirm: true,
      }),
      409,
    );
    const keyB = randomUUID();
    const review = await data<ApprovalB>(send(b, keyB));
    expect(review).toMatchObject({
      recovery: { restored: true, previous: null },
      assessment: {
        reconciled: true,
        report: { found: 2, distinctPayloads: 1 },
      },
    });
    expect(review.c).toMatch(/^[a-f0-9]{64}$/u);
    expect(await data(send(b, keyB))).toEqual(review);
    await data(send({ ...b, b: review.c }, keyB), 409);
    await data(send(b), 409);

    const archive = openLocalMailArchive(
      root,
      preview.preview.targetId,
      { accountId, profileId: profile.id },
      async (operation) => {
        if (operation.action !== 'read') throw Error('Read-only test handle');
      },
    );
    try {
      expect(await archive.active()).toBeUndefined();
      expect(await archive.readActive(checksum(raw))).toBeUndefined();
      const c = {
        action: 'approveC',
        runId: preview.runId,
        c: review.c,
        confirm: true,
      };
      await data(post(secondSession, c), 403);
      await data(post(foreign, c), 403);
      const keyC = randomUUID();
      const saved = await data(send(c, keyC));
      expect(saved).toEqual({ runId: preview.runId, previous: null });
      expect(await data(send(c, keyC))).toEqual(saved);
      await data(send({ ...c, c: preview.b }, keyC), 409);
      await data(send(c), 409);
      expect(await archive.active()).toMatchObject({ runId: preview.runId });
      expect(await archive.readActive(checksum(raw))).toEqual(
        new Uint8Array(raw),
      );

      const next = await data<Preview>(send(previewAction));
      const checked = await data<ApprovalB>(
        send({ ...b, runId: next.runId, b: next.b }),
      );
      expect(checked.recovery).toMatchObject({
        restored: true,
        previous: preview.runId,
      });
      const authz = app.application.container.resolve(authorizationToken);
      const role = await authz.permissionSets.get('crm-sales-manager');
      if (!role) throw Error('Missing fixture role');
      await authz.permissionSets.update(role.key, {
        ...role,
        grants: role.grants.filter(
          ({ resource }) =>
            resource.type !== 'page' || resource.id !== 'mail.workspace',
        ),
      });
      await data(send(sourceAction), 403);
      await data(send({ ...c, runId: next.runId, c: checked.c }), 403);
      await data(send(c, keyC), 403);
      expect(await archive.active()).toMatchObject({ runId: preview.runId });
    } finally {
      archive.close();
    }
    for (const guard of guards) expect(guard).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  } finally {
    try {
      dispose?.();
      await fixture?.close();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      await rm(root, { force: true, recursive: true });
    }
  }
}, 60_000);
