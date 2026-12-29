import { register } from 'tsx/esm/api';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { calculationResult } from '../../server/providers/crm/office-state.js';
import {
  editorSession,
  flows,
  mutate,
  origin,
} from '../playwright/office-editor-lifecycle-api.js';
import { startCoding06Activated } from './helpers/coding06-activated.js';
import { practiceCases, changedInputs } from './helpers/coding06-cases.js';
import {
  checkId,
  type CheckId,
} from '../../server/providers/crm/office-check-contract.js';

register();
let fixture: Awaited<ReturnType<typeof startCoding06Activated>>;
beforeAll(async () => {
  fixture = await startCoding06Activated();
}, 120000);
afterAll(async () => {
  await fixture?.close();
});
const path = flows + '/calculate';
function subject(id: CheckId) {
  const match = fixture.business.find((v) => v.id === id)!;
  return {
    profileId: match.profileId,
    flowId: match.flowId,
    revision: match.version.revision,
    sequence: match.version.sequence,
    source: JSON.stringify(practiceCases[id].source),
  };
}
function request(input: unknown) {
  return {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  };
}
it.each(checkId.options)(
  'evaluates %s and a changed original without a saved test or receipt',
  async (id) => {
    const input = subject(id);
    const history = async () => {
      const r = await fixture.session.fetch(
        flows +
          '/trial?' +
          new URLSearchParams({
            profileId: input.profileId,
            flowId: input.flowId,
            revision: String(input.revision),
          }),
      );
      expect(r.status).toBe(200);
      return r.json();
    };
    const before = await history();
    for (const [source, expected] of [
      [input.source, practiceCases[id]],
      [
        JSON.stringify({
          ...practiceCases[id].source,
          ...changedInputs[id].patch,
        }),
        changedInputs[id],
      ],
    ] as const) {
      const r = await fixture.session.fetch(
        path,
        request({ ...input, source }),
      );
      const body = await r.json();
      expect(r.status).toBe(200);
      expect(r.headers.get('Cache-Control')).toContain('no-store');
      const result = calculationResult.parse(body.data);
      expect(result.review.binding.id).toBe(id);
      expect(result.review.branch).toBe(expected.branch);
      expect(JSON.parse(result.review.result)).toMatchObject(expected.expected);
      expect(result.review).not.toHaveProperty('source');
    }
    expect(await history()).toEqual(before);
  },
);
it('refuses absent sessions, other roles, stale approvals, foreign inputs and missing evidence', async () => {
  const input = subject('demometal-project');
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
  const outsider = {
    email: 'office-calculation@example.test',
    password: 'isolated-office-calculation-password',
  };
  expect(
    (
      await mutate(fixture.session, '/users', {
        ...outsider,
        name: 'Gegenrolle',
        roleScopes: { app: ['crm-sales-representative'] },
      })
    ).status,
  ).toBe(201);
  const sales = await editorSession(fixture.app, outsider);
  expect((await sales.fetch(path, request(input))).status).toBe(403);
  for (const [patch, status] of [
    [{ sequence: input.sequence + 1 }, 409],
    [{ source: '{}' }, 400],
    [{ modelReply: 'override' }, 400],
    [{ source: 'x'.repeat(4001) }, 400],
  ] as const) {
    expect(
      (await fixture.session.fetch(path, request({ ...input, ...patch })))
        .status,
    ).toBe(status);
  }
  await fixture.setRights('Tabelle lesen, Anhänge, Preis, Freigeben');
  expect([403, 409]).toContain(
    (await fixture.session.fetch(path, request(input))).status,
  );
});
