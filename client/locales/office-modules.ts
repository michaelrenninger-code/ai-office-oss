import {
  flowModuleKeys,
  type FlowModuleKey,
} from '../../shared/office-flow-modules.js';
const labels: Record<FlowModuleKey, [string, string]> = {
  acquisition: ['Kaltakquise', 'Prospecting'],
  sales: ['Vertrieb', 'Sales'],
  orders: ['Aufträge & Lieferung', 'Orders & delivery'],
  mail: ['E-Mail', 'Email'],
  calendar: ['Kalender', 'Calendar'],
  contacts: ['Firmen & Kontakte', 'Companies & contacts'],
  reports: ['Auswertungen', 'Reports'],
  tasks: ['Aufgaben', 'Tasks'],
  documents: ['Dokumente', 'Documents'],
  general: ['Allgemein', 'General'],
};
export function moduleOptions(t: (de: string, en: string) => string) {
  return flowModuleKeys.map((id) => ({ id, name: t(...labels[id]) }));
}
export function moduleName(
  key: FlowModuleKey | undefined,
  t: (de: string, en: string) => string,
) {
  return key ? t(...labels[key]) : t('Ohne Modul', 'Unassigned');
}
