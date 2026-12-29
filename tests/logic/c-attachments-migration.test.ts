import path from 'node:path';
import { describeMigration } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';

register();
describeMigration('202612260026_office_profile_attachments', {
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
    await expectCollection('officeProfileAttachments').toHaveField(
      'historyId',
      { nullable: false },
    );
    await expectCollection('officeProfileAttachments').toHaveField('payload', {
      nullable: true,
    });
    await expectCollection('officeProfileHistory').toHaveField('ownerId', {
      nullable: false,
    });
  },
  down: async ({ expectCollection }) => {
    await expectCollection('officeProfileAttachments').not.toExist();
    await expectCollection('officeProfileHistory').toHaveField('ownerId', {
      nullable: false,
    });
  },
});
