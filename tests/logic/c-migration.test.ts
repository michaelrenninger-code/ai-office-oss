import path from 'node:path';
import { describeMigration } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
register();
const tables = [
  'officeProfileBindings',
  'officeMessageTargets',
  'officeAssignmentLog',
];
describeMigration('202612260023_office_profile_bindings', {
  sources: [
    {
      packageName: 'profile-test',
      directory: path.resolve(
        import.meta.dirname,
        '../../database/main/migrations',
      ),
    },
  ],
  up: async ({ expectCollection }) => {
    for (const t of tables)
      await expectCollection(t).toHaveField('ownerId', { nullable: false });
  },
  down: async ({ expectCollection }) => {
    for (const t of tables) await expectCollection(t).not.toExist();
  },
});
