import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const [phase, root, revision] = process.argv.slice(2);
assert(phase === 'seed' || phase === 'restore');
assert(root && resolve(root) === root);
assert(/^[a-f0-9]{40,64}$/.test(revision));

// An ephemeral loopback listener must be denied by the kernel before any
// application code is imported. This probe sends no packets.
await new Promise<void>((ready, reject) => {
  const listener = createServer();
  listener.once('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EPERM' || error.code === 'EACCES') ready();
    else reject(error);
  });
  listener.listen(0, '127.0.0.1', () =>
    listener.close(() =>
      reject(new Error('Kernel network isolation is missing')),
    ),
  );
});

const storage = join(root, 'storage');
const dbFile = join(storage, 'crm.sqlite');
const fixtureFile = join(root, 'fixture.json');
const configPath = join(root, 'rehearsal.json');
const sha256 = (data: string | Buffer) =>
  createHash('sha256').update(data).digest('hex');
const application = JSON.parse(readFileSync('package.json', 'utf8'));
const release = {
  revision,
  version: application.version,
  templateVersion: application.nocobase.defaultTemplateVersion,
  lockfile: sha256(readFileSync('pnpm-lock.yaml')),
};

function schemaFingerprint() {
  const database = new DatabaseSync(dbFile, { readOnly: true });
  try {
    const schema = database
      .prepare(
        'SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name',
      )
      .all();
    return sha256(JSON.stringify(schema));
  } finally {
    database.close();
  }
}

if (phase === 'restore') {
  assert(
    statSync(dbFile).size > 512,
    'Expected a populated restored SQLite file',
  );
  const expected = JSON.parse(readFileSync(fixtureFile, 'utf8')).compatibility;
  assert.deepEqual(
    expected?.release,
    release,
    'Incompatible synthetic archive release',
  );
  assert.equal(
    schemaFingerprint(),
    expected.schema,
    'Incompatible synthetic archive schema',
  );
}

const { createStandaloneServer } = await import('@nocobase/app-server/node');
const { resolveAppRuntime, startApplicationInScope } =
  await import('@nocobase/app-server/runtime');
const { JobExecutorServiceProvider, jobExecutorServiceToken } =
  await import('@nocobase/app-server/jobs');
const { QueueServiceProvider } = await import('@nocobase/app-server/queue');
const { schedulerServiceToken } =
  await import('@nocobase/app-plugin-scheduler/server/tokens');
const { mailServiceToken } = await import('@nocobase/app-plugin-mail/server');
const { agentsToken } =
  await import('@nocobase/app-plugin-agents/server/tokens');
const { databaseManagerToken } = await import('@nocobase/db');
const { DEFAULT_ADMIN_CREDENTIALS, signIn } =
  await import('@nocobase/app-plugin-authentication/testing');
const { createApp } = await import('../../server/app.js');
const { default: runtime } = await import('../../server/runtime.js');
const { default: CrmProvider } =
  await import('../../server/providers/crm/index.js');
const { default: SubmissionProvider } =
  await import('../../server/providers/submission.js');
const { default: LifecycleProvider } =
  await import('../../server/providers/lifecycles.js');
const { crmRoutes } = await import('../../server/routes/crm.js');

let crmStartBlocked = 0;
let jobRegistrationBlocked = 0;
let queueStartBlocked = 0;
class RehearsalCrmProvider extends CrmProvider {
  override async start() {
    crmStartBlocked++;
  }
}

// Only this disposable Node process has these provider overrides. Keep the
// native application's routing, database, auth, role scope and submissions.
JobExecutorServiceProvider.prototype.register = () => {
  jobRegistrationBlocked++;
};
QueueServiceProvider.prototype.start = async () => {
  queueStartBlocked++;
};
QueueServiceProvider.prototype.shutdown = async () => {};

const interactivePlugins = new Set(
  [
    'api-keys',
    'authentication',
    'authorization',
    'authz-default-access',
    'authz-restriction-rules',
    'authz-sharing-rules',
    'concurrency',
    'file',
    'i18n',
    'users',
  ].map((name) => '@nocobase/app-plugin-' + name),
);
const definition = {
  ...runtime,
  // Keep the installed schema and seed history. Only mount the providers and
  // routes needed for interactive verification. New plugins default to inert.
  plugins: {
    plugins: runtime.plugins.plugins.map((plugin) =>
      interactivePlugins.has(plugin.packageName)
        ? plugin
        : { ...plugin, serviceProviders: [], routes: [], queue: undefined },
    ),
  },
  routes: [crmRoutes],
  serviceProviders: [
    SubmissionProvider,
    LifecycleProvider,
    RehearsalCrmProvider,
  ],
};

const scheduleId = 'railway-due-schedule';
const occurrenceId = 'railway-recovered-occurrence';
const inboxId = '6a5a95bb-d0d2-48f2-a488-78f366e696fe';
const origin = 'http://localhost';
const mainMandate = 'a'.repeat(64);
const otherMandate = 'b'.repeat(64);
const attachmentBytes = Buffer.from([0, 7, 42, 255]);
const owner = {
  email: 'railway-owner@example.test',
  password: 'synthetic-owner-123',
};
const other = {
  email: 'railway-other@example.test',
  password: 'synthetic-other-123',
};
const restricted = {
  email: 'railway-restricted@example.test',
  password: 'synthetic-restricted-123',
};
const operationKey = () => Date.now() + '.' + randomUUID();
const ownerRoles = [
  'crm-sales-representative',
  'office-acq-read-' + mainMandate,
];
const otherRoles = [
  'crm-sales-representative',
  'office-acq-read-' + otherMandate,
];
const userInput = (user: typeof owner, roles: string[]) => ({
  ...user,
  name: user.email.split('@')[0],
  roleScopes: { app: roles },
});

mkdirSync(storage, { recursive: true });
// Use an isolated test configuration; the archived configuration is inert.
writeFileSync(
  configPath,
  JSON.stringify({
    app: { publicOrigin: origin, sampleData: false },
    auth: {
      secret: 'isolated-rehearsal-auth-secret-at-least-32-characters',
      trustedOrigins: [origin],
    },
    secrets: { keys: [{ version: 1, key: 'a0'.repeat(32) }] },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    database: {
      default: 'main',
      connections: {
        main: {
          dialect: 'sqlite',
          filename: dbFile,
          migrations: { autoRun: phase === 'seed' },
          seeds: { autoRun: phase === 'seed' },
        },
      },
    },
    drive: {
      default: 'local',
      disks: {
        local: { driver: 'fs', location: storage, visibility: 'private' },
      },
    },
    demoMode: { enabled: false },
  }),
);

const { testGateway } = await import('../helpers/office-desktop-server.js');
const gateway = testGateway();
const server = await createStandaloneServer({
  rootDir: process.cwd(),
  configPath,
  viteDevUrl: false,
  env: {
    APP_STORAGE_DIR: storage,
    OFFICE_WORKSTATION_PUBLIC_KEY: gateway.publicKey,
  },
  appRuntime: definition,
  createServer: async (scope) => {
    const resolved = await resolveAppRuntime(definition, scope);
    return startApplicationInScope(scope, createApp(resolved));
  },
});

try {
  assert.deepEqual(
    [crmStartBlocked, jobRegistrationBlocked, queueStartBlocked],
    [1, 1, 1],
  );
  const container = server.application.container;
  assert(!container.has(jobExecutorServiceToken));
  assert(!container.has(schedulerServiceToken));
  assert(!container.has(mailServiceToken));
  assert(!container.has(agentsToken));
  const q = server.application.container.resolve(databaseManagerToken).query();
  // Default-deny the synthetic ingress. Only the interactive methods and
  // native endpoints exercised below are available to the test driver.
  const allowed = new Map([
    [
      'GET',
      [
        /^\/api\/(?:healthz|workspace\/acquisition|auth\/get-session)$/,
        /^\/api\/(?:users|tasks)\/[a-zA-Z0-9_-]+$/,
        /^\/api\/attachments\/[a-zA-Z0-9_-]+\/content$/,
      ],
    ],
    [
      'POST',
      [
        /^\/api\/(?:users|auth\/sign-in\/(?:email|username))$/,
        ...(phase === 'seed'
          ? [/^\/api\/(?:tasks|companies|attachments\/upload)$/]
          : []),
      ],
    ],
    ['PATCH', [/^\/api\/tasks\/[a-zA-Z0-9_-]+$/]],
  ]);
  const app = {
    publicBasePath: server.application.publicBasePath,
    fetch: (request: Request) => {
      const url = new URL(request.url);
      const path = url.pathname;
      const base = app.publicBasePath.replace(/\/$/, '');
      const api = path.slice(base.length);
      if (
        url.origin !== origin ||
        !path.startsWith(base) ||
        !allowed.get(request.method)?.some((route) => route.test(api))
      )
        return Promise.resolve(new Response(null, { status: 403 }));
      return Promise.resolve(
        server.fetch(gateway.authorize(request, app.publicBasePath)),
      );
    },
  };
  const path = (api: string) =>
    origin + app.publicBasePath.replace(/\/$/, '') + api;
  const request = (api: string, method = 'GET') =>
    app.fetch(new Request(path(api), { method }));
  assert.equal((await request('/api/healthz')).status, 200);
  for (const effect of [
    '/webhooks/whatsapp',
    '/api/mail',
    '/api/agents',
    '/api/scheduler',
    '/api/whatsapp/send',
  ])
    assert.equal((await request(effect, 'POST')).status, 403);

  const admin = await signIn(app, DEFAULT_ADMIN_CREDENTIALS);
  const postUser = (input: ReturnType<typeof userInput>, key: string) =>
    admin.fetch('/users', {
      method: 'POST',
      headers: {
        Origin: origin,
        'content-type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(input),
    });

  if (phase === 'seed') {
    const past = new Date('2025-01-01T10:00:00Z');
    await q
      .insertInto('scheduleDefinitions')
      .values({
        id: scheduleId,
        key: scheduleId,
        appName: server.application.appName,
        sourceType: 'code',
        title: 'Synthetic due schedule',
        definitionHash: 'synthetic',
        cron: '* * * * *',
        timezone: 'UTC',
        enabled: true,
        targetType: 'app.crm-company-signals',
        targetConfig: '{}',
        createdAt: past,
        updatedAt: past,
      })
      .execute();
    await q
      .insertInto('scheduleOccurrences')
      .values({
        id: occurrenceId,
        scheduleId,
        definitionHash: 'synthetic',
        targetType: 'app.crm-company-signals',
        status: 'pending',
        executionCount: 0,
        startedAt: past,
        lastStartedAt: past,
        createdAt: past,
        updatedAt: past,
      })
      .execute();
    await q
      .insertInto('crmWaInbox')
      .values({
        id: inboxId,
        body: '{}',
        receivedAt: past,
        status: 'pending',
        attempts: 0,
      })
      .execute();
    for (const [id, slug] of [
      [mainMandate, 'railway-primary'],
      [otherMandate, 'railway-foreign'],
    ]) {
      await q
        .insertInto('officeAcqMandates')
        .values({
          id,
          slug,
          ownerId: admin.user.id,
          label: slug,
          programIndustries: '[]',
        })
        .execute();
    }
    const operation = operationKey();
    const first = await postUser(userInput(owner, ownerRoles), operation);
    assert.equal(first.status, 201, await first.clone().text());
    assert.equal(
      (await postUser(userInput(other, otherRoles), operationKey())).status,
      201,
    );
    assert.equal(
      (await postUser(userInput(restricted, []), operationKey())).status,
      201,
    );
    const person = await signIn(app, owner);
    const outsider = await signIn(app, other);
    for (const [session, mandateId, companyName] of [
      [person, mainMandate, 'Railway Primary Company'],
      [outsider, otherMandate, 'Railway Foreign Company'],
    ] as const) {
      const company = await session.fetch('/companies', {
        method: 'POST',
        headers: { Origin: origin, 'content-type': 'application/json' },
        body: JSON.stringify({ name: companyName }),
      });
      assert.equal(company.status, 201, await company.clone().text());
      const { id: companyId } = (await company.json()).data;
      await q
        .insertInto('officeAcqMembers')
        .values({
          id: randomUUID(),
          mandateId,
          companyId,
          externalId: 'shared-fixture-id',
          industry: '',
        })
        .execute();
    }
    const body = new FormData();
    body.set('file', new Blob([attachmentBytes]), 'railway-synthetic.bin');
    const upload = await person.fetch('/attachments/upload?entity=tasks', {
      method: 'POST',
      headers: { Origin: origin },
      body,
    });
    assert.equal(upload.status, 201, await upload.clone().text());
    const [{ id: attachment }] = (await upload.json()).data;
    // Create an open, overdue task through the native records API so the
    // restored application has real pending work and a protected file.
    const response = await person.fetch('/tasks', {
      method: 'POST',
      headers: { Origin: origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Pending railway task',
        dueAt: '2025-01-01T10:00:00Z',
        attachments: [attachment],
      }),
    });
    assert.equal(response.status, 201, await response.clone().text());
    const { id: task } = (await response.json()).data;
    writeFileSync(
      fixtureFile,
      JSON.stringify({
        task,
        attachment,
        operation,
        ownerId: person.user.id,
        compatibility: { release, schema: schemaFingerprint() },
      }),
    );
  }

  const { task, attachment, operation, ownerId, compatibility } = JSON.parse(
    readFileSync(fixtureFile, 'utf8'),
  );
  const person = await signIn(app, owner);
  const outsider = await signIn(app, other);
  const roleless = await signIn(app, restricted);
  const roles = (await (await admin.fetch('/users/' + ownerId)).json()).data
    .roleScopes.app;
  assert.deepEqual(roles, ownerRoles);
  const ownMandate = '/workspace/acquisition?mandate=railway-primary';
  const foreignMandate = '/workspace/acquisition?mandate=railway-foreign';
  assert.equal((await request('/api' + ownMandate)).status, 401);
  for (const [session, target, slug, name] of [
    [person, ownMandate, 'railway-primary', 'Railway Primary Company'],
    [outsider, foreignMandate, 'railway-foreign', 'Railway Foreign Company'],
  ] as const) {
    const permitted = await session.fetch(target);
    assert.equal(permitted.status, 200);
    const { data } = await permitted.json();
    assert.equal(data.active, slug);
    assert.deepEqual(
      data.rows.map((item: { name: string }) => item.name),
      [name],
    );
    assert.deepEqual(
      data.mandates.map((item: { slug: string }) => item.slug),
      [slug],
    );
  }
  assert.equal((await person.fetch(foreignMandate)).status, 403);
  assert.equal((await outsider.fetch(ownMandate)).status, 403);
  const taskPath = '/tasks/' + task;
  const pending = await person.fetch(taskPath);
  assert.equal(pending.status, 200, await pending.clone().text());
  const taskData = (await pending.json()).data.record;
  assert.equal(taskData.status, 'open');
  assert.equal(taskData.ownerId, ownerId);
  assert.equal(taskData.name, 'Pending railway task');
  assert([403, 404].includes((await roleless.fetch(taskPath)).status));
  const forbiddenEdit = await roleless.fetch(taskPath, {
    method: 'PATCH',
    headers: { Origin: origin, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Forbidden change' }),
  });
  assert([403, 404].includes(forbiddenEdit.status));
  assert.equal((await roleless.fetch(ownMandate)).status, 403);
  const file = '/attachments/' + attachment + '/content';
  const download = await person.fetch(file);
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), attachmentBytes);
  assert.equal((await roleless.fetch(file)).status, 404);
  assert.equal((await request('/api' + file)).status, 401);

  if (phase === 'restore') {
    const reply = await postUser(userInput(owner, ownerRoles), operation);
    assert.equal(reply.status, 201, await reply.clone().text());
    assert.equal(reply.headers.get('Idempotency-Replayed'), 'true');
    assert.equal((await reply.json()).data.id, ownerId);
  }
  const occurrence = await q
    .selectFrom('scheduleOccurrences')
    .select(['status', 'executionCount'])
    .where('id', '=', occurrenceId)
    .executeTakeFirst();
  assert.equal(occurrence?.status, 'pending');
  assert.equal(occurrence?.executionCount, 0);
  const inbox = await q
    .selectFrom('crmWaInbox')
    .select(['status', 'attempts'])
    .where('id', '=', inboxId)
    .executeTakeFirst();
  assert.equal(inbox?.status, 'pending');
  assert.equal(inbox?.attempts, 0);
  assert.equal(
    schemaFingerprint(),
    compatibility.schema,
    'Startup changed the restored schema',
  );
  console.info('Railway rehearsal verified', phase);
} finally {
  await server.close();
}
