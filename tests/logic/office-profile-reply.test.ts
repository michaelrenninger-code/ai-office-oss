import { expect, it } from 'vitest';
import { parseProfileReply } from '../../server/providers/crm/c-profile-planner.js';

const area = {
  name: 'Material',
  fields: [{ name: 'Gewicht', type: 'Dezimalzahl' }],
};
const proposal = {
  name: 'Lager',
  areas: [
    area,
    { name: 'Prüfung', fields: [{ name: 'Termin', type: 'Datum' }] },
  ],
};
it('binds the fields of each proposed table only to that area and retains questions', () => {
  const parsed = parseProfileReply(proposal);
  expect(parsed).toMatchObject({
    labels: [
      { key: 'area0', kind: 'area', name: 'Material' },
      { key: 'field0_0', related: ['area0'], type: 'Dezimalzahl' },
      { key: 'area1', kind: 'area', name: 'Prüfung' },
      { key: 'field1_0', related: ['area1'], type: 'Datum' },
    ],
  });
  expect(
    parseProfileReply({
      question: 'Prüfung separat?',
      reason: 'Eigener Termin',
      choices: [
        { label: 'Ja', consequence: 'Zwei Tabellen', plan: proposal },
        {
          label: 'Nein',
          consequence: 'Nur Material',
          plan: { ...proposal, areas: [area] },
        },
      ],
      recommended: 0,
    }),
  ).toMatchObject({
    choices: [
      { plan: parsed },
      { plan: { labels: [{ name: 'Material' }, { name: 'Gewicht' }] } },
    ],
  });
});
it('rejects mixed formats, effectful settings, oversized plans and untyped columns', () => {
  for (const payload of [
    { ...proposal, labels: [] },
    { ...proposal, activate: true },
    { ...proposal, areas: Array(17).fill(area) },
    { ...proposal, areas: [{ ...area, fields: [{ name: 'Preis' }] }] },
    {
      ...proposal,
      areas: [
        { ...area, fields: [{ name: 'Preis', type: 'Text', id: 'external' }] },
      ],
    },
  ])
    expect(() => parseProfileReply(payload)).toThrow();
});
