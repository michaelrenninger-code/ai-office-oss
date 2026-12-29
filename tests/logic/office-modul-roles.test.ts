// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createCrmUserRoleScope } from '../../server/providers/crm/user-roles.js';
import { permittedPreview } from '../../server/providers/crm/office-grants.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import { randomUUID } from 'node:crypto';
it('uses native permission assignments for inherited and personal access and rejects removal, disabling or deletion of the last administrator', async () => {
  const assignments = [
    { permissionSet: 'root', subject: { type: 'user', id: 'first' } },
    { permissionSet: 'member', subject: { type: 'authenticated', id: '*' } },
    {
      permissionSet: 'crm-sales-manager',
      subject: { type: 'user', id: 'second' },
    },
  ];
  const replaceSubjectAssignments = vi.fn();
  const permissionSets = {
    listAssignments: async () => assignments,
    replaceSubjectAssignments,
    withTransaction: () => permissionSets,
  };
  const roles = createCrmUserRoleScope({ permissionSets } as never);
  const connection = {} as never;
  const inherited = roles.hasAuthenticatedDefaultAccess;
  if (typeof inherited !== 'function') throw Error('Missing role resolver');
  expect(await inherited()).toBe(true);
  expect(
    await roles.getMany!(['first', 'second', 'third'], connection),
  ).toEqual({ first: ['root'], second: ['crm-sales-manager'], third: [] });
  await expect(roles.replace('first', [], connection)).rejects.toThrow(
    /last administrator/,
  );
  await expect(roles.assertCanDisable!('first', connection)).rejects.toThrow(
    /last administrator/,
  );
  await expect(
    roles.assertCanDelete!('first', 'second', connection),
  ).rejects.toThrow(/last administrator/);
  expect(replaceSubjectAssignments).not.toHaveBeenCalled();
  assignments.push({
    permissionSet: 'root',
    subject: { type: 'user', id: 'second' },
  });
  await roles.replace('first', ['member'], connection);
  expect(replaceSubjectAssignments).toHaveBeenCalledWith(
    expect.objectContaining({ permissionSets: ['member'] }),
  );
  assignments.splice(1, 1);
  expect(await inherited()).toBe(false);
});
it('does not turn a separate approval right into a write right', () => {
  const d = flowDefinition.parse({
    profileId: randomUUID(),
    profileName: 'Werk',
    name: 'Aufgabe',
    instructions: 'Erstellen',
    goals: ['O5'],
    kind: 'automation',
    start: 'manual',
    event: '',
    mapping: [],
  });
  const rights = (role: string, actions: string) => ({
    'Rolle der Testperson': role,
    'Aktionen je Profil': actions,
  });
  expect(permittedPreview(d, rights('Team', 'Freigeben'))).toBe(false);
  expect(permittedPreview(d, rights('Leser', 'Freigeben, Aufgabe'))).toBe(
    false,
  );
  expect(permittedPreview(d, rights('Team', 'Aufgabe'))).toBe(true);
});
