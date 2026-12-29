import { z } from 'zod';
import { businessDecimalPattern } from '../../../shared/office-business-types.js';
import type {
  BusinessField,
  BusinessValue,
} from './office-business-records.js';
import { localInstants } from './office-fall-time.js';
import type { OriginalCandidate } from './office-original-contract.js';
import type { trackOriginalCoverage } from './office-original-crm-tables.js';

export const commercialKey = z.string().trim().min(1).max(128);
const offsetInstant = z.iso.datetime({ offset: true });
const wallInstant = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/u;

export function originalCommercialTime(value: unknown, zone: string) {
  const offset = offsetInstant.safeParse(value).data;
  if (offset) {
    const stamp = Date.parse(offset);
    if (Number.isSafeInteger(stamp) && stamp >= 0 && stamp <= 253402300799999)
      return new Date(stamp).toISOString();
  }
  if (typeof value !== 'string') return;
  const wall = wallInstant.exec(value);
  if (!wall) return;
  const matches = localInstants(wall[1], wall[2], zone);
  if (matches.length === 1 && Date.parse(matches[0]) >= 0) return matches[0];
}

export function originalCommercialValue(
  field: BusinessField,
  value: BusinessValue | undefined,
) {
  if (field.type !== 'Auswahlliste') return value;
  return field.options?.selection?.items.find(({ id }) => id === value)?.label;
}

export function originalCommercialQuantity(value: unknown) {
  if (typeof value !== 'string' || !businessDecimalPattern.test(value)) return;
  // The evaluator accepts a number. Keep precise values which fit that
  // representation and leave the quantity unanswered outside it.
  const normalized = value.replace(',', '.');
  const [whole, fraction = ''] = normalized.split('.');
  const digits = (whole + fraction).replace(/^0+|0+$/gu, '');
  const number = Number(normalized);
  if (digits.length <= 15 && number >= 0 && number <= Number.MAX_SAFE_INTEGER)
    return number;
}

export type CommercialCandidateGroup = {
  companyId: string;
  candidates: OriginalCandidate[];
  verify: ReturnType<typeof trackOriginalCoverage>['verify'];
};
