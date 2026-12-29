import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  officeBinding,
  officeReview,
  type OfficeBinding,
} from './office-b-contract.js';

// Deterministic independent comparison, never a model attestation or permission.
// Expected state is constructed only from the trusted base and human decision.
export function auditOfficeCandidate(input: {
  binding: OfficeBinding;
  current: OfficeBinding;
  expected: unknown;
  candidate: unknown;
  scope: readonly string[];
  auditorId: string;
  developerId: string;
  unanswered: readonly string[];
  authorized: boolean;
}) {
  const binding = officeBinding.parse(input.binding);
  const expected = structuredClone(input.expected);
  const candidate = structuredClone(input.candidate);
  const findings: string[] = [];
  // Reject missing or non-serializable evidence even if both copies match.
  const proof = z.record(z.string().min(1), z.json());
  const complete = proof.safeParse(expected);
  if (
    !complete.success ||
    !Object.keys(complete.data).length ||
    !proof.safeParse(candidate).success
  )
    findings.push('evidence');
  if (input.authorized !== true || !isDeepStrictEqual(binding, input.current))
    findings.push('accessOrRevision');
  if (
    !input.auditorId.trim() ||
    !input.developerId.trim() ||
    input.auditorId.trim() === input.developerId.trim()
  )
    findings.push('identity');
  const scope = input.scope.map((id) => id.trim());
  if (
    new Set(scope).size !== scope.length ||
    scope.some((id, i) => id !== input.scope[i])
  )
    findings.push('scopeIdentity');
  if (input.unanswered.length) findings.push('decision');
  if (!isDeepStrictEqual(expected, candidate)) findings.push('scope');
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        binding,
        input.scope,
        input.auditorId,
        input.developerId,
        expected,
        candidate,
        findings,
      ]),
    )
    .digest('hex');
  const report = officeReview.parse({
    binding,
    scope: input.scope,
    digest,
    auditorId: input.auditorId,
    approved: !findings.length,
  });
  return { report, findings };
}
