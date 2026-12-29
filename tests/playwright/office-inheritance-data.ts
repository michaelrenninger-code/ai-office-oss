import {
  createAuthorization,
  permissionSetsPlugin,
  type PermissionSetStore,
} from '@nocobase/authorization';
import { expect } from '@playwright/test';

export async function inspectMembership() {
  const resource = { type: 'sample', id: 'directory' };
  const team = { type: 'team', id: 'local-group' };
  const direct = { type: 'user', id: 'alex+one' };
  const sets = [
    {
      key: 'review',
      title: 'Review team',
      grants: [{ resource, actions: [{ action: 'read' }] }],
    },
    {
      key: 'regional',
      title: 'Regional directory',
      grants: [
        { resource, actions: [{ action: 'read' }, { action: 'update' }] },
      ],
    },
  ];
  const assignments = [
    { id: 'one', permissionSet: 'review', subject: direct },
    { id: 'two', permissionSet: 'regional', subject: team },
  ];
  const reject = () => {
    throw Error('Read-only test store');
  };
  const store: PermissionSetStore = {
    list: async () => sets,
    get: async (key) => sets.find((set) => set.key === key),
    listAssignments: async (key) =>
      assignments.filter((a) => !key || key === a.permissionSet),
    findAssignments: async (subjects) =>
      assignments.filter((a) =>
        subjects.some(
          (s) => s.id === a.subject.id && s.type === a.subject.type,
        ),
      ),
    create: reject,
    update: reject,
    delete: reject,
    assign: reject,
    revoke: reject,
    withTransaction: () => store,
  };
  const auth = createAuthorization({
    plugins: [permissionSetsPlugin({ store })],
  });
  auth.resourceTypes.add({ type: resource.type, actions: ['read', 'update'] });
  auth.subjects.add('team', {
    filterActive: async (ids) => ids.filter((id) => id === team.id),
    resolveFor: async (principal) =>
      principal.id === direct.id || principal.id === 'casey' ? [team.id] : [],
  });
  const result: Record<string, unknown> = {};
  for (const id of [direct.id, 'casey', 'bea']) {
    const principal = { type: 'user', id };
    const subjects = await auth.subjects.resolveFor(principal);
    const context = auth.for({ principal, subjects });
    const matches = await store.findAssignments([principal, ...subjects]);
    const read = await context.authorize({ resource, action: 'read' });
    const update = await context.authorize({ resource, action: 'update' });
    expect(read.effect).toBe(id === 'bea' ? 'deny' : 'permit');
    expect(update.effect).toBe(id === 'bea' ? 'deny' : 'permit');
    result[id] = {
      read,
      update,
      configured: {
        unrestricted: false,
        types: [],
        resources: matches.length ? [resource] : [],
        identity: { subjects },
        sets: matches.map((a) => {
          const set = sets.find((s) => s.key === a.permissionSet)!;
          return { key: set.key, title: set.title, sources: [a.subject] };
        }),
      },
    };
  }
  const withoutTeam = auth.for({ principal: direct, subjects: [] });
  expect(await withoutTeam.can({ resource, action: 'read' })).toBe(true);
  expect(await withoutTeam.can({ resource, action: 'update' })).toBe(false);
  return result;
}
