import path from 'node:path';
import { describeMigration } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
register();
describeMigration('202612290002_office_acq_runs', {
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
    const table = expectCollection('officeAcqRuns');
    await table.toHaveIndex(['ownerId', 'projectId', 'revision']);
    await table.toHaveField('result', { type: 'json', nullable: false });
  },
  down: async ({ expectCollection }) => {
    await expectCollection('officeAcqRuns').not.toExist();
    await expectCollection('officeAcqMembers').toHaveField('companyId', {
      nullable: false,
    });
  },
});
