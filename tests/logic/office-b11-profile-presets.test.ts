import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import type { Profile } from '../../client/c-contract.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import {
  createProfileFromPreset,
  profilePresets,
} from '../../client/pages/profile-preview/profile-presets.js';

register();
vi.mock('@nocobase/app-client', () => ({ createUuid: () => randomUUID() }));
vi.stubEnv('APP_SAMPLE_DATA', 'false');
const origin = 'http://localhost';
const test = createAppTest({
  scope: 'test',
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'profile-preset-local-test-only-secret',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
  },
});

test('B11-P validates, saves and reads back each distinct template graph with fresh per-copy IDs and round-trips activation', async ({
  testApp,
  connection: { query: q },
}) => {
  const session = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const scope = 'f'.repeat(64);
  await q
    .insertInto('officeAcqMandates')
    .values({
      id: scope,
      slug: 'b11',
      label: 'B11',
      ownerId: session.user.id,
      programIndustries: '[]',
    })
    .execute();
  async function post(body: object) {
    const res = await session.fetch('/workspace/profileDesk', {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
    return (await res.json()).data;
  }
  const signatures = new Set<string>();
  for (const preset of profilePresets) {
    const draft = createProfileFromPreset(preset.key, 'de-DE');
    const second = createProfileFromPreset(preset.key, 'en-US');
    expect(
      second.labels.every(
        (label) => !draft.labels.some((l) => l.id === label.id),
      ),
    ).toBe(true);
    expect(draft).toMatchObject({
      scope: '',
      draft: true,
      revision: 0,
      accounts: [],
      companies: [],
      contacts: [],
    });
    const index = new Map(draft.labels.map((l, i) => [l.id, i]));
    signatures.add(
      JSON.stringify(
        draft.labels.map((l) => [l.kind, l.related.map((id) => index.get(id))]),
      ),
    );
    const profile = { ...draft, scope };
    expect(await post({ action: 'draftPreview', profile })).toEqual(profile);
    const saved = (await post({ action: 'save', profile })) as Profile;
    const active = (await post({
      action: 'save',
      profile: { ...saved, draft: false },
    })) as Profile;
    expect(active).toMatchObject({ ...saved, revision: 2, draft: false });
    const paused = await post({
      action: 'save',
      profile: { ...active, draft: true },
    });
    expect(paused).toMatchObject({ ...active, revision: 3, draft: true });
    const catalog = await post({ action: 'catalog' });
    expect(catalog.profiles.find((p: Profile) => p.id === saved.id)).toEqual(
      paused,
    );
  }
  expect(signatures.size).toBe(profilePresets.length);
});
