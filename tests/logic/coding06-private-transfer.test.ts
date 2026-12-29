// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type { Profile } from '../../client/c-contract.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { planPrivateTransfer } from '../../server/providers/crm/mail-private-transfer.js';
import { openLocalMailArchive } from '../../server/providers/crm/mail-local-archive.js';
import { checksum } from '../../server/providers/crm/mail-eml.js';
import { setup } from '../playwright/c-access-backend.mts';
import { profileDraft } from './helpers/coding06-mail-context.js';
register();
it('V07 separates B, independent readback, recovery and C in a personal local archive', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const root = await mkdtemp(
    join(await realpath(tmpdir()), 'local-archive-test-'),
  );
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(Error('offline'));
  try {
    const b = await setup();
    try {
      const accountId = b.accounts[1];
      const draft = await b.call<Profile>('save', {
        profile: profileDraft(accountId, 'Privat', true),
      });
      const p = await b.call<Profile>('save', {
        profile: { ...draft, draft: false },
      });
      const container = b.app.application.container;
      let sessionId = randomUUID();
      const session = async () => ({
        sessionId,
        q: b.app.database.query(),
        service: container.resolve(crmToken),
        mail: container.resolve(mailServiceToken),
        actor: crmActor(container.resolve(authorizationToken), b.actor.user),
      });
      const request = {
        accountId,
        profileId: p.id,
        revision: p.revision,
        source: 'local',
        direction: 'inbound',
        folder: 'Post',
        year: 2025,
        purpose: 'private-archive',
        processing: 'inventory-and-isolated-dry-run',
        confirm: true,
      } as const;
      const raw = Buffer.from(
        [
          'From: sender@example.test',
          'To: browser-1@example.test',
          'Date: 21 Feb 2025 09:00:00 +0100',
          'Subject: Rechnung',
          'Message-ID: <receipt@example.test>',
          '',
          'Hallo',
        ].join('\r\n'),
      );
      const item = {
        folder: 'Post',
        direction: 'inbound',
        locator: '1.eml',
        raw,
        source: 'local',
      } as const;
      const batch = [item, { ...item, locator: '2.eml' }];
      const plan = () => planPrivateTransfer(session, root, request, batch);
      await expect(
        planPrivateTransfer(session, root, { ...request, year: 2026 }, batch),
      ).rejects.toThrow();
      await expect(
        planPrivateTransfer(
          session,
          root,
          { ...request, accountId: b.accounts[0] },
          batch,
        ),
      ).rejects.toThrow();
      await expect(
        planPrivateTransfer(session, root, request, [
          { ...item, folder: 'Foreign' },
        ]),
      ).rejects.toThrow();
      const first = await plan();
      expect(first.preview).toMatchObject({
        count: 2,
        distinct: 1,
        providerChanges: false,
        filter: 'none',
      });
      expect(await readdir(root)).toEqual([]);
      await expect(first.approveC(first.b, true)).rejects.toThrow();
      const checked = await first.approveB(first.b, true);
      expect(checked.recovery).toMatchObject({
        previous: null,
        restored: true,
      });
      expect(checked.assessment.reconciled).toBe(true);
      const read = () =>
        openLocalMailArchive(
          root,
          first.preview.targetId,
          { accountId, profileId: p.id },
          async (op) => {
            if (op.action !== 'read') throw Error('read only');
          },
        );
      const initial = read();
      try {
        expect(await initial.active()).toBeUndefined();
      } finally {
        initial.close();
      }
      await expect(first.approveC(first.b, true)).rejects.toThrow();
      await first.approveC(checked.c, true);
      await expect(first.approveC(checked.c, true)).rejects.toThrow();
      const partial = await planPrivateTransfer(session, root, request, [item]);
      await expect(partial.approveB(partial.b, true)).rejects.toThrow();
      const damaged = await plan();
      const next = await damaged.approveB(damaged.b, true);
      expect(next.recovery.previous).toBe(first.preview.runId);
      await writeFile(
        join(root, 'restore-' + damaged.preview.runId, 'snapshot.sqlite'),
        'broken',
      );
      await expect(damaged.approveC(next.c, true)).rejects.toThrow();
      const changed = await plan();
      const prepared = await changed.approveB(changed.b, true);
      await expect(changed.approveC(next.c, true)).rejects.toThrow();
      sessionId = randomUUID();
      await expect(changed.approveC(prepared.c, true)).rejects.toThrow();
      const reopened = read();
      try {
        expect((await reopened.active())?.runId).toBe(first.preview.runId);
        expect(
          Buffer.from((await reopened.readActive(checksum(raw)))!),
        ).toEqual(raw);
      } finally {
        reopened.close();
      }
      expect(offline).not.toHaveBeenCalled();
    } finally {
      await b.close();
    }
  } finally {
    offline.mockRestore();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
}, 60000);
