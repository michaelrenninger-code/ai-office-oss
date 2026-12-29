import path from 'node:path';
import { describeMigration } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
register();
const tables = ['officeProfileShares'];
describeMigration('202612260028_office_profile_shares', {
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
