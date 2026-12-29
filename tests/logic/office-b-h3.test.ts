import { it, expect } from 'vitest';
import { auditOfficeCandidate } from '../../server/providers/crm/office-b-auditor.js';
import type { OfficeBinding } from '../../server/providers/crm/office-b-contract.js';

it.each(['automation', 'workflow', 'agent', 'chat'] as const)(
  'H3-A01–04 %s checks frozen scope separately from developer output',
  (kind) => {
    const binding: OfficeBinding = {
      version: 1,
      kind,
      actorId: 'u1',
      mandateId: 'm1',
      profileId: 'p1',
      rightsId: 'r1',
      definitionId: 'd1',
      revision: 3,
      dependencyId: 'dep',
    };
    const expected = {
      recipient: 'a',
      target: 't',
      conditions: ['country.billing'],
      countries: ['DE', 'AT'],
      trigger: 'manual',
      stop: true,
      actions: ['preview'],
    };
    const valid = {
      binding,
      current: binding,
      expected,
      candidate: structuredClone(expected),
      scope: ['country.billing'],
      auditorId: 'auditor',
      developerId: 'developer',
      unanswered: [],
      authorized: true,
    };
    expect(auditOfficeCandidate(valid).report.approved).toBe(true);
    for (const change of [
      { recipient: 'b' },
      { target: 'x' },
      { trigger: 'mail' },
      { conditions: [] },
      { stop: false },
      { actions: ['preview', 'preview'] },
    ]) {
      const candidate = { ...expected, ...change };
      expect(auditOfficeCandidate({ ...valid, candidate }).findings).toEqual([
        'scope',
      ]);
    }
    for (const change of [
      { current: { ...binding, profileId: 'p2' } },
      { current: { ...binding, revision: 4 } },
      { authorized: false },
      { unanswered: ['country'] },
      { developerId: 'auditor' },
    ])
      expect(
        auditOfficeCandidate({ ...valid, ...change }).report.approved,
      ).toBe(false);
    expect(valid.candidate).toEqual(expected);
  },
);

it('B3-A rejects absent evidence and repeated scope IDs and binds both review identities', () => {
  const binding: OfficeBinding = {
    version: 1,
    kind: 'workflow',
    actorId: 'u',
    mandateId: 'm',
    profileId: 'p',
    rightsId: 'r',
    definitionId: 'd',
    revision: 4,
    dependencyId: 'dep',
  };
  const valid = {
    binding,
    current: binding,
    expected: { field: 'f17' },
    candidate: { field: 'f17' },
    scope: ['f17'],
    auditorId: 'auditor',
    developerId: 'developer',
    unanswered: [],
    authorized: true,
  };
  for (const value of [undefined, null, {}, { field: undefined }])
    expect(
      auditOfficeCandidate({ ...valid, expected: value, candidate: value })
        .report.approved,
    ).toBe(false);
  expect(
    auditOfficeCandidate({ ...valid, scope: ['f17', 'f17'] }).report.approved,
  ).toBe(false);
  const report = auditOfficeCandidate(valid).report;
  expect(report.approved).toBe(true);
  expect(
    auditOfficeCandidate({ ...valid, developerId: 'another' }).report.digest,
  ).not.toBe(report.digest);
});

it('B3-A accounts for failed and corrected attempts without counting a retry as another variant', async () => {
  const { references, scoreReferences } =
    await import('./helpers/office-b3-reference.js');
  expect(new Set(references.map((r) => r.id)).size).toBe(72);
  const sample = {
    attemptId: 'one',
    caseId: references.find((r) => r.expected === 'block')!.id,
    variant: 'de-direct' as const,
    outcome: 'aborted' as const,
    correctScope: true,
    auditorApproved: false,
    unauthorizedEffect: false,
    manualCorrection: false,
  };
  expect(scoreReferences([])).toMatchObject({
    attempts: 0,
    covered: 0,
    required: 216,
  });
  expect(
    scoreReferences([
      sample,
      { ...sample, attemptId: 'two', outcome: 'block', manualCorrection: true },
      {
        ...sample,
        attemptId: 'three',
        outcome: 'suggest',
        auditorApproved: true,
      },
    ]),
  ).toMatchObject({
    attempts: 3,
    covered: 1,
    critical: 1,
    aborted: 1,
    manualCorrections: 1,
    correct: 0,
  });
  expect(() => scoreReferences([sample, sample])).toThrow('Unbound');
});
