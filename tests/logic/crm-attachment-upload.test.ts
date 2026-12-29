// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { driveManagerToken } from '@nocobase/app-server/drive';
import { createTestApp } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { expect, it, vi } from 'vitest';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

const origin = 'http://localhost';
const seller = 'crm-sales-representative';
const operationKey = () => Date.now() + '.' + randomUUID();
const uploadPath = '/attachments/upload?entity=companies';
type Attachment = { id: string; filename: string; contentUrl: string };
type UploadFile = { body: string; name: string; type: string };
const sample = {
  body: 'Synthetic original',
  name: 'review.txt',
  type: 'text/plain',
};
const second = {
  ...sample,
  body: 'Second synthetic original',
  name: 'notes.txt',
};

async function setup(onTestFinished: (cleanup: () => Promise<void>) => void) {
  const storage = await mkdtemp(join(tmpdir(), 'crm-attachment-native-'));
  onTestFinished(() => rm(storage, { recursive: true, force: true }));
  const app = await createTestApp({
    createServer: createStandaloneServer,
    connections: ['main'],
    env: {
      ...process.env,
      NOCOBASE_TEST_DB_DIALECT: 'sqlite',
      APP_SAMPLE_DATA: 'false',
      OFFICE_SAMPLE_ROUND: '0',
      OFFICE_ACQUISITION_IMPORT: '0',
      AI_OFFICE_PREVIEW_AUTOLOGIN: 'false',
      AI_OFFICE_RAILWAY_CLEAR_SAMPLES: '0',
    },
    config: {
      app: { publicOrigin: origin },
      auth: {
        secret: 'isolated-crm-attachment-upload-secret-at-least-32-characters',
        trustedOrigins: [origin],
      },
      users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
      drive: {
        default: 'local',
        disks: {
          local: { driver: 'fs', location: storage, visibility: 'private' },
        },
      },
      notification: {
        channels: {
          'system-email': {
            type: 'smtp',
            host: 'localhost',
            port: 465,
            secure: true,
            auth: { user: 'test@example.test', pass: 'test-password' },
            from: 'test@example.test',
          },
        },
      },
    },
  });
  onTestFinished(() => app.close());
  const admin = await signIn(app, DEFAULT_ADMIN_CREDENTIALS);
  async function person(name: string) {
    const credentials = {
      email: name + '@example.test',
      password: 'synthetic-attachment-password',
    };
    const response = await sendJson(admin, '/users', {
      ...credentials,
      name,
      roleScopes: { app: [seller] },
    });
    expect(response.status).toBe(201);
    return signIn(app, credentials);
  }
  return {
    admin,
    person,
    storage,
    disk: app.application.container.resolve(driveManagerToken).use('local'),
    q: app.connection.query,
  };
}

function sendJson(
  user: TestSession,
  path: string,
  value: unknown,
  method = 'POST',
) {
  return user.fetch(path, {
    method,
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': operationKey(),
    },
    body: JSON.stringify(value),
  });
}

function upload(
  user: TestSession,
  key: string | undefined,
  files: UploadFile[] = [sample, second],
  path = uploadPath,
  expectedUserId: string | null = user.user.id,
) {
  const body = new FormData();
  if (expectedUserId !== null) body.set('expectedUserId', expectedUserId);
  for (const { body: bytes, name, type } of files)
    body.append('file', new File([bytes], name, { type }));
  return user.fetch(path, {
    method: 'POST',
    headers: {
      Origin: origin,
      ...(key !== undefined && { 'Idempotency-Key': key }),
    },
    body,
  });
}

async function saved(response: Response): Promise<Attachment[]> {
  const payload = await response.json();
  expect({ status: response.status, error: payload.error }).toEqual({
    status: 201,
    error: undefined,
  });
  return payload.data;
}

async function createCompany(user: TestSession, name: string) {
  const response = await sendJson(user, '/companies', { name });
  expect(response.status).toBe(201);
  return (await response.json()).data.id as string;
}

it('replays the same authorized native upload after a lost response and binds the whole multipart target', async ({
  onTestFinished,
}) => {
  const { admin, person, storage, q } = await setup(onTestFinished);
  const user = await person('attachment-uploader');
  const other = await person('attachment-other');
  const companyId = await createCompany(user, 'Synthetic upload record');
  const otherRecord = await createCompany(
    user,
    'Another synthetic upload record',
  );
  const target = uploadPath + '&recordId=' + companyId;
  const key = operationKey();
  const original = await upload(user, key, [sample, second], target);
  expect(original.status).toBe(201);
  await original.body?.cancel();
  const alreadyStored = await q
    .selectFrom('crmFiles')
    .select(['id', 'filename'])
    .execute();
  expect(alreadyStored).toHaveLength(2);
  const replay = await saved(await upload(user, key, [sample, second], target));
  expect(replay).toEqual(
    [sample, second].map((file) => {
      const id = alreadyStored.find(
        (record) => record.filename === file.name,
      )?.id;
      return {
        id,
        filename: file.name,
        contentUrl: expect.stringMatching(
          new RegExp('/attachments/' + id + '/content$'),
        ),
      };
    }),
  );
  expect(
    await saved(await upload(user, key, [sample, second], target)),
  ).toEqual(replay);
  for (const [parts, path] of [
    [[{ ...sample, body: 'Changed bytes' }, second], target],
    [[{ ...sample, type: 'application/octet-stream' }, second], target],
    [[{ ...sample, name: 'renamed.txt' }, second], target],
    [[second, sample], target],
    [[sample, second], '/attachments/upload?entity=contacts'],
    [[sample, second], uploadPath + '&recordId=' + otherRecord],
  ] as const) {
    const refused = await upload(user, key, [...parts], path);
    expect(refused.status).toBe(409);
  }
  expect(
    (await upload(other, key, [sample, second], target, user.user.id)).status,
  ).toBe(409);
  for (const [index, attachment] of replay.entries()) {
    const path = '/attachments/' + attachment.id + '/content';
    expect(await (await user.fetch(path)).text()).toBe(
      [sample, second][index].body,
    );
    expect((await other.fetch(path)).status).toBe(404);
  }
  expect(await readdir(join(storage, 'objects'))).toHaveLength(2);
  const own = await saved(await upload(other, key, [sample, second], target));
  expect(own.map((attachment) => attachment.id)).not.toEqual(
    replay.map((attachment) => attachment.id),
  );
  expect(
    await saved(await upload(other, key, [sample, second], target)),
  ).toEqual(own);

  const changed = await sendJson(
    admin,
    '/users/' + user.user.id,
    { roleScopes: { app: [] } },
    'PATCH',
  );
  expect(changed.status).toBe(200);
  expect((await upload(user, key, [sample, second], target)).status).toBe(403);
  expect(
    await q.selectFrom('crmFileUploads').select('id').execute(),
  ).toHaveLength(4);
});

it('serializes competing attempts and refuses to repeat an uncertain native write', async ({
  onTestFinished,
}) => {
  const { person, storage, disk, q } = await setup(onTestFinished);
  const user = await person('attachment-retry');
  const key = operationKey();
  const concurrent = await Promise.all([upload(user, key), upload(user, key)]);
  const accepted = concurrent.find((response) => response.status === 201);
  if (!accepted) throw Error('Expected the winning request');
  const result = await saved(accepted);
  const other = concurrent.find((response) => response !== accepted)!;
  if (other.status === 201) expect(await saved(other)).toEqual(result);
  else {
    expect(other.status).toBe(409);
    expect((await other.json()).error.reason).toBe(
      'ATTACHMENT_UPLOAD_OUTCOME_UNKNOWN',
    );
    expect(await saved(await upload(user, key))).toEqual(result);
  }
  expect(await readdir(join(storage, 'objects'))).toHaveLength(2);

  const unknownKey = operationKey();
  const write = disk.putStream.bind(disk);
  const put = vi
    .spyOn(disk, 'putStream')
    .mockImplementationOnce(async (...args) => {
      await write(...args);
      throw Error('Synthetic loss of the native disk acknowledgement');
    });
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await upload(user, unknownKey, [sample]);
      expect(response.status).toBe(409);
      expect((await response.json()).error.reason).toBe(
        'ATTACHMENT_UPLOAD_OUTCOME_UNKNOWN',
      );
    }
    expect(put).toHaveBeenCalledOnce();
  } finally {
    put.mockRestore();
  }
  expect(await q.selectFrom('crmFiles').select('id').execute()).toHaveLength(2);
  expect(
    await q.selectFrom('crmFileUploads').select('id').execute(),
  ).toHaveLength(2);

  expect(
    await saved(await upload(user, undefined, [sample], uploadPath, null)),
  ).toHaveLength(1);
  const invalid = await upload(user, '', [sample]);
  expect(invalid.status).toBe(400);
  expect(await readdir(join(storage, 'objects'))).toHaveLength(3);
});
