import path from 'node:path';
import { describeMigration } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';

register();
const collection = 'officeProfileTransferPlans';
describeMigration('202612260027_office_profile_transfer_plans', {
  sources: [
    {
      packageName: 'profile-transfer-test',
      directory: path.resolve(
        import.meta.dirname,
        '../../database/main/migrations',
      ),
    },
  ],
  up: async ({ expectCollection }) => {
    await expectCollection(collection).toHaveField('profileId', {
      nullable: false,
    });
    await expectCollection(collection).toHaveField('choices', {
      nullable: false,
    });
  },
  down: async ({ expectCollection }) => {
    await expectCollection(collection).not.toExist();
  },
});
