import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { samplePdf } from './office-beleg-fixtures.js';
import {
  digestOrderFixture,
  officeOrderFixture,
} from './helpers/office-b3-order-fixture.js';

function setSource(
  f: Awaited<ReturnType<typeof officeOrderFixture>>,
  bytes: Buffer,
) {
  f.snapshot.original.bytes = bytes;
  f.snapshot.original.digest = digestOrderFixture(bytes);
}

it('reads the bound original without writing a copy and rejects stale source or access', async () => {
  const f = await officeOrderFixture();
  try {
    const order = f.open();
    const text = 'Synthetische Originalbestellung 101';
    setSource(f, samplePdf(text, ['Zweite Seite des gebundenen Originals']));
    const question = await order.inspect();
    if (question.status !== 'question')
      throw Error('Missing customer question');
    const original = {
      token: question.questionId,
      fileId: f.snapshot.original.id,
      fileVersion: f.snapshot.original.version,
    };
    expect(await order.document(original)).toEqual({ status: 'blocked' });
    const preview = await order.answer({
      action: 'chooseCustomer',
      questionId: question.questionId,
      choiceId: question.choices[0]!.id,
    });
    if (preview.status !== 'preview') throw Error('Missing filing preview');
    const current = { ...original, token: preview.token };
    const ledgerSize = () =>
      f.db
        .query()
        .selectFrom('officeEditorLedger')
        .select('revision')
        .execute();
    const ledger = await ledgerSize();
    expect(await order.document({ ...current, token: randomUUID() })).toEqual({
      status: 'blocked',
    });
    expect(
      await order.document({ ...current, fileVersion: 'foreign-version' }),
    ).toEqual({ status: 'blocked' });
    const result = await order.document(current);
    expect(result).toMatchObject({
      status: 'ready',
      format: 'pdf',
      pages: [
        expect.stringContaining(text),
        expect.stringContaining('Zweite Seite des gebundenen Originals'),
      ],
      truncated: false,
    });
    expect(await ledgerSize()).toEqual(ledger);
    expect(f.behavior.writes).toBe(0);
    f.behavior.granted = false;
    expect(await order.document(current)).toEqual({ status: 'blocked' });
    f.behavior.granted = true;
    setSource(f, samplePdf('Neuere Datei ohne passende Freigabe'));
    expect(await order.document(current)).toEqual({ status: 'blocked' });
    expect(await ledgerSize()).toEqual(ledger);
    expect(f.behavior.writes).toBe(0);
  } finally {
    await f.db.destroy();
  }
});

it('withholds protected PDFs and leaves the bound filing preview actionable', async () => {
  const f = await officeOrderFixture();
  try {
    setSource(
      f,
      await readFile(
        new URL(
          '../fixtures/office-beleg-extract-owner-protected.pdf',
          import.meta.url,
        ),
      ),
    );
    f.snapshot.original.customerNumber = 'K-17';
    const order = f.open();
    const preview = await order.inspect();
    if (preview.status !== 'preview') throw Error('Missing filing preview');
    expect(
      await order.document({
        token: preview.token,
        fileId: preview.fileId,
        fileVersion: preview.fileVersion,
      }),
    ).toEqual({ status: 'unavailable' });
    expect(await order.inspect()).toEqual(preview);
    expect(f.behavior.writes).toBe(0);
  } finally {
    await f.db.destroy();
  }
});
