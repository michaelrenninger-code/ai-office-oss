// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { isolatedAcquisitionReview } from '../../server/providers/crm/office-acquisition-review.js';
import { ledgerHead } from '../../server/providers/crm/office-editor-store.js';
import type {
  CampaignRequest,
  CampaignResponse,
} from '../../server/providers/crm/office-campaign.js';
import { returnDigest } from '../../server/providers/crm/office-return-store.js';
import { setup } from '../playwright/c-access-backend.mts';
import {
  editorSession,
  mutate,
} from '../playwright/office-editor-lifecycle-api.js';
import { mailContextData as data } from './helpers/coding06-mail-context.js';

register();

type Backend = Awaited<ReturnType<typeof setup>>;
type Action = Extract<CampaignRequest, { type: 'target' }>['action'];
type Feedback = Extract<Action, { type: 'feedback' }>['response'];
type Target = {
  campaignId: string;
  contactId: string;
  originalId: string;
  address: string;
};
const path = '/officeCampaigns/workspace';
const mailbox = 'browser-0@example.test';
const timestamp = (day: number, hour = 12) =>
  new Date(Date.UTC(2025, 5, day, hour)).toISOString();
const previewAction = { type: 'preview' } as const;

async function isolated(
  run: (fixture: ReturnType<typeof actions>) => Promise<void>,
) {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const network = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(Error('offline fixture'));
  let backend: Backend | undefined;
  try {
    backend = await setup();
    const admin = await editorSession(backend.app);
    await data(
      mutate(admin, '/systemSettings', { timeZone: 'Europe/Berlin' }, 'PUT'),
    );
    await backend.app.database
      .query()
      .updateTable('mailAccounts')
      .set({
        providerType: 'synthetic',
        providerName: 'synthetic',
        credentialReference: 'fixture-no-credential',
      })
      .where('id', '=', backend.accounts[0])
      .execute();
    const mail = backend.app.application.container.resolve(mailServiceToken);
    const guards = (
      [
        'sendMessage',
        'sendBulk',
        'saveDraft',
        'startSync',
        'moveMessage',
        'deleteMessage',
      ] as const
    ).map((method) =>
      vi
        .spyOn(mail, method)
        .mockRejectedValue(Error('Unexpected mail operation: ' + method)),
    );
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(timestamp(6)));
    await run(actions(backend));
    for (const guard of guards) expect(guard).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    try {
      await backend?.close();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  }
}

function actions(backend: Backend) {
  const { app, actor, accounts } = backend;
  const query = app.database.query();
  const accountId = accounts[0];
  const mail = app.application.container.resolve(mailServiceToken);
  const crm = app.application.container.resolve(crmToken);
  const company = (name: string) =>
    data<{ id: string }>(mutate(actor, '/companies', { name }), 201);
  const contact = (name: string, companyId: string) =>
    data<{ id: string; email: string }>(
      mutate(actor, '/contacts', {
        name,
        companyId,
        email: name.toLowerCase() + '@example.test',
        employed: true,
      }),
      201,
    );
  async function message({
    sender,
    to,
    at,
    subject,
    text,
    original,
  }: {
    sender: string;
    to: string;
    at: string;
    subject: string;
    text: string;
    original?: string;
  }) {
    const id = randomUUID();
    await query
      .insertInto('mailMessages')
      .values({
        id,
        accountId,
        providerMessageId: id,
        internetMessageId: '<' + id + '@example.test>',
        providerConversationId: original ?? id,
        inReplyTo: original ? '<' + original + '@example.test>' : null,
        references: '[]',
        sender: JSON.stringify({ address: sender }),
        recipients: JSON.stringify({ to: [{ address: to }], cc: [], bcc: [] }),
        replyTo: '[]',
        attachments: '[]',
        subject,
        text,
        contentStatus: 'complete',
        sortAt: at,
        sentAt: original ? null : at,
        receivedAt: original ? at : null,
        createdAt: at,
        updatedAt: at,
      })
      .execute();
    if (!original) {
      await query
        .insertInto('mailMessageParticipants')
        .values({
          messageId: id,
          accountId,
          role: 'to',
          address: to,
          domain: 'example.test',
        })
        .execute();
    }
    return id;
  }
  async function target(
    person: Awaited<ReturnType<typeof contact>>,
    title: string,
  ) {
    const originalId = await message({
      sender: mailbox,
      to: person.email,
      at: timestamp(1),
      subject: 'Erstkontakt',
      text: 'Synthetische Ausgangsnachricht',
    });
    const campaignId = randomUUID();
    await data(
      mutate(actor, path, {
        type: 'save',
        id: campaignId,
        title,
        targets: [{ contactId: person.id, originalId }],
      }),
    );
    return {
      campaignId,
      contactId: person.id,
      originalId,
      address: person.email,
    };
  }
  const reply = (
    target: Target,
    subject: string,
    text: string,
    options: { sender?: string; at?: string } = {},
  ) =>
    message({
      original: target.originalId,
      sender: options.sender ?? target.address,
      to: mailbox,
      at: options.at ?? timestamp(5),
      subject,
      text,
    });
  const request = (target: Target, action: object) =>
    mutate(actor, path, {
      type: 'target',
      id: target.campaignId,
      contactId: target.contactId,
      action,
    });
  async function act(target: Target, action: Action) {
    const result = await data<CampaignResponse>(request(target, action));
    if (result.type !== 'target') throw Error('Expected campaign target');
    return result;
  }
  const queue = async (current: Target) => {
    const view = await data<CampaignResponse>(
      mutate(actor, path, { type: 'read', id: current.campaignId }),
    );
    if (view.type !== 'campaign') throw Error('Missing campaign');
    return view.targets.find((x) => x.id === current.contactId)?.followUp;
  };
  const changeProof = async (id: string) =>
    query
      .updateTable('mailMessages')
      .set({ text: 'Geänderter Originaltext' })
      .where('accountId', '=', accountId)
      .where('id', '=', id)
      .execute();
  const preview = (current: Target) => act(current, previewAction);
  const classify = (current: Target, messageId: string, response: Feedback) =>
    act(current, { type: 'feedback', messageId, response, confirmed: true });
  const ledger = (current: Target) =>
    ledgerHead(
      query,
      returnDigest('office-campaign-return', current.contactId),
    );
  return {
    actor,
    accountId,
    mail,
    crm,
    company,
    contact,
    target,
    reply,
    act,
    request,
    preview,
    classify,
    ledger,
    queue,
    changeProof,
  };
}

it('F09.04 fences continuation until return evidence is classified and separates deliveries from personal replies', async () => {
  await isolated(async (f) => {
    const firm = await f.company('Nord');
    const matrix = [
      {
        name: 'Unklar',
        subject: 'Rücklauf',
        text: 'Bitte erst prüfen.',
        kind: 'ambiguous',
        state: 'review',
        reason: 'unclassifiedReply',
      },
      {
        name: 'Zustellbeleg',
        subject: 'Status',
        text: 'Zugestellt',
        kind: 'delivered',
        state: 'ready',
      },
      {
        name: 'Prüfdatum',
        subject: 'Temporär',
        text: 'Temporärer Fehler, erneute Prüfung morgen.',
        kind: 'temporaryFailure',
        state: 'wait',
        reason: 'dueOrContactGap',
        until: timestamp(7, 11),
      },
      {
        name: 'Hart',
        subject: 'Nicht zugestellt',
        text: 'Das Postfach besteht nicht.',
        kind: 'permanentFailure',
        state: 'blocked',
        reason: 'permanentFailure',
      },
      {
        name: 'Wechsel',
        subject: 'Arbeitgeber',
        text: 'Ich arbeite inzwischen woanders.',
        kind: 'employerChange',
        state: 'review',
        reason: 'employerChange',
      },
      {
        name: 'Interesse',
        subject: 'Interesse',
        text: 'Wir möchten mehr erfahren.',
        kind: 'interest',
        state: 'paused',
        reason: 'personalReply',
      },
      {
        name: 'Anfrage',
        subject: 'Angebot',
        text: 'Bitte senden Sie ein Angebot.',
        kind: 'inquiry',
        state: 'paused',
        reason: 'personalReply',
      },
    ] as const;
    for (const example of matrix) {
      const person = await f.contact(example.name.replace('ü', 'ue'), firm.id);
      const current = await f.target(person, example.name);
      const initial = await f.preview(current);
      if (!initial.outcome.approval) throw Error('Expected initial approval');
      const system = [
        'delivered',
        'temporaryFailure',
        'permanentFailure',
      ].includes(example.kind);
      const messageId = await f.reply(current, example.subject, example.text, {
        ...(system && { sender: 'postmaster@example.test' }),
        at: timestamp(6, 11),
      });
      const held = await f.preview(current);
      expect(held.outcome).toEqual({
        state: 'review',
        reason: 'unclassifiedReply',
      });
      expect(held.evidence).toEqual([
        {
          id: messageId,
          subject: example.subject,
          at: Date.parse(timestamp(6, 11)),
          exact: true,
          fromContact: !system,
        },
      ]);
      const old = await f.act(current, {
        type: 'handoff',
        approval: initial.outcome.approval,
        confirmed: true,
      });
      expect(old.outcome).toEqual({
        state: 'review',
        reason: 'unclassifiedReply',
      });
      await data(
        f.request(current, {
          type: 'feedback',
          messageId,
          response: { kind: example.kind },
          confirmed: false,
        }),
        400,
      );
      expect(await f.ledger(current)).toBeUndefined();

      const first = await f.classify(current, messageId, {
        kind: example.kind,
      });
      expect(first.outcome).toEqual({
        state: 'recorded',
        kind: example.kind,
        replayed: false,
      });
      expect(
        (await f.classify(current, messageId, { kind: example.kind })).outcome,
      ).toEqual({ ...first.outcome, replayed: true });
      expect(await f.ledger(current)).toMatchObject({
        revision: 1,
        entry: { feedback: [{ id: messageId }], receipts: [] },
      });
      const after = await f.preview(current);
      expect(after.outcome).toMatchObject({
        state: example.state,
        ...('reason' in example && { reason: example.reason }),
        ...('until' in example && { until: example.until }),
      });
      expect(after.evidence[0]).toMatchObject({
        id: messageId,
        kind: example.kind,
      });
      if (example.kind === 'permanentFailure') {
        const parallel = await f.target(person, 'Weitere Kampagne');
        expect((await f.preview(parallel)).outcome).toEqual({
          state: 'blocked',
          reason: 'permanentFailure',
        });
      }
    }
  });
}, 60_000);

it('F09.04 keeps a date-less absence open and resumes at the confirmed local return instant', async () => {
  await isolated(async (f) => {
    const firm = await f.company('Nord');
    const away = await f.target(
      await f.contact('Abwesend', firm.id),
      'Abwesenheit',
    );
    const message = await f.reply(
      away,
      'Automatische Antwort',
      'Ich bin abwesend.',
    );
    await data(
      f.request(away, {
        type: 'feedback',
        confirmed: true,
        messageId: message,
        response: { kind: 'away' },
      }),
      400,
    );
    expect((await f.preview(away)).outcome).toEqual({
      state: 'review',
      reason: 'unclassifiedReply',
    });

    await f.classify(away, message, { kind: 'ambiguous' });
    expect((await f.preview(away)).outcome).toEqual({
      state: 'review',
      reason: 'unclassifiedReply',
    });
    expect(
      (
        await f.classify(away, message, {
          kind: 'away',
          returnOn: '2025-06-12',
        })
      ).outcome,
    ).toEqual({ state: 'recorded', kind: 'away', replayed: false });
    expect((await f.preview(away)).outcome).toEqual({
      state: 'wait',
      reason: 'dueOrContactGap',
      until: '2025-06-11T22:00:00.000Z',
    });
    await data(
      f.request(away, {
        type: 'feedback',
        confirmed: true,
        messageId: message,
        response: { kind: 'away', returnOn: '2025-06-10' },
      }),
      409,
    );
    expect(await f.ledger(away)).toMatchObject({
      revision: 2,
      entry: {
        feedback: [
          { id: message, response: { kind: 'away', returnOn: '2025-06-12' } },
        ],
        receipts: [],
      },
    });
    vi.setSystemTime(new Date('2025-06-11T22:00:00.000Z'));
    expect((await f.preview(away)).outcome.state).toBe('ready');
  });
});

it('F09.05 keeps the confirmed K17 W4 objection across later inquiry, address and campaign while K71 W5 remains separate', async () => {
  await isolated(async (f) => {
    const firm = await f.company('Nord');
    const k17 = await f.contact('K17', firm.id);
    const k71 = await f.contact('K71', firm.id);
    const primary = await f.target(k17, 'Kampagne Nord');
    const parallel = await f.target(k17, 'Kampagne Parallel');
    const stranger = await f.target(k71, 'Kampagne Nord weitere Person');
    const w4 = await f.reply(primary, 'W4', 'Bitte keine weitere Ansprache.', {
      at: timestamp(5),
    });
    const w5 = await f.reply(stranger, 'W5', 'Bitte melden Sie sich bei uns.');
    const w6 = await f.reply(primary, 'W6', 'Bitte senden Sie Unterlagen.', {
      at: timestamp(6, 11),
    });
    expect((await f.preview(primary)).evidence.map(({ id }) => id)).toEqual([
      w4,
      w6,
    ]);
    await data(
      f.request(primary, {
        type: 'feedback',
        confirmed: true,
        messageId: w5,
        response: { kind: 'optOut' },
      }),
      409,
    );
    expect(await f.ledger(primary)).toBeUndefined();

    const context = { actorId: f.actor.user.id };
    const contactActor = crmActor(f.crm.authz, f.actor.user);
    const mark = await f.mail.createLabel(context, { name: 'Widerspruch' });
    const label = vi.spyOn(f.mail, 'updateMessageLabels');
    const read = isolatedAcquisitionReview(
      f.crm,
      contactActor,
      f.mail,
      async () => ({ response: { kind: 'optOut' }, evidenceLines: [1] }),
      { readerRevision: 'synthetic-w4', labels: { optOut: mark.id } },
    );
    const reviewed = await read.review({
      campaignId: primary.campaignId,
      contactId: primary.contactId,
      accountId: f.accountId,
      messageId: w4,
    });
    expect(label).not.toHaveBeenCalled();
    expect(await f.ledger(primary)).toBeUndefined();
    if (reviewed.state === 'blocked') throw Error('Missing reviewed original');
    const approval = { reviewId: reviewed.reviewId, confirmed: true as const };
    const recorded = await read.confirm(approval);
    expect(recorded).toMatchObject({
      state: 'recorded',
      kind: 'optOut',
      replayed: false,
      label: { accountId: f.accountId, messageId: w4, id: mark.id },
    });
    expect(await read.confirm(approval)).toMatchObject({
      state: 'recorded',
      kind: 'optOut',
      replayed: true,
    });
    expect(label).toHaveBeenCalledTimes(1);
    expect(
      (await f.mail.getMessage(context, f.accountId, w4))?.labelIds,
    ).toEqual([mark.id]);
    expect(
      (await f.mail.getMessage(context, f.accountId, w5))?.labelIds,
    ).toEqual([]);
    expect(
      (await f.mail.getMessage(context, f.accountId, w6))?.labelIds,
    ).toEqual([]);

    await f.classify(primary, w6, { kind: 'inquiry' });
    expect((await f.preview(primary)).outcome).toEqual({
      state: 'blocked',
      reason: 'optOut',
    });
    expect((await f.preview(parallel)).outcome).toEqual({
      state: 'blocked',
      reason: 'optOut',
    });

    const moved = await data<{ id: string; email: string }>(
      mutate(
        f.actor,
        '/contacts/' + k17.id,
        { email: 'k17-later@example.test' },
        'PATCH',
      ),
    );
    const next = await f.target(moved, 'Kampagne nach Adresswechsel');
    expect((await f.preview(next)).outcome).toEqual({
      state: 'blocked',
      reason: 'optOut',
    });
    await f.classify(stranger, w5, { kind: 'interest' });
    expect((await f.preview(stranger)).outcome).toEqual({
      state: 'paused',
      reason: 'personalReply',
    });
    expect(await f.ledger(primary)).toMatchObject({
      revision: 2,
      entry: {
        feedback: [
          { id: w4, response: { kind: 'optOut' } },
          { id: w6, response: { kind: 'inquiry' } },
        ],
        receipts: [],
      },
    });
  });
}, 60_000);

it('recomputes the sales queue on reopening, keeps holds and rejects stale evidence without sending', async () => {
  await isolated(async (f) => {
    for (const [name, kind, action] of [
      ['Werkstoff', 'inquiry', 'reviewInquiry'],
      ['Verpackung', 'interest', 'reviewInterest'],
    ] as const) {
      const company = await f.company(name);
      const person = await f.contact(name, company.id);
      const current = await f.target(person, name);
      const messageId = await f.reply(current, name, 'Bitte prüfen');
      expect(await f.queue(current)).toEqual({
        action: 'verifyReply',
        messageId,
      });
      await f.classify(current, messageId, { kind });
      expect(await f.queue(current)).toEqual({ action, messageId });
      expect((await f.preview(current)).followUp).toEqual({
        action,
        messageId,
      });
      expect((await f.ledger(current))?.revision).toBe(1);
      const original = (await f.act(current, { type: 'preview', messageId }))
        .original;
      if (!original) throw Error('Missing evidence');
      expect(original).toMatchObject({
        id: messageId,
        text: 'Bitte prüfen',
        truncated: false,
      });
      await data(
        f.request(current, { type: 'preview', messageId: randomUUID() }),
        409,
      );
      await f.changeProof(messageId);
      await data(
        f.request(current, {
          type: 'feedback',
          messageId,
          revision: original.revision,
          confirmed: true,
          response: { kind },
        }),
        409,
      );
      expect(await f.queue(current)).toEqual({
        action: 'verifyReply',
        messageId,
      });
      expect((await f.preview(current)).outcome).toEqual({
        state: 'review',
        reason: 'unclassifiedReply',
      });
      await f.classify(current, messageId, { kind: 'optOut' });
      expect(await f.queue(current)).toEqual({ action: 'held' });
    }
  });
});
it('returns the local midnight for an exact absence and stops stale approvals after a revised message', async () => {
  await isolated(async (f) => {
    const firm = await f.company('Kunststoffe');
    const person = await f.contact('Abwesend', firm.id);
    const target = await f.target(person, 'Rückkehr');
    const id = await f.reply(target, 'Abwesenheit', 'Rückkehr am 12.06.');
    await f.classify(target, id, { kind: 'away', returnOn: '2025-06-12' });
    expect(await f.queue(target)).toEqual({
      action: 'reviewReturn',
      messageId: id,
      due: '2025-06-11T22:00:00.000Z',
    });
    vi.setSystemTime(new Date('2025-06-11T21:59:59.999Z'));
    expect((await f.queue(target))?.action).toBe('reviewReturn');
    vi.setSystemTime(new Date('2025-06-11T22:00:00.000Z'));
    expect(await f.queue(target)).toEqual({
      action: 'reviewDue',
      messageId: id,
    });
    const approval = (await f.preview(target)).outcome.approval;
    if (!approval) throw Error('Expected approval');
    await f.changeProof(id);
    const old = await f.act(target, {
      type: 'handoff',
      approval,
      confirmed: true,
    });
    expect(old.outcome).toEqual({
      state: 'review',
      reason: 'unclassifiedReply',
    });
    expect((await f.ledger(target))?.revision).toBe(1);
  });
});
