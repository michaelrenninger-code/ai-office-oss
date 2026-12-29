import * as crmReader from '../../server/providers/crm/office-original-crm.js';
import * as campaignReader from '../../server/providers/crm/office-original-crm-campaign.js';
import { originalScenarios } from './helpers/coding06-original-scenarios.js';
import { register } from 'tsx/esm/api';

import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { flows, origin } from '../playwright/office-editor-lifecycle-api.js';
import { startCoding06Activated } from './helpers/coding06-activated.js';
import {
  assignedInbox,
  originalTables,
  projectTables,
  bindOriginalCompany,
} from './helpers/coding06-originals.js';

import { originalsResult } from '../../server/providers/crm/office-state.js';
import type { CheckId } from '../../server/providers/crm/office-check-contract.js';

register();
let add: Awaited<ReturnType<typeof assignedInbox>>;
let table: Awaited<ReturnType<typeof originalTables>>;
let fixture: Awaited<ReturnType<typeof startCoding06Activated>>;
let crm: Awaited<ReturnType<typeof bindOriginalCompany>>;
beforeAll(async () => {
  fixture = await startCoding06Activated(false);
  crm = await bindOriginalCompany(fixture);
  add = await assignedInbox(fixture, crm);
  table = await originalTables(fixture, crm);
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
async function outcome(input: object, branch: string) {
  const rows = await choices(input);
  expect(rows).toHaveLength(1);
  const selected = { ...input, original: rows[0].token };
  const r = await evaluate(selected);
  const body = await r.json();
  if (r.status !== 200)
    throw Error(String(r.status) + JSON.stringify(body).slice(0, 240));
  expect(body.data.review.branch).toBe(branch);
  return selected;
}
async function changeDuringJoin(
  input: object,
  mail: { messageId: string },
  campaign = false,
) {
  const change = async () =>
    crm.q
      .updateTable('mailMessages')
      .set({ subject: 'Andere Fassung' })
      .where('id', '=', mail.messageId)
      .execute();
  const read = crmReader.readCrmOriginals;
  const decide = campaignReader.readCampaignDecisions;
  const spy = campaign
    ? vi
        .spyOn(campaignReader, 'readCampaignDecisions')
        .mockImplementationOnce(async (...args) => {
          const result = await decide(...args);
          await change();
          return result;
        })
    : vi
        .spyOn(crmReader, 'readCrmOriginals')
        .mockImplementationOnce(async (...args) => {
          const result = await read(...args);
          await change();
          return result;
        });
  try {
    const stale = await fixture.session.fetch(path, request(input));
    expect(spy).toHaveBeenCalledOnce();
    expect(stale.status).toBe(409);
    expect((await stale.json()).data).toBeUndefined();
  } finally {
    spy.mockRestore();
  }
}
it('joins the selected drawing request to the exact project, preserving ambiguous alternatives', async () => {
  const mail = await add(
    'Anfrage Nord',
    'Bitte prüfen Sie die offene Menge.\nZeichnungsnummer: Z42\nZeichnungsindex: C',
  );
  const input = { ...subject('demometal-project'), mail };
  expect(await choices(input)).toEqual([]);
  // No project tables yet. Even that empty join must detect stale mail.
  await changeDuringJoin(input, mail);
  await crm.q
    .updateTable('mailMessages')
    .set({ subject: 'Anfrage Nord' })
    .where('id', '=', mail.messageId)
    .execute();
  const { drawings, projects } = await projectTables(table);
  await changeDuringJoin(input, mail);
  await outcome(input, 'project-question');
  const drawing = await drawings.add({
    'drawing.number': 'Z42',
    'drawing.revision': 'C',
  });
  const row = {
    'project.drawing': drawing,
    'project.number': 'P47',
    'project.date': '2026-03-10',
    'project.status': 'open',
  };
  const otherDrawing = await drawings.add({
    'drawing.number': 'Z99',
    'drawing.revision': 'A',
  });
  const otherProject = await projects.add({
    ...row,
    'project.drawing': otherDrawing,
    'project.number': 'P99',
  });
  await projects.add(row);
  const [picked] = await choices(input);
  for (const id of [otherDrawing, otherProject])
    expect(JSON.stringify(picked)).not.toContain(id);
  const selected = await outcome(input, 'project-quantity-question');
  await projects.add({ ...row, 'project.number': 'P48' });
  expect((await evaluate(selected)).status).toBe(409);
  await outcome(input, 'project-selection');
});
it('compares company evidence, then reopens the uncertainty on a conflicting verified claim', async () => {
  const input = {
    ...subject('demometal-potenzial'),
    context: { entity: 'companies', id: crm.companyId },
  };
  const { claim } = await originalScenarios({
    fixture,
    crm,
    table,
    add,
  }).potential();
  const pick = async () => {
    const rows = await choices(input);
    const row =
      rows.find((v) => JSON.parse(v.source).contactId === crm.contactId) ??
      rows[0];
    const r = await evaluate({ ...input, original: row.token });
    expect(r.status).toBe(200);
    const result = (await r.json()).data.review;
    return { branch: result.branch, values: JSON.parse(result.result) };
  };
  expect((await pick()).branch).toBe('potential-open');
  await claim('part-class', 'Verbindungselemente', 'company', 'A');
  expect((await pick()).branch).toBe('potential-supported');
  await claim('part-class', 'Andere Teileklasse');
  const result = await pick();
  expect(result.branch).toBe('potential-open');
  expect(result.values.claims).toEqual(
    expect.arrayContaining(
      ['group', 'grade-c', 'conflict'].map((status) =>
        expect.objectContaining({ status }),
      ),
    ),
  );
});
it('replays a classified response without a second mark and keeps personal flags', async () => {
  const { q, reply, inquiry, classify, preview } = await originalScenarios({
    fixture,
    crm,
    table,
    add,
  }).campaign();
  await changeDuringJoin(inquiry, inquiry.mail, true);
  const open = await outcome(inquiry, 'review');
  await classify(inquiry.mail.messageId, 'inquiry');
  expect((await evaluate(open)).status).toBe(409);
  const received = await outcome(inquiry, 'paused');
  expect((await preview()).evidence).toMatchObject([
    { id: inquiry.mail.messageId, kind: 'inquiry' },
  ]);
  const repeat = await evaluate(received);
  expect(
    JSON.parse((await repeat.json()).data.review.result).steps.at(-1),
  ).toMatchObject({ state: 'paused', count: 1 });
  await q
    .updateTable('mailMessages')
    .set({ text: 'Bitte Unterlagen zu Produkt B.' })
    .where('id', '=', inquiry.mail.messageId)
    .execute();
  expect((await evaluate(received)).status).toBe(409);
  await outcome(inquiry, 'review');
  expect((await preview()).evidence[0]).not.toHaveProperty('kind');
  await classify(inquiry.mail.messageId, 'inquiry');
  expect((await preview()).evidence).toMatchObject([
    { id: inquiry.mail.messageId, kind: 'inquiry' },
  ]);
  const renewed = await outcome(inquiry, 'paused');
  await classify(inquiry.mail.messageId, 'inquiry');
  const confirmed = await evaluate(renewed);
  expect(confirmed.status).toBe(200);
  expect(
    JSON.parse((await confirmed.json()).data.review.result).steps.at(-1),
  ).toMatchObject({ state: 'paused', count: 1 });
  const stop = await reply(
    'Bitte kontaktieren Sie mich nicht mehr.',
    '2026-06-06T07:00:00.000Z',
  );
  await classify(stop.mail.messageId, 'optOut');
  const blocked = await outcome(stop, 'blocked');
  const final = await evaluate(blocked);
  expect(
    JSON.parse((await final.json()).data.review.result).steps.at(-1),
  ).toMatchObject({ state: 'blocked', count: 2 });
  const flags = await q
    .selectFrom('mailMessages')
    .select(['starred', 'todo'])
    .where('id', '=', inquiry.mail.messageId)
    .executeTakeFirstOrThrow();
  expect([!!flags.starred, !!flags.todo]).toEqual([true, true]);
});
it('reconstructs the open order from independent position, cancellation and dated document originals', async () => {
  const { insert, documents } = await originalScenarios({
    fixture,
    crm,
    table,
    add,
  }).calloff();
  const input = { ...subject('np-calloff'), mail: documents[0] };
  // A full document set can exceed the editor's manual text limit. It must
  // be re-read through the locator without accepting an oversized text body.
  for (let i = 1; i <= 13; i++)
    await insert('Avis', '02 ' + i + ' t 2026-05-05');
  const [whole] = await choices(input);
  expect(whole.source.length).toBeGreaterThan(4000);
  expect(JSON.parse(whole.source).lines).toMatchObject([
    { lineId: '01' },
    { lineId: '02' },
    { lineId: '03' },
  ]);
  expect(
    (await evaluate({ ...subject('np-calloff'), source: whole.source })).status,
  ).toBe(400);
  const selected = await outcome(input, 'open');
  const result = await evaluate(selected);
  expect(
    JSON.parse((await result.json()).data.review.result).positions,
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        lineId: '01',
        received: 22,
        open: 0,
        unbilled: 0,
      }),
      expect.objectContaining({
        lineId: '02',
        received: 12,
        open: 10,
        unbilled: 12,
      }),
      expect.objectContaining({
        lineId: '03',
        received: 6,
        open: 0,
        unbilled: 6,
        cancelled: 16,
      }),
    ]),
  );
  await insert('Rechnung', '02 1250 kg 2026-05-05');
  const reconciled = await outcome(input, 'open');
  const updated = await evaluate(reconciled);
  expect(
    JSON.parse((await updated.json()).data.review.result).positions,
  ).toContainEqual(
    expect.objectContaining({
      lineId: '02',
      unit: 't',
      received: 12,
      unbilled: 10.75,
    }),
  );
  await insert('Lieferung', '02 11 t 2026-05-05', '2026-05-06T10:00:00Z');
  expect((await evaluate(selected)).status).toBe(409);
  await outcome(input, 'excess');
  await insert('Rechnung', '02 10 l 2026-05-05');
  await outcome(input, 'clarification');
});
it('checks the complete itinerary against real bound appointments without rescheduling', async () => {
  const { tasks, companyId, q } = await originalScenarios({
    fixture,
    crm,
    table,
    add,
  }).tour();
  const input = {
    ...subject('np-visit-change'),
    context: { entity: 'companies', id: companyId },
  };
  const [row] = await choices(input);
  const calendar = { taskId: tasks[1], start: '2027-01-12T14:00:00.000Z' };
  expect(row.calendar).toEqual(calendar);
  const anchored = { ...subject('np-visit-change'), calendar };
  expect(
    await choices({ ...anchored, calendar: { ...calendar, taskId: tasks[0] } }),
  ).toEqual([]);
  const selected = await outcome(anchored, 'conflict');
  const result = await evaluate(selected);
  expect(JSON.parse((await result.json()).data.review.result)).toMatchObject({
    missingMinutes: 25,
    earliestStart: '2027-01-12T13:40:00.000Z',
  });
  const task = await q
    .selectFrom('crmTasks')
    .select('dueAt')
    .where('id', '=', tasks[1])
    .executeTakeFirstOrThrow();
  expect(new Date(String(task.dueAt)).toISOString()).toBe(
    '2027-01-12T14:00:00.000Z',
  );
  await q
    .updateTable('crmTasks')
    .set({ dueAt: '2027-01-12T14:10:00.000Z' })
    .where('id', '=', tasks[1])
    .execute();
  expect((await evaluate(selected)).status).toBe(409);
  expect(await choices(input)).toEqual([]);
});
it('reopens the exact local certificate at its cited page and rejects a withdrawn archive grant', async () => {
  const { archive, certificate } = await originalScenarios({
    fixture,
    crm,
    table,
    add,
  }).batch();
  const context = {
    ...subject('np-batch'),
    context: { entity: 'companies', id: crm.companyId },
  };
  expect(await choices(context)).toEqual([]);
  await certificate('Z5', 'v1', 'C30');
  const absent = await outcome(context, 'clarification');
  const mail = await certificate('Z4', 'v1', 'C3');
  expect((await evaluate(absent)).status).toBe(409);
  const selected = await outcome({ ...subject('np-batch'), mail }, 'match');
  const result = await evaluate(selected);
  expect(JSON.parse((await result.json()).data.review.result)).toMatchObject({
    documentId: 'Z4',
    version: 'v1',
    location: 'Seite 4, Zeile 1',
  });
  await certificate('Z4', 'v2', 'C3');
  expect((await evaluate(selected)).status).toBe(409);
  const conflict = await outcome(context, 'clarification');
  await crm.q
    .deleteFrom('userPreferences')
    .where('id', '=', archive.grant)
    .execute();
  expect([403, 409]).toContain((await evaluate(conflict)).status);
  expect(await choices(context)).toEqual([]);
});
it('changes only the internal comparison after a condition is confirmed and closes it on price withdrawal', async () => {
  const { mail, order, conditions } = await originalScenarios({
    fixture,
    crm,
    table,
    add,
  }).price();
  const input = { ...subject('np-antwort'), mail };
  const compare = async (internalSelection: string, perUnit: string) => {
    const selected = await outcome(input, 'compared');
    const result = await evaluate(selected);
    expect(JSON.parse((await result.json()).data.review.result)).toMatchObject({
      internalSelection,
      perUnit,
      customerDraft: null,
    });
    return selected;
  };
  const before = await compare('a1', '438.50');
  await conditions.add({
    'answer.condition.order': order,
    'answer.condition.id': 'three-trucks',
    'answer.condition.confirmed': true,
    'answer.condition.from': '2026-04-21T09:00',
    'answer.condition.until': '2026-04-30T09:00',
  });
  expect((await evaluate(before)).status).toBe(409);
  const after = await compare('b1', '432.25');
  await fixture.setRights('Tabelle lesen, Mailtext, Anhänge, Freigeben');
  expect([403, 409]).toContain((await evaluate(after)).status);
  expect([403, 409]).toContain(
    (await fixture.session.fetch(path, request(input))).status,
  );
});
