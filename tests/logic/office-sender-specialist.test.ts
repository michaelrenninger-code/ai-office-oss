// @vitest-environment node
import { register } from 'tsx/esm/api';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { senderFlow } from '../setup/office-sender-flow.js';
import { expect, it, vi } from 'vitest';
import {
  inspectExportInventory,
  inspectExportPreview,
  type ExportItem,
} from '../../server/providers/crm/mail-export-inventory.js';
import { prepareSenderCase } from '../../server/providers/crm/mail-sender-specialist.js';
import { exportContext } from '../setup/office-export-preview.js';
import { checksum } from '../../server/providers/crm/mail-eml.js';
import { runTrial } from '../../server/providers/crm/office-trials.js';
import {
  data,
  editorSession,
  flows,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
register();

// Replay of the independent reviewer’s seven answers. No model or mailbox.
const decisions = new Map([
  ['A', 'ADRESSVORSCHLAG'],
  ['B', 'NUR_NACHRICHT'],
  ['C', 'SCHÜTZEN'],
  ['D', 'SCHÜTZEN'],
  ['E', 'OFFEN'],
  ['F', 'ADRESSVORSCHLAG'],
  ['G', 'OFFEN'],
]);

// Fixed, comma-free synthetic fixture only. This is not a user file reader.
async function packets() {
  const csv = await readFile(
    new URL('../fixtures/office-sender-review.csv', import.meta.url),
    'utf8',
  );
  const cases = new Map<string, { address: string; lines: string[] }>();
  const items: ExportItem[] = [];
  const aliases = new Map<string, string>();
  const exceptions: string[] = [];
  const { context, account } = exportContext();
  const own = account.address;
  for (const line of csv.trim().split(/\r?\n/u).slice(1)) {
    const [id, address, ref, subject, flag, note] = line.split(',');
    const group = cases.get(id) ?? { address, lines: [] };
    expect(address).toBe(group.address);
    group.lines.push(
      [ref, subject, flag && 'Spam-Flag', note].filter(Boolean).join(' '),
    );
    cases.set(id, group);
    if (note === 'persönliche Ausnahme') exceptions.push(address);
    if (!subject) continue;
    const raw = Buffer.from(
      [
        'From: ' + address,
        'To: ' + own,
        'Message-ID: <' + ref + '@example.test>',
        'Subject: ' + subject,
        'Date: 11 Apr 2026 10:00:00 +0200',
        ...(flag ? ['X-Spam-Flag: YES'] : []),
        '',
        'Excluded body',
      ].join('\r\n'),
    );
    const entry: ExportItem = {
      source: 'local',
      folder: 'input',
      direction: 'inbound',
      raw,
    };
    aliases.set(checksum(raw), ref);
    items.push(entry);
    if (note === 'identische Kopie') items.push({ ...entry, folder: 'copy' });
    if (note === 'Richtung widersprüchlich')
      items.push({ ...entry, direction: 'sent' });
  }
  const result = await inspectExportInventory(items, [own], exceptions);
  expect(result).toMatchObject({ distinct: 14, unresolved: 1 });
  expect(result.review).toHaveLength(6);
  const preview = await inspectExportPreview(context, items, exceptions);
  return Array.from(cases, ([id, { address, lines }]) => {
    const row = result.review.find((r) => r.address === address);
    const candidates = row?.candidates.map((key) => aliases.get(key)) ?? [];
    const kept = row?.exceptions.map((key) => aliases.get(key)) ?? [];
    const sender = preview.rows.find((r) => r.address === address);
    const review =
      sender && prepareSenderCase(context.accountId, sender.id, () => preview);
    expect(!!review).toBe(id !== 'G');
    const reference = review?.reference ?? id;
    const evidence = review?.evidence ?? 'ohne Beleg';
    const source =
      (review?.source ??
        'Absenderkennung ' + reference + '. Beleglage ' + evidence) +
      '\n' +
      lines.join('\n');
    return {
      id,
      address,
      source,
      evidence,
      reference,
      review,
      sender,
      candidates,
      kept,
      row,
    };
  });
}

it('P01/P02 submits only individual synthetic evidence to an inactive specialist trial and reads back the two eligible review suggestions', async () => {
  const inputs = await packets();
  expect(
    inputs.map(({ id, candidates, kept, row }) => [
      id,
      row?.rule,
      candidates,
      kept,
    ]),
  ).toEqual([
    ['A', 'address', ['A1', 'A2'], []],
    ['B', 'message', ['B1', 'B2'], ['B3']],
    ['C', 'none', [], ['C1', 'C2']],
    ['D', 'none', [], ['D1', 'D2']],
    ['E', 'message', ['E1', 'E2'], []],
    ['F', 'address', ['F1', 'F2'], []],
    ['G', undefined, [], []],
  ]);
  expect(inputs[4].row?.reasons).toContain('addressConflict');
  expect(inputs[3].row?.reasons).toContain('manual');
  const app = await startEditorTestApp();
  const network = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(Error('Offline'));
  try {
    const session = await editorSession(app);
    const { db, actor, flowId, profileId, saved, skills } = await senderFlow(
      app,
      session,
    );
    const proposals: string[] = [];
    for (const packet of inputs) {
      const { id, address, source, evidence, reference, review, sender } =
        packet;
      const run = async (category: string) => {
        const input = {
          flowId,
          profileId,
          revision: saved.revision,
          eventId: randomUUID(),
          trigger: 'manual',
          source,
        };
        const answer = {
          category,
          evidence,
          values: [
            {
              field: 'Absenderkennung',
              value: reference,
              quote: 'Absenderkennung ' + reference,
            },
            { field: 'Beleglage', value: evidence, quote: evidence },
          ],
        };
        let count = 0;
        let comparison: unknown;
        const report = await runTrial(
          db,
          actor,
          input,
          undefined,
          undefined,
          async (brief) => {
            const index = count++;
            expect(brief).toMatchObject({
              slot: 'abcdef00000' + index,
              action: 'Lesen',
              skills: [skills[index]],
              source: {
                kind: index === 0 ? 'Beleg' : 'Wert',
                content: index === 2 ? JSON.stringify(answer) : source,
              },
            });
            expect(brief.source.content).not.toMatch(
              /Excluded body|@|[a-f0-9]{64}/u,
            );
            if (index === 0) return { stepId: brief.stepId, text: source };
            if (index === 1)
              return { stepId: brief.stepId, text: JSON.stringify(answer) };
            comparison = JSON.parse(brief.source.content);
            return {
              stepId: brief.stepId,
              text: [reference, category, evidence].join(' · '),
            };
          },
        );
        expect(count).toBe(3);
        expect(report).toMatchObject({ status: 'completed' });
        expect(report.outputs).toHaveLength(1);
        expect(report.outputs[0].goal).toBe('O1');
        const query = new URLSearchParams({
          profileId,
          flowId,
          revision: String(saved.revision),
        });
        const history = await data<
          { eventId: string; outputs: typeof report.outputs }[]
        >(await session.fetch(flows + '/trial?' + query));
        const current = history.find((r) => r.eventId === input.eventId);
        expect(current?.outputs).toEqual(report.outputs);
        expect(current!.outputs[0].text).toBe(
          [reference, category, evidence].join(' · '),
        );
        expect(
          review?.forPersonalReview(current!.outputs[0].text),
        ).toBeUndefined();
        return review?.forPersonalReview(comparison);
      };
      const checked = await run(decisions.get(id)!);
      if (checked) {
        expect(checked).toEqual({ accountId: 'preview', senderId: sender!.id });
        proposals.push(address);
      }
      if (!['A', 'F'].includes(id))
        expect(await run('ADRESSVORSCHLAG')).toBeUndefined();
    }
    expect(proposals).toEqual([
      'angebote@example.test',
      'jackpot@example.test',
    ]);
    expect(await data(await session.fetch(flows))).toMatchObject([
      { flowId, active: false },
    ]);
    expect(network).not.toHaveBeenCalled();
  } finally {
    network.mockRestore();
    await app.close();
  }
}, 120000);

it('rechecks the current personal preview and rejects stale, ambiguous, transferred or text-only recommendations', async () => {
  const { context, account } = exportContext();
  const items = [1, 2].map((n) => ({
    source: 'local' as const,
    folder: 'sample',
    direction: 'inbound' as const,
    raw: Buffer.from(
      [
        'From: offers@example.test',
        'To: ' + account.address,
        'Date: 11 Apr 2026 10:00:00 +0200',
        'Subject: Newsletter Rabatt ' + n,
        '',
        '',
      ].join('\r\n'),
    ),
  }));
  const initial = await inspectExportPreview(context, items);
  const row = initial.rows[0];
  let current: typeof initial | undefined = initial;
  const read = () => current;
  const open = () => prepareSenderCase(account.id, row.id, read)!;
  const review = open();
  const { reference, evidence } = review;
  const result = {
    category: 'ADRESSVORSCHLAG',
    evidence,
    values: [
      {
        field: 'Absenderkennung',
        value: reference,
        quote: 'Absenderkennung ' + reference,
      },
      { field: 'Beleglage', value: evidence, quote: evidence },
    ],
  };
  const expected = { accountId: account.id, senderId: row.id };
  expect(review.forPersonalReview(result)).toEqual(expected);
  expect(review.forPersonalReview(JSON.stringify(result))).toBeUndefined();
  expect(
    review.forPersonalReview({ ...result, evidence: 'unrelated' }),
  ).toBeUndefined();
  expect(
    review.forPersonalReview({ ...result, action: 'block' }),
  ).toBeUndefined();
  expect(open().forPersonalReview(result)).toBeUndefined();
  expect(prepareSenderCase('another', row.id, read)).toBeUndefined();
  current = { ...initial, selection: { [row.id]: 'spam' } };
  expect(open().source).toContain('Spam (keine Freigabe)');
  current = { ...current, rows: [{ ...row, sentCount: 1 }] };
  expect(open().source).not.toContain('Spam (keine Freigabe)');
  expect(review.forPersonalReview(result)).toBeUndefined();
  for (const changed of [
    { ...initial, accountId: 'another' },
    { ...initial, address: 'other@example.test' },
    { ...initial, selection: { [row.id]: 'keep' as const } },
    { ...initial, rows: [] },
    { ...initial, rows: [row, row] },
    { ...initial, rows: [row, { ...row, id: '1'.repeat(32) }] },
    { ...initial, rows: [{ ...row, count: 3, candidates: 3 }] },
    {
      ...initial,
      rows: [
        { ...row, rule: 'message' as const, reasons: ['addressConflict'] },
      ],
    },
    await inspectExportPreview(context, items),
    undefined,
  ]) {
    current = changed;
    expect(review.forPersonalReview(result)).toBeUndefined();
  }
  current = structuredClone(initial);
  expect(review.forPersonalReview(result)).toEqual(expected);
  current.rows[0].exceptions = 1;
  expect(review.forPersonalReview(result)).toBeUndefined();
  expect(initial.selection).toBeUndefined();
});
