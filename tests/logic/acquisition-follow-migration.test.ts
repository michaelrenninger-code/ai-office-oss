import path from 'node:path';
import { describeMigration } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
register();
describeMigration('202612290003_office_acq_follow', {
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
    const table = expectCollection('officeAcqFollow');
    await table.toHaveIndex(['projectId', 'ownerId']);
    await table.toHaveField('runId', { type: 'string', nullable: false });
  },
  down: async ({ expectCollection }) => {
    await expectCollection('officeAcqFollow').not.toExist();
    await expectCollection('officeAcqMembers').toHaveField('companyId', {
      nullable: false,
    });
  },
});
