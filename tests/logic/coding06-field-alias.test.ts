// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import type {
  officeProfileField,
  profileView,
} from '../../server/providers/crm/office-profile.js';
import {
  editorSession,
  mutate,
  origin,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { mailContextData as data } from './helpers/coding06-mail-context.js';

register();

type Field = z.infer<typeof officeProfileField>;
type View = z.infer<typeof profileView> & {
  capacity?: {
    measuredAt: string;
    tables: { occupied: number; free: number; reserved: number };
    fields: { id: string; occupied: number; free: number; reserved: number }[];
  };
};
const endpoint = '/systemSettings/officeProfile';
const stored = ({ capacity, ...view }: View) => ({
  ...view,
  capacity: capacity && { tables: capacity.tables, fields: capacity.fields },
});
const field = (name: string, patch: Partial<Field> = {}): Field => ({
  id: randomUUID(),
  name,
  type: 'Text',
  read: true,
  write: true,
  ...patch,
});

it('D13 stores a personal alias and reserves a distinct field for a separately stated purpose', async () => {
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline fixture'));
  let app: Awaited<ReturnType<typeof startEditorTestApp>> | undefined;
  try {
    app = await startEditorTestApp();
    const owner = await editorSession(app);
    const db = app.database.query();
    const profileId = randomUUID();
    const scope = randomUUID().replaceAll('-', '').repeat(2);
    await db
      .insertInto('officeAcqMandates')
      .values({
        id: scope,
        slug: 'coding06-field-alias',
        ownerId: owner.user.id,
        label: 'Synthetisches Feldmandat',
        programIndustries: '[]',
      })
      .execute();
    await db
      .insertInto('officeProfileBindings')
      .values({
        id: profileId,
        scope,
        ownerId: owner.user.id,
        revision: 1,
        config: JSON.stringify({ id: profileId, scope, draft: false }),
      })
      .execute();

    const prefs = app.application.container.resolve(
      userPreferencesServiceToken,
    );
    const setRole = (role: 'Eigentümer' | 'Leser') =>
      prefs.set(owner.user.id, profileRightsKey(profileId), {
        'Rolle der Testperson': role,
        'Aktionen je Profil':
          role === 'Eigentümer'
            ? 'Tabelle lesen, Tabelle ändern'
            : 'Tabelle lesen',
      });
    await setRole('Eigentümer');
    const ownGrant = () =>
      db
        .selectFrom('userPreferences')
        .select(['value', 'updatedAt'])
        .where('userId', '=', owner.user.id)
        .where('key', '=', profileRightsKey(profileId))
        .executeTakeFirstOrThrow();
    const read = () =>
      data<View>(owner.fetch(endpoint + '?profileId=' + profileId));
    const submit = (revision: number, change: object) =>
      mutate(owner, endpoint, { profileId, revision, change });
    const mobile = field('Mobilnummer', {
      options: {
        fieldEN: '',
        choices: '',
        currency: '',
        relation: '',
        mandatory: false,
        initial: '',
        recordValue: '',
        visible: ['Leitung'],
        legacy: false,
      },
    });
    const central = field('Zentrale');
    const hidden = field('Handynummer', { read: false, write: false });
    const table = {
      id: randomUUID(),
      name: 'Synthetische Erreichbarkeit',
      kind: 'Eigene Tabelle',
      fields: [mobile, central, hidden],
    };
    const alias = (label: string, target = mobile.id) => ({
      action: 'fieldAlias',
      table: table.id,
      field: target,
      label,
    });
    const base = await data<View>(
      submit(0, { action: 'schema', tables: [table] }),
    );
    expect(base.revision).toBe(1);
    const before = await read();
    expect(before.model.tables).toEqual([table]);
    expect(before.capacity).toMatchObject({
      tables: { occupied: 1, reserved: 0 },
      fields: [{ id: table.id, occupied: 3, free: 117, reserved: 0 }],
    });
    const beforeGrant = await ownGrant();
    const handy = field('Handy', { options: mobile.options });
    expect(
      (
        await submit(before.revision, {
          action: 'schema',
          tables: [{ ...table, fields: [...table.fields, handy] }],
        })
      ).status,
    ).toBe(409);
    expect(stored(await read())).toEqual(stored(before));

    const aliasRequest = {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': `${Date.now()}.${randomUUID()}`,
      },
      body: JSON.stringify({
        profileId,
        revision: before.revision,
        change: alias('Handy'),
      }),
    };
    const accepted = await data<View>(owner.fetch(endpoint, aliasRequest));
    expect(accepted.revision).toBe(before.revision + 1);
    expect(accepted.model.fieldAliases).toEqual({ [mobile.id]: 'Handy' });
    const replay = await owner.fetch(endpoint, aliasRequest);
    expect(replay.headers.get('Idempotency-Replayed')).toBe('true');
    expect(await data<View>(Promise.resolve(replay))).toEqual(accepted);
    const reopened = await read();
    expect(stored(reopened)).toMatchObject({
      revision: accepted.revision,
      model: {
        tables: before.model.tables,
        fieldAliases: { [mobile.id]: 'Handy' },
      },
      capacity: stored(before).capacity,
    });
    expect(reopened.model.fieldRevisions?.[mobile.id]).toMatchObject({
      type: before.model.fieldRevisions?.[mobile.id].type,
      value: before.model.fieldRevisions?.[mobile.id].value,
    });
    expect(await ownGrant()).toEqual(beforeGrant);
    expect(
      (await submit(reopened.revision, alias('Mobiltelefon', hidden.id)))
        .status,
    ).toBe(403);
    expect((await submit(reopened.revision, alias('Zentrale'))).status).toBe(
      409,
    );

    const outsiderCredentials = {
      email: 'alias-outsider@example.test',
      password: randomUUID(),
    };
    await data(
      mutate(owner, '/users', {
        ...outsiderCredentials,
        name: 'Synthetische zweite Rolle',
        roleScopes: { app: ['root'] },
      }),
      201,
    );
    const outsider = await editorSession(app, outsiderCredentials);
    expect(
      (await outsider.fetch(endpoint + '?profileId=' + randomUUID())).status,
    ).toBe(200);
    expect(
      (await outsider.fetch(endpoint + '?profileId=' + profileId)).status,
    ).toBe(403);
    expect(
      (
        await mutate(outsider, endpoint, {
          profileId,
          revision: reopened.revision,
          change: alias('Mobiltelefon'),
        })
      ).status,
    ).toBe(403);

    await prefs.set(owner.user.id, profileRightsKey(profileId), {
      'Rolle der Testperson': 'Eigentümer',
      'Aktionen je Profil': 'Tabelle lesen',
    });
    expect((await owner.fetch(endpoint, aliasRequest)).status).toBe(403);
    expect((await submit(reopened.revision, alias('Mobile'))).status).toBe(403);
    await setRole('Eigentümer');
    const alternatives = ['Mobiltelefon', 'Mobile'];
    const concurrent = await Promise.all(
      alternatives.map((label) => submit(reopened.revision, alias(label))),
    );
    expect(concurrent.map(({ status }) => status).sort()).toEqual([200, 409]);
    const winner = alternatives[concurrent.findIndex(({ ok }) => ok)];
    const next = await read();
    expect(stored(next)).toMatchObject({
      revision: reopened.revision + 1,
      model: { tables: [table], fieldAliases: { [mobile.id]: winner } },
      capacity: stored(before).capacity,
    });

    const privatePhone = field('Telefon privat');
    const schema = {
      action: 'schema',
      tables: [{ ...table, fields: [...table.fields, privatePhone] }],
    };
    expect((await submit(next.revision, schema)).status).toBe(409);
    expect(
      (
        await submit(next.revision, {
          ...schema,
          purposes: { [privatePhone.id]: 'Zentrale' },
        })
      ).status,
    ).toBe(409);
    const distinct = await data<View>(
      submit(next.revision, {
        ...schema,
        purposes: { [privatePhone.id]: 'Private Rückrufe' },
      }),
    );
    expect(distinct.revision).toBe(next.revision + 1);
    const final = await read();
    expect(final.model.tables).toEqual(schema.tables);
    expect(final.model.fieldPurposes).toEqual({
      [privatePhone.id]: 'Private Rückrufe',
    });
    expect(final.model.fieldAliases).toEqual({ [mobile.id]: winner });
    expect(final.capacity).toMatchObject({
      tables: before.capacity?.tables,
      fields: [{ id: table.id, occupied: 4, free: 116, reserved: 0 }],
    });

    await setRole('Leser');
    const readOnly = await read();
    expect(readOnly.role).toBe('Leser');
    expect(readOnly.model.fieldAliases?.[mobile.id]).toBeUndefined();
    expect(
      (await submit(final.revision, alias('Zentrale', central.id))).status,
    ).toBe(403);
    await setRole('Eigentümer');
    expect(stored(await read())).toEqual(stored(final));
    expect(offline).not.toHaveBeenCalled();
  } finally {
    try {
      await app?.close();
    } finally {
      offline.mockRestore();
    }
  }
}, 60_000);
