import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { sourceDefaults } from '../../client/pages/settings/office-draft.js';
import { profileChange } from '../../client/pages/settings/office-editor-settings.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';

it('B7-P05 verwirft beim Profilwechsel die bisherige Auslöserbindung, während der Quellentwurf erhalten bleibt', () => {
  const profileId = randomUUID();
  const profileNext = randomUUID();
  const original = flowDefinition.parse({
    name: 'Synthetische Prüfung',
    profileId,
    profileName: 'Ursprungsmandat',
    kind: 'automation',
    start: 'event',
    event: 'CRM-Änderung',
    goals: ['O1'],
    mapping: [],
    instructions: 'Beleg prüfen',
    sourceSettings: {
      ...sourceDefaults,
      origin: 'Kunde',
      readTables: ['profile:' + randomUUID()],
      before: 'Offen',
      after: 'Geklärt',
      trigger: {
        event: 'CRM-Änderung',
        tenantId: 'altes-mandat',
        sourceId: 'alte-testquelle',
        owner: 'alter-testbearbeiter',
      },
    },
  });
  const switched = flowDefinition.parse({
    ...original,
    profileId: profileNext,
    profileName: 'Zielmandat',
    ...profileChange(original),
  });
  expect(switched.profileId).toBe(profileNext);
  expect(switched.start).toBe('event');
  expect(switched.event).toBe('CRM-Änderung');
  expect(switched.sourceSettings).toMatchObject({
    readTables: [],
    before: '',
    after: '',
  });
  expect(switched.sourceSettings?.trigger).toBeUndefined();
  expect(original.sourceSettings?.trigger).toMatchObject({
    tenantId: 'altes-mandat',
    sourceId: 'alte-testquelle',
    owner: 'alter-testbearbeiter',
  });
});
