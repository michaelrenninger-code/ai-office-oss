// @vitest-environment node
import type { QueryAdapter } from '@nocobase/db';
import { expect, test, vi } from 'vitest';
import { employmentByCompany } from '../../server/providers/crm/acquisition-employment.js';

test.each([
  { before: false, after: null, expected: 'existing-status-change' },
  { before: null, after: false, expected: 'existing-creation' },
  { before: undefined, after: false, expected: undefined },
])(
  'preserves employment history on $before to $after',
  async ({ before, after, expected }) => {
    const createdAt = '2026-10-01T10:00:00.000Z';
    const updatedAt = '2026-11-01T10:00:00.000Z';
    const companyId = 'existing-company';
    const contactId = 'existing-contact';
    const historyId = 'existing-status-change';
    const history = {
      selectFrom: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      execute: vi.fn().mockResolvedValue([
        {
          id: historyId,
          recordId: contactId,
          action: 'updated',
          createdAt: updatedAt,
          changes: JSON.stringify({ employed: after }),
          previous: JSON.stringify({ employed: before }),
        },
        {
          id: 'existing-creation',
          recordId: contactId,
          action: 'created',
          createdAt,
          changes: JSON.stringify({ companyId, employed: before }),
        },
      ]),
    };
    const periods = await employmentByCompany(
      history as unknown as QueryAdapter,
      [
        {
          id: contactId,
          name: 'Synthetic Contact',
          companyId,
          employed: after,
          createdAt,
          updatedAt,
          ownerId: 'owner',
          createdById: 'owner',
        },
      ],
      new Set([companyId]),
    );

    expect(periods.get(companyId)).toEqual(
      expected === undefined
        ? undefined
        : [
            {
              id: expected,
              contactId,
              name: 'Synthetic Contact',
              validFrom: after === false ? createdAt : updatedAt,
              validTo: after === false ? updatedAt : null,
            },
          ],
    );
  },
);

test.each([true, false])(
  'ID-HIST-01: simultaneous re-entry keeps its ID regardless of UUID order (%s)',
  async (reverse) => {
    const date = '2026-12-01T10:00:00.000Z';
    const contact = {
      id: 'p',
      companyId: 'c',
      name: 'Person',
      employed: 1,
      ownerId: 'owner',
      createdById: 'owner',
      createdAt: '2026-01-01',
      updatedAt: date,
    };
    const change = (
      id: string,
      before: boolean | null,
      after: boolean | null,
    ) => ({
      id,
      recordId: contact.id,
      action: 'updated',
      createdAt: date,
      changes: JSON.stringify({ employed: after }),
      previous: JSON.stringify({ employed: before }),
    });
    const start = change(reverse ? 'a' : 'z', false, null);
    const confirm = change(reverse ? 'z' : 'a', null, true);
    const history = {
      selectFrom: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      execute: vi
        .fn()
        .mockResolvedValue([
          ...(reverse ? [confirm, start] : [start, confirm]),
          {
            id: 'created',
            recordId: 'p',
            action: 'created',
            createdAt: contact.createdAt,
            changes: '{"companyId":"c","employed":false}',
          },
        ]),
    };
    const periods = await employmentByCompany(
      history as unknown as QueryAdapter,
      [contact],
      new Set(['c']),
    );
    expect(periods.get('c')).toEqual([
      {
        id: start.id,
        contactId: 'p',
        name: 'Person',
        validFrom: date,
        validTo: null,
      },
    ]);
  },
);
