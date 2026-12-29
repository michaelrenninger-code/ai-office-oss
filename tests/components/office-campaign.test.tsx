import '../setup/office-server-bytes.js';
import {
  chooseTransferValue,
  openTransferSelect,
} from './helpers/transfer-select.js';
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { createAppTest } from '@nocobase/app-testing/server';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Hono } from 'hono';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { OfficeCampaignPanel } from '../../client/pages/settings/office-campaign.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import type { CampaignRequest } from '../../server/providers/crm/office-campaign.js';
import { crmErrorHandler, type CrmEnv } from '../../server/routes/context.js';
import { registerCampaignRoutes } from '../../server/routes/office-campaign.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: {
      secret: 'test-auth-secret-at-least-32-characters',
      trustedOrigins: ['http://localhost'],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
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

test('the campaign UI pins CRM targets, accepts verified feedback and replays one real receipt', async ({
  app,
  testApp,
  connection: { query },
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  async function operator(name: string) {
    const credentials = {
      email: name + '@example.test',
      password: 'campaign-isolated-synthetic-password',
    };
    const response = await admin.fetch('/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
        Origin: 'http://localhost',
      },
      body: JSON.stringify({
        ...credentials,
        name,
        roleScopes: { app: ['crm-sales-representative'] },
      }),
    });
    expect(response.status).toBe(201);
    return signIn(testApp, credentials);
  }
  const owner = await operator('campaign-owner');
  const outsider = await operator('campaign-outsider');
  const crm = app.container.resolve(crmToken);
  const actor = crmActor(crm.authz, { id: owner.user.id });
  const mailService = app.container.resolve(mailServiceToken);
  const send = vi
    .spyOn(mailService, 'sendMessage')
    .mockRejectedValue(new Error('Unexpected send'));
  const save = vi
    .spyOn(mailService, 'saveDraft')
    .mockRejectedValue(new Error('Unexpected draft'));
  const day = 86_400_000;
  const now = Date.now();
  const originalAt = new Date(now - 4 * day).toISOString();
  const responseAt = new Date(now - day).toISOString();
  const mailbox = 'campaign-owner@example.test';
  async function account(userId: string, address: string) {
    const id = randomUUID();
    await query
      .insertInto('mailAccounts')
      .values({
        id,
        userId,
        providerType: 'synthetic',
        providerName: 'synthetic',
        credentialReference: 'fixture-no-credential',
        address,
        scopes: '[]',
        status: 'active',
        createdAt: originalAt,
        updatedAt: originalAt,
      })
      .execute();
    return id;
  }
  const accountId = await account(owner.user.id, mailbox);
  const foreignMailbox = 'campaign-outsider@example.test';
  const foreignAccount = await account(outsider.user.id, foreignMailbox);
  async function message({
    account = accountId,
    from = mailbox,
    to,
    subject,
    reply,
  }: {
    account?: string;
    from?: string;
    to: string;
    subject: string;
    reply?: string;
  }) {
    const id = randomUUID();
    const at = reply ? responseAt : originalAt;
    await query
      .insertInto('mailMessages')
      .values({
        id,
        accountId: account,
        providerMessageId: id,
        internetMessageId: '<' + id + '@example.test>',
        providerConversationId: reply ?? id,
        inReplyTo: reply ? '<' + reply + '@example.test>' : null,
        references: JSON.stringify(
          reply ? ['<' + reply + '@example.test>'] : [],
        ),
        sender: JSON.stringify({ address: from }),
        recipients: JSON.stringify({ to: [{ address: to }], cc: [], bcc: [] }),
        replyTo: '[]',
        attachments: '[]',
        subject,
        ...(reply
          ? {
              text: 'Bitte keine weitere Kontaktaufnahme.',
              contentStatus: 'complete',
            }
          : {}),
        sortAt: at,
        sentAt: reply ? null : at,
        receivedAt: reply ? at : null,
        createdAt: at,
        updatedAt: at,
      })
      .execute();
    await query
      .insertInto('mailMessageParticipants')
      .values({
        messageId: id,
        accountId: account,
        role: 'to',
        address: to,
        domain: 'example.test',
      })
      .execute();
    return id;
  }

  const company = await crm.save(actor, 'companies', {
    name: 'Synthetic firm',
  });
  async function recipient(name: string) {
    const email = name.toLowerCase() + '@example.test';
    const contact = await crm.save(actor, 'contacts', {
      companyId: company.id,
      name,
      email,
      employed: true,
    });
    const original = await message({ to: email, subject: 'Original ' + name });
    return { contact, original, email };
  }
  const first = await recipient('SyntheticOne');
  const second = await recipient('SyntheticTwo');
  const unrelated = await message({
    account: foreignAccount,
    from: foreignMailbox,
    to: first.email,
    subject: 'Private unrelated message',
  });
  const router = new Hono<CrmEnv>();
  router.onError(crmErrorHandler);
  registerCampaignRoutes(app, router);
  const route = 'officeCampaigns/workspace';
  const request = (input: unknown, cookie?: string) =>
    router.request('http://localhost/' + route, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost',
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify(input),
    });

  try {
    expect((await request({ type: 'list', page: 1 })).status).toBe(401);
    const forged = {
      type: 'save',
      id: randomUUID(),
      title: 'Forged campaign',
      targets: [{ contactId: first.contact.id, originalId: unrelated }],
    };
    expect((await request(forged, owner.cookie)).status).toBe(404);
    expect(
      (await request({ ...forged, owner: outsider.user.id }, owner.cookie))
        .status,
    ).toBe(400);

    const calls: CampaignRequest[] = [];
    let lost = false;
    const fetch = answerApi(async ({ path, json }) => {
      if (path !== route) return new Response(null, { status: 404 });
      const command = json as CampaignRequest;
      calls.push(command);
      const response = await request(command, owner.cookie);
      if (
        command.type === 'target' &&
        command.action.type === 'handoff' &&
        command.contactId === second.contact.id &&
        !lost &&
        response.ok
      ) {
        lost = true;
        return new Response(null, { status: 503 });
      }
      return response;
    });
    const user = userEvent.setup();
    await renderWithApp(<OfficeCampaignPanel userId={owner.user.id} />, {
      locale: 'de-DE',
      fetch,
    });

    await user.type(screen.getByLabelText('Kampagnenname'), 'Frühjahrsrunde');
    await user.type(screen.getByLabelText('CRM-Kontakt suchen'), 'Synthetic');
    await user.click(screen.getByRole('button', { name: 'Suchen' }));
    await chooseTransferValue(
      user,
      await screen.findByLabelText('CRM-Kontakt'),
      first.contact.id,
    );
    await user.click(
      screen.getByRole('button', { name: 'Originalnachrichten laden' }),
    );
    await openTransferSelect(
      user,
      await screen.findByLabelText('Ursprüngliche Nachricht'),
    );
    await screen.findByRole('option', { name: /Original SyntheticOne/ });
    expect(
      screen.queryByRole('option', { name: /Private unrelated/ }),
    ).toBeNull();
    await user.keyboard('{Escape}');
    await chooseTransferValue(
      user,
      screen.getByLabelText('Ursprüngliche Nachricht'),
      first.original,
    );
    await user.click(
      screen.getByRole('button', { name: 'In Auswahl übernehmen' }),
    );
    await chooseTransferValue(
      user,
      screen.getByLabelText('CRM-Kontakt'),
      second.contact.id,
    );
    await user.click(
      screen.getByRole('button', { name: 'Originalnachrichten laden' }),
    );
    await openTransferSelect(
      user,
      await screen.findByLabelText('Ursprüngliche Nachricht'),
    );
    await screen.findByRole('option', { name: /Original SyntheticTwo/ });
    await user.keyboard('{Escape}');
    await chooseTransferValue(
      user,
      screen.getByLabelText('Ursprüngliche Nachricht'),
      second.original,
    );
    await user.click(
      screen.getByRole('button', { name: 'In Auswahl übernehmen' }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Kampagne speichern' }),
    );
    await screen.findByText('Kampagne gespeichert.');
    const saved = calls.find((call) => call.type === 'save');
    if (!saved) throw new Error('Expected a campaign save');
    expect(saved.targets).toEqual([
      { contactId: first.contact.id, originalId: first.original },
      { contactId: second.contact.id, originalId: second.original },
    ]);
    expect(
      (await request({ type: 'read', id: saved.id }, outsider.cookie)).status,
    ).toBe(404);
    expect((await request(saved, owner.cookie)).status).toBe(200);
    expect(
      (await request({ ...saved, title: 'Replacement' }, owner.cookie)).status,
    ).toBe(409);

    const targetControl = () => screen.getAllByLabelText('CRM-Kontakt').at(-1)!;
    await chooseTransferValue(user, targetControl(), first.contact.id);
    await user.click(
      screen.getByRole('button', { name: 'Fortsetzung prüfen' }),
    );
    await screen.findByText('Die Fortsetzung kann bestätigt werden.');
    const late = await message({
      from: first.email,
      to: mailbox,
      reply: first.original,
      subject: 'Manually verified opt-out',
    });
    await user.click(
      screen.getByRole('button', { name: 'Fortsetzung bestätigen' }),
    );
    await screen.findByText('Eine Rückmeldung muss geprüft werden.');
    await user.click(
      screen.getByRole('button', { name: 'Rückläufe aktualisieren' }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Original prüfen' }),
    );
    await chooseTransferValue(
      user,
      await screen.findByLabelText('Passende Rückmeldung im Postfach'),
      late,
    );
    await user.click(
      screen.getByRole('button', { name: 'Original hier lesen' }),
    );
    await screen.findByText('Bitte keine weitere Kontaktaufnahme.');
    await chooseTransferValue(
      user,
      screen.getByLabelText('Rückmeldung einordnen'),
      'optOut',
    );
    await user.click(
      screen.getByRole('button', { name: 'Rückmeldung verbindlich erfassen' }),
    );
    await screen.findByText('Rückmeldung gespeichert.');
    await user.click(
      screen.getByRole('button', { name: 'Fortsetzung prüfen' }),
    );
    await screen.findByText('Kontaktwiderspruch');
    expect(
      screen.queryByRole('button', { name: 'Fortsetzung bestätigen' }),
    ).toBeNull();

    await chooseTransferValue(user, targetControl(), second.contact.id);
    await user.click(
      screen.getByRole('button', { name: 'Fortsetzung prüfen' }),
    );
    await screen.findByText('Die Fortsetzung kann bestätigt werden.');
    await user.click(
      screen.getByRole('button', { name: 'Fortsetzung bestätigen' }),
    );
    await screen.findByRole('alert');
    expect(lost).toBe(true);
    await user.click(
      screen.getByRole('button', { name: 'Fortsetzung bestätigen' }),
    );
    await screen.findByText(/Fortsetzung quittiert/);
    const prepared = calls.filter(
      (call) =>
        call.type === 'target' &&
        call.contactId === second.contact.id &&
        call.action.type === 'handoff',
    );
    expect(prepared).toHaveLength(2);
    expect(prepared[0]).toEqual(prepared[1]);
    expect(
      await query
        .selectFrom('officeEditorLedger')
        .select('kind')
        .where('kind', '=', 'handoff')
        .execute(),
    ).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Kampagne sperren' }));
    await user.click(
      screen.getByRole('button', { name: 'Kampagnensperre bestätigen' }),
    );
    await screen.findAllByText('Kampagne gesperrt.');
    const stopped = await request(prepared[0], owner.cookie);
    expect(await stopped.json()).toMatchObject({
      data: { outcome: { state: 'blocked', reason: 'campaignStopped' } },
    });
    const receipt = { ...prepared[0], action: { type: 'receipt' } };
    expect(await (await request(receipt, owner.cookie)).json()).toMatchObject({
      data: { outcome: { state: 'prepared', replayed: true } },
    });
    const setRoles = (app: string[]) =>
      admin.fetch('/users/' + owner.user.id, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': Date.now() + '.' + randomUUID(),
          Origin: 'http://localhost',
        },
        body: JSON.stringify({ roleScopes: { app } }),
      });
    expect((await setRoles([])).status).toBe(200);
    const deniedReceipt = await request(receipt, owner.cookie);
    expect(deniedReceipt.status).toBe(403);
    expect(await deniedReceipt.json()).not.toHaveProperty('data');
    expect((await setRoles(['crm-sales-representative'])).status).toBe(200);
    expect(await (await request(receipt, owner.cookie)).json()).toMatchObject({
      data: { outcome: { state: 'prepared', replayed: true } },
    });
    expect(
      await query.selectFrom('mailSubmissions').select('id').execute(),
    ).toEqual([]);
    expect(send).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  } finally {
    send.mockRestore();
    save.mockRestore();
  }
}, 60_000);

it('opens the existing results for the selected project campaign', async () => {
  const userId = randomUUID();
  const projectId = randomUUID();
  const profileId = randomUUID();
  const campaign = {
    id: randomUUID(),
    title: 'Projektwelle A',
    stopped: false,
  };
  const calls = vi.fn();
  const signedIn = { data: { user: { id: userId } } };
  const fetch = answerApi(({ method, path, query, json }) => {
    calls({ method, path, query, json });
    if (path === 'workspace/accessRevision') return { data: 'current' };
    if (path === 'officeCampaigns/workspace') {
      const command = json as CampaignRequest;
      expect(command).toMatchObject({ projectId, profileId });
      if (command.type === 'list')
        return { data: { type: 'list', campaigns: [campaign], more: false } };
      expect(command).toMatchObject({ type: 'read', id: campaign.id });
      return { data: { type: 'campaign', campaign, targets: [] } };
    }
    if (path === 'officeCampaigns/outcomes') {
      expect(query).toEqual({ campaignId: campaign.id, projectId, profileId });
      return {
        data: {
          stages: [
            {
              stage: 'interest',
              source: 'reviewedReply',
              companies: [
                { id: 'firm', name: 'Synthetische Firma A', proofs: [] },
              ],
            },
          ],
        },
      };
    }
    return new Response(null, { status: 404 });
  });
  await renderWithApp(
    <OfficeCampaignPanel
      userId={userId}
      projectId={projectId}
      profileId={profileId}
    />,
    {
      locale: 'de-DE',
      fetch,
      services: (app) => {
        app.container.instance(authenticationClientToken, {
          getSession: async () => signedIn,
          useSession: { get: () => signedIn, subscribe: () => () => {} },
        });
      },
    },
  );
  const user = userEvent.setup();
  expect(
    screen.queryByRole('heading', { name: 'Kampagnenerfolge' }),
  ).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Kampagnen laden' }));
  await chooseTransferValue(
    user,
    await screen.findByLabelText('Gespeicherte Kampagne'),
    campaign.id,
  );
  expect(
    await screen.findByRole('heading', { name: 'Kampagnenerfolge' }),
  ).toBeVisible();
  expect(await screen.findByText('Synthetische Firma A')).toBeVisible();
  expect(calls).toHaveBeenCalledWith(
    expect.objectContaining({
      method: 'GET',
      path: 'officeCampaigns/outcomes',
    }),
  );
});
