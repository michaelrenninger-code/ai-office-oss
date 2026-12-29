import type { Entity } from './api.js';

export type Scope = 'all' | 'mine' | 'involved' | 'pool';

export const scopes: Partial<Record<Entity, readonly Scope[]>> = {
  leads: ['all', 'mine', 'pool'],
  opportunities: ['all', 'mine'],
  companies: ['all', 'mine'],
  contacts: ['all', 'mine'],
  approvals: ['all', 'involved'],
  tasks: ['all', 'involved'],
};

export const generalReportSections = [
  'keyFigures',
  'overall',
  'reports.revenueSection',
  'monthBusiness',
  'reports.lossSection',
  'sourcesSection',
] as const;

export function reportOrigin(scope: 'mine' | 'team', section: string) {
  return scope + ':' + section;
}
// Only known report tabs can be return targets, never arbitrary URLs.
export function reportReturnPath(params: URLSearchParams) {
  const values = params.getAll('reportFrom');
  if (values.length !== 1) return;
  const [scope, section, ...extra] = values[0].split(':');
  if (extra.length || (scope !== 'mine' && scope !== 'team')) return;
  if (
    !generalReportSections.some((key) => key === section) &&
    !(scope === 'team' && ['desk_profile', 'teamSection'].includes(section))
  )
    return;
  return '/reports?' + new URLSearchParams({ scope, section }).toString();
}

export function reportListPath(
  entity: Entity,
  metric: string,
  scope: 'team' | 'mine',
  section?: string,
): string {
  const params = new URLSearchParams({
    metric,
    scope: scope === 'team' ? 'all' : 'mine',
  });
  if (section) params.set('reportFrom', reportOrigin(scope, section));
  return '/' + entity + '?' + params.toString();
}

// Public view names are independent of whether the native records come
// from one paginated list (tasks / approvals) or separate column queries.
export function listNavigation(entity: Entity, params: URLSearchParams) {
  const grouped = entity === 'tasks' || entity === 'approvals';
  const defaultScope: Scope = grouped ? 'involved' : 'all';
  const requested = params.get('scope');
  const scope =
    scopes[entity]?.find((value) => value === requested) ?? defaultScope;
  // A report or a set of search hits should show the matching rows
  // immediately, even when they all belong to the last board column.
  const results = Boolean(params.get('metric') || params.get('ids'));
  const requestedView =
    params.get('view') ?? (results || entity === 'leads' ? 'list' : null);
  const board =
    entity !== 'contacts' &&
    (requestedView === 'board' ||
      (requestedView !== 'list' &&
        requestedView !== 'calendar' &&
        (grouped || entity === 'leads' || entity === 'opportunities')));
  const cardLayout = board && grouped;
  const view =
    requestedView === 'calendar' && entity === 'tasks'
      ? 'calendar'
      : board && !cardLayout
        ? 'board'
        : 'list';
  const page = Number(params.get('page'));
  return {
    defaultScope,
    scope,
    view,
    cardLayout,
    page: Number.isSafeInteger(page) && page > 0 && page <= 1000000 ? page : 1,
    // Reports count owned records. The tasks/approvals "involved" tab
    // also includes participants, so scope the metric itself to the owner.
    ownedMetric: grouped && requested === 'mine',
  };
}

export function listSort(value: string, allowed: readonly string[]) {
  const key = value.replace(/^-/, '');
  if (!key || !allowed.includes(key)) return undefined;
  const direction: 'asc' | 'desc' = value.startsWith('-') ? 'desc' : 'asc';
  return { key, direction };
}
