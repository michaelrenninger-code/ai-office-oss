// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
vi.mock('@nocobase/app-client', () => ({
  createUuid: () => crypto.randomUUID(),
}));
import {
  begin,
  inspect,
  prepare,
  sections,
  update,
} from '../../client/pages/settings/office-recipe.js';
import {
  templates,
  fields,
} from '../../client/pages/settings/office-templates.js';
import { fresh, kinds } from '../../client/pages/settings/office-draft.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
it('converts all 24 examples to private draft definitions', () => {
  let count = 0;
  for (const [i, t] of templates.entries())
    for (const entry of t.groups.flatMap((g) => g.entries)) {
      const r = begin(entry);
      const d = prepare(
        {
          ...fresh(kinds[i]).definition,
          profileName: 'Lokal',
          profileId: randomUUID(),
        },
        r,
      );
      expect(flowDefinition.parse(d).recipe?.id).toBe(entry.id);
      for (const [, keys] of sections(d.kind, r))
        for (const k of keys) expect(fields[k]).toBeDefined();
      count++;
    }
  expect(count).toBe(24);
});
it('keeps filters and context restrictions local to each copy', () => {
  const original = begin(templates[0].groups[0].entries[0]);
  expect(inspect('automation', original).ok).toBe(true);
  for (const [k, v] of [
    ['exclude', 'angebot'],
    ['fileName', 'angebot.txt'],
    ['access', 'Anhang'],
    ['addresses', 'test@example.org'],
  ]) {
    expect(inspect('automation', update(original, k, v)).ok).toBe(false);
  }
  expect(inspect('automation', original).ok).toBe(true);
  const chat = update(
    begin(templates[2].groups[0].entries[0]),
    'context',
    'Vertrieb',
  );
  expect(chat.values.scope).toEqual([]);
  expect(inspect('chat', chat).ok).toBe(false);
  expect(inspect('chat', update(chat, 'scope', 'Kontakte')).ok).toBe(true);
});
it('limits source bytes, identities and versions in the saved recipe', () => {
  const source = {
    id: randomUUID(),
    name: 'Anhang',
    version: 2,
    read: false,
    text: 'ö'.repeat(32768),
  };
  const recipe = {
    ...begin(templates[1].groups[0].entries[0]),
    sources: [source],
    prompts: ['Vorher', 'Nachher'],
  };
  const definition = prepare(
    { ...fresh('workflow').definition, profileName: 'Muster' },
    recipe,
  );
  expect(flowDefinition.parse(definition).recipe).toEqual(recipe);
  for (const sources of [
    [{ ...source, text: source.text + 'a' }],
    [{ ...source, version: 0 }],
    [source, { ...source, name: 'Andere' }],
    [source, { ...source, id: randomUUID(), name: ' ANHANG ' }],
  ])
    expect(
      flowDefinition.safeParse({
        ...definition,
        recipe: { ...recipe, sources },
      }).success,
    ).toBe(false);
});
it('T61 refuses malformed times from older drafts and accepts the corrected value', () => {
  const r = update(
    begin(templates[0].groups[0].entries[0]),
    'startKind',
    'Zeitplan',
  );
  for (const t of ['99:99', '24:00', '12:60', ''])
    expect(inspect('automation', update(r, 'time', t))).toMatchObject({
      ok: false,
      field: 'time',
    });
  expect(inspect('automation', update(r, 'time', '09:00')).ok).toBe(true);
});
