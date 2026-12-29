import {
  sourceDefaults,
  outputDefaults,
  type Version,
} from '../../client/pages/settings/office-draft.js';
import type { TriggerSource } from '../../client/pages/settings/office-trigger-settings.js';
import type { OfficeTable } from '../../server/providers/crm/office-audit.js';

const table = '070c6c1a-38f7-4720-899a-090e66b492c4';
const field = '4efc160e-87c2-44bc-96e4-4a2bb0011f57';
const binding = { table, field, type: 'Text' };
const sourceSettings: TriggerSource = {
  ...sourceDefaults,
  trigger: { event: 'E-Mail eingegangen', sourceId: 'test-mailbox' },
};
export const version: Version = {
  flowId: '279553fc-d310-4bbe-9ed1-ee9d657448ad',
  revision: 3,
  sequence: 3,
  active: true,
  definition: {
    name: 'Synthetische Aktionsprobe',
    profileName: 'Testprofil',
    profileId: '2207eb90-f828-4c9f-b2ab-65861ae034c2',
    start: 'event',
    event: 'E-Mail eingegangen',
    kind: 'automation',
    instructions: 'Beleg prüfen',
    goals: ['O2', 'O3', 'O4', 'O5'],
    sourceSettings,
    outputSettings: {
      ...outputDefaults,
      communication: 'Postfachentwurf',
      recipient: 'review@example.invalid',
    },
    mapping: [
      {
        source: 'Testbestellungen.Position',
        table: 'Testbestellungen',
        field: 'Position',
        binding,
        sourceBinding: binding,
      },
    ],
  },
};
export const targetTable: OfficeTable = {
  id: 'profile:' + table,
  name: 'Testbestellungen',
  read: ['Position'],
  update: ['Position'],
  readable: [{ id: field, name: 'Position', type: 'Text' }],
  bindings: [{ id: field, name: 'Position', type: 'Text' }],
};
