import path from 'node:path';
import { describeMigration } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
register();
describeMigration('202612290001_office_acq_projects', {
  sources: [
    {
      packageName: 'project-test',
      directory: path.resolve(
        import.meta.dirname,
        '../../database/main/migrations',
      ),
    },
  ],
  up: async ({ expectCollection }) => {
    const table = expectCollection('officeAcqProjects');
    await table.toHaveIndex(['ownerId', 'profileId', 'nameKey']);
    await table.toHaveField('definition', { type: 'json', nullable: false });
    await table.toHaveField('history', { type: 'json', nullable: false });
  },
  down: async ({ expectCollection }) => {
    await expectCollection('officeAcqProjects').not.toExist();
    await expectCollection('officeAcqMembers').toHaveField('companyId', {
      nullable: false,
    });
  },
});
