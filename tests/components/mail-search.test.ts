import { it, expect, vi } from 'vitest';
import { MailClient } from '@nocobase/app-plugin-mail/client';
it('combines criteria across native pages, preserves exact participants and sorts before paging', async () => {
  const row = (id: string, name: string) => ({
    id,
    accountId: 'a',
    from: { name, address: name + '@example.com' },
    to: [{ address: 'tom@example.org' }],
    subject: 'Angebot',
    receivedAt: '2026-03-29T12:00:00Z',
    hasAttachments: true,
  });
  const request = vi.fn(({ query }) =>
    Promise.resolve(
      query.pageToken
        ? { data: [row('2', 'Anna'), row('1', 'Zoe')], meta: {} }
        : {
            data: [
              row('1', 'Zoe'),
              { ...row('3', 'Bob'), hasAttachments: false },
            ],
            meta: { nextPageToken: 'next' },
          },
    ),
  );
  const mail = new MailClient({ request } as never);
  const options = {
    q: 'ange',
    accountId: 'a',
    folderId: 'f',
    labelId: 'l',
    participant: 'tom@example.org',
    pageSize: 1,
    unread: true,
    office: {
      recipient: 'Tom',
      sender: 'EXAMPLE',
      subject: 'geb',
      fromDay: '2026-03-29',
      toDay: '2026-03-29',
      attachment: 'yes',
      order: 'sender',
    },
  };
  const first = await mail.listMessages(options);
  expect(first.total).toBe(2);
  expect(first.items[0]?.id).toBe('2');
  expect(
    (await mail.listMessages({ ...options, pageToken: first.nextCursor }))
      .items[0]?.id,
  ).toBe('1');
  expect(request.mock.calls[1]?.[0].query).toMatchObject({
    pageToken: 'next',
    participant: options.participant,
    accountId: 'a',
    folderId: 'f',
    labelId: 'l',
    unread: true,
    q: 'ange',
  });
  expect(request.mock.calls[0]?.[0].query).not.toHaveProperty('office');
});

it('sorts the whole mailbox by displayed name or date, puts missing dates last and paginates without duplicates', async () => {
  const data = Array.from({ length: 123 }, (_, i) => ({
    id: String(i),
    accountId: 'a',
    from: {
      name: 'Name ' + (122 - i),
      address: 'contact' + i + '@example.com',
    },
    subject: 'Test',
    sentAt: i === 0 ? undefined : new Date(Date.UTC(2026, 0, i)).toISOString(),
  }));
  const request = vi.fn(({ query }) =>
    Promise.resolve(
      query.pageToken
        ? { data: data.slice(99), meta: {} }
        : { data: data.slice(0, 100), meta: { nextPageToken: 'next' } },
    ),
  );
  const mail = new MailClient({ request } as never);
  for (const order of ['oldest', 'sender', 'senderDesc']) {
    const result: string[] = [];
    let pageToken: string | undefined;
    do {
      const page = await mail.listMessages({
        office: { order },
        pageToken,
        pageSize: 50,
      } as never);
      expect(page.total).toBe(123);
      result.push(...page.items.map((m) => m.id));
      pageToken = page.nextCursor;
    } while (pageToken);
    const ids = data.map((m) => m.id);
    expect(result).toEqual(
      order === 'oldest'
        ? [...ids.slice(1), '0']
        : order === 'sender'
          ? ids.reverse()
          : ids,
    );
  }
});
