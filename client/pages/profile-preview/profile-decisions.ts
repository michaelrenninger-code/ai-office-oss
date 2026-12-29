import type { Catalog, Choice, Profile } from '../../c-contract.js';
import type { EditorText } from '../../locales/c-editor.js';
import { describeDesign } from './profile-design-options.js';

export const stations = [
  ['name', 'subtitle', 'scope', 'design'],
  ['kinds', 'related'],
  ['accounts', 'tasks'],
  ['companies', 'contacts', 'domains', 'excluded'],
] as const;
export type Decision = (typeof stations)[number][number];

export function scopeChange(scope: string): Partial<Profile> {
  return {
    scope,
    tasks: [],
    companies: [],
    contacts: [],
    accounts: [],
    domains: [],
    excluded: [],
  };
}

export function choicesFor(
  field: Decision,
  p: Profile,
  catalog: Catalog,
): Choice[] {
  switch (field) {
    case 'scope':
      return catalog.scopes;
    case 'accounts':
      return catalog.accounts;
    case 'tasks':
      return (catalog.tasks ?? []).filter(
        (task) => !task.companyId || p.companies.includes(task.companyId),
      );
    case 'contacts':
    case 'companies':
      return catalog[field].filter((row) => row.scope === p.scope);
    default:
      return [];
  }
}

export function profileDecisions(p: Profile, catalog: Catalog, officeText: EditorText) {
  function decision(key: Decision) {
    let value: unknown;
    let summary: string[];
    switch (key) {
      case 'scope':
        value = p.scope;
        summary = p.scope
          ? [
              catalog.scopes.find((row) => row.id === p.scope)?.name ??
                officeText('notAvailable'),
            ]
          : [];
        break;
      case 'accounts':
      case 'tasks':
      case 'companies':
      case 'contacts': {
        const ids = p[key] ?? [];
        value = [p.scope, ids, key === 'tasks' ? p.companies : undefined];
        const choices = choicesFor(key, p, catalog);
        summary = ids.map(
          (id) =>
            choices.find((row) => row.id === id)?.name ?? officeText('notAvailable'),
        );
        break;
      }
      case 'kinds':
        value = p.labels.map(({ related: _related, ...label }) => label);
        summary = p.labels.map((label) => label.name + ' · ' + officeText(label.kind));
        break;
      case 'related':
        value = p.labels.map(({ id, related }) => [id, related]);
        summary = p.labels.flatMap((label) =>
          label.related.map(
            (id) =>
              label.name +
              ' → ' +
              (p.labels.find((target) => target.id === id)?.name ??
                officeText('notAvailable')),
          ),
        );
        break;
      case 'design':
        value = [p.icon, p.color, p.motif, p.logo];
        summary = describeDesign(p, officeText);
        break;
      case 'domains':
      case 'excluded':
        value = [p.scope, p[key]];
        summary = p[key];
        break;
      default:
        value = p[key] ?? '';
        summary = [p[key] ?? ''];
    }
    return {
      key,
      snapshot: JSON.stringify(value),
      summary: summary.filter(Boolean).join(', ') || officeText('noData'),
    };
  }
  return stations.map((station) => station.map(decision));
}
