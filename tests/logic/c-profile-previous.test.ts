// @vitest-environment node
import { register } from 'tsx/esm/api';
import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { profile } from '../../server/providers/crm/c-profile.js';
import {
  data,
  editorSession,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { provisionSyntheticSeller } from './acquisition-owner.js';
register();

it('E-1.11 reopens a saved configuration as a draft, fences changed originals and retains newer data', async () => {
  const app = await startEditorTestApp();
  try {
    const session = await editorSession(app);
    await provisionSyntheticSeller(session);
    const scope = 'b'.repeat(64);
    const q = app.database.query();
    await q
      .insertInto('officeAcqMandates')
      .values({
        id: scope,
        slug: 'test-restore',
        label: 'Synthetic',
        ownerId: session.user.id,
        programIndustries: '[]',
      })
      .execute();
    const post = (body: unknown) =>
      mutate(session, '/workspace/profileDesk', body);
    const save = async (input: unknown) =>
      profile.parse(await data(await post({ action: 'save', profile: input })));
    const memberId = randomUUID();
    const company = await mutate(session, '/companies', {
      name: 'Synthetic company',
    });
    expect(company.status).toBe(201);
    const companyId = (await company.json()).data.id as string;
    const member = {
      id: memberId,
      companyId,
      mandateId: scope,
      externalId: memberId,
      industry: '',
    };
    await q.insertInto('officeAcqMembers').values(member).execute();
    const first = await save({
      id: '',
      revision: 0,
      scope,
      name: 'Initial',
      icon: 'sales',
      color: 'copper',
      labels: [],
      companies: [companyId],
      contacts: [],
      accounts: [],
      domains: [],
      excluded: [],
      draft: false,
    });
    const read = (revision: number, id = first.id) =>
      post({ action: 'previousProfile', id, revision });
    expect((await read(1)).status).toBe(409);
    expect((await read(1, randomUUID())).status).toBe(403);
    const second = await save({
      ...first,
      name: 'Updated',
      companies: [],
      domains: ['example.test'],
    });
    await q.deleteFrom('officeAcqMembers').where('id', '=', memberId).execute();
    const denied = await read(second.revision);
    expect(denied.status).toBe(403);
    expect(await denied.text()).not.toContain(companyId);
    await q.insertInto('officeAcqMembers').values(member).execute();
    const draft = profile.parse(
      (await data<{ profile: unknown }>(await read(2))).profile,
    );
    expect(draft).toEqual({ ...first, revision: 2 });
    const catalog = async () =>
      (
        await data<{ profiles: unknown[] }>(await post({ action: 'catalog' }))
      ).profiles.map((p) => profile.parse(p));
    expect(await catalog()).toEqual([second]);
    const restored = await save(draft);
    expect(restored).toEqual({ ...first, revision: 3 });
    const next = await save({ ...restored, subtitle: 'Newer input' });
    expect((await read(3)).status).toBe(409);
    expect((await post({ action: 'save', profile: draft })).status).toBe(409);
    expect(await catalog()).toEqual([next]);
  } finally {
    await app.close();
  }
}, 90000);
