import { createUuid } from '@nocobase/app-client';
import type { Label, Profile } from '../../c-contract.js';
import { blankProfile } from '../../c-transfer.js';
import { editorText, type EditorWord } from '../../locales/c-editor.js';

type FieldName = Extract<EditorWord, `cfg${string}`>;
type Field = readonly [FieldName, Label['kind'], ...FieldName[]];
type Preset = {
  key: string;
  name: EditorWord;
  description: EditorWord;
  icon: string;
  color: string;
  fields: readonly Field[];
};

export const profilePresets = [
  {
    key: 'representative',
    name: 'representativeProfile',
    description: 'representativeConfig',
    icon: 'sales',
    color: 'copper',
    fields: [
      ['cfgMaker', 'company'],
      ['cfgDealer', 'company'],
      ['cfgOrder', 'field', 'cfgMaker'],
      ['cfgTerritory', 'area', 'cfgDealer'],
    ],
  },
  {
    key: 'keyAccounts',
    name: 'accountsProfile',
    description: 'accountsConfig',
    icon: 'partnership',
    color: 'navy',
    fields: [
      ['cfgPurchasing', 'contact'],
      ['cfgDecisionMaker', 'role', 'cfgPurchasing'],
      ['cfgAgreement', 'area', 'cfgDecisionMaker'],
      ['cfgRenewal', 'field', 'cfgAgreement'],
    ],
  },
  {
    key: 'workshop',
    name: 'workshopProfile',
    description: 'workshopConfig',
    icon: 'industry',
    color: 'clay',
    fields: [
      ['cfgServiceOrder', 'area'],
      ['cfgSerial', 'field', 'cfgServiceOrder'],
      ['cfgTechnician', 'role', 'cfgServiceOrder'],
      ['cfgSignoff', 'field', 'cfgTechnician', 'cfgServiceOrder'],
    ],
  },
  {
    key: 'private',
    name: 'privateProfile',
    description: 'privateConfig',
    icon: 'private',
    color: 'umber',
    fields: [
      ['cfgPrivatePerson', 'contact'],
      ['cfgHousehold', 'area'],
      ['cfgCaseFile', 'area'],
      ['cfgDeadline', 'field', 'cfgCaseFile'],
      ['cfgReceipt', 'field', 'cfgHousehold'],
    ],
  },
  {
    key: 'demopoly',
    name: 'visitsProfile',
    description: 'visitsConfig',
    icon: 'nature',
    color: 'sandstone',
    fields: [
      ['cfgBranch', 'company'],
      ['cfgTerritory', 'area', 'cfgBranch'],
      ['cfgVisit', 'role', 'cfgTerritory'],
      ['cfgNotes', 'field', 'cfgVisit'],
      ['cfgNextVisit', 'field', 'cfgBranch', 'cfgVisit'],
    ],
  },
  {
    key: 'prospecting',
    name: 'acquisitionProfile',
    description: 'acquisitionConfig',
    icon: 'contacts',
    color: 'aubergine',
    fields: [
      ['cfgProspect', 'company'],
      ['cfgBuyer', 'contact', 'cfgProspect'],
      ['cfgOrigin', 'field', 'cfgProspect'],
      ['cfgRestriction', 'field', 'cfgBuyer'],
    ],
  },
] as const satisfies readonly Preset[];

export type ProfilePresetKey = (typeof profilePresets)[number]['key'];

export function createProfileFromPreset(
  key: ProfilePresetKey,
  language?: string,
): Profile {
  const preset: Preset = profilePresets.find((item) => item.key === key)!;
  const text = editorText(language);
  const ids = new Map(preset.fields.map(([name]) => [name, createUuid()]));
  return {
    ...structuredClone(blankProfile),
    ...(key === 'private' ? { personalOnly: true as const } : {}),
    icon: preset.icon,
    color: preset.color,
    name: text(preset.name),
    subtitle: text(preset.description),
    labels: preset.fields.map(([name, kind, ...references]) => ({
      id: ids.get(name)!,
      name: text(name),
      kind,
      icon: 'neutral',
      color: preset.color,
      active: true,
      related: references.map((reference) => ids.get(reference)!),
    })),
  };
}
