// @vitest-environment node
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { register } from 'tsx/esm/api';
import { it, expect, vi } from 'vitest';
import { setup, origin } from '../playwright/c-access-backend.mts';
import {
  mutate,
  editorSession,
} from '../playwright/office-editor-lifecycle-api.js';
register();
it('N01 groups personal edits by record only after filtering current page and record grants', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  const b = await setup();
  try {
    const path = '/workspace/recentEdits';
    expect(
      (
        await b.app.fetch(
          new Request(origin + b.app.publicBasePath + '/api' + path),
        )
      ).status,
    ).toBe(401);
    const read = async (target?: string) => {
      const response = await b.actor.fetch(
        path +
          (target
            ? '?' +
              new URLSearchParams({ returnEntity: 'tasks', returnId: target })
            : ''),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toContain('no-store');
      return (await response.json()).data as {
        entity: string;
        id: string;
        name: string;
      }[];
    };
    expect(await read()).toEqual([]);
    const admin = await editorSession(b.app);
    const add = async (name: string, who = b.actor, entity = 'tasks') => {
      const response = await mutate(who, '/' + entity, {
        name,
        ownerId: b.actor.user.id,
      });
      expect(response.status).toBe(201);
      return (await response.json()).data.id as string;
    };
    const company = await add('Firma', b.actor, 'companies');
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push(await add('Frist ' + i));
    expect((await read()).map((row) => row.id)).toEqual(ids.slice(1).reverse());
    const withEarlier = await read(ids[0]);
    expect(withEarlier.map(({ id }) => id)).toEqual([
      ...ids.slice(2).reverse(),
      ids[0],
    ]);
    expect(withEarlier.at(-1)).toMatchObject({ id: ids[0], returned: true });
    expect(
      (await mutate(b.actor, '/tasks/' + ids[0], { name: 'Geändert' }, 'PATCH'))
        .status,
    ).toBe(200);
    const someoneElsesEdit = await add('Andere Person', admin);
    expect(
      (await read(someoneElsesEdit)).every(({ id }) => id !== someoneElsesEdit),
    ).toBe(true);
    expect((await read())[0]).toEqual({
      id: ids[0],
      entity: 'tasks',
      name: 'Geändert',
    });
    expect((await read()).filter((r) => r.id === ids[0])).toHaveLength(1);
    const authz = b.app.application.container.resolve(authorizationToken);
    const role = (await authz.permissionSets.get('crm-sales-manager'))!;
    async function without(id: string) {
      await authz.permissionSets.update(role.key, {
        ...role,
        grants: role.grants.filter(
          (g) => g.resource.type !== 'page' || g.resource.id !== id,
        ),
      });
    }
    await without('crm-tasks');
    expect(await read()).toEqual([
      { id: company, entity: 'companies', name: 'Firma' },
    ]);
    expect(await read(ids[0])).toEqual([
      { id: company, entity: 'companies', name: 'Firma' },
    ]);
    await without('home');
    expect((await b.actor.fetch(path)).status).toBe(403);
  } finally {
    await b.close();
    vi.unstubAllEnvs();
  }
}, 30000);
