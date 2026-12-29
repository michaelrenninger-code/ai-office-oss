import type { Setting } from '../../../server/providers/crm/office-b-settings.js';

// The catalog has already checked availability and current step identities.
// Dependency changes can add or withdraw questions after every proposal.
export function officeQuestions(fields: Setting[]) {
  const priority = [
    'goals',
    'instructions',
    'start',
    'event',
    'sourceSettings.origin',
    'sourceSettings.readTables',
  ];
  const order = [
    'type',
    'agent',
    'skills',
    'instruction',
    'scope',
    'action',
    'pdf',
    'model',
  ];
  const offsets = new Map<string, number>();
  for (const field of fields) {
    if (field.stepId && !offsets.has(field.stepId))
      offsets.set(field.stepId, offsets.size * (order.length + 1));
  }
  function rank(f: Setting) {
    const i = priority.indexOf(f.path);
    if (i >= 0) return i;
    if (!f.stepId) return f.stage === 2 ? Infinity : priority.length + f.stage;
    const part = order.indexOf(f.key);
    return (
      priority.length +
      2 +
      (offsets.get(f.stepId) ?? 0) +
      (part < 0 ? order.length : part)
    );
  }
  return fields.slice().sort((a, b) => rank(a) - rank(b));
}

export function officeEvents(current: string) {
  return [
    ...new Set(
      [
        'E-Mail eingegangen',
        'E-Mail erhalten',
        'Datei',
        'E-Mail gesendet',
        'CRM-Änderung',
        'Zeitplan',
        'Antwort fehlt',
        'Auswahl',
        current,
      ].filter(Boolean),
    ),
  ];
}
