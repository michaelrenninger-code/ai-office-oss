import {
  parseSets,
  virtualFields,
} from '../../../server/providers/crm/column-sets.js';
import { exactFields } from '../../../server/providers/crm/view-filters.js';
import { ruleFor } from '../../../server/providers/crm/work-insights.js';
import type { Entity } from './api.js';
import { viewFiltersAvailable } from './view-state.js';

const directConditions = [
  ...exactFields, 'primary', 'companyId', 'leadId', 'opportunityId',
  'closeFrom', 'closeTo',
];

const mappedConditions = {
  status: 'status',
  ownerId: 'ownerId',
  source: 'source',
  employed: 'employed',
  topic: 'topic',
  approverId: 'approverId',
  participantId: 'participantId',
  minimum: 'minimum',
  maximum: 'maximum',
  dueStart: 'dueFrom',
  dueEnd: 'dueTo',
  contactStart: 'contactFrom',
  contactEnd: 'contactTo',
  nextAction: 'nextAction',
} as const;

// Recheck the address on every metadata revision. A view is also an ordinary
// link, so this check works for older bookmarks and browser history.
export function appliedListViewState({
  entity,
  url,
  request,
  fields,
  relations,
  columns,
  taskFields,
  directory,
}: {
  entity: Entity;
  url: URLSearchParams;
  request: URLSearchParams;
  fields: ReadonlySet<string>;
  relations: readonly string[];
  columns: readonly string[];
  taskFields: ReadonlySet<string>;
  directory: 'ready' | 'pending' | 'unavailable';
}): 'ready' | 'pending' | 'unavailable' {
  if (
    !viewFiltersAvailable(url, entity, fields, relations, columns, true) ||
    directConditions.some((key) => url.get(key) && !request.get(key)) ||
    Object.entries(mappedConditions).some(
      ([key, target]) => url.get(key) && !request.get(target),
    )
  )
    return 'unavailable';

  const fieldFor = {
    ownerId: 'ownerId',
    participantId: 'internalParticipants',
    approverId: 'approverId',
    topic: 'topic',
  };
  if (
    Object.entries(fieldFor).some(
      ([key, field]) => url.get(key) && !fields.has(field),
    ) ||
    (url.get('ownerId') && url.get('ownerId') !== request.get('ownerId')) ||
    (entity !== 'tasks' &&
      entity !== 'approvals' &&
      url.get('columns')?.split(',').some((key) => !columns.includes(key)))
  )
    return 'unavailable';

  if (url.get('nextAction') || url.get('contactStart') || url.get('contactEnd')) {
    const link = entity === 'leads' ? 'leadId' : 'opportunityId';
    if (
      !taskFields.has(link) ||
      !taskFields.has('status') ||
      (url.get('nextAction') && !taskFields.has('dueAt')) ||
      ((url.get('contactStart') || url.get('contactEnd')) && !taskFields.has('completedAt'))
    )
      return 'unavailable';
  }

  const sets = parseSets(request.get('columnSets'));
  const focus = url.get('workFocus');
  if (!sets || (focus && !ruleFor(entity, focus)))
    return 'unavailable';
  if (sets.companyId && !relations.includes('companyId')) return 'unavailable';
  if (sets.work) {
    const rule = sets.work.length === 1 && ruleFor(entity, sets.work[0]);
    if (!rule || Object.keys(rule).some((field) => !fields.has(field)))
      return 'unavailable';
  }
  if (Object.keys(sets).some((field) => virtualFields.includes(field)))
    return directory;
  return 'ready';
}
