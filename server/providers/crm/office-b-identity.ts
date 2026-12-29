import { createHash } from 'node:crypto';
import type { OfficeRun } from './office-b-contract.js';
function stream(parts: string[]) {
  return createHash('sha256')
    .update(JSON.stringify(['office-b1', ...parts]))
    .digest('hex');
}
export function officeEffectIdentity({ binding: b, effect: e }: OfficeRun) {
  return stream([
    'effect',
    b.mandateId,
    e.caseId,
    e.actionId,
    e.targetId,
    e.occurrenceId,
  ]);
}
