// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import {
  lifecyclePreviewView,
  profileView,
} from '../../server/providers/crm/office-profile.js';
import {
  data,
  editorSession,
  mutate,
  origin,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { provisionSyntheticSeller } from './acquisition-owner.js';

register();

const endpoint = '/systemSettings/officeProfile';
it('requires a current native lifecycle preview for the reviewed write and retries one operation', async () => {
  const app = await startEditorTestApp();
  const outside = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Offline test'));
  try {
    const owner = await editorSession(app);
    await provisionSyntheticSeller(owner);
    const profileId = randomUUID();
    const makeField = (name: string) => ({
      id: randomUUID(),
      name,
      type: 'Text',
      read: true,
      write: true,
    });
    const first = makeField('Archivierter Ursprung');
    const other = makeField('Weitere Angabe');
    const table = {
      id: randomUUID(),
      name: 'Synthetische Ablage',
      kind: 'Eigene Tabelle',
      fields: [first, other],
    };
    const installed = profileView.parse(
      await data(
        await mutate(owner, endpoint, {
          profileId,
          revision: 0,
          change: { action: 'schema', tables: [table] },
        }),
      ),
    );
    const write = (value: string, recordId?: string, currentRevision = 0) =>
      mutate(owner, endpoint + '/businessRecords', {
        profileId,
        tableId: table.id,
        schemaRevision: installed.revision,
        recordId,
        revision: currentRevision,
        name: 'Synthetischer Originalsatz',
        values: { [first.id]: value },
      });
    const existing = z
      .object({ id: z.uuid(), revision: z.int() })
      .parse(await data(await write('0007')));
    const archive = {
      action: 'fieldLifecycle',
      table: table.id,
      field: first.id,
      state: 'archived',
      confirm: true,
    } as const;
    const initialRequest = {
      profileId,
      revision: installed.revision,
      change: archive,
    };
    const preview = (
      body:
        | typeof initialRequest
        | {
            profileId: string;
            revision: number;
            change: Omit<typeof archive, 'state'> & {
              state: 'active' | 'archived';
            };
          },
    ) => mutate(owner, endpoint + '/lifecyclePreview', body);
    const role = (writable: boolean, grant = '') =>
      app.application.container
        .resolve(userPreferencesServiceToken)
        .set(owner.user.id, profileRightsKey(profileId), {
          'Rolle der Testperson': 'Eigentümer',
          'Aktionen je Profil': writable
            ? 'Tabelle lesen, Tabelle ändern' + grant
            : 'Tabelle lesen',
        });
    const outdated = lifecyclePreviewView.parse(
      await data(await preview(initialRequest)),
    );
    expect(outdated).toMatchObject({
      change: archive,
      retained: 1,
      writable: false,
    });
    expect((await write('0008', existing.id, existing.revision)).status).toBe(
      200,
    );
    expect(
      (
        await mutate(owner, endpoint, {
          ...initialRequest,
          lifecycleReview: outdated.proof,
        })
      ).status,
    ).toBe(409);
    const current = lifecyclePreviewView.parse(
      await data(await preview(initialRequest)),
    );
    expect(
      (
        await mutate(owner, endpoint, {
          ...initialRequest,
          change: { ...archive, field: other.id },
          lifecycleReview: current.proof,
        })
      ).status,
    ).toBe(409);

    const receiptKey = Date.now() + '.' + randomUUID();
    const confirmArchive = () =>
      owner.fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': receiptKey,
          Origin: origin,
        },
        body: JSON.stringify({
          ...initialRequest,
          lifecycleReview: current.proof,
        }),
      });
    const applied = profileView.parse(await data(await confirmArchive()));
    expect(applied.revision).toBe(installed.revision + 1);
    expect(applied.model.tables[0].fields[0]).toMatchObject({
      id: first.id,
      archived: true,
      write: false,
    });
    const replay = await confirmArchive();
    expect(replay.headers.get('Idempotency-Replayed')).toBe('true');
    expect(profileView.parse(await data(replay))).toEqual(applied);
    await role(false);
    expect((await confirmArchive()).status).toBe(403);
    const activate = {
      ...initialRequest,
      revision: applied.revision,
      change: { ...archive, state: 'active' as const },
    };
    expect((await preview(activate)).status).toBe(403);
    await role(true);
    const restore = lifecyclePreviewView.parse(
      await data(await preview(activate)),
    );
    expect(restore).toMatchObject({ retained: 1, writable: true });
    await role(true, ', Preis');
    expect(
      (
        await mutate(owner, endpoint, {
          ...activate,
          lifecycleReview: restore.proof,
        })
      ).status,
    ).toBe(409);
    await role(true);
    const restored = profileView.parse(
      await data(
        await mutate(owner, endpoint, {
          ...activate,
          lifecycleReview: restore.proof,
        }),
      ),
    );
    expect(restored.model.tables[0].fields[0]).toMatchObject({
      id: first.id,
      archived: false,
      write: true,
    });
    const original = await data(
      await owner.fetch(
        endpoint +
          '/businessRecords?' +
          new URLSearchParams({
            profileId,
            tableId: table.id,
            recordId: existing.id,
          }),
      ),
    );
    expect(JSON.stringify(original)).toContain('0008');
    expect(outside).not.toHaveBeenCalled();
  } finally {
    outside.mockRestore();
    await app.close();
  }
}, 60_000);
