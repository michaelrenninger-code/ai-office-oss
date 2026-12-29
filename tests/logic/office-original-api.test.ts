import * as mailReader from '../../server/providers/crm/office-original-mail.js';
import { register } from 'tsx/esm/api';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import {
  editorSession,
  flows,
  mutate,
  origin,
} from '../playwright/office-editor-lifecycle-api.js';
import { startCoding06Activated } from './helpers/coding06-activated.js';
import {
  assignedInbox,
  bindOriginalCompany,
} from './helpers/coding06-originals.js';
import { originalsResult } from '../../server/providers/crm/office-state.js';
import type { CheckId } from '../../server/providers/crm/office-check-contract.js';

register();
let fixture: Awaited<ReturnType<typeof startCoding06Activated>>;
let crm: Awaited<ReturnType<typeof bindOriginalCompany>>;
beforeAll(async () => {
  fixture = await startCoding06Activated(false);
  crm = await bindOriginalCompany(fixture);
}, 120000);
afterAll(async () => {
  await fixture?.close();
});
const path = flows + '/originals';
function subject(id: CheckId) {
  const {
    profileId,
    flowId,
    version: { revision, sequence },
  } = fixture.business.find((v) => v.id === id)!;
  return { profileId, flowId, revision, sequence };
}
function request(input: unknown) {
  return {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  };
}
async function choices(input: unknown) {
  const r = await fixture.session.fetch(path, request(input));
  const body = await r.json();
  if (r.status !== 200)
    throw Error(String(r.status) + JSON.stringify(body).slice(0, 240));
  expect(r.headers.get('Cache-Control')).toContain('no-store');
  return originalsResult.parse(body.data);
}
const evaluate = (input: unknown) =>
  fixture.session.fetch(flows + '/calculate', request(input));
it('binds a native contact to its approved calculation and rechecks the exact record', async () => {
  const input = {
    ...subject('demometal-employer'),
    context: { entity: 'companies', id: crm.companyId },
  };
  const rows = await choices(input);
  expect(rows).toHaveLength(1);
  const [row] = rows;
  expect(row.label).toContain('Nora Testperson');
  expect(JSON.parse(row.source)).toMatchObject({
    contactId: crm.contactId,
    companyId: crm.companyId,
    roles: [],
  });
  expect(await choices(input)).toEqual(rows);
  expect(
    await choices({
      ...input,
      context: { entity: 'contacts', id: randomUUID() },
    }),
  ).toEqual([]);
  const selected = { ...input, original: row.token };
  const result = await evaluate(selected);
  const body = await result.json();
  if (result.status !== 200)
    throw Error(String(result.status) + JSON.stringify(body).slice(0, 240));
  expect(body.data.review.branch).toBe('employer-change-unconfirmed');
  expect(body.data.review.references).toContain(
    'crm:contacts:' + crm.contactId,
  );
  expect((await evaluate({ ...selected, source: row.source })).status).toBe(
    400,
  );
  expect((await evaluate({ ...selected, context: undefined })).status).toBe(
    409,
  );
  await crm.q
    .updateTable('crmContacts')
    .set({ jobTitle: 'Vertrieb', updatedAt: new Date().toISOString() })
    .where('id', '=', crm.contactId)
    .execute();
  expect((await evaluate(selected)).status).toBe(409);
  expect((await choices(input))[0].label).toContain('Vertrieb');
});
it.each(['demometal-employer', 'demometal-follow-up'] as const)(
  'rejects a stale %s join if the CRM row changes while reading correspondence',
  async (id) => {
    const input = subject(id);
    const [before] = await choices(input);
    const read = mailReader.readMailOriginals;
    const spy = vi
      .spyOn(mailReader, 'readMailOriginals')
      .mockImplementationOnce(async (...args) => {
        const messages = await read(...args);
        await crm.q
          .updateTable('crmContacts')
          .set({ jobTitle: id, updatedAt: new Date().toISOString() })
          .where('id', '=', crm.contactId)
          .execute();
        return messages;
      });
    try {
      const stale = await fixture.session.fetch(path, request(input));
      expect(spy).toHaveBeenCalledOnce();
      expect(stale.status).toBe(409);
      expect((await stale.json()).data).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
    const [fresh] = await choices(input);
    expect(fresh.token).not.toBe(before.token);
    expect(fresh.label).toContain(id);
    expect((await evaluate({ ...input, original: before.token })).status).toBe(
      409,
    );
    expect((await evaluate({ ...input, original: fresh.token })).status).toBe(
      200,
    );
  },
);
it('uses the assigned objection for both contact checks and invalidates it on reassignment', async () => {
  const add = await assignedInbox(fixture, crm);
  const { messageId } = await add(
    'Kontakt',
    'Bitte kontaktieren Sie mich nicht mehr.',
  );
  const selected = [];
  for (const id of ['demometal-employer', 'demometal-follow-up'] as const) {
    const input = subject(id);
    const [row] = await choices(input);
    expect(row.refs).toContain(messageId);
    const source = { ...input, original: row.token };
    selected.push(source);
    const response = await evaluate(source);
    expect(response.status).toBe(200);
    const result = (await response.json()).data;
    expect(JSON.parse(result.review.result).contactStop).toEqual({
      blocked: true,
      date: '2026-06-05',
      ref: messageId,
    });
  }
  await crm.q
    .deleteFrom('officeMessageTargets')
    .where('messageId', '=', messageId)
    .execute();
  for (const input of selected)
    expect((await evaluate(input)).status).toBe(409);
});
it('withdraws both contact checks on removal from the profile and never falls back to private data', async () => {
  const { q } = crm;
  const { profileId } = fixture;
  const binding = q
    .selectFrom('officeProfileBindings')
    .select('config')
    .where('id', '=', profileId);
  const config = JSON.parse(
    String((await binding.executeTakeFirstOrThrow()).config),
  );
  const change = async (value: object) =>
    q
      .updateTable('officeProfileBindings')
      .set({ config: JSON.stringify(value) })
      .where('id', '=', profileId)
      .execute();
  const subjects = [subject('demometal-employer'), subject('demometal-follow-up')];
  const selected = await Promise.all(
    subjects.map(async (input) => ({
      ...input,
      original: (await choices(input))[0].token,
    })),
  );
  try {
    await change({ ...config, contacts: [] });
    for (const input of subjects) expect(await choices(input)).toEqual([]);
    for (const previous of selected)
      expect((await evaluate(previous)).status).toBe(409);
    await change({ ...config, personalOnly: true });
    for (const input of subjects)
      expect((await fixture.session.fetch(path, request(input))).status).toBe(
        403,
      );
  } finally {
    await change(config);
  }
});
it('checks session, ordinary role, exact version, and withdrawal before exposing labels', async () => {
  const input = subject('demometal-employer');
  expect(
    (
      await fixture.app.fetch(
        new Request(
          origin + fixture.app.publicBasePath + '/api' + path,
          request(input),
        ),
      )
    ).status,
  ).toBe(401);
  const login = {
    email: 'originals@example.test',
    password: 'isolated-originals-password',
  };
  expect(
    (
      await mutate(fixture.session, '/users', {
        ...login,
        name: 'Sales',
        roleScopes: { app: ['crm-sales-representative'] },
      })
    ).status,
  ).toBe(201);
  const sales = await editorSession(fixture.app, login);
  expect((await sales.fetch(path, request(input))).status).toBe(403);
  for (const patch of [
    { sequence: input.sequence + 1 },
    { profileId: randomUUID() },
    { revision: input.revision + 1 },
  ]) {
    expect(
      (await fixture.session.fetch(path, request({ ...input, ...patch })))
        .status,
    ).toBe(409);
  }
  const [row] = await choices(input);
  await fixture.setRights('Tabelle lesen, Anhänge, Preis, Freigeben');
  expect([403, 409]).toContain(
    (await fixture.session.fetch(path, request(input))).status,
  );
  expect([403, 409]).toContain(
    (await evaluate({ ...input, original: row.token })).status,
  );
});
