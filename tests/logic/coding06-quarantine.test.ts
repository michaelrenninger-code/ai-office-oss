// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';

import type { MailDetail, Profile } from '../../client/c-contract.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import {
  inspectExportInventory,
  inspectExportPreview,
  type ExportItem,
} from '../../server/providers/crm/mail-export-inventory.js';
import {
  mailQuarantineResponse,
  type MailQuarantineRequest,
} from '../../server/providers/crm/mail-quarantine-contract.js';
import {
  committedQuarantineMove,
  moveEvidenceSchema,
  quarantineSource,
} from '../../server/providers/crm/mail-quarantine-evidence.js';
import { reviewResult } from '../../server/providers/crm/mail-review.js';
import { deskPath, setup } from '../playwright/c-access-backend.mts';
import {
  editorSession,
  mutate,
} from '../playwright/office-editor-lifecycle-api.js';
import {
  mailContextData as data,
  profileDraft,
} from './helpers/coding06-mail-context.js';

register();

type Backend = Awaited<ReturnType<typeof setup>>;
const reviewPath = '/officeMail/review';
const quarantinePath = '/officeMail/quarantine';
const old = '2024-01-03T09:00:00.000Z';
const recent = '2026-02-04T10:00:00.000Z';
const own = (index: number) => `browser-${index}@example.test`;
const ad = 'offers@quarantine.example.test';

async function isolated(run: (fixture: Backend) => Promise<void>) {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline fixture'));
  let b: Backend | undefined;
  try {
    b = await setup();
    const mail = b.app.application.container.resolve(mailServiceToken);
    const providerEffects = [
      'moveMessage',
      'sendMessage',
      'deleteMessage',
      'startSync',
    ] as const;
    const guards = providerEffects.map((method) =>
      vi
        .spyOn(mail, method)
        .mockRejectedValue(
          new Error('Unexpected provider operation: ' + method),
        ),
    );
    await run(b);
    for (const guard of guards) expect(guard).not.toHaveBeenCalled();
    expect(offline).not.toHaveBeenCalled();
  } finally {
    try {
      await b?.close();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  }
}

async function folders(b: Backend, index: number) {
  const accountId = b.accounts[index];
  const alias = {
    archive: 'Archive',
    sent: 'Sent',
    trash: 'Trash',
    target: 'Isolated/Quarantine',
  };
  const query = b.app.database.query();
  await query
    .insertInto('mailFolders')
    .values(
      [
        { type: 'archive', path: alias.archive, name: 'Archive' },
        { type: 'sent', path: alias.sent, name: 'Sent' },
        { type: 'trash', path: alias.trash, name: 'Trash' },
        { type: 'custom', path: alias.target, name: 'AI Office Quarantine' },
      ].map(({ path, ...folder }) => ({
        id: randomUUID(),
        accountId,
        providerFolderId: path,
        kind: 'folder',
        ...folder,
      })),
    )
    .execute();
  return alias;
}

async function message(
  b: Backend,
  {
    index = 0,
    subject,
    from = ad,
    to = [own(index)],
    when = recent,
    folder = 'INBOX',
    sent = false,
    cc = [],
  }: {
    index?: number;
    subject: string;
    from?: string;
    to?: string[];
    when?: string;
    folder?: string;
    sent?: boolean;
    cc?: string[];
  },
) {
  const id = await b.addMail(subject, index, when);
  await b.app.database.transaction(async ({ query }) => {
    await query
      .updateTable('mailMessages')
      .set({
        sender: JSON.stringify({ address: from }),
        recipients: JSON.stringify({
          to: to.map((address) => ({ address })),
          cc: cc.map((address) => ({ address })),
          bcc: [],
        }),
        ...(sent && { sentAt: when }),
      })
      .where('id', '=', id)
      .execute();
    if (folder !== 'INBOX')
      await query
        .updateTable('mailMessageFolders')
        .set({ providerFolderId: folder })
        .where('messageId', '=', id)
        .execute();
  });
  return id;
}

function nativeSource(b: Backend) {
  const query = b.app.database.query();
  return async () => ({
    messages: await query
      .selectFrom('mailMessages')
      .selectAll()
      .orderBy('id')
      .execute(),
    folders: await query
      .selectFrom('mailMessageFolders')
      .selectAll()
      .orderBy('accountId')
      .orderBy('messageId')
      .orderBy('providerFolderId')
      .execute(),
  });
}

it('V07 reviews synchronized history by account and protects replies and excluded folders from local A approval', async () => {
  await isolated(async (b) => {
    const [account, other] = b.accounts;
    const { archive, sent, trash } = await folders(b, 0);
    const historyFrom = 'responded@quarantine.example.test';
    const first = await message(b, {
      subject: 'Newsletter Rabatt Alt',
      when: old,
    });
    const second = await message(b, {
      subject: 'Newsletter Rabatt Neu',
      when: recent,
    });
    await message(b, { subject: 'Newsletter Rabatt Archiv', folder: archive });
    const bill = await message(b, { subject: 'Rechnung Nr. 700' });
    await message(b, {
      subject: 'Newsletter Rabatt Papierkorb',
      folder: trash,
    });
    await message(b, {
      subject: 'Newsletter Rabatt fremder Empfänger',
      to: [own(1)],
    });
    await message(b, { subject: 'Werbung Rabatt März', from: historyFrom });
    await message(b, { subject: 'Werbung Rabatt April', from: historyFrom });
    await message(b, {
      subject: 'Re: Auftragsbestätigung',
      folder: sent,
      from: own(0),
      to: [historyFrom],
      sent: true,
    });
    const foreign = await message(b, {
      index: 1,
      subject: 'Newsletter Rabatt Konto B 1',
    });
    await message(b, { index: 1, subject: 'Newsletter Rabatt Konto B 2' });

    const original = nativeSource(b);
    const before = await original();
    const inspect = (accountId: string, extra: object = {}) =>
      mutate(b.actor, reviewPath, {
        accountId,
        expectedUserId: b.actor.user.id,
        ...extra,
      });
    const read = async (accountId: string) =>
      reviewResult.parse(await data(inspect(accountId)));
    const mine = await read(account);
    const elsewhere = await read(other);
    expect(mine).toMatchObject({
      accountId: account,
      incoming: 6,
      sent: 1,
      skipped: 2,
      months: [
        { period: '2026-02', incoming: 5, sent: 1 },
        { period: '2024-02 – 2026-01', incoming: 0, sent: 0 },
        { period: '2024-01', incoming: 1, sent: 0 },
      ],
    });
    expect(elsewhere).toMatchObject({
      accountId: other,
      incoming: 2,
      sent: 0,
      skipped: 0,
    });
    expect(mine.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          address: ad,
          category: 'unclear',
          candidates: 3,
          exceptions: 1,
          rule: 'message',
        }),
        expect.objectContaining({
          address: historyFrom,
          category: 'legitimate',
          candidates: 0,
          sentCount: 1,
          rule: 'none',
        }),
      ]),
    );
    expect(mine.key).not.toBe(elsewhere.key);
    const outsider = await editorSession(b.app);
    expect(
      (
        await mutate(outsider, reviewPath, {
          accountId: account,
          expectedUserId: outsider.user.id,
        })
      ).status,
    ).toBe(403);
    for (const fields of [
      { folderIds: ['INBOX'] },
      { year: 2026 },
      { direction: 'inbound' },
      { purpose: 'profile-preview' },
    ])
      expect((await inspect(account, fields)).status).toBe(400);

    async function vote(accountId: string, snapshot: typeof mine) {
      const row = snapshot.rows.find(({ address }) => address === ad);
      if (!row) throw new Error('Synthetic offer sender missing');
      await data(
        mutate(b.actor, '/officePreferences/write', {
          expectedUserId: b.actor.user.id,
          key: snapshot.key,
          expected: snapshot.selection ?? null,
          value: { [row.id]: 'spam' },
        }),
      );
      return read(accountId);
    }
    const mainVote = await vote(account, mine);
    const otherVote = await vote(other, elsewhere);
    for (const snapshot of [mainVote, otherVote])
      expect(snapshot.local).toMatchObject({
        eligible: 2,
        approved: 0,
        hidden: [],
      });

    const decide = (
      accountId: string,
      snapshot: typeof mine,
      decision: 'approve' | 'apply',
    ) =>
      mutate(b.actor, deskPath, {
        action: 'localMailDecision',
        accountId,
        revision: snapshot.local?.revision,
        proof: snapshot.local?.proof,
        decision,
        confirm: true,
      });
    expect((await decide(account, mainVote, 'apply')).status).toBe(409);
    expect((await decide(other, mainVote, 'approve')).status).toBe(409);
    await data(decide(account, mainVote, 'approve'));
    const approved = await read(account);
    expect(approved.local).toMatchObject({
      eligible: 2,
      approved: 2,
      hidden: [],
    });
    expect((await read(other)).local).toEqual(otherVote.local);
    expect(await original()).toEqual(before);
    await data(decide(account, approved, 'apply'));
    const applied = await read(account);
    expect(applied.local?.hidden.map(({ id }) => id).sort()).toEqual(
      [first, second].sort(),
    );
    expect((await read(other)).local).toEqual(otherVote.local);
    expect(await original()).toEqual(before);

    const profile = await b.call<Profile>('save', {
      profile: profileDraft(account, 'Quellenansicht'),
    });
    const selection = (detail: MailDetail) => ({
      id: detail.id,
      revision: detail.revision,
      profileId: profile.id,
      profileRevision: profile.revision,
    });
    const detail = await b.call<MailDetail>('detail', { id: bill });
    await b.call('preview', { selection: selection(detail) });
    const elsewhereDetail = await b.call<MailDetail>('detail', { id: foreign });
    expect(
      (
        await mutate(b.actor, deskPath, {
          action: 'preview',
          selection: selection(elsewhereDetail),
        })
      ).status,
    ).toBe(403);
    const offer = mine.rows.find(({ address }) => address === ad);
    expect(
      (
        await inspect(account, {
          profileId: profile.id,
          individual: { senderId: offer?.id, revision: mine.evidenceRevision },
        })
      ).status,
    ).toBe(403);
    expect(await b.effects()).toEqual({ targets: [], log: [] });
    expect(await original()).toEqual(before);
  });
}, 60_000);

it('V07 counts exported years and directions, and runs an account-bound read-only preview without exposing source bodies', async () => {
  await isolated(async (b) => {
    const original = nativeSource(b);
    const before = await original();
    const e = (
      name: string,
      year: number,
      patch: {
        from?: string;
        to?: string;
        direction?: ExportItem['direction'];
        folder?: string;
        source?: ExportItem['source'];
      } = {},
    ): ExportItem => ({
      source: patch.source ?? 'local',
      folder: patch.folder ?? 'INBOX',
      direction: patch.direction ?? 'inbound',
      raw: Buffer.from(
        `From: ${patch.from ?? ad}\r\nTo: ${patch.to ?? own(0)}\r\nSubject: Newsletter Rabatt ${name}\r\nDate: 08 Apr ${year} 10:00:00 +0200\r\n\r\nSynthetischer vertraulicher Originaltext`,
      ),
    });
    const uncertain = 'formerly@quarantine.example.test';
    const items = [
      e('Alt', 2024),
      e('Neu', 2026),
      e('Keine falsche Zuordnung', 2026, {
        to: own(1),
        folder: 'Archive',
        source: 'drive',
      }),
      e('Angebot bekannt', 2026, { from: uncertain }),
      e('Zeichnung beantwortet', 2025, {
        from: own(0),
        to: uncertain,
        direction: 'sent',
        folder: 'Sent',
        source: 'drive',
      }),
    ];
    const inventory = await inspectExportInventory(items, [own(0)]);
    expect(inventory).toMatchObject({
      distinct: 5,
      unresolved: 1,
      folders: [
        {
          folder: 'INBOX',
          direction: 'inbound',
          years: [
            { year: '2024', found: 1 },
            { year: '2026', found: 2 },
          ],
        },
        {
          folder: 'Archive',
          direction: 'inbound',
          years: [{ year: '2026', found: 1 }],
        },
        {
          folder: 'Sent',
          direction: 'sent',
          years: [{ year: '2025', found: 1 }],
        },
      ],
    });
    const context = (accountId: string) => {
      const container = b.app.application.container;
      const actor = crmActor(
        container.resolve(authorizationToken),
        b.actor.user,
      );
      return {
        session: async () => actor,
        query: () => b.app.database.query(),
        mail: container.resolve(mailServiceToken),
        accountId,
      };
    };
    const preview = await inspectExportPreview(context(b.accounts[0]), items);
    expect(preview).toMatchObject({
      accountId: b.accounts[0],
      incoming: 3,
      sent: 1,
      skipped: 1,
      key: expect.stringMatching(/^export-preview\./u),
    });
    expect(preview.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          address: ad,
          category: 'advertising',
          candidates: 2,
          rule: 'address',
        }),
        expect.objectContaining({
          address: uncertain,
          category: 'legitimate',
          candidates: 0,
          rule: 'none',
        }),
      ]),
    );
    expect(JSON.stringify(preview)).not.toContain(
      'Synthetischer vertraulicher Originaltext',
    );
    const other = await inspectExportPreview(context(b.accounts[1]), items);
    expect(other).toMatchObject({
      accountId: b.accounts[1],
      incoming: 1,
      sent: 0,
      skipped: 4,
    });
    await expect(
      inspectExportPreview(context(randomUUID()), items),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      (
        await mutate(b.actor, '/officePreferences/write', {
          expectedUserId: b.actor.user.id,
          key: preview.key,
          expected: null,
          value: { [preview.rows[0].id]: 'spam' },
        })
      ).status,
    ).toBe(403);
    expect(await original()).toEqual(before);
  });
}, 60_000);

it('V07 fences native quarantine tickets and checks committed IMAP evidence without making a provider move', async () => {
  await isolated(async (b) => {
    const [account, secondAccount] = b.accounts;
    const folder = await folders(b, 0);
    await folders(b, 1);
    const query = b.app.database.query();
    const mail = b.app.application.container.resolve(mailServiceToken);
    const provider = (await mail.listProviders()).find(
      ({ type, capabilities }) =>
        type === 'imap-smtp' && capabilities.moveMessage,
    );
    if (!provider)
      throw new Error(
        'The local Mail configuration has no IMAP move-capability metadata',
      );
    await query
      .updateTable('mailAccounts')
      .set({ providerName: provider.name })
      .where('id', 'in', [account, secondAccount])
      .execute();
    const id = await message(b, {
      subject: 'Synthetische Originalnachricht',
      when: old,
    });
    const foreignId = await message(b, {
      index: 1,
      subject: 'Synthetische Originalnachricht',
      when: old,
    });
    const outbound = await message(b, {
      subject: 'Eigene Antwort',
      from: own(0),
      to: [ad],
    });
    const grouped = await message(b, {
      subject: 'Gruppennachricht',
      cc: ['other@example.test'],
    });
    const archived = await message(b, {
      subject: 'Schon archiviert',
      folder: folder.archive,
    });
    const source = { accountId: account, messageId: id };
    const call = (input: MailQuarantineRequest) =>
      mutate(b.actor, quarantinePath, input);
    const result = async (input: MailQuarantineRequest) => {
      const response = call(input);
      expect((await response).headers.get('Cache-Control')).toContain(
        'no-store',
      );
      return mailQuarantineResponse.parse(await data(response));
    };
    const probe = (messageId: string) =>
      result({ action: 'preview', accountId: account, messageId });
    const original = nativeSource(b);
    const before = await original();
    expect(await result({ action: 'reconcile', ...source })).toEqual({
      status: 'notRecorded',
    });
    expect(await probe(outbound)).toEqual({ status: 'protected' });
    expect(await probe(grouped)).toEqual({ status: 'protected' });
    expect(await probe(archived)).toEqual({ status: 'changed' });
    const ready = await probe(id);
    expect(ready).toMatchObject({
      status: 'ready',
      action: 'quarantine',
      mailbox: own(0),
      fromFolder: 'Inbox',
      toFolder: 'AI Office Quarantine',
      recipient: own(0),
    });
    if (ready.status !== 'ready') throw new Error('Quarantine preview missing');
    const confirm = {
      action: 'quarantine',
      ...source,
      ticket: ready.ticket,
    } as const;
    expect((await call({ ...confirm, accountId: secondAccount })).status).toBe(
      404,
    );
    expect(
      (
        await call({
          ...confirm,
          accountId: secondAccount,
          messageId: foreignId,
        })
      ).status,
    ).toBe(409);
    const outsider = await editorSession(b.app);
    expect(
      (await mutate(outsider, quarantinePath, { action: 'preview', ...source }))
        .status,
    ).toBe(404);
    expect(
      (
        await mutate(b.actor, quarantinePath, {
          ...confirm,
          purpose: 'transfer',
        })
      ).status,
    ).toBe(400);
    const movedTarget = 'Isolated/NewQuarantine';
    await query
      .updateTable('mailFolders')
      .set({ providerFolderId: movedTarget })
      .where('accountId', '=', account)
      .where('providerFolderId', '=', folder.target)
      .execute();
    expect((await call(confirm)).status).toBe(409);
    expect(await original()).toEqual(before);

    // Prepare independent native SQLite observations for the reconciliation predicate.
    const physical = randomUUID();
    const initial = {
      accountId: account,
      messageId: id,
      createdAt: old,
      updatedAt: old,
    };
    await query
      .insertInto('mailMessageImapLocations')
      .values({
        ...initial,
        id: physical,
        providerFolderId: 'INBOX',
        uidValidity: '77',
        uid: 11,
        status: 'valid',
      })
      .execute();
    const witness = await quarantineSource(query, source, 'INBOX');
    expect(witness).toMatchObject({
      id: physical,
      uidValidity: '77',
      uid: '11',
    });
    const evidence = moveEvidenceSchema.parse({
      account,
      content: 'synthetic-evidence',
      direction: 'quarantine',
      session: 'synthetic-session',
      from: { id: 'inbox-fixture', path: 'INBOX' },
      to: { id: 'quarantine-fixture', path: movedTarget },
      source: witness,
    });
    const native = async () => {
      const row = await mail.getMessage(
        { actorId: b.actor.user.id },
        account,
        id,
      );
      if (!row) throw new Error('Synthetic native original missing');
      return row;
    };
    expect(
      await committedQuarantineMove(query, source, evidence, await native()),
    ).toBe(false);
    await query
      .updateTable('mailMessageImapLocations')
      .set({
        status: 'invalid',
        invalidationReason: 'moved',
        updatedAt: recent,
      })
      .where('id', '=', physical)
      .execute();
    const targetCopy = randomUUID();
    await query
      .insertInto('mailMessageImapLocations')
      .values({
        ...initial,
        updatedAt: recent,
        id: targetCopy,
        providerFolderId: movedTarget,
        uidValidity: '78',
        uid: 25,
        status: 'valid',
      })
      .execute();
    await query
      .updateTable('mailMessages')
      .set({ updatedAt: recent })
      .where('id', '=', id)
      .execute();
    await query
      .updateTable('mailMessageFolders')
      .set({ providerFolderId: movedTarget })
      .where('messageId', '=', id)
      .execute();
    const locallyObserved = await native();
    expect(
      await committedQuarantineMove(query, source, evidence, locallyObserved),
    ).toBe(true);
    for (const changed of [
      { ...evidence, source: undefined },
      { ...evidence, source: { ...witness!, uid: '12' } },
      { ...evidence, source: { ...witness!, updatedAt: Date.parse(recent) } },
      { ...evidence, to: { ...evidence.to, path: folder.target } },
    ])
      expect(
        await committedQuarantineMove(query, source, changed, locallyObserved),
      ).toBe(false);
    expect(
      await committedQuarantineMove(
        query,
        { accountId: secondAccount, messageId: foreignId },
        evidence,
        locallyObserved,
      ),
    ).toBe(false);
    expect(
      await committedQuarantineMove(query, source, evidence, {
        ...locallyObserved,
        updatedAt: old,
      }),
    ).toBe(false);
  });
}, 60_000);
