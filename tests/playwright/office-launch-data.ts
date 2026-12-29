import {
  sourceDefaults,
  type Version,
} from '../../client/pages/settings/office-draft.js';
import type { TriggerSource } from '../../client/pages/settings/office-trigger-settings.js';
import type { TriggerConfig } from '../../server/providers/crm/office-trigger.js';

const configurations: TriggerConfig[] = [
  { event: 'E-Mail eingegangen', sourceId: 'test-mailbox' },
  { event: 'E-Mail gesendet', sourceId: 'test-mailbox' },
  { event: 'Datei', sourceId: 'test-folder' },
  { event: 'CRM-Änderung', sourceId: 'test-table' },
  {
    event: 'Zeitplan',
    owner: 'operator-a',
    zone: 'Europe/Berlin',
    date: '2026-10-25',
    dst: 'Auslassen',
  },
  {
    event: 'Antwort fehlt',
    sourceId: 'test-mailbox',
    owner: 'operator-a',
    zone: 'Europe/Berlin',
  },
];

export const profileId = 'c0d0b188-e8e9-4cec-a841-33d9e8bc5c70';
export const versions: Version[] = configurations.map((trigger, index) => {
  const sourceSettings: TriggerSource = {
    ...sourceDefaults,
    akView: '9',
    origin:
      trigger.event === 'Datei'
        ? 'Dokument'
        : trigger.event === 'CRM-Änderung'
          ? 'Tabelle'
          : trigger.event === 'Zeitplan'
            ? 'Termin'
            : 'E-Mail',
    fileSource: trigger.event === 'Datei' ? trigger.sourceId : undefined,
    before: trigger.event === 'CRM-Änderung' ? 'Offen' : '',
    after: trigger.event === 'CRM-Änderung' ? 'Geprüft' : '',
    repeat: 'Einmalig',
    time: '02:30',
    wait: 1,
    trigger,
  };
  return {
    flowId: 'ebbdb7ef-02a8-47a2-9662-38d6022654a' + index,
    revision: 1,
    sequence: 1,
    active: true,
    definition: {
      name: 'Probe ' + trigger.event,
      profileName: 'Testprofil',
      profileId,
      event: trigger.event,
      start: trigger.event === 'Antwort fehlt' ? 'both' : 'event',
      kind: 'automation',
      instructions: 'Beleg prüfen',
      goals: ['O1'],
      mapping: [],
      sourceSettings,
    },
  };
});

export function corrected(version: Version): Version {
  const settings: TriggerSource | undefined = version.definition.sourceSettings;
  const config = settings?.trigger;
  if (!settings || config?.event !== 'Antwort fehlt') return version;
  const sourceSettings: TriggerSource = {
    ...settings,
    trigger: { ...config, owner: 'operator-b' },
  };
  return {
    ...version,
    revision: 2,
    sequence: 2,
    definition: { ...version.definition, sourceSettings },
  };
}
