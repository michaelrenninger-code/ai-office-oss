import { describe, expect, it } from 'vitest';
import {
  listNavigation,
  listSort,
  reportListPath,
  reportReturnPath,
} from '../../client/components/crm/list-navigation.js';
import { presentDecisionItems } from '../../client/components/crm/inbox-decision-presentation.js';
import { openOnRowClick } from '../../client/components/crm/row-open.js';
import type { MouseEvent } from 'react';

describe('CRM navigation', () => {
  for (const entity of [
    'leads',
    'companies',
    'opportunities',
    'contacts',
    'tasks',
    'approvals',
  ] as const) {
    it('keeps the team and personal report separate for ' + entity, () => {
      for (const scope of ['team', 'mine'] as const) {
        const url = new URL(
          reportListPath(entity, 'test', scope),
          'https://example.test',
        );
        expect(url.pathname).toBe('/' + entity);
        expect(url.searchParams.get('metric')).toBe('test');
        const result = listNavigation(entity, url.searchParams);
        expect(result).toMatchObject({ view: 'list', cardLayout: false });
        expect(result.scope).toBe(
          scope === 'team'
            ? 'all'
            : entity === 'tasks' || entity === 'approvals'
              ? 'involved'
              : 'mine',
        );
        expect(result.ownedMetric).toBe(
          scope === 'mine' && ['tasks', 'approvals'].includes(entity),
        );
      }
    });
  }
  it('opens search hits as rows and respects an explicit board switch', () => {
    const params = new URLSearchParams('ids=a,b');
    expect(listNavigation('tasks', params).cardLayout).toBe(false);
    expect(listNavigation('leads', params).view).toBe('list');
    params.set('view', 'board');
    expect(listNavigation('tasks', params).cardLayout).toBe(true);
    expect(listNavigation('leads', params).view).toBe('board');
    expect(listNavigation('tasks', new URLSearchParams()).cardLayout).toBe(
      true,
    );
  });
  it('restores table, page, order and scope from the URL', () => {
    const params = new URLSearchParams(
      'scope=pool&view=list&page=3&sort=-updatedAt',
    );
    expect(listNavigation('leads', params)).toMatchObject({
      scope: 'pool',
      view: 'list',
      page: 3,
    });
    expect(listSort(params.get('sort')!, ['updatedAt'])).toEqual({
      key: 'updatedAt',
      direction: 'desc',
    });
    expect(listSort('hidden', ['name'])).toBeUndefined();
  });
  it('uses the correct data source for each view', () => {
    const params = new URLSearchParams('view=board');
    expect(listNavigation('contacts', params).view).toBe('list');
    expect(listNavigation('approvals', params)).toMatchObject({
      view: 'list',
      cardLayout: true,
    });
    expect(listNavigation('tasks', params)).toMatchObject({
      view: 'list',
      cardLayout: true,
    });
    expect(listNavigation('leads', params).view).toBe('board');
    params.set('view', 'calendar');
    expect(listNavigation('tasks', params)).toMatchObject({
      view: 'calendar',
      cardLayout: false,
    });
  });
  it('ignores malformed pages and unsupported scopes', () => {
    for (const page of ['0', '-3', '1.2', 'abc', 'Infinity', '1e20']) {
      expect(
        listNavigation(
          'contacts',
          new URLSearchParams('scope=pool&page=' + page),
        ),
      ).toMatchObject({ page: 1, scope: 'all' });
    }
  });
  it('filters suggestions without mutating the source', () => {
    const rows = [
      { entity: 'tasks', createdAt: '2026-03-01' },
      { entity: 'leads', createdAt: '2026-05-01' },
      { entity: 'tasks', createdAt: '2026-04-01' },
    ] as const;
    expect(
      presentDecisionItems(rows, 'tasks', 'newest', (r) => r.entity, 'de'),
    ).toEqual([rows[2], rows[0]]);
    expect(rows[0].createdAt).toBe('2026-03-01');
  });
  it('does not open a second record when a nested link is clicked', () => {
    const row = document.createElement('div');
    const link = document.createElement('a');
    row.append(link);
    const opened: string[] = [];
    const select = openOnRowClick('/contacts/1', (path) => opened.push(path));
    for (const target of [link, row])
      select({
        button: 0,
        target,
        currentTarget: row,
      } as unknown as MouseEvent<HTMLElement>);
    expect(opened).toEqual(['/contacts/1']);
  });
});

it('starts directories in the overview and keeps explicit board links', () => {
  for (const entity of ['leads', 'companies', 'contacts'] as const) {
    expect(listNavigation(entity, new URLSearchParams()).view).toBe('list');
  }
  expect(listNavigation('leads', new URLSearchParams('view=board')).view).toBe(
    'board',
  );
});

it('restores only unambiguous report sections with the original scope', () => {
  for (const scope of ['mine', 'team'] as const) {
    const url = new URL(
      reportListPath('tasks', 'completedThisMonth', scope, 'monthBusiness'),
      'https://example.test',
    );
    url.searchParams.set('scope', 'all');
    expect(reportReturnPath(url.searchParams)).toBe(
      '/reports?scope=' + scope + '&section=monthBusiness',
    );
  }
  for (const value of [
    'mine:teamSection',
    'mine:desk_profile',
    'team://other',
    'wrong:overall',
    'team:overall:',
    'team:unknown',
    'team:overall&reportFrom=team:keyFigures',
  ])
    expect(
      reportReturnPath(new URLSearchParams('reportFrom=' + value)),
    ).toBeUndefined();
});
