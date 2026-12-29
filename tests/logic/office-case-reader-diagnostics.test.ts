import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { samplePdf } from './office-beleg-fixtures.js';
import { inspectCaseEvidence } from '../../server/providers/crm/office-beleg-extract.js';
import { caseDay } from '../../client/pages/settings/office-case-day.js';
import type { CaseRow } from '../../server/providers/crm/office-fall-profile.js';

const fault = vi.hoisted(() => ({ probe: false, unavailable: false }));
vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>();
  return {
    ...original,
    spawn: (...args: Parameters<typeof original.spawn>) => {
      if (fault.unavailable) throw Error('synthetic unavailable');
      return Reflect.apply(original.spawn, original, args);
    },
    execFile: (...args: Parameters<typeof original.execFile>) => {
      if (fault.probe && args[0] === '/bin/ps') {
        const callback = args.at(-1) as (error: Error) => void;
        callback(
          Object.assign(Error('probe timeout'), {
            killed: true,
            signal: 'SIGTERM',
          }),
        );
        return;
      }
      return Reflect.apply(original.execFile, original, args);
    },
  };
});

const bytes = samplePdf('Frist: 2027-02-18');
const read = async (raw = bytes) =>
  (
    await inspectCaseEvidence('Antrag.pdf', raw, [
      { expected: '2027-02-18', section: 'Seite 1' },
    ])
  )[0];
function held(issue: CaseRow['evidenceIssue']) {
  const row: CaseRow = {
    source: 'archive:synthetic',
    type: 'Antrag',
    version: 'v2',
    section: 'Seite 1',
    profile: 'private',
    account: 'local',
    purpose: 'Abgleich',
    expires: Date.parse('2099-01-01'),
    hint: undefined,
    position: undefined,
    finance: undefined,
    id: 'a',
    day: '2025-01-01',
    subject: 'case',
    required: [],
    evidenceIssue: issue,
    deadline: { id: 'response', day: '2027-02-18', state: 'open' },
  };
  expect(caseDay([row], '2026-01-01', false).items[0]).toMatchObject({
    status: 'review',
    due: undefined,
  });
}

it.runIf(process.platform === 'darwin')(
  'P04 distinguishes a failed Darwin memory probe from a damaged PDF and never accepts its deadline',
  async () => {
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      '7b01f295552072f527140209d2ddc5f36dcee4992b60d5f8833edf9d1d54eb81',
    );
    fault.probe = true;
    try {
      const result = await read();
      expect(result.issue).toBe('readerMonitor');
      held(result.issue);
    } finally {
      fault.probe = false;
    }
    expect(await read()).toEqual({ issue: undefined, pages: [1] });
  },
  15000,
);

it('P04 preserves the distinction between the worker deadline, size limit and invalid input', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const pending = read();
    vi.advanceTimersByTime(5000);
    const result = await pending;
    expect(result.issue).toBe('readerTimeout');
    held(result.issue);
  } finally {
    vi.useRealTimers();
  }
  expect((await read(Buffer.alloc(512001))).issue).toBe('readerLimit');
  expect((await read(bytes.subarray(0, 200))).issue).toBe('unreadable');
}, 15000);

it('P04 distinguishes unavailable workers from exhausted slots without launching any workers', async () => {
  fault.unavailable = true;
  try {
    const reads = await Promise.all([read(), read(), read()]);
    expect(reads.map((result) => result.issue)).toEqual([
      'readerUnavailable',
      'readerUnavailable',
      'readerBusy',
    ]);
    for (const result of reads) held(result.issue);
  } finally {
    fault.unavailable = false;
  }
});
