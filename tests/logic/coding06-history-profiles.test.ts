import { moveLabels } from '../../shared/office-assignment-move.js';
import type { Label } from '../../client/c-contract.js';
import { expect, it } from 'vitest';
import {
  historyProfiles,
  historyDestinations,
} from '../../client/pages/assignment-preview/history-profiles.js';
it('keeps duplicate names distinct and intersects proposed destinations with current profile identities', () => {
  const source = {
    id: 'a',
    name: 'Post',
    scope: 'north',
    revision: 2,
    draft: false,
  };
  const target = { ...source, id: 'b', name: 'Büro' };
  const other = { ...target, id: 'c', scope: 'south' };
  const draft = { ...source, id: 'd', draft: true };
  const profiles = historyProfiles(
    [source, target, other, draft],
    [
      { id: 'north', name: 'Nord' },
      { id: 'south', name: 'Süd' },
    ],
  );
  expect(profiles.map((p) => p.name)).toEqual([
    'Post',
    'Büro · Nord',
    'Büro · Süd',
  ]);
  const move = {
    from: {
      account: 'box',
      operationId: 'op',
      profileId: 'a',
      profileRevision: 2,
    },
    targets: [source, target, other, draft].map((p) => ({
      id: p.id,
      revision: p.revision,
      name: 'Alt',
      suggested: true,
    })),
  };
  expect(historyDestinations(profiles, 'a', move)).toEqual([
    { id: 'b', revision: 2, name: 'Büro · Nord', suggested: true },
  ]);
  expect(historyDestinations(profiles, 'c', move)).toEqual([]);
  for (const id of ['a', 'b'])
    expect(
      historyDestinations(
        profiles.map((p) => (p.id === id ? { ...p, revision: 3 } : p)),
        'a',
        move,
      ),
    ).toEqual([]);
  expect(
    historyProfiles([target, { ...target, id: 'e' }], []).map((p) => p.name),
  ).toEqual(['Büro · b', 'Büro · e']);
});

it('T10 offers only complete compatible classification paths and rejects stale dependent choices', () => {
  const label = (
    kind: Label['kind'],
    id: string,
    related: string[] = [],
    active = true,
  ): Label => ({
    kind,
    id,
    name: 'Gleich',
    related,
    active,
    color: 'sand',
    icon: 'user',
  });
  const profile = {
    labels: [
      label('role', 'first', ['person', 'firm']),
      label('role', 'second', ['other', 'otherFirm']),
      label('role', 'impossible', ['person', 'otherFirm']),
      label('role', 'inactive', ['former']),
      label('contact', 'person', ['firm']),
      label('contact', 'other', ['otherFirm']),
      label('contact', 'former', [], false),
      label('company', 'firm'),
      label('company', 'otherFirm'),
    ],
  };
  const from = {
    roleId: 'old',
    contactType: 'oldContact',
    companyType: 'oldFirm',
  };
  const selected = {
    roleId: 'first',
    contactType: 'person',
    companyType: 'firm',
  };
  const result = moveLabels(profile, from, selected);
  expect(result.roles.map((l) => l.id)).toEqual(['first', 'second']);
  expect(result.people.map((l) => l.id)).toEqual(['person']);
  expect(result.firms.map((l) => l.id)).toEqual(['firm']);
  expect(result.valid).toBe(true);
  expect(
    moveLabels(profile, from, { ...selected, roleId: 'second' }).valid,
  ).toBe(false);
  expect(
    moveLabels(profile, from, { ...selected, companyType: 'otherFirm' }).valid,
  ).toBe(false);
  expect(moveLabels(profile, { roleId: 'old' }).possible).toBe(false);
  expect(moveLabels(profile, { contactType: 'oldContact' }).possible).toBe(
    false,
  );
  expect(moveLabels(profile, {}, selected).valid).toBe(false);
});

it('disambiguates matching profile prefixes when reviewing shared mail', () => {
  const base = { name: 'Service', revision: 1, scope: 'Nord', draft: false };
  expect(
    historyProfiles(
      ['12345678abc', '12345678abd'].map((id) => ({ ...base, id })),
      [],
    ).map((p) => p.name),
  ).toEqual(['Service · 12345678abc', 'Service · 12345678abd']);
});
