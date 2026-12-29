import type { Label, Profile } from './c-contract.js';
import { blankProfile } from './c-transfer.js';
import type { TransferText } from './locales/c-transfer.js';

export const examples = {
  representative: {
    description: 'representativeHint',
    labels: [
      ['manufacturerA', 'company'],
      ['manufacturerB', 'company'],
      ['orderNumber', 'field', 'manufacturerA'],
      ['orderNumber', 'field', 'manufacturerB'],
    ],
  },
  private: {
    description: 'privateHint',
    labels: [
      ['hobby', 'area'],
      ['protectedCase', 'area'],
      ['deadline', 'field', 'protectedCase'],
      ['address', 'field', 'hobby'],
      ['address', 'field', 'protectedCase'],
    ],
  },
  customers: {
    description: 'customersHint',
    labels: [
      ['offer', 'field'],
      ['product', 'field'],
      ['salutation', 'field'],
      ['unit', 'field'],
    ],
  },
} as const satisfies Record<
  string,
  {
    description: Parameters<TransferText>[0];
    labels: readonly (readonly [
      Parameters<TransferText>[0],
      Label['kind'],
      Parameters<TransferText>[0]?,
    ])[];
  }
>;

export type Example = keyof typeof examples;

export function exampleProfile(key: Example, text: TransferText): Profile {
  const entries = examples[key].labels;
  const labels = entries.map(([name, kind, related], index) => ({
    id: key + ':' + index,
    name: text(name),
    kind,
    active: true,
    icon: '',
    color: '',
    related: related
      ? [key + ':' + entries.findIndex(([id]) => related === id)]
      : [],
  }));
  return {
    ...blankProfile,
    id: key,
    revision: 1,
    name: text(key),
    labels,
  };
}
