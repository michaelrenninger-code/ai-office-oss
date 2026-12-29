import { inspectMailbox } from '../../server/providers/crm/mail-review.js';
import { expect, it } from 'vitest';
import {
  inspectExportPreview,
  type ExportItem,
} from '../../server/providers/crm/mail-export-inventory.js';
import { exportContext } from '../setup/office-export-preview.js';
function sample(
  to = 'alias@example.test',
  from = 'sender@example.test',
): ExportItem {
  return {
    source: 'local',
    folder: 'private-folder',
    direction: 'inbound',
    raw: Buffer.from(
      [
        'From: ' + from,
        'To: ' + to,
        'Date: 11 Apr 2026 10:00:00 +0200',
        'Subject: Example',
        '',
        'Never display this',
      ].join('\r\n'),
    ),
  };
}

it('P01/P02 limits preview to account identities and withholds conflicts and private identifiers', async () => {
  const { context } = exportContext();
  const a = sample(),
    disputed = sample('me@example.test', 'conflict@example.test');
  const items: ExportItem[] = [
    a,
    { ...a, source: 'drive' },
    disputed,
    { ...disputed, direction: 'sent' },
    sample('elsewhere@example.test'),
    { ...sample('sender@example.test', 'me@example.test'), direction: 'sent' },
  ];
  const data = await inspectExportPreview(context, items);
  expect(data).toMatchObject({
    incoming: 1,
    sent: 1,
    skipped: 2,
    rows: [
      {
        address: 'sender@example.test',
        rule: 'none',
        category: 'legitimate',
        sentCount: 1,
      },
    ],
  });
  expect(JSON.stringify(data)).not.toMatch(
    /private-folder|Never display|conflict@|elsewhere@|office\.mail\.review\.|[a-f0-9]{64}/u,
  );
  expect(data.selection).toBeUndefined();
});

it.each(['workspace', 'account', 'alias', 'session', 'revision'])(
  'P01/P02 withholds output after %s changes during inspection',
  async (change) => {
    const { context, state, account } = exportContext();
    const item = sample();
    let reads = 0;
    const input = {
      ...item,
      get raw() {
        reads++;
        if (change === 'workspace') state.allowed = false;
        if (change === 'account') account.status = 'suspended';
        if (change === 'alias') state.alias = 'changed@example.test';
        if (change === 'session') state.actorId = 'other';
        if (change === 'revision') state.revision++;
        return item.raw;
      },
    };
    await expect(
      inspectExportPreview(context, [input, input]),
    ).rejects.toMatchObject({
      status: change === 'revision' ? 409 : 403,
    });
    expect(reads).toBe(1);
  },
);

it('P01/P02 denies foreign owners before reading bytes and stops before the next item on cancellation', async () => {
  const { context, account } = exportContext();
  const stop = new AbortController();
  const item = sample();
  let reads = 0;
  const input = {
    ...item,
    get raw() {
      reads++;
      stop.abort(Error('paused'));
      return item.raw;
    },
  };
  account.userId = 'other';
  await expect(inspectExportPreview(context, [input])).rejects.toMatchObject({
    status: 403,
  });
  expect(reads).toBe(0);
  account.userId = 'self';
  await expect(
    inspectExportPreview({ ...context, signal: stop.signal }, [input, input]),
  ).rejects.toThrow('paused');
  expect(reads).toBe(1);
});

it('P02 produces the same dates, counts and classification as synchronized summaries without sharing a draft key', async () => {
  const { context, account, mail } = exportContext();
  const sender = 'sender@example.test';
  const exported = await inspectExportPreview(context, [
    sample(account.address, sender),
  ]);
  const native = await inspectMailbox(
    {
      ...mail,
      listFolders: async () => [
        { id: 'inbox', accountId: account.id, type: 'inbox' },
      ],
      listMessages: async () => ({
        items: [
          {
            id: 'one',
            accountId: account.id,
            folderIds: ['inbox'],
            receivedAt: '2026-04-11T08:00:00Z',
            from: { address: sender },
            to: [{ address: account.address }],
            cc: [],
            bcc: [],
            subject: 'Example',
            hasAttachments: false,
          },
        ],
      }),
    } as unknown as Parameters<typeof inspectMailbox>[0],
    { actorId: account.userId },
    account.id,
  );
  expect(native.key).toMatch(/^office\.mail\.review\./u);
  expect(exported.key).not.toBe(native.key);
  expect(exported.rows[0].id).not.toBe(native.rows[0].id);
  expect(exported).toEqual({
    ...native,
    key: exported.key,
    rows: [{ ...native.rows[0], id: exported.rows[0].id }],
  });
});

it('rejects a workspace change during the final native identity read', async () => {
  const { context, mail, state } = exportContext();
  let reads = 0;
  const listIdentities = mail.listIdentities;
  mail.listIdentities = async () => {
    reads++;
    if (reads === 2) state.allowed = false;
    return listIdentities();
  };
  await expect(inspectExportPreview(context, [sample()])).rejects.toMatchObject(
    {
      status: 403,
    },
  );
  expect(reads).toBe(2);
});

it('presents the account address from the same authorized snapshot without a separate unbound lookup', async () => {
  const { context, mail, account } = exportContext();
  let reads = 0;
  mail.listAccounts = async () => [
    reads++ < 2 ? account : { ...account, address: 'alias@example.test' },
  ];
  const preview = await inspectExportPreview(context, [sample()]);
  expect(JSON.stringify(preview)).toContain(account.address);
  expect(reads).toBe(2);
});
