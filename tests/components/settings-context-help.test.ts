import { describe, expect, it } from 'vitest';
import { settingsHelpFor } from '../../client/layouts/components/settings-help-copy.js';

describe('AI OFFICE settings presentation help', () => {
  it.each([
    ['/settings/automation/schedules/executions', 'de-DE', 'Geplante Aufgaben'],
    ['/settings/skills/', 'en-US', 'Skills'],
    ['/settings/database-explorer', 'de-DE', 'Datenbank-Explorer'],
    ['/me/preferences', 'de-DE', 'Persönliche Präferenzen'],
  ])('describes the existing page %s in %s', (path, locale, title) => {
    expect(settingsHelpFor(path, locale)?.[0]).toBe(title);
  });

  it.each([
    '/settings/models-extra',
    '/settings/unknown',
    '/settings',
    '/mail',
  ])('does not invent a help page for %s', (path) =>
    expect(settingsHelpFor(path, 'de-DE')).toBeUndefined(),
  );

  it('does not replace other languages with German or English copy', () => {
    expect(settingsHelpFor('/settings/models', 'fr-FR')?.[0]).toBe(
      'Services de modèles IA',
    );
    expect(settingsHelpFor('/settings/models', 'fi-FI')).toBeUndefined();
  });
});
