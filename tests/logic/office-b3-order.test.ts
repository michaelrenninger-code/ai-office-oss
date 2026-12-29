import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import type { OfficeOrderOutcome } from '../../server/providers/crm/office-b-order-contract.js';
import {
  digestOrderFixture,
  officeOrderFixture,
} from './helpers/office-b3-order-fixture.js';

function question(value: OfficeOrderOutcome) {
  if (value.status !== 'question')
    throw new Error(`Expected question, got ${value.status}`);
  return value;
}
function preview(value: OfficeOrderOutcome) {
  if (value.status !== 'preview')
    throw new Error(`Expected preview, got ${value.status}`);
  return value;
}

it('asks for a missing number, confirms a scoped choice, and recovers the actual archived copy without a second write', async () => {
  const f = await officeOrderFixture();
  try {
    const review = f.open();
    const pending = question(await review.inspect());
    expect(pending.actions).toEqual(['chooseCustomer', 'enterNumber', 'later']);
    expect(pending.choices).toEqual([
      { label: 'Kunde Nord', id: expect.stringMatching(/^[a-f0-9]{64}$/u) },
    ]);
    expect(JSON.stringify(pending)).not.toContain('K-17');
    expect(
      await review.answer({
        action: 'enterNumber',
        questionId: pending.questionId,
        customerNumber: 'example.test',
      }),
    ).toMatchObject({ status: 'blocked', reason: 'customer' });
    const selected = preview(
      await review.answer({
        action: 'chooseCustomer',
        questionId: pending.questionId,
        choiceId: pending.choices[0].id,
      }),
    );
    expect(selected).toMatchObject({
      folderId: 'folder-1',
      fileId: 'source-file',
      fileVersion: 'file-v1',
      originalName: 'Bestellung.pdf',
      fileName: 'Bestellung.pdf',
      conflict: 'none',
    });
    expect(f.behavior.writes).toBe(0);
    expect(
      await review.confirm({ token: randomUUID(), confirm: true }),
    ).toMatchObject({ status: 'blocked', reason: 'stale' });
    const done = await f
      .open()
      .confirm({ token: selected.token, confirm: true });
    expect(done).toEqual({
      status: 'archived',
      receipt: {
        folderId: 'folder-1',
        fileId: 'source-file',
        fileVersion: 'file-v1',
        name: 'Bestellung.pdf',
        resultId: 'copy-1',
      },
    });
    expect(await review.cancel({ token: selected.token })).toEqual(done);
    expect(await f.open().inspect()).toEqual(done);
    const duplicate = f.open({ ...f.run, runId: randomUUID() });
    const next = question(await duplicate.inspect());
    const same = preview(
      await duplicate.answer({
        action: 'enterNumber',
        questionId: next.questionId,
        customerNumber: 'K-17',
      }),
    );
    expect(same.conflict).toBe('duplicate');
    expect(
      await duplicate.confirm({ token: same.token, confirm: true }),
    ).toEqual(done);
    expect(f.behavior.writes).toBe(1);
  } finally {
    await f.db.destroy();
  }
});

it('pins the preview name across conflicts and requires confirmation of the newly numbered file', async () => {
  const f = await officeOrderFixture();
  try {
    const review = f.open();
    f.snapshot.original.customerNumber = 'K-17';
    const first = preview(await review.inspect());
    f.records.set('other', {
      id: 'other',
      name: first.fileName,
      digest: digestOrderFixture(Buffer.from('different contents')),
    });
    expect(await review.confirm({ token: first.token, confirm: true })).toEqual(
      { status: 'conflict', reason: 'nameChanged' },
    );
    expect(f.behavior.writes).toBe(0);
    const pending = question(await review.inspect({ chooseTarget: true }));
    const next = preview(
      await review.answer({
        action: 'chooseCustomer',
        questionId: pending.questionId,
        choiceId: pending.choices[0].id,
      }),
    );
    expect(next).toMatchObject({
      fileName: 'Bestellung (2).pdf',
      conflict: 'renamed',
    });
    expect(
      await review.confirm({ token: first.token, confirm: true }),
    ).toMatchObject({ status: 'blocked', reason: 'stale' });
    expect(
      await review.confirm({ token: next.token, confirm: true }),
    ).toMatchObject({ status: 'archived', receipt: { name: next.fileName } });
    expect(f.behavior.writes).toBe(1);
  } finally {
    await f.db.destroy();
  }
});

it('recognizes a name lost after preview and before the provider reservation', async () => {
  const f = await officeOrderFixture();
  try {
    f.snapshot.original.customerNumber = 'K-17';
    const review = f.open();
    const candidate = preview(await review.inspect());
    f.behavior.race = true;
    expect(
      await review.confirm({ token: candidate.token, confirm: true }),
    ).toEqual({ status: 'conflict', reason: 'nameChanged' });
    expect(f.records.get('competing')?.name).toBe(candidate.fileName);
    expect(f.behavior.writes).toBe(0);
  } finally {
    await f.db.destroy();
  }
});

it('preserves uncertainty on an interrupted provider response and reads back the result on cancellation', async () => {
  const f = await officeOrderFixture();
  try {
    const review = f.open();
    f.snapshot.original.customerNumber = 'K-17';
    const selected = preview(await review.inspect());
    f.behavior.loseReply = true;
    f.behavior.probeLost = true;
    expect(
      await review.confirm({ token: selected.token, confirm: true }),
    ).toMatchObject({ status: 'uncertain' });
    expect(await f.open().cancel({ token: selected.token })).toMatchObject({
      status: 'uncertain',
    });
    expect(await f.open().inspect()).toMatchObject({ status: 'uncertain' });
    f.behavior.hidden = false;
    expect(await f.open().cancel({ token: selected.token })).toMatchObject({
      status: 'archived',
      receipt: { resultId: 'copy-1', folderId: selected.folderId },
    });
    expect(f.behavior.writes).toBe(1);
  } finally {
    await f.db.destroy();
  }
});

it('defers or cancels an unsubmitted archive and refuses a withheld or stale target', async () => {
  const f = await officeOrderFixture();
  try {
    const review = f.open();
    const first = question(await review.inspect());
    expect(
      await review.answer({ action: 'later', questionId: first.questionId }),
    ).toEqual({ status: 'deferred' });
    expect(await review.inspect()).toEqual({ status: 'deferred' });
    f.snapshot.original.customerNumber = 'K-17';
    const next = f.open({ ...f.run, runId: randomUUID() });
    const selected = preview(await next.inspect());
    f.behavior.granted = false;
    expect(
      await next.confirm({ token: selected.token, confirm: true }),
    ).toEqual({ status: 'blocked', reason: 'source' });
    f.behavior.granted = true;
    f.snapshot.version = 'v2';
    expect(
      await next.confirm({ token: selected.token, confirm: true }),
    ).toEqual({ status: 'conflict', reason: 'bindingChanged' });
    const newQuestion = question(await next.inspect({ chooseTarget: true }));
    expect(await next.cancel({ questionId: newQuestion.questionId })).toEqual({
      status: 'cancelled',
    });
    expect(
      await next.confirm({ token: selected.token, confirm: true }),
    ).toMatchObject({ status: 'blocked' });
    expect(f.behavior.writes).toBe(0);
  } finally {
    await f.db.destroy();
  }
});
