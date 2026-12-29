import { it, expect } from 'vitest';
import {
  fixesFor,
  reviewRules,
} from '../../client/pages/settings/office-diagnosis.js';
import { reviewCatalog } from '../../client/pages/settings/office-audit-rules.js';
import type { Version } from '../../client/pages/settings/office-draft.js';
const v: Version = {
  flowId: 'x',
  revision: 2,
  definition: {
    kind: 'workflow',
    name: 'Belege',
    profileId: 'x',
    profileName: 'A',
    goals: ['O3'],
    start: 'both',
    event: 'E-Mail eingegangen',
    instructions: 'PDF mit Bestellpositionen prüfen',
    mapping: [],
  },
};
it('retains the declared review and evidence references', () => {
  expect(new Set(reviewCatalog.rules.map((r) => r.id)).size).toBe(57);
  for (const r of reviewCatalog.rules) {
    expect(r.require).toBeTruthy();
    expect(r.suggest).toBeTruthy();
    expect(r.tests.length).toBeGreaterThan(0);
  }
});
it('traces customer, mail and connection dependencies for a document workflow', () => {
  const ids = reviewRules('Rechnung doppelt', v).map((r) => r.id);
  expect(ids).toEqual(
    expect.arrayContaining([
      'AgentFlow',
      'Skills',
      'Order',
      'Identity',
      'Attachment',
      'Service',
      'Tile',
      'Event',
      'Once',
      'Review',
    ]),
  );
  expect(ids).not.toContain('RuleOnly');
  expect(ids).not.toContain('Chat');
});
it('does not silently recommend a grant or manufacture account names', () => {
  const fields = {
    '2.0': { Konto: '', Ablage: '', 'Name je Version': 'Original' },
  };
  const checks = fixesFor('Originale überschrieben', fields);
  expect(checks.map((f) => f.field)).toEqual([
    'Name je Version',
    'Ablage',
    'Konto',
  ]);
  expect(checks[2].after).toBeUndefined();
  expect(checks[0].after).toBe('{id}_{version}');
  expect(fields['2.0'].Ablage).toBe('');
});
it('makes no change suggestion for a matching value or an ambiguous question', () => {
  const fields = { '3.0': { 'Diktat anbieten': 'Ja' } };
  expect(
    fixesFor('Kann ich das Diktat behalten?', fields)[0].after,
  ).toBeUndefined();
  expect(fixesFor('Diktat?', fields)[0].after).toBeUndefined();
  expect(fixesFor('Diktat ausschalten', fields)[0].after).toBe('Nein');
});
it('makes every catalog rule reachable by a matching review without returning all rules for unrelated questions', () => {
  const ids = (
    q: string,
    kind: Version['definition']['kind'],
    goals: string[],
  ) =>
    reviewRules(q, {
      ...v,
      definition: { ...v.definition, kind, goals, instructions: '', event: '' },
    }).map((x) => x.id);
  const hits = new Set([
    ...ids(
      'Wissen über Anhänge und Summen, Rollen, Aufbewahrung, Zeitzone, Termin, Kunde, Recherche, Sicherheit, Rückfrage, Wartefrist, Lieferwunsch, Benachrichtigung, Schema, Modell und Entscheidung',
      'workflow',
      ['O2', 'O3', 'O4', 'O5', 'O6'],
    ),
    ...ids('Fachchat im Postfach, Diktat', 'chat', ['O1']),
    ...ids('Serie mit Zeitplan, Filter', 'automation', ['O1']),
  ]);
  expect(
    reviewCatalog.rules.map((r) => r.id).filter((k) => !hits.has(k)),
  ).toEqual([]);
  expect(ids('', 'automation', ['O1'])).not.toEqual(
    expect.arrayContaining(['Schema', 'AI', 'Branch']),
  );
  expect(ids('', 'automation', ['O1'])).not.toContain('Write');
});
it('includes dependencies stored only in structured steps', () => {
  const ids = reviewRules('', {
    ...v,
    definition: {
      ...v.definition,
      instructions: '',
      event: '',
      steps: ['Entscheidung', 'Agent', 'Warten', 'Rückfrage'].map((type) => ({
        type,
        id: type,
        instruction: '',
        scope: [],
        agent: '',
        model: '',
        action: '',
        pdf: type === 'Agent',
        rule: '',
        yes: '',
        no: '',
        many: '',
        days: 1,
        stop: '',
        after: '',
      })),
    },
  }).map((r) => r.id);
  expect(ids).toEqual(
    expect.arrayContaining([
      'Provider',
      'Branch',
      'Question',
      'Wait',
      'Lifetime',
      'Knowledge',
    ]),
  );
});
