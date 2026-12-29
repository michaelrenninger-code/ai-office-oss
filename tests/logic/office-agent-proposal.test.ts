import { register } from 'tsx/esm/api';
register();
import { randomUUID } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { createAppTest } from '@nocobase/app-testing/server';
import { expect, it } from 'vitest';
import {
  agentDraftView,
  officeAgentFields,
  officeAgentFormGroups,
  officeAgentOptionLabel,
  officeAgentOptionValues,
} from '../../server/providers/crm/office-editor-store-agent-definition.js';
import {
  officeAgentProposalInput,
  type OfficeAgentProposalInput,
  type OfficeAgentProposalResult,
} from '../../server/providers/crm/office-editor-store-agent-proposal.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

const origin = 'http://localhost';
const agents = '/systemSettings/officeAgents';
const permissionSet = 'synthetic-d2-agent-editor';
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  server: {
    env: {
      APP_SAMPLE_DATA: 'false',
      OFFICE_ACQUISITION_IMPORT: '0',
      OFFICE_SAMPLE_ROUND: '0',
      AI_OFFICE_PREVIEW_AUTOLOGIN: 'false',
      AI_OFFICE_RAILWAY_CLEAR_SAMPLES: '0',
    },
  },
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'synthetic-d2-agent-test-secret-fixture',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    notification: {
      channels: {
        'system-email': {
          type: 'smtp',
          host: '127.0.0.1',
          port: 1,
          secure: true,
          auth: { user: 'unused@example.test', pass: 'unused' },
          from: 'unused@example.test',
        },
      },
    },
  },
});

const headers = () => ({
  Origin: origin,
  'Content-Type': 'application/json',
  'Idempotency-Key': `${Date.now()}.${randomUUID()}`,
});
const post = (session: TestSession, path: string, value: unknown) =>
  session.fetch(path, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(value),
  });
async function data<T>(response: Response, status = 200): Promise<T> {
  const body = await response.text();
  if (response.status !== status)
    throw new Error(`Expected ${status}, received ${response.status}: ${body}`);
  return JSON.parse(body).data;
}

type Snapshot = {
  stamp: string;
  slot: string;
  revision: number;
  value: Record<string, string>;
};
const list = (session: TestSession, profileId: string) =>
  session
    .fetch(`${agents}?${new URLSearchParams({ profileId })}`)
    .then(data<Snapshot[]>);

it('D2 A-K4 shares option ids and storage tokens across captions, additions and withdrawals', () => {
  const model = officeAgentFields[2];
  const options = [
    { ...model.options[0], label: 'Schnelle Prüfung' },
    { id: 'synthetic-extra', value: 'Nur Test', label: 'Nur Test' },
  ];
  const revised = [{ ...model, options }];
  expect(officeAgentFormGroups(revised)).toEqual([
    ['Arbeitsweise', 'Modell||Kompakt|Nur Test'],
  ]);
  expect(officeAgentOptionLabel('Modell', 'Kompakt', revised)).toBe(
    'Schnelle Prüfung',
  );
  expect(officeAgentOptionValues(options, ['compact'])).toEqual(['Kompakt']);
  expect(officeAgentOptionValues(options, ['synthetic-extra'])).toEqual([
    'Nur Test',
  ]);
  expect(officeAgentOptionValues(options, ['analysis'])).toBeUndefined();
  expect(
    officeAgentOptionValues(options, ['compact', 'compact']),
  ).toBeUndefined();
});

test('D2 admits proposals through a real personal session and saves only through the native editor', async ({
  testApp,
  app,
}) => {
  const authz = app.container.resolve(authorizationToken);
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  await authz.permissionSets.create({
    key: permissionSet,
    grants: [
      {
        resource: { type: 'crm', id: 'settings' },
        actions: [{ action: 'manage' }],
      },
    ],
  });
  const person = async (label: string) => {
    const credentials = {
      email: `${label}@example.test`,
      password: 'synthetic-d2-fixture-password',
    };
    await data(
      await post(admin, '/users', {
        ...credentials,
        name: label,
        roleScopes: { app: [] },
      }),
      201,
    );
    const session = await signIn(testApp, credentials);
    const assignment = await authz.permissionSets.assign({
      permissionSet,
      subject: { type: 'user', id: session.user.id },
    });
    const { profileId } = await data<{ profileId: string }>(
      await post(session, '/systemSettings/officeDirectory', {
        action: 'new',
        name: label,
        kind: 1,
        private: true,
        blank: true,
      }),
    );
    return { session, profileId, assignment };
  };
  const owner = await person('agent-proposal-owner');
  const neighbor = await person('agent-proposal-neighbor');
  const review = (input: OfficeAgentProposalInput, session?: TestSession) => {
    const path = agents + '/proposal';
    const init = {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(input),
    };
    return session
      ? session.fetch(path, init)
      : testApp.fetch(
          new Request(origin + testApp.publicBasePath + '/api' + path, init),
        );
  };
  const { session, profileId } = owner;
  const subject = {
    expectedUserId: session.user.id,
    profileId,
    slot: 'd20000000001',
    expected: null,
  };
  const initial = {
    action: 'preview',
    subject,
    draft: {},
    changes: {
      name: 'Synthetische Prüfung',
      task: 'Angaben abgleichen',
      instruction: 'Nur synthetische Eingaben prüfen.',
      model: 'local',
      skills: ['reconcile'],
    },
  } as const;
  const input = officeAgentProposalInput.parse(initial);
  if (input.action !== 'preview') throw Error('Expected preview input');
  expect((await review(input)).status).toBe(401);
  expect((await review(input, neighbor.session)).status).toBe(403);
  expect(
    (
      await review(
        { ...input, subject: { ...subject, profileId: neighbor.profileId } },
        session,
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await review(
        { ...input, changes: { ...input.changes, model: 'unregistered' } },
        session,
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await review(
        {
          action: 'preview',
          subject,
          draft: {},
          changes: { name: 'Unvollständig' },
        },
        session,
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await review(
        {
          action: 'preview',
          subject,
          draft: {},
          changes: { ...input.changes, tools: ['pdf'] },
        },
        session,
      )
    ).status,
  ).toBe(400);
  expect(await list(session, profileId)).toEqual([]);

  const offer = await data<
    Extract<OfficeAgentProposalResult, { status: 'description' }>
  >(await review({ action: 'describe', subject, draft: {} }, session));
  expect(offer).toMatchObject({
    object: 'agent',
    operation: 'create',
    expected: null,
  });
  expect(offer.fields.find((field) => field.id === 'tools')?.options).toEqual(
    [],
  );
  const preview = await data<
    Extract<OfficeAgentProposalResult, { status: 'review' }>
  >(await review(input, session));
  expect(preview.diff).toContainEqual({
    field: 'Modell',
    before: null,
    after: 'Lokal',
  });
  const confirm = {
    ...input,
    action: 'accept',
    confirm: true,
    reviewId: preview.reviewId,
  } as const;
  expect(
    (
      await review(
        { ...confirm, changes: { ...input.changes, model: 'analysis' } },
        session,
      )
    ).status,
  ).toBe(409);
  const accepted = await data<
    Extract<OfficeAgentProposalResult, { status: 'accepted' }>
  >(await review(confirm, session));
  expect(await list(session, profileId)).toEqual([]);
  const manual = {
    Name: 'Synthetische Prüfung',
    Aufgabe: 'Angaben abgleichen',
    Anweisung: 'Nur synthetische Eingaben prüfen.',
    Modell: 'Lokal',
    Skills: 'Abgleich',
  };
  expect(accepted.patch).toEqual(manual);
  expect(
    (
      await post(session, agents, {
        ...subject,
        profileId: neighbor.profileId,
        action: 'save',
        value: accepted.patch,
      })
    ).status,
  ).toBe(403);
  expect(await list(session, neighbor.profileId)).toEqual([]);
  await data(
    await post(session, agents, {
      ...subject,
      action: 'save',
      value: accepted.patch,
    }),
  );
  await data(
    await post(session, agents, {
      ...subject,
      slot: 'd20000000002',
      action: 'save',
      value: { ...manual, Name: 'Manuelle Gegenprobe' },
    }),
  );
  const reopened = await list(session, profileId);
  const head = reopened.find((entry) => entry.slot === subject.slot)!;
  expect(head.value).toEqual(manual);
  expect(
    reopened.find((entry) => entry.slot === 'd20000000002')?.value,
  ).toEqual({ ...head.value, Name: 'Manuelle Gegenprobe' });

  const edit = {
    action: 'preview',
    subject: { ...subject, expected: head.stamp },
    draft: agentDraftView(head.value),
    changes: { task: 'Nur den Auftrag ändern' },
  } as const;
  const next = await data<
    Extract<OfficeAgentProposalResult, { status: 'review' }>
  >(await review(edit, session));
  expect(next.diff).toEqual([
    { field: 'Aufgabe', before: manual.Aufgabe, after: edit.changes.task },
  ]);
  await data(
    await post(session, agents, {
      ...edit.subject,
      action: 'save',
      value: { ...head.value, Anweisung: 'Manuell geänderte Anweisung.' },
    }),
  );
  const stale = await data<
    Extract<OfficeAgentProposalResult, { status: 'conflict' }>
  >(
    await review(
      { ...edit, action: 'accept', confirm: true, reviewId: next.reviewId },
      session,
    ),
  );
  expect(stale).toMatchObject({
    status: 'conflict',
    revision: 2,
    diff: [
      {
        field: 'Anweisung',
        before: manual.Anweisung,
        after: 'Manuell geänderte Anweisung.',
      },
    ],
  });
  const current = (await list(session, profileId)).find(
    (entry) => entry.slot === head.slot,
  )!;
  const updated = {
    ...edit,
    subject: { ...edit.subject, expected: current.stamp },
    draft: agentDraftView(current.value),
  };
  const again = await data<
    Extract<OfficeAgentProposalResult, { status: 'review' }>
  >(await review(updated, session));
  const applied = await data<
    Extract<OfficeAgentProposalResult, { status: 'accepted' }>
  >(
    await review(
      { ...updated, action: 'accept', confirm: true, reviewId: again.reviewId },
      session,
    ),
  );
  expect(applied.patch).toEqual({ Aufgabe: edit.changes.task });
  await data(
    await post(session, agents, {
      ...updated.subject,
      action: 'save',
      value: { ...current.value, ...applied.patch },
    }),
  );
  expect(
    (await list(session, profileId)).find((entry) => entry.slot === head.slot)
      ?.value,
  ).toEqual({ ...current.value, Aufgabe: edit.changes.task });

  const pending = {
    ...input,
    action: 'preview',
    subject: { ...subject, slot: 'd20000000003' },
    changes: { ...input.changes, name: 'Noch nicht übernommen' },
  } as const;
  const deniedReview = await data<
    Extract<OfficeAgentProposalResult, { status: 'review' }>
  >(await review(pending, session));
  await authz.permissionSets.revoke(owner.assignment.id);
  const denied = await review(
    {
      ...pending,
      action: 'accept',
      confirm: true,
      reviewId: deniedReview.reviewId,
    },
    session,
  );
  expect(denied.status).toBe(403);
  const deniedSave = await post(session, agents, {
    ...pending.subject,
    action: 'save',
    value: { ...manual, Name: 'Noch nicht übernommen' },
  });
  expect(deniedSave.status).toBe(403);
  await authz.permissionSets.assign({
    permissionSet,
    subject: { type: 'user', id: session.user.id },
  });
  expect((await list(session, profileId)).map((entry) => entry.slot)).toEqual([
    'd20000000001',
    'd20000000002',
  ]);
});
