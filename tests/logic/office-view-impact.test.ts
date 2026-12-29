import { expect, it } from 'vitest';
import { viewImpact } from '../../scripts/office-view-impact.mjs';

it('traces shared controls through both consumers, cycles and dynamic routes without hiding gaps', () => {
  const files = [
    'client/routes.ts',
    'client/components/field.tsx',
    'client/pages/a.tsx',
    'client/pages/b.tsx',
    'client/pages/c.tsx',
    'client/theme/main.css',
  ];
  const [routes, field, a, b, c, theme] = files;
  const edges = [
    [a, '#components/field'],
    [b, '../components/field.js'],
    [field, '../pages/a.js'],
    [routes, './pages/a.js'],
    [routes, './pages/b.js'],
    [routes, undefined],
  ];
  const views = [
    { id: 'one', roots: [a], routes: ['/items/:id', '/items'] },
    { id: 'other', roots: [c], routes: ['/settings/users'] },
  ];
  const result = viewImpact(files, edges, views, [field, 'removed.tsx']);
  expect(result.affected).toEqual(['one']);
  expect(result.routes).toEqual(['/items', '/items/:id']);
  expect(result.unassigned).toContain(b);
  expect(result.unresolved).toContain(routes);
  expect(result.unknownInputs).toContain('removed.tsx');
  expect(
    viewImpact([...files, 'client/styles.css'], edges, views, [
      'client/styles.css',
    ]).affected,
  ).toEqual(['one', 'other']);
  expect(viewImpact(files, edges, views, [theme]).affected).toEqual([
    'one',
    'other',
  ]);
});
