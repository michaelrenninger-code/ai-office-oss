import { it, expect } from 'vitest';
import {
  inspectExportInventory,
  inspectExportPreview,
  type ExportItem,
} from '../../server/providers/crm/mail-export-inventory.js';
import { exportContext } from '../setup/office-export-preview.js';

const sender = 'mixed@example.test';
function item(subject: string, id: string): ExportItem {
  return {
    source: 'local',
    folder: 'inbox',
    direction: 'inbound',
    raw: Buffer.from(
      [
        'From: ' + sender,
        'To: me@example.test',
        'Date: 11 Apr 2026 10:00:00 +0200',
        'Subject: ' + subject,
        'Message-ID: <' + id + '@example.test>',
        '',
        'test',
      ].join('\r\n'),
    ),
  };
}
it.each(['direction', 'message-id'])(
  'P01/P02 refuses an address-wide proposal when a protected letter has a %s conflict',
  async (reason) => {
    const { context, account } = exportContext();
    const offers = [
      item('Newsletter Rabatt 1', 'one'),
      item('Newsletter Rabatt 2', 'two'),
    ];
    const bill = item('Rechnung', 'bill');
    const second: ExportItem =
      reason === 'direction'
        ? { ...bill, source: 'drive', direction: 'sent' }
        : { ...item('Mahnung', 'bill'), source: 'drive' };
    const inputs = [...offers, bill, second];
    const result = await inspectExportInventory(inputs, [account.address]);
    const skipped = reason === 'direction' ? 1 : 2;
    expect(result.unresolved).toBe(skipped);
    expect(result.review[0]).toMatchObject({
      address: sender,
      rule: 'message',
      category: 'unclear',
      count: 2,
    });
    const reversed = await inspectExportPreview(context, [...inputs].reverse());
    expect(reversed).toMatchObject({
      skipped,
      incoming: 2,
      rows: [
        {
          address: sender,
          rule: 'message',
          category: 'unclear',
          candidates: 2,
          confidence: 'low',
        },
      ],
    });
    const protectedResult = await inspectExportPreview(context, inputs, [
      sender,
    ]);
    expect(protectedResult.rows[0]).toMatchObject({
      rule: 'none',
      category: 'protected',
      candidates: 0,
    });
    const duplicate = await inspectExportPreview(context, [
      ...offers,
      { ...offers[0], source: 'drive' },
    ]);
    expect(duplicate).toMatchObject({
      skipped: 0,
      incoming: 2,
      rows: [{ rule: 'address' }],
    });
  },
);
