import { describe, expect, it } from 'vitest';

import { storageBudget } from '../../server/providers/crm/office-storage-budget.js';

const measuredAt = '2026-12-28T15:22:30.000Z';
const bound = {
  limit: 1000,
  used: 400,
  reserved: 100,
  reserve: 200,
  peak: 100,
};
const measurement = () => ({
  measuredAt,
  recoveryVerified: true,
  limits: {
    storage: { ...bound },
    quota: { ...bound },
    recovery: { ...bound },
  },
});

describe('storage and recovery budget', () => {
  it('deducts each amount once and accepts equality at the peak', () => {
    const input = measurement();
    input.limits.storage.peak = 300;
    expect(storageBudget(input)).toEqual({
      status: 'ready',
      available: 300,
      required: 300,
      measuredAt,
      blocked: [],
    });
    input.limits.storage.peak++;
    expect(storageBudget(input)).toEqual({
      status: 'insufficient',
      available: 300,
      required: 301,
      measuredAt,
      blocked: ['storage'],
    });
  });

  it('uses independent peaks and separates the summary numbers from readiness', () => {
    const input = measurement();
    input.limits.storage = {
      limit: 1500,
      used: 500,
      reserved: 100,
      reserve: 100,
      peak: 800,
    };
    input.limits.quota = {
      limit: 1000,
      used: 450,
      reserved: 100,
      reserve: 100,
      peak: 350,
    };
    input.limits.recovery = {
      limit: 350,
      used: 100,
      reserved: 100,
      reserve: 100,
      peak: 50,
    };
    expect(storageBudget(input)).toEqual({
      status: 'ready',
      available: 50,
      required: 800,
      measuredAt,
      blocked: [],
    });
    input.limits.quota.peak++;
    input.limits.recovery.peak++;
    expect(storageBudget(input)).toEqual({
      status: 'insufficient',
      available: 50,
      required: 800,
      measuredAt,
      blocked: ['quota', 'recovery'],
    });
  });

  it('evaluates bytes whether the peak contains 4,001 small objects or one large object', () => {
    const many = Array.from({ length: 4001 }, () => 10);
    const byteTotal = (sizes: readonly number[]) =>
      sizes.reduce((sum, size) => sum + size, 0);
    const check = (sizes: readonly number[]) =>
      storageBudget({
        ...measurement(),
        limits: {
          storage: {
            limit: 100_000,
            used: 10_000,
            reserved: 5_000,
            reserve: 15_000,
            peak: byteTotal(sizes),
          },
          quota: bound,
          recovery: bound,
        },
      });
    expect(check(many)).toEqual(check([40_010]));
    expect(check(many)).toMatchObject({
      status: 'ready',
      required: 40_010,
      blocked: [],
    });
    expect(check([70_001])).toMatchObject({
      status: 'insufficient',
      required: 70_001,
      blocked: ['storage'],
    });
  });

  it('requires verified recovery even if every capacity comparison passes', () => {
    const input = { ...measurement(), recoveryVerified: false };
    expect(storageBudget(input)).toEqual({
      status: 'unverified',
      available: 300,
      required: 100,
      measuredAt,
      blocked: ['recovery'],
    });
    input.limits.quota.peak = 301;
    expect(storageBudget(input)).toMatchObject({
      status: 'insufficient',
      blocked: ['quota', 'recovery'],
    });
    input.limits.recovery.peak = 301;
    expect(storageBudget(input)).toMatchObject({
      status: 'insufficient',
      blocked: ['quota', 'recovery'],
    });
  });

  it('clamps the displayed remainder and blocks existing overuse even for a zero-byte peak', () => {
    const input = measurement();
    input.limits.storage = {
      limit: 0,
      used: 0,
      reserved: 0,
      reserve: 0,
      peak: 0,
    };
    expect(storageBudget(input)).toMatchObject({
      status: 'ready',
      available: 0,
    });
    input.limits.storage.reserve = 1;
    expect(storageBudget(input)).toMatchObject({
      status: 'insufficient',
      available: 0,
      blocked: ['storage'],
    });
  });

  it('keeps safe integer boundaries exact with deductions larger than the safe range', () => {
    const max = Number.MAX_SAFE_INTEGER;
    const input = measurement();
    input.limits.storage = {
      limit: max,
      used: max - 2,
      reserved: 1,
      reserve: 1,
      peak: 0,
    };
    expect(storageBudget(input)).toMatchObject({
      status: 'ready',
      available: 0,
    });
    input.limits.storage = {
      limit: max,
      used: max,
      reserved: max,
      reserve: max,
      peak: max,
    };
    expect(storageBudget(input)).toMatchObject({
      status: 'insufficient',
      available: 0,
      required: max,
      blocked: ['storage'],
    });
  });

  it.each([
    undefined,
    null,
    {},
    { ...measurement(), extra: true },
    { ...measurement(), recoveryVerified: 'true' },
    { ...measurement(), measuredAt: '2026-12-28T15:22:30+01:00' },
    { ...measurement(), measuredAt: '2026-12-28T15:22:30' },
    { ...measurement(), measuredAt: '2026-02-29T15:22:30Z' },
    { ...measurement(), limits: { storage: bound, quota: bound } },
    { ...measurement(), limits: { ...measurement().limits, extra: bound } },
    ...[
      undefined,
      null,
      '',
      '300',
      -1,
      0.1,
      NaN,
      Infinity,
      Number.MAX_SAFE_INTEGER + 1,
      1n,
    ].map((peak) => ({
      ...measurement(),
      limits: { ...measurement().limits, storage: { ...bound, peak } },
    })),
    {
      ...measurement(),
      limits: { ...measurement().limits, storage: { ...bound, extra: 0 } },
    },
  ])('stays closed for an unknown or invalid measurement %#', (input) => {
    expect(storageBudget(input)).toEqual({
      status: 'unknown',
      available: null,
      required: null,
      measuredAt: null,
      blocked: [],
    });
  });
});
