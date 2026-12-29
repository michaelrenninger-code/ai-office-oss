import {
  CalendarClock,
  Files,
  Handshake,
  LayoutGrid,
  ListChecks,
  MessagesSquare,
  PackageCheck,
  ReceiptText,
} from 'lucide-react';
import type { Definition } from './office-draft.js';
import { blueprintModule, officeBlueprints } from './office-blueprints.js';

export const tasks = {
  customers: [
    Handshake,
    'Kunden & Vertrieb',
    'Customers & sales',
    [
      'ak-import',
      'ak-ranking',
      'ak-contact',
      'ak-prep',
      'ka-duplicate',
      'ka-brief',
    ],
  ],
  replies: [
    MessagesSquare,
    'Kommunikation',
    'Communication',
    ['ak-stop', 'ak-reply', 'ak-report'],
  ],
  orders: [
    PackageCheck,
    'Aufträge & Lieferung',
    'Orders & delivery',
    [
      'np-order',
      'np-quantity',
      'np-status',
      'ws-parts',
      'ws-handover',
      'ws-intake',
    ],
  ],
  prices: [
    ReceiptText,
    'Preise & Abrechnung',
    'Pricing & billing',
    ['np-invoice', 'np-price', 'np-offer', 'ka-commission'],
  ],
  dates: [
    CalendarClock,
    'Termine & Fristen',
    'Dates & deadlines',
    ['np-visit', 'ka-renew', 'pr-deadline', 'mu-return', 'mu-reserve'],
  ],
  files: [
    Files,
    'Dokumente & Verträge',
    'Documents & contracts',
    [
      'np-files',
      'pr-index',
      'pr-record',
      'pr-find',
      'ka-contract',
      'pr-revision',
    ],
  ],
  checks: [
    ListChecks,
    'Qualitätsprüfung',
    'Quality checks',
    ['ws-check', 'mu-condition'],
  ],
  other: [LayoutGrid, 'Weitere Aufgaben', 'Other tasks', []],
} as const;
export type TaskKey = keyof typeof tasks;
export const keys = Object.keys(tasks) as TaskKey[];
export function taskOf(id: string): TaskKey {
  return (
    keys.find((k) => (tasks[k][3] as readonly string[]).includes(id)) ?? 'other'
  );
}
export function savedCategory(d: Definition) {
  const b = officeBlueprints.find(
    (row) => row.kind === d.kind && row.title === d.sourceSettings?.akLabel,
  );
  if (b && (!d.moduleKey || blueprintModule(b) === d.moduleKey))
    return { task: taskOf(b.id), area: b.group };
  const assigned: Partial<
    Record<NonNullable<Definition['moduleKey']>, TaskKey>
  > = {
    acquisition: 'customers',
    contacts: 'customers',
    sales: 'customers',
    orders: 'orders',
    mail: 'replies',
    calendar: 'dates',
    tasks: 'dates',
    reports: 'checks',
    documents: 'files',
  };
  const explicit = d.moduleKey && assigned[d.moduleKey];
  if (explicit) return { task: explicit, area: '' };
  const origin = d.sourceSettings?.origin;
  const task: TaskKey =
    d.goals.includes('O4') || origin === 'E-Mail'
      ? 'replies'
      : d.goals.includes('O3') || origin === 'Dokument'
        ? 'files'
        : d.goals.includes('O5') || origin === 'Termin'
          ? 'dates'
          : origin === 'Kunde'
            ? 'customers'
            : d.goals.includes('O2')
              ? 'checks'
              : 'other';
  return { task, area: origin ?? '' };
}
