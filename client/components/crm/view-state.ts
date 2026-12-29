import {
  parseSets,
  virtualFields,
} from '../../../server/providers/crm/column-sets.js';
import {
  amountFilterField,
  exactFields,
  rangeKeys,
} from '../../../server/providers/crm/view-filters.js';
import type { Entity } from './api.js';
import { taskInstant } from './task-calendar.js';

export function visibleColumns(
  raw: string,
  defaults: string[],
  allowed: string[],
) {
  const keys = [...new Set(raw.split(',').filter((k) => allowed.includes(k)))];
  if (!keys.length) return defaults;
  return allowed.includes('name')
    ? ['name', ...keys.filter((k) => k !== 'name')]
    : keys;
}

export function asDay(raw: string) {
  if (!/^[1-9]\d{3}-\d\d-\d\d$/.test(raw)) return undefined;
  const day = new Date(raw + 'T12:00:00');
  return Number.isFinite(+day) && dayString(day) === raw ? day : undefined;
}

export function dayString(day: Date) {
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-');
}

export function taskRange(params: URLSearchParams, zone: string) {
  const start = asDay(params.get('dueStart') ?? '');
  const end = asDay(params.get('dueEnd') ?? '');
  return {
    ...(start ? { dueFrom: taskInstant(start, [0, 0], zone) } : {}),
    ...(end ? { dueTo: taskInstant(end, null, zone) } : {}),
  };
}

export function monthQuery(
  params: URLSearchParams,
  start: number,
  end: number,
) {
  const result = new URLSearchParams(params);
  result.delete('page');
  result.set('pageSize', '100');
  const from = new Date(start - 86400000).toISOString();
  const to = new Date(end + 86400000).toISOString();
  if ((result.get('dueFrom') ?? '') < from) result.set('dueFrom', from);
  if (!result.get('dueTo') || (result.get('dueTo') ?? '') > to)
    result.set('dueTo', to);
  return result;
}

const keys = [
  'columnSets',
  'panel',
  'scope',
  'view',
  'search',
  'status',
  'ownerId',
  'source',
  'topic',
  'participantId',
  ...exactFields,
  ...rangeKeys,
  'primary',
  'employed',
  'approverId',
  'sort',
  'columns',
  'companyId',
  'leadId',
  'opportunityId',
  'contactStart',
  'contactEnd',
  'nextAction',
  'dueStart',
  'dueEnd',
  'workFocus',
];

export function savedQuery(params: URLSearchParams) {
  const clean = new URLSearchParams();
  for (const key of keys) {
    const value = params.get(key);
    if (value) clean.set(key, value);
  }
  return clean;
}

// The list omits unavailable scalar filters when it builds its request.
// Refuse to open a preset whose remaining filters would select other records.
export function viewFiltersAvailable(
  query: URLSearchParams,
  entity: Entity,
  fields: ReadonlySet<string>,
  relations: readonly string[],
  sortFields: readonly string[],
  canPlan: boolean,
) {
  const hasAny = (keys: readonly string[]) =>
    keys.some((key) => query.has(key));
  const sets = parseSets(query.get('columnSets'));
  if (!sets) return false;
  if (
    Object.keys(sets).some(
      (key) =>
        key !== 'work' && !virtualFields.includes(key) && !fields.has(key),
    )
  )
    return false;
  if (
    [...exactFields, 'primary', 'source', 'employed'].some(
      (key) => query.has(key) && !fields.has(key),
    )
  )
    return false;
  if (
    query.has('status') &&
    !fields.has(entity === 'opportunities' ? 'stage' : 'status')
  )
    return false;
  if (
    ['companyId', 'leadId', 'opportunityId'].some(
      (key) => query.has(key) && !relations.includes(key),
    )
  )
    return false;
  if (
    hasAny(['minimum', 'maximum']) &&
    (!query.has('currency') || !fields.has(amountFilterField(entity)))
  )
    return false;
  if (hasAny(['closeFrom', 'closeTo']) && !fields.has('expectedCloseAt'))
    return false;
  if (hasAny(['dueStart', 'dueEnd']) && !fields.has('dueAt')) return false;
  if (hasAny(['nextAction', 'contactStart', 'contactEnd']) && !canPlan)
    return false;

  const sort = query.get('sort');
  return !sort || sortFields.includes(sort.replace(/^-/, ''));
}

export function applyView(next: URLSearchParams, query: string) {
  for (const key of [
    ...keys,
    'page',
    'metric',
    'ids',
    'found',
    'month',
    'focusPage',
  ])
    next.delete(key);
  savedQuery(new URLSearchParams(query)).forEach((value, key) =>
    next.set(key, value),
  );
}

export function viewKey(path: string, user: string, entity: string) {
  return JSON.stringify(['crm.views.v1', path, user, entity]);
}

export function readViews(raw: string | null): [string, string][] {
  const data: unknown = JSON.parse(raw ?? '[]');
  if (!Array.isArray(data)) throw new Error('Invalid views');
  return data.map((item: unknown) => {
    if (
      !Array.isArray(item) ||
      item.length !== 2 ||
      typeof item[0] !== 'string' ||
      typeof item[1] !== 'string'
    )
      throw new Error('Invalid view');
    return [item[0], item[1]];
  });
}

export function overviewLinks(
  canRead: (
    entity: 'opportunities' | 'companies' | 'tasks',
    key: string,
  ) => boolean,
  companyUpdatedKey = 'fields.updatedAt',
) {
  const links: { path: string; labels: string[] }[] = [];
  if (canRead('opportunities', 'stage'))
    links.push({
      path: '/opportunities?view=list&scope=all&metric=open',
      labels: ['pipeline'],
    });
  if (canRead('tasks', 'dueAt') && canRead('tasks', 'status')) {
    links.push({
      path: '/tasks?view=list&scope=all&status=open&metric=todayTasks',
      labels: ['todayTasks'],
    });
    links.push({
      path: '/tasks?view=list&scope=all&status=open&metric=overdueTasks',
      labels: ['overdueTasks'],
    });
  }
  if (canRead('companies', 'updatedAt') && canRead('companies', 'status'))
    links.push({
      path: '/companies?view=list&scope=all&status=customer&sort=-updatedAt',
      labels: ['entities.companies', 'options.customer', companyUpdatedKey],
    });
  return links;
}

// Apply after saved views and the DEMOMETAL projection so headers and cells stay in sync.
export function companyColumnOrder(keys: string[]) {
  const website = keys.includes('demometalProfile') ? 'demometalProfile' : 'website';
  if (!keys.includes(website)) return keys;
  const rest = keys.filter((key) => key !== 'website' && key !== 'demometalProfile');
  const updated = rest.indexOf('updatedAt');
  rest.splice(updated < 0 ? rest.length : updated, 0, website);
  return rest;
}
