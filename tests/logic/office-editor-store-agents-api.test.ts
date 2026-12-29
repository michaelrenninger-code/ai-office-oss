// @vitest-environment node

import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server/tokens';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect } from 'vitest';
import type { z } from 'zod';
import type {
  officeAgentReceipt,
  officeAgentSnapshot,
} from '../../server/providers/crm/office-editor-store-agents.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

// The standalone app's historical migrations use TypeScript with JS specifiers.
register();

const origin = 'http://localhost';
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  server: {
    env: {
      APP_SAMPLE_DATA: 'false',
      OFFICE_ACQUISITION_IMPORT: '0',
      OFFICE_SAMPLE_ROUND: '0',
      AI_OFFICE_PREVIEW_AUTOLOGIN: 'false',
      AI_OFFICE_RAILWAY_CLEAR_SAMPLES: '0',
    },
  },
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'isolated-office-agent-api-secret-at-least-32-characters',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    notification: {
      channels: {
        'system-email': {
          type: 'smtp',
          host: 'localhost',
          port: 465,
          secure: true,
          auth: { user: 'test@example.test', pass: 'test-password' },
          from: 'test@example.test',
        },
      },
    },
  },
});

type Snapshot = z.infer<typeof officeAgentSnapshot>;
type Receipt = z.infer<typeof officeAgentReceipt>;
const endpoint = '/systemSettings/officeAgents';
const preferences = '/users/me/preferences';
const original = '000000000001';
const copy = '000000000002';
const archived = '000000000003';
const operationKey = () => Date.now() + '.' + randomUUID();
const rowKey = (profileId: string, slot: string) =>
  `office.r14.${profileId}.1.0.${slot}`;
const archiveKey = (profileId: string) => `office.r14.${profileId}.archive.1.0`;

function send(
  user: TestSession,
  path: string,
  body: unknown,
  method = 'POST',
  key = operationKey(),
) {
  return user.fetch(path, {
    method,
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    },
    body: JSON.stringify(body),
  });
}

async function data<T>(response: Response): Promise<T> {
  const body = await response.text();
  expect({
    status: response.status,
    ...(response.status !== 200 && { body }),
  }).toEqual({ status: 200 });
  return JSON.parse(body).data;
}

async function conflict(response: Response, reason = 'CONFLICT') {
  expect({
    status: response.status,
    result: await response.json(),
  }).toMatchObject({ status: 409, result: { error: { reason } } });
}

const snapshots = (user: TestSession, profileId: string) =>
  user.fetch(endpoint + '?profileId=' + profileId).then(data<Snapshot[]>);
const receipt = (
  user: TestSession,
  key: string,
  profileId: string,
  slot: string,
) =>
  user
    .fetch(
      endpoint +
        '/receipt?' +
        new URLSearchParams({ profileId, slot }).toString(),
      {
        headers: { 'Idempotency-Key': key },
      },
    )
    .then(data<Receipt | null>);
const nativePreferences = (user: TestSession) =>
  user.fetch(preferences).then(data<Record<string, unknown>>);

test('legacy agent rows, archives and operation receipts stay bound to the owner and profile', async ({
  testApp,
  connection,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const authorization =
    testApp.application.container.resolve(authorizationToken);
  const native = testApp.application.container.resolve(
    userPreferencesServiceToken,
  );
  const permissionSet = 'synthetic-personal-agent-editor';
  await authorization.permissionSets.create({
    key: permissionSet,
    title: 'Synthetic personal agent editor',
    grants: [
      {
        resource: { type: 'crm', id: 'settings' },
        actions: [{ action: 'manage' }],
      },
    ],
  });

  async function editor(name: string) {
    const credentials = {
      email: name + '@example.test',
      password: 'synthetic-agent-api-password',
    };
    const created = await send(admin, '/users', {
      ...credentials,
      name,
      roleScopes: { app: [] },
    });
    expect(created.status).toBe(201);
    const user = await signIn(testApp, credentials);
    await authorization.permissionSets.assign({
      permissionSet,
      subject: { type: 'user', id: user.user.id },
    });
    const { profileId } = await send(user, '/systemSettings/officeDirectory', {
      action: 'new',
      name: 'Synthetisches Fachprofil',
      kind: 1,
      private: true,
      blank: true,
    }).then(data<{ profileId: string }>);
    return { user, profileId };
  }

  const a = await editor('agent-owner-a');
  const b = await editor('agent-owner-b');
  const legacy = {
    Name: 'Auftragsprüfung',
    Aufgabe: 'Vergleichen',
    Modell: 'Kompakt',
    Anweisung: 'Nur Angaben in der Auswahl prüfen.',
    Skills: 'Abgleich',
    Werkzeuge: 'Tabelle',
    Tabellen: 'Lesen',
    Kennung: '7612e373-ad17-4560-8917-7d45d927d41d',
  };
  const legacyArchive = {
    [archived]: '1',
    legacyMetadata: { source: 'import' },
  };
  // Both operators previously used the same preference key in their personal
  // profile. The named profiles also reuse the slot, the fields and the name.
  for (const { user, profileId } of [a, b]) {
    for (const profile of ['personal', profileId]) {
      await native.setMany(user.user.id, {
        [rowKey(profile, original)]: legacy,
        [rowKey(profile, archived)]: {
          ...legacy,
          Name: 'Archivierter Altentwurf',
        },
        [archiveKey(profile)]: legacyArchive,
      });
    }
  }

  expect(await snapshots(a.user, b.profileId)).toEqual([]);
  expect(await snapshots(b.user, a.profileId)).toEqual([]);

  async function storedRowId(user: TestSession, profileId: string) {
    const row = await connection.query
      .selectFrom('userPreferences')
      .select('id')
      .where('userId', '=', user.user.id)
      .where('key', '=', rowKey(profileId, original))
      .executeTakeFirstOrThrow();
    return row.id;
  }

  const personalA = await snapshots(a.user, 'personal');
  const personalB = await snapshots(b.user, 'personal');
  expect(personalA).toMatchObject([
    { slot: original, revision: 1, archived: false, value: legacy },
    { slot: archived, revision: 1, archived: true },
  ]);
  expect(personalB).toMatchObject(
    personalA.map(({ stamp: _stamp, ...entry }) => entry),
  );
  const [beforeA] = personalA;
  const [beforeB] = personalB;
  expect(beforeA.stamp).not.toBe(beforeB.stamp);

  const updateA = {
    action: 'save',
    profileId: 'personal',
    slot: original,
    expectedUserId: a.user.user.id,
    expected: beforeA.stamp,
    value: { ...legacy, Anweisung: 'Auswahl von Person A prüfen.' },
  };
  const sharedOperationKey = operationKey();
  const idA = await storedRowId(a.user, 'personal');
  // Drop the successful HTTP response body before checking the saved receipt.
  const dropped = await send(
    a.user,
    endpoint,
    updateA,
    'POST',
    sharedOperationKey,
  );
  expect(dropped.status).toBe(200);
  await dropped.body?.cancel();
  const confirmedA = await receipt(
    a.user,
    sharedOperationKey,
    'personal',
    original,
  );
  expect(confirmedA).toMatchObject({ slot: original, revision: 2 });
  expect(
    await receipt(b.user, sharedOperationKey, 'personal', original),
  ).toBeNull();
  expect(
    await receipt(a.user, sharedOperationKey, a.profileId, original),
  ).toBeNull();
  expect(
    await receipt(a.user, sharedOperationKey, 'personal', copy),
  ).toBeNull();
  expect(await storedRowId(a.user, 'personal')).toBe(idA);
  expect(await snapshots(b.user, 'personal')).toEqual(personalB);
  await conflict(
    await send(b.user, endpoint, updateA, 'POST', sharedOperationKey),
  );
  await conflict(
    await send(
      b.user,
      endpoint,
      {
        ...updateA,
        expectedUserId: b.user.user.id,
      },
      'POST',
      sharedOperationKey,
    ),
  );

  // The same key can be used by a different principal for their own operation.
  const updateB = {
    ...updateA,
    expectedUserId: b.user.user.id,
    expected: beforeB.stamp,
    value: { ...legacy, Anweisung: 'Auswahl von Person B prüfen.' },
  };
  const confirmedB = await send(
    b.user,
    endpoint,
    updateB,
    'POST',
    sharedOperationKey,
  ).then(data<Receipt>);
  expect(confirmedB).toMatchObject({ slot: original, revision: 2 });
  expect(confirmedB.stamp).not.toBe(confirmedA?.stamp);
  expect(
    await receipt(b.user, sharedOperationKey, 'personal', original),
  ).toEqual(confirmedB);
  expect(
    await send(a.user, endpoint, updateA, 'POST', sharedOperationKey).then(
      data<Receipt>,
    ),
  ).toEqual(confirmedA);
  await conflict(
    await send(
      a.user,
      endpoint,
      {
        ...updateA,
        profileId: a.profileId,
      },
      'POST',
      sharedOperationKey,
    ),
    'OPERATION_CONFLICT',
  );
  expect((await snapshots(a.user, a.profileId))[0]).toMatchObject({
    revision: 1,
    value: legacy,
  });

  for (const { user, profileId } of [a, b]) {
    const personal = (await snapshots(user, 'personal'))[0];
    const named = (await snapshots(user, profileId))[0];
    const duplicate = {
      action: 'save',
      profileId,
      slot: copy,
      expectedUserId: user.user.id,
      expected: null,
      source: { slot: original, stamp: named.stamp },
      value: {
        Name: 'Auftragsprüfung Kopie',
        Aufgabe: legacy.Aufgabe,
        Modell: legacy.Modell,
        Anweisung: legacy.Anweisung,
      },
    };
    await conflict(
      await send(user, endpoint, {
        ...duplicate,
        source: { slot: original, stamp: personal.stamp },
      }),
    );
    const copied = await send(user, endpoint, duplicate).then(data<Receipt>);
    expect(copied).toMatchObject({ slot: copy, revision: 1 });

    const archive = {
      action: 'archive',
      profileId,
      slot: original,
      expectedUserId: user.user.id,
      expected: named.stamp,
    };
    await conflict(
      await send(user, endpoint, { ...archive, expected: personal.stamp }),
    );
    const archiveOperation = operationKey();
    expect(
      (await send(user, endpoint, archive, 'POST', archiveOperation)).status,
    ).toBe(200);
    const archiveReceipt = await receipt(
      user,
      archiveOperation,
      profileId,
      original,
    );
    expect(archiveReceipt).toMatchObject({ slot: original, revision: 2 });
    expect(
      await send(user, endpoint, archive, 'POST', archiveOperation).then(
        data<Receipt>,
      ),
    ).toEqual(archiveReceipt);
    expect(
      await receipt(user, archiveOperation, 'personal', original),
    ).toBeNull();
    expect(await snapshots(user, profileId)).toMatchObject([
      { slot: original, revision: 2, archived: true, value: legacy },
      { slot: copy, revision: 1, archived: false, value: duplicate.value },
      { slot: archived, revision: 1, archived: true },
    ]);
    await conflict(
      await send(user, endpoint, {
        ...duplicate,
        slot: archived,
        source: undefined,
      }),
    );
    expect((await snapshots(user, 'personal'))[0]).toEqual(personal);
    expect((await nativePreferences(user))[archiveKey(profileId)]).toEqual({
      ...legacyArchive,
      [original]: '1',
    });
  }
  expect(await snapshots(a.user, b.profileId)).toEqual([]);
  expect(await snapshots(b.user, a.profileId)).toEqual([]);

  const ordinary = 'office.r14.personal.1.1.provider';
  expect(
    await send(
      a.user,
      preferences + '/' + ordinary,
      { value: 'Nur A' },
      'PUT',
    ).then(data),
  ).toEqual({ value: 'Nur A' });
  const denied = 'OFFICE_AGENT_REVISION_REQUIRED';
  await conflict(
    await send(
      a.user,
      preferences,
      {
        [rowKey('personal', original)]: legacy,
        [ordinary]: 'Geänderter Wert in abgelehntem Patch',
      },
      'PATCH',
    ),
    denied,
  );
  await conflict(
    await a.user.fetch(preferences + '/' + archiveKey(a.profileId), {
      method: 'DELETE',
      headers: { Origin: origin },
    }),
    denied,
  );
  expect((await nativePreferences(a.user))[ordinary]).toBe('Nur A');
  expect((await nativePreferences(b.user))[ordinary]).toBeUndefined();
  await send(b.user, preferences, { [ordinary]: 'Nur B' }, 'PATCH').then(data);
  expect((await nativePreferences(b.user))[ordinary]).toBe('Nur B');
  expect(
    (
      await a.user.fetch(preferences + '/' + ordinary, {
        method: 'DELETE',
        headers: { Origin: origin },
      })
    ).status,
  ).toBe(204);
  expect((await nativePreferences(a.user))[ordinary]).toBeUndefined();
  expect((await nativePreferences(b.user))[ordinary]).toBe('Nur B');
  expect((await snapshots(a.user, 'personal'))[0]).toMatchObject({
    revision: 2,
    value: updateA.value,
  });
  expect((await snapshots(b.user, 'personal'))[0]).toMatchObject({
    revision: 2,
    value: updateB.value,
  });
}, 60_000);
