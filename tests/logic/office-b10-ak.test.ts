import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { isolatedAcquisitionReview } from '../../server/providers/crm/office-acquisition-review.js';
import type { AcquisitionRead } from '../../server/providers/crm/office-acquisition-review-reader.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { officeCampaign } from '../../server/providers/crm/office-campaign.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: {
      secret: 'synthetic-campaign-test-secret-at-least-32-characters',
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

test('B10-AK classifies scoped campaign evidence, resolves ambiguity and proves the repeatable native label effect', async ({
  app,
  testApp,
  connection: { query },
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const crm = app.container.resolve(crmToken);
  const mail = app.container.resolve(mailServiceToken);
  const send = vi
    .spyOn(mail, 'sendMessage')
    .mockRejectedValue(new Error('Unexpected send'));
  const bulk = vi
    .spyOn(mail, 'sendBulk')
    .mockRejectedValue(new Error('Unexpected bulk send'));
  const draft = vi
    .spyOn(mail, 'saveDraft')
    .mockRejectedValue(new Error('Unexpected draft'));
  const fetchSite = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Unexpected network request'));

  async function operator(name: string) {
    const email = name + '@example.test';
    const response = await admin.fetch('/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
        Origin: 'http://localhost',
      },
      body: JSON.stringify({
        name,
        email,
        password: 'synthetic-campaign-operator-password',
        roleScopes: { app: ['crm-sales-representative'] },
      }),
    });
    expect(response.status).toBe(201);
    const { id } = await query
      .selectFrom('user')
      .select('id')
      .where('email', '=', email)
      .executeTakeFirstOrThrow();
    return {
      actor: crmActor(crm.authz, { id: String(id) }),
      address: email,
      context: { actorId: String(id) },
    };
  }

  const clock = Date.UTC(2027, 0, 20, 12);
  const day = (offset: number) =>
    new Date(clock + offset * 86_400_000).toISOString();
  const address = 'shared-buyer@example.test';
  const originalSubject = 'Termine und neue Unterlagen';
  const thread = randomUUID();
  const owner = await operator('b9-ak-owner');
  const outsider = await operator('b9-ak-other');

  async function mailbox(person: typeof owner) {
    const id = randomUUID();
    await query
      .insertInto('mailAccounts')
      .values({
        id,
        userId: person.actor.id,
        providerType: 'synthetic',
        providerName: 'synthetic',
        credentialReference: 'fixture-no-credential',
        address: person.address,
        scopes: '[]',
        status: 'active',
        createdAt: day(-12),
        updatedAt: day(-12),
      })
      .execute();
    return id;
  }
  const accountId = await mailbox(owner);
  const foreignAccountId = await mailbox(outsider);

  async function message({
    offset,
    text,
    parent,
    subject = originalSubject,
    from = address,
    account = accountId,
    sent = false,
  }: {
    offset: number;
    text: string;
    parent?: string;
    subject?: string;
    from?: string;
    account?: string;
    sent?: boolean;
  }) {
    const id = randomUUID();
    const stamp = day(offset);
    const to = sent ? address : owner.address;
    await query
      .insertInto('mailMessages')
      .values({
        id,
        accountId: account,
        providerMessageId: id,
        internetMessageId: '<' + id + '@example.test>',
        providerConversationId: thread,
        inReplyTo: parent ? '<' + parent + '@example.test>' : null,
        references: '[]',
        sender: JSON.stringify({ address: from }),
        recipients: JSON.stringify({ to: [{ address: to }], cc: [], bcc: [] }),
        replyTo: '[]',
        attachments: '[]',
        subject,
        text,
        contentStatus: 'complete',
        sortAt: stamp,
        sentAt: sent ? stamp : null,
        receivedAt: sent ? null : stamp,
        createdAt: stamp,
        updatedAt: stamp,
      })
      .execute();
    return id;
  }

  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(clock);
  try {
    const company = await crm.save(owner.actor, 'companies', {
      name: 'Synthetische Nord GmbH',
      website: 'https://known.example.test',
    });
    const contact = await crm.save(owner.actor, 'contacts', {
      companyId: company.id,
      name: 'Synthetischer Einkauf',
      email: address,
      employed: true,
    });
    const original = await message({
      offset: -9,
      from: owner.address,
      sent: true,
      text: 'Erstkontakt',
    });
    const id = randomUUID();
    await officeCampaign(crm, owner.actor, {
      type: 'save',
      id,
      title: 'Synthetischer Rücklauf',
      targets: [{ contactId: contact.id, originalId: original }],
    });
    const scope = { campaignId: id, contactId: contact.id, accountId };
    const preview = () =>
      officeCampaign(crm, owner.actor, {
        type: 'target',
        id,
        contactId: contact.id,
        action: { type: 'preview' },
      });
    const reply = (text: string, offset = -5) =>
      message({ offset, parent: original, text });
    const first = await message({
      offset: -8,
      parent: original,
      subject: 'AW: Unterlagen Werk B',
      text: [
        'Danke. Für Werk B brauchen wir den Preis für 18 Stück bis Freitag.',
        'Werk A entscheidet unabhängig. Bitte keinesfalls dort nachfassen.',
        'Firma: Adler Komponenten GmbH',
        'Website: https://adler.example.test',
        '-----Forwarded message-----',
        'Telefon: +49 999 0199',
        'Firma: Nicht der Absender',
      ].join('\n'),
    });
    const other = await message({
      account: foreignAccountId,
      offset: -4,
      parent: original,
      text: 'Interne fremde Nachricht',
    });
    const guessed = await message({
      offset: -3,
      text: 'Ungeprüfte Nachricht mit ähnlichem Betreff',
    });
    const label = await mail.createLabel(owner.context, {
      name: 'Spezifischer Eingang',
    });
    const stopLabel = await mail.createLabel(owner.context, {
      name: 'Keine weiteren Nachrichten',
    });
    const personal = await mail.createLabel(owner.context, {
      name: 'Persönlich',
    });
    const foreign = await mail.createLabel(outsider.context, {
      name: 'Nur fremder Zugriff',
    });
    const current = (messageId: string) =>
      mail.getMessage(owner.context, accountId, messageId);
    await mail.updateMessageLabels(owner.context, {
      accountId,
      messageId: first,
      addLabelIds: [personal.id],
    });
    const nativeUpdate = mail.updateMessageLabels.bind(mail);
    const labelUpdate = vi.spyOn(mail, 'updateMessageLabels');
    const expectedLines = [
      'Danke. Für Werk B brauchen wir den Preis für 18 Stück bis Freitag.',
      'Werk A entscheidet unabhängig. Bitte keinesfalls dort nachfassen.',
      'Firma: Adler Komponenten GmbH',
      'Website: https://adler.example.test',
    ];
    // This first response was supplied by the B10 lead as an AI response.
    // The following tests inject synthetic reader responses for code coverage.
    const firstAnswer = {
      response: { kind: 'ambiguous' },
      evidenceLines: [1, 2],
    } as const;
    const reader = vi.fn(
      async (_: AcquisitionRead): Promise<unknown> => firstAnswer,
    );
    const policy = {
      readerRevision: 'b10-ak-1',
      labels: { inquiry: label.id, optOut: stopLabel.id },
    };
    const service = () =>
      isolatedAcquisitionReview(crm, owner.actor, mail, reader, policy);
    const native = service();
    const website = {
      url: 'https://adler.example.test',
      text: 'Firma: Adler Komponenten GmbH\nAnschrift: Prüfring 2, Musterstadt',
    };
    const input = { ...scope, messageId: first, website };
    const confirmInput = (reviewId: string) => ({
      reviewId,
      confirmed: true as const,
    });
    await expect(
      native.review({ ...scope, messageId: other }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      native.review({
        ...scope,
        accountId: foreignAccountId,
        messageId: other,
      }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      native.review({ ...scope, messageId: guessed }),
    ).rejects.toMatchObject({ status: 409 });
    expect(reader).not.toHaveBeenCalled();
    expect(() =>
      isolatedAcquisitionReview(
        crm,
        { ...owner.actor, via: 'assistant' },
        mail,
        reader,
        policy,
      ),
    ).toThrow();
    const otherOperator = isolatedAcquisitionReview(
      crm,
      outsider.actor,
      mail,
      reader,
      policy,
    );
    await expect(otherOperator.review(input)).rejects.toMatchObject({
      status: 404,
    });

    const result = await native.review(input);
    expect(result.state).toBe('clarification');
    if (result.state !== 'clarification')
      throw new Error('Review must ask for clarification');
    expect(reader).toHaveBeenLastCalledWith({
      subject: 'AW: Unterlagen Werk B',
      lines: expectedLines.map((text, index) => ({ line: index + 1, text })),
    });
    expect(result.evidence.map(({ line }) => line)).toEqual([1, 2]);
    expect(result.proposals).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'name',
          recordId: company.id,
          status: 'conflict',
          value: 'Adler Komponenten GmbH',
          existing: company.name,
          evidence: {
            kind: 'signature',
            messageId: first,
            receivedAt: day(-8),
            line: 3,
          },
        }),
        expect.objectContaining({
          field: 'address',
          recordId: company.id,
          status: 'suggestion',
          value: 'Prüfring 2, Musterstadt',
          evidence: {
            kind: 'providedWebsite',
            url: 'https://adler.example.test/',
            line: 2,
          },
        }),
        expect.objectContaining({
          field: 'website',
          recordId: company.id,
          status: 'conflict',
          existing: 'https://known.example.test',
        }),
      ]),
    );
    expect(
      result.proposals.every(
        ({ value }) =>
          !value.includes('Nicht der Absender') && !value.includes('0199'),
      ),
    ).toBe(true);
    await expect(
      otherOperator.confirm(confirmInput(result.reviewId)),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service().confirm(confirmInput(result.reviewId)),
    ).resolves.toMatchObject({ state: 'clarification' });
    expect(labelUpdate).not.toHaveBeenCalled();
    expect(await preview()).toMatchObject({
      outcome: { state: 'review', reason: 'unclassifiedReply' },
    });

    const confirmFirst = {
      ...confirmInput(result.reviewId),
      response: { kind: 'inquiry' as const },
    };
    await expect(service().confirm(confirmFirst)).resolves.toMatchObject({
      state: 'recorded',
      kind: 'inquiry',
      replayed: false,
      label: { accountId, messageId: first, id: label.id },
    });
    await expect(service().confirm(confirmFirst)).resolves.toMatchObject({
      state: 'recorded',
      replayed: true,
    });
    expect(labelUpdate).toHaveBeenCalledTimes(1);
    expect([...(await current(first))!.labelIds].sort()).toEqual(
      [personal.id, label.id].sort(),
    );
    expect(await preview()).toMatchObject({
      outcome: { state: 'paused', reason: 'personalReply' },
      evidence: expect.arrayContaining([
        expect.objectContaining({ id: first, kind: 'inquiry' }),
      ]),
    });
    await expect(
      service().confirm({ ...confirmFirst, response: { kind: 'interest' } }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await crm.get(owner.actor, 'companies', company.id)).toMatchObject({
      name: company.name,
      website: 'https://known.example.test',
      address: null,
    });

    const malformed = await reply('Bitte senden Sie den Preis.', -7);
    const inquiry = {
      response: { kind: 'inquiry' },
      evidenceLines: [1],
    } as const;
    reader.mockResolvedValueOnce({ ...inquiry, evidenceLines: [5] });
    await expect(
      native.review({ ...scope, messageId: malformed }),
    ).rejects.toMatchObject({ status: 400 });
    const wrongLabel = isolatedAcquisitionReview(
      crm,
      owner.actor,
      mail,
      async () => inquiry,
      { ...policy, labels: { inquiry: foreign.id } },
    );
    await expect(
      wrongLabel.review({ ...scope, messageId: malformed }),
    ).rejects.toMatchObject({ status: 404 });
    reader.mockResolvedValueOnce(inquiry);
    await expect(
      native.review({
        ...scope,
        messageId: malformed,
        website: { ...website, url: 'https://unrelated.example.test' },
      }),
    ).rejects.toMatchObject({ status: 409 });

    const stale = await reply(
      'Bitte um Angebot für ursprünglich 10 Stück.',
      -6,
    );
    reader.mockImplementationOnce(async () => {
      await query
        .updateTable('mailMessages')
        .set({ text: 'Bitte um korrigiertes Angebot für 12 Stück.' })
        .where('id', '=', stale)
        .execute();
      return inquiry;
    });
    await expect(
      native.review({ ...scope, messageId: stale }),
    ).rejects.toMatchObject({ status: 409 });
    reader.mockResolvedValueOnce(inquiry);
    const revised = await native.review({ ...scope, messageId: stale });
    if (revised.state !== 'confirmation') throw new Error('Expected re-review');
    const otherRevision = isolatedAcquisitionReview(
      crm,
      owner.actor,
      mail,
      reader,
      { ...policy, readerRevision: 'b10-ak-2' },
    );
    await expect(
      otherRevision.confirm(confirmInput(revised.reviewId)),
    ).rejects.toMatchObject({ status: 409 });
    await query
      .updateTable('mailAccounts')
      .set({ status: 'paused' })
      .where('id', '=', accountId)
      .execute();
    await expect(
      native.confirm(confirmInput(revised.reviewId)),
    ).rejects.toMatchObject({ status: 404 });
    await query
      .updateTable('mailAccounts')
      .set({ status: 'active' })
      .where('id', '=', accountId)
      .execute();
    await query
      .updateTable('user')
      .set({ disabledAt: day(0) })
      .where('id', '=', owner.actor.id)
      .execute();
    await expect(
      native.confirm(confirmInput(revised.reviewId)),
    ).rejects.toMatchObject({ status: 403 });
    await query
      .updateTable('user')
      .set({ disabledAt: null })
      .where('id', '=', owner.actor.id)
      .execute();

    const uncertain = await reply('Bitte um ein Preisangebot.', -4);
    reader.mockResolvedValueOnce(inquiry);
    const attempt = await native.review({ ...scope, messageId: uncertain });
    if (attempt.state !== 'confirmation')
      throw new Error('Expected a review before Mail write');
    labelUpdate.mockImplementationOnce(async (context, input) => {
      await nativeUpdate(context, input);
      throw new Error('Lost label acknowledgement');
    });
    await expect(
      native.confirm(confirmInput(attempt.reviewId)),
    ).rejects.toThrow('Lost label acknowledgement');
    await expect(
      service().confirm(confirmInput(attempt.reviewId)),
    ).resolves.toMatchObject({
      state: 'recorded',
      replayed: true,
      label: { messageId: uncertain, id: label.id },
    });
    expect(labelUpdate).toHaveBeenCalledTimes(2);

    const concurrent = await reply(
      'Bitte ein Angebot für das ausgewählte Werk.',
      -2,
    );
    reader.mockResolvedValueOnce(inquiry);
    const parallel = await native.review({ ...scope, messageId: concurrent });
    if (parallel.state !== 'confirmation')
      throw new Error('Expected review for the parallel requests');
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    labelUpdate.mockImplementationOnce(async (context, input) => {
      entered.resolve();
      await resume.promise;
      return nativeUpdate(context, input);
    });
    const pending = native.confirm(confirmInput(parallel.reviewId));
    try {
      await Promise.race([entered.promise, pending]);
      await expect(
        service().confirm(confirmInput(parallel.reviewId)),
      ).resolves.toMatchObject({ state: 'labelPending', kind: 'inquiry' });
      expect((await current(concurrent))?.labelIds).toEqual([]);
    } finally {
      resume.resolve();
    }
    await expect(pending).resolves.toMatchObject({
      state: 'recorded',
      label: { messageId: concurrent, id: label.id },
    });
    expect(labelUpdate).toHaveBeenCalledTimes(3);

    const stop = await reply(
      'Bitte kontaktieren Sie uns für diese Akquise nicht mehr.',
      -1,
    );
    reader.mockResolvedValueOnce({
      response: { kind: 'optOut' },
      evidenceLines: [1],
    });
    const stopReview = await native.review({ ...scope, messageId: stop });
    if (stopReview.state !== 'confirmation')
      throw new Error('Expected opt-out review');
    await expect(
      native.confirm(confirmInput(stopReview.reviewId)),
    ).resolves.toMatchObject({
      state: 'recorded',
      kind: 'optOut',
      label: { id: stopLabel.id },
    });
    await expect(
      service().confirm(confirmInput(stopReview.reviewId)),
    ).resolves.toMatchObject({ state: 'recorded', replayed: true });
    expect(await preview()).toMatchObject({
      outcome: { state: 'blocked', reason: 'optOut' },
    });
    await expect(
      native.confirm(confirmInput(revised.reviewId)),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      native.review({ ...scope, messageId: revised.reviewId }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      native.review({ ...scope, messageId: stale }),
    ).resolves.toEqual({ state: 'blocked', reason: 'optOut' });
    expect((await current(stale))?.labelIds).toEqual([]);
    expect((await current(guessed))?.labelIds).toEqual([]);
    expect(labelUpdate).toHaveBeenCalledTimes(4);
    expect(send).not.toHaveBeenCalled();
    expect(bulk).not.toHaveBeenCalled();
    expect(draft).not.toHaveBeenCalled();
    expect(fetchSite).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});
