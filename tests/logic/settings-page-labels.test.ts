import { expect, it } from 'vitest';
import { settingsPageLabel } from '../../client/locales/settings/page-labels.js';

it('aligns German settings titles with the navigation', () => {
  expect(settingsPageLabel('de-DE', '/settings/roles')).toBe('Rollen und Berechtigungen');
  expect(settingsPageLabel('de', '/settings/authentication')).toBe('Authentifizierung');
  for (const area of ['me', 'settings']) {
    expect(settingsPageLabel('de-CH', '/' + area + '/api-keys')).toBe('API-Schlüssel');
  }
});

it('preserves native translations and detail titles', () => {
  expect(settingsPageLabel('en-US', '/settings/roles')).toBeUndefined();
  expect(settingsPageLabel(undefined, '/settings/roles')).toBeUndefined();
  expect(settingsPageLabel('de-DE', '/settings/roles/1')).toBeUndefined();
  expect(settingsPageLabel('de-DE', '/contacts')).toBeUndefined();
});
