import { describe, expect, it } from 'vitest';

import {
  checkOfficeCapacity,
  officeCapacity,
  type OfficeCapacityTable,
} from '../../server/providers/crm/office-capacity.js';

const fields = (tableId: string, count: number) =>
  Array.from({ length: count }, (_, n) => ({
    id: `${tableId}-field-${n + 1}`,
  }));
const table = (id: string, count = 0): OfficeCapacityTable => ({
  id,
  fields: fields(id, count),
});
const tables = (count: number) =>
  Array.from({ length: count }, (_, n) => table(`table-${n + 1}`));

describe('D15 capacity counts', () => {
  it('counts shared fields and data types once across drafts, versions and views in a leading scope', () => {
    const shared = table('shared', 2);
    const draft = { ...shared, draft: true, fields: fields(shared.id, 3) };
    const history = { ...shared, archived: true };
    const oldType = { ...table('archived', 1), archived: true };
    const together = officeCapacity({
      tables: [draft, history, shared, oldType],
    });
    expect(together).toMatchObject({
      tables: { occupied: 2, reserved: 0, free: 78 },
      fields: { occupied: 4, reserved: 0, used: 4, limit: 240, free: 236 },
      byTable: [
        { id: 'archived', occupied: 1 },
        { id: 'shared', occupied: 3 },
      ],
    });
    expect(officeCapacity({ tables: [shared] }).tables.occupied).toBe(1);
    expect(officeCapacity({ tables: [draft] }).fields.occupied).toBe(3);
  });

  it('counts only native extensions as fields and excludes native data types from the 80 limit', () => {
    const native = {
      id: 'crm:contacts',
      native: true,
      fields: [
        { id: 'id', native: true },
        { id: 'name', native: true },
        { id: 'custom-field' },
      ],
    };
    const stock = [
      ...tables(80),
      native,
      {
        id: 'crm:companies',
        native: true,
        fields: [{ id: 'id', native: true }],
      },
    ];
    const summary = officeCapacity({ tables: stock });
    expect(summary.tables).toMatchObject({ occupied: 80, free: 0 });
    expect(summary.fields.occupied).toBe(1);
    expect(summary.byTable.find(({ id }) => id === native.id)).toMatchObject({
      occupied: 1,
      limit: 120,
      free: 119,
      native: true,
    });
    expect(
      checkOfficeCapacity({ tables: tables(80) }, { tables: stock }).allowed,
    ).toBe(true);
    const extension = {
      ...native,
      fields: [...native.fields, ...fields(native.id, 120)],
    };
    const check = checkOfficeCapacity(
      { tables: stock },
      { tables: [...stock, extension] },
    );
    expect(check.violations).toEqual([
      {
        kind: 'field-limit',
        tableId: native.id,
        before: 1,
        after: 121,
        limit: 120,
      },
    ]);
  });

  it('coalesces overlapping reservations and moves their counts to occupied when confirmed', () => {
    const before = {
      tables: [table('existing', 2)],
      reservations: [
        table('existing', 3),
        table('existing', 3),
        table('new', 2),
        table('new', 1),
      ],
    };
    const forecast = officeCapacity(before);
    expect(forecast).toMatchObject({
      tables: { occupied: 1, reserved: 1, used: 2, free: 78 },
      fields: { occupied: 2, reserved: 3, used: 5, free: 235 },
      byTable: [
        { id: 'existing', occupied: 2, reserved: 1 },
        { id: 'new', occupied: 0, reserved: 2 },
      ],
    });
    const confirmed = checkOfficeCapacity(before, {
      tables: [table('existing', 3), table('new', 2)],
      reservations: before.reservations,
    });
    expect(confirmed.allowed).toBe(true);
    expect(confirmed.after).toMatchObject({
      tables: { occupied: 2, reserved: 0, used: 2 },
      fields: { occupied: 5, reserved: 0, used: 5 },
    });
    expect(officeCapacity({ tables: before.tables }).fields).toMatchObject({
      occupied: 2,
      reserved: 0,
    });
  });

  it.each([
    [95, 63, 'none'],
    [96, 64, 'warning'],
    [113, 75, 'warning'],
    [114, 76, 'critical'],
  ] as const)(
    'reports field usage %i and data type usage %i as %s at the exact thresholds',
    (fieldCount, tableCount, notice) => {
      const summary = officeCapacity({
        tables: [...tables(tableCount - 1), table('existing', fieldCount)],
      });
      expect(summary.tables).toMatchObject({ used: tableCount, notice });
      expect(summary.byTable.find(({ id }) => id === 'existing')).toMatchObject(
        { used: fieldCount, notice },
      );
      expect(summary.fields.notice).toBe(notice);
    },
  );

  it('shows the critical warning when an expansion plus an open reservation reaches 114 of 120', () => {
    const before = {
      tables: [table('example', 112)],
      reservations: [{ id: 'example', fields: [{ id: 'field-hold' }] }],
    };
    const pending = checkOfficeCapacity(before, {
      ...before,
      tables: [table('example', 113)],
    });
    expect(pending.allowed).toBe(true);
    expect(pending.before.byTable[0]).toMatchObject({
      used: 113,
      notice: 'warning',
    });
    expect(pending.after.byTable[0]).toMatchObject({
      occupied: 113,
      reserved: 1,
      used: 114,
      free: 6,
      notice: 'critical',
    });
    expect(officeCapacity(before)).toEqual(pending.before);
  });

  it('sums the actual free field places without offsetting another data type’s legacy excess', () => {
    const result = officeCapacity({
      tables: [table('a', 150), table('b', 50)],
    });
    expect(result.byTable).toMatchObject([
      { free: 0, notice: 'critical' },
      { free: 70, notice: 'none' },
    ]);
    expect(result.fields).toMatchObject({
      used: 200,
      limit: 240,
      free: 70,
      notice: 'critical',
    });
    expect(officeCapacity({ tables: [] })).toMatchObject({
      tables: { free: 80, notice: 'none' },
      fields: { free: 0, limit: 0, notice: 'none' },
      byTable: [],
    });
  });
});

describe('D15 proposed changes', () => {
  it('allows the exact limits and reports simultaneous excess from new requests and open reservations', () => {
    const before = { tables: [...tables(79), table('example', 119)] };
    const withReservations = {
      ...before,
      reservations: [
        table('holding'),
        { id: 'example', fields: [{ id: 'holding-field' }] },
      ],
    };
    const within = checkOfficeCapacity(before, {
      tables: [...tables(79), table('example', 120)],
    });
    expect(within.allowed).toBe(true);
    const over = checkOfficeCapacity(withReservations, {
      ...withReservations,
      tables: [...tables(79), table('example', 120), table('additional')],
    });
    expect(over.allowed).toBe(false);
    expect(over.violations).toEqual([
      { kind: 'table-limit', before: 81, after: 82, limit: 80 },
      {
        kind: 'field-limit',
        tableId: 'example',
        before: 120,
        after: 121,
        limit: 120,
      },
    ]);
    expect(over.after.tables.free).toBe(0);
  });

  it.each([
    [82, 124, true],
    [81, 122, true],
    [83, 124, false],
    [82, 125, false],
  ])(
    'allows grandfathered corrections and reductions, evaluating %i data types and %i own fields',
    (kindCount, fieldCount, allowed) => {
      const before = { tables: [...tables(81), table('historical', 124)] };
      const after = {
        tables: [...tables(kindCount - 1), table('historical', fieldCount)],
      };
      expect(checkOfficeCapacity(before, after).allowed).toBe(allowed);
    },
  );

  it('allows growth in a different data type even when a legacy type is over its local limit', () => {
    const before = { tables: [table('historical', 124), table('normal', 119)] };
    const after = {
      tables: [table('historical', 124), table('normal', 120), table('new', 1)],
    };
    expect(checkOfficeCapacity(before, after).allowed).toBe(true);
  });

  it('never counts a temporary projection as occupied until the caller includes it in a later snapshot', () => {
    const before = Object.freeze({
      tables: Object.freeze([Object.freeze(table('existing', 2))]),
    });
    const preview = { tables: [...before.tables, table('projected', 1)] };
    expect(checkOfficeCapacity(before, preview).after.tables.occupied).toBe(2);
    expect(officeCapacity(before).tables.occupied).toBe(1);
  });

  it('blocks retired table and field IDs for reservations and writes but allows preserving and repairing old records', () => {
    const retiredIds = new Set(['old-kind', 'old-field', 'existing-field-1']);
    const before = { tables: [table('existing', 1)] };
    const after = {
      ...before,
      reservations: [
        table('old-kind'),
        { id: 'existing', fields: [{ id: 'old-field' }] },
      ],
    };
    expect(checkOfficeCapacity(before, after, retiredIds).violations).toEqual([
      { kind: 'retired-id', id: 'old-field' },
      { kind: 'retired-id', id: 'old-kind' },
    ]);
    expect(checkOfficeCapacity(before, before, retiredIds).allowed).toBe(true);
    expect(
      checkOfficeCapacity(before, { tables: [table('existing')] }, retiredIds)
        .allowed,
    ).toBe(true);
    const withHold = {
      ...before,
      reservations: [{ id: 'existing', fields: [{ id: 'old-field' }] }],
    };
    const promoted = {
      tables: [
        {
          id: 'existing',
          fields: [...before.tables[0].fields, { id: 'old-field' }],
        },
      ],
    };
    expect(
      checkOfficeCapacity(withHold, promoted, retiredIds).violations,
    ).toEqual([{ kind: 'retired-id', id: 'old-field' }]);
  });

  it('blocks moving or duplicating a field identity under another data type', () => {
    const first = table('first', 1);
    const moved = { id: 'second', fields: first.fields };
    const before = { tables: [first] };
    expect(checkOfficeCapacity(before, { tables: [moved] }).violations).toEqual(
      [{ kind: 'reused-id', id: 'first-field-1' }],
    );
    expect(
      checkOfficeCapacity({ tables: [] }, { tables: [first, moved] })
        .violations,
    ).toEqual([{ kind: 'reused-id', id: 'first-field-1' }]);
    expect(
      checkOfficeCapacity({ tables: [first, moved] }, before).allowed,
    ).toBe(true);
  });
});
