import { z } from 'zod';

const bytes = z.int().nonnegative();
const limit = z.strictObject({
  limit: bytes,
  used: bytes,
  reserved: bytes,
  reserve: bytes,
  peak: bytes,
});

const measurement = z.strictObject({
  measuredAt: z.iso.datetime(),
  recoveryVerified: z.boolean(),
  limits: z.strictObject({ storage: limit, quota: limit, recovery: limit }),
});

const limits = ['storage', 'quota', 'recovery'] as const;
type LimitKind = (typeof limits)[number];

export type StorageBudget = {
  status: 'ready' | 'unknown' | 'insufficient' | 'unverified';
  available: number | null;
  required: number | null;
  measuredAt: string | null;
  blocked: LimitKind[];
};

/** Projects the measured budget. Used bytes, existing reservations and the fixed reserve are disjoint inputs. */
export function storageBudget(input: unknown): StorageBudget {
  const parsed = measurement.safeParse(input);
  if (!parsed.success)
    return {
      status: 'unknown',
      available: null,
      required: null,
      measuredAt: null,
      blocked: [],
    };

  const { measuredAt, recoveryVerified, limits: measured } = parsed.data;
  const budgets = limits.map((kind) => {
    const { limit, used, reserved, reserve, peak } = measured[kind];
    // The total deductions can exceed the range of a safe JS integer.
    const remaining =
      BigInt(limit) - BigInt(used) - BigInt(reserved) - BigInt(reserve);
    return { kind, remaining, peak, insufficient: remaining < BigInt(peak) };
  });
  const status = budgets.some(({ insufficient }) => insufficient)
    ? 'insufficient'
    : recoveryVerified
      ? 'ready'
      : 'unverified';
  return {
    status,
    // A nonnegative remainder is at most the original limit, so conversion is exact.
    available: Math.min(
      ...budgets.map(({ remaining }) =>
        remaining < 0n ? 0 : Number(remaining),
      ),
    ),
    required: Math.max(...budgets.map(({ peak }) => peak)),
    measuredAt,
    blocked: budgets.flatMap(({ kind, insufficient }) =>
      insufficient || (kind === 'recovery' && !recoveryVerified) ? [kind] : [],
    ),
  };
}
