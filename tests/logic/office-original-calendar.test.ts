// @vitest-environment node
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { databaseManagerToken } from '@nocobase/db';
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type { Profile } from '../../client/c-contract.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import {
  readCalendarOriginals,
  readTourCalendar,
} from '../../server/providers/crm/office-original-calendar.js';
import type { OriginalContext } from '../../server/providers/crm/office-original-contract.js';
import { mandate, setup } from '../playwright/c-access-backend.mts';
import { mutate } from '../playwright/office-editor-lifecycle-api.js';
import {
  mailContextData,
  profileDraft,
} from './helpers/coding06-mail-context.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');

it('reads exact task instants from the entitled profile and preserves both DST occurrences without inferring an interval', async () => {
  const b = await setup('crm-sales-representative');
  try {
    const { container } = b.app.application;
    const authz = container.resolve(authorizationToken);
    const role = (await authz.permissionSets.get('crm-sales-representative'))!;
    await authz.permissionSets.update(role.key, {
      ...role,
      grants: [
        ...role.grants,
        {
          resource: { type: 'crm', id: 'settings' },
          actions: [{ action: 'manage' }],
        },
      ],
    });
    const db = container.resolve(databaseManagerToken);
    const actor = crmActor(authz, b.actor.user);
    const q = db.query();
    const name = 'Synthetischer Wiederholungsbesuch';
    const { id: companyId } = await mailContextData<{ id: string }>(
      mutate(b.actor, '/companies', { name: 'Synthetisches Besuchsziel' }),
      201,
    );
    await q
      .insertInto('officeAcqMembers')
      .values({
        id: randomUUID(),
        mandateId: mandate,
        companyId,
        externalId: randomUUID(),
        industry: 'print',
      })
      .execute();
    const task = async (dueAt: string) =>
      (
        await mailContextData<{ id: string }>(
          mutate(b.actor, '/tasks', { name, companyId, dueAt }),
          201,
        )
      ).id;
    const first = await task('2026-10-25T02:30:00+02:00');
    const repeated = await task('2026-10-25T02:30:00+01:00');
    const allDay = await task('2026-10-25T22:59:59.999Z');
    const unbound = await task('2026-10-25T10:00:00Z');
    const profile = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(b.accounts[0], 'Synthetische Fahrtplanung'),
        tasks: [first, repeated, allDay],
        companies: [companyId],
      },
    });
    const sibling = await b.call<Profile>('save', {
      profile: {
        ...profileDraft(b.accounts[0], 'Synthetische zweite Fachplanung'),
        tasks: [unbound],
        companies: [companyId],
      },
    });
    const date = '2026-10-25T00:00:00.000Z';
    const business = {
      value: JSON.stringify({ timeZone: 'Europe/Berlin' }),
      updatedAt: date,
    };
    const updated = await q
      .updateTable('crmSettings')
      .set(business)
      .where('id', '=', 'business')
      .execute();
    if (!updated.updatedCount)
      await q
        .insertInto('crmSettings')
        .values({ id: 'business', ...business })
        .execute();
    const context: OriginalContext = {
      db,
      actor,
      profileId: profile.id,
      check: 'np-visit-change',
      context: { entity: 'companies', id: companyId },
    };
    expect(await readCalendarOriginals(context)).toEqual([]);
    const serviceKey = (id: string) => `office.r14.${id}.2.0`;
    const id = randomUUID();
    await q
      .insertInto('userPreferences')
      .values({
        id,
        userId: actor.id,
        createdAt: date,
        updatedAt: date,
        key: serviceKey(profile.id),
        value: JSON.stringify({ 'Verbundene Dienste': 'Mail, Kalender' }),
      })
      .execute();
    const both = await readCalendarOriginals(context);
    expect(both).toMatchObject([
      {
        kind: 'calendar',
        id: first,
        label: name,
        refs: [`crm:tasks:${first}`],
        fields: { start: '2026-10-25T00:30:00.000Z' },
      },
      {
        kind: 'calendar',
        id: repeated,
        label: name,
        refs: [`crm:tasks:${repeated}`],
        fields: { start: '2026-10-25T01:30:00.000Z' },
      },
    ]);
    expect(
      both.every(({ fields }) => Object.keys(fields).join() === 'start'),
    ).toBe(true);
    expect(both.map(({ id }) => id)).not.toContain(unbound);
    expect(
      await readCalendarOriginals({
        ...context,
        calendar: { taskId: repeated, start: '2026-10-25T02:30:00+01:00' },
      }),
    ).toEqual(both);
    expect(
      await readCalendarOriginals({
        ...context,
        calendar: { taskId: repeated, start: '2026-10-25T02:30:00+02:00' },
      }),
    ).toEqual([]);
    expect(
      await readCalendarOriginals({ ...context, profileId: sibling.id }),
    ).toEqual([]);
    expect(
      await readCalendarOriginals({ ...context, check: 'np-batch' }),
    ).toEqual([]);
    await q
      .insertInto('userPreferences')
      .values({
        id: randomUUID(),
        userId: actor.id,
        createdAt: date,
        updatedAt: date,
        key: serviceKey(sibling.id),
        value: JSON.stringify({ 'Verbundene Dienste': 'Kalender' }),
      })
      .execute();
    expect(
      await readCalendarOriginals({ ...context, profileId: sibling.id }),
    ).toMatchObject([
      { id: unbound, fields: { start: '2026-10-25T10:00:00.000Z' } },
    ]);

    await mailContextData(
      mutate(
        b.actor,
        `/tasks/${first}`,
        { dueAt: '2026-10-25T02:45:00+02:00' },
        'PATCH',
      ),
    );
    const amended = await readCalendarOriginals(context);
    expect(amended[0]).toMatchObject({
      id: first,
      fields: { start: '2026-10-25T00:45:00.000Z' },
    });
    expect(amended[0].version).not.toBe(both[0].version);
    expect(amended[1]).toEqual(both[1]);
    await q
      .updateTable('userPreferences')
      .set({ value: JSON.stringify({ 'Verbundene Dienste': 'Mail' }) })
      .where('id', '=', id)
      .execute();
    expect(await readCalendarOriginals(context)).toEqual([]);
    await q
      .updateTable('userPreferences')
      .set({ value: JSON.stringify({ 'Verbundene Dienste': 'Kalender' }) })
      .where('id', '=', id)
      .execute();
    const restored = await readCalendarOriginals(context);
    expect(restored).toHaveLength(2);
    const saved = await q
      .selectFrom('officeProfileBindings')
      .select('config')
      .where('id', '=', profile.id)
      .executeTakeFirstOrThrow();
    const config =
      typeof saved.config === 'string'
        ? JSON.parse(saved.config)
        : saved.config;
    const setTasks = async (tasks: string[]) =>
      q
        .updateTable('officeProfileBindings')
        .set({ config: JSON.stringify({ ...config, tasks }) })
        .where('id', '=', profile.id)
        .execute();
    // A task assigned to a different profile cannot be silently reused.
    await setTasks([first, unbound]);
    expect(await readCalendarOriginals(context)).toEqual([]);
    await setTasks([first, repeated, allDay]);
    // A civil deadline must not become a proposed visit, including in
    // fractional-offset zones and on the long day at the end of DST.
    for (const [timeZone, end, before] of [
      [
        'Asia/Kathmandu',
        '2026-10-25T18:14:59.999Z',
        '2026-10-25T18:14:59.998Z',
      ],
      [
        'America/New_York',
        '2026-11-02T04:59:59.999Z',
        '2026-11-02T04:59:59.998Z',
      ],
      [
        'Pacific/Auckland',
        '2026-09-27T10:59:59.999Z',
        '2026-09-27T10:59:59.998Z',
      ],
    ] as const) {
      await q
        .updateTable('crmSettings')
        .set({ value: JSON.stringify({ timeZone }) })
        .where('id', '=', 'business')
        .execute();
      const deadline = await task(end);
      const visit = await task(before);
      await setTasks([deadline, visit]);
      const candidates = await readCalendarOriginals(context);
      expect(candidates).toMatchObject([
        { id: visit, fields: { start: before } },
      ]);
      expect(candidates[0].fields).toEqual({ start: before });
    }
    await q
      .updateTable('crmSettings')
      .set(business)
      .where('id', '=', 'business')
      .execute();
    await setTasks([first, repeated, allDay]);
    const full = { ...context, context: undefined };
    await q
      .updateTable('crmSettings')
      .set({ value: JSON.stringify({}) })
      .where('id', '=', 'business')
      .execute();
    expect(await readCalendarOriginals(full)).toEqual([]);
    await q
      .updateTable('crmSettings')
      .set(business)
      .where('id', '=', 'business')
      .execute();
    expect(await readCalendarOriginals(full)).toHaveLength(2);
    const linked = await mailContextData<{ id: string }>(
      mutate(b.actor, '/opportunities', {
        name: 'Synthetische Fahrt',
        companyId,
      }),
      201,
    );
    await q
      .updateTable('crmTasks')
      .set({ opportunityId: linked.id })
      .where('id', '=', repeated)
      .execute();
    expect(await readCalendarOriginals(full)).toEqual([]);
    const checks: Array<() => Promise<boolean>> = [];
    const schedule = await readTourCalendar(full, (verify) =>
      checks.push(verify),
    );
    expect(checks).toHaveLength(1);
    expect(await checks[0]()).toBe(true);
    expect(schedule?.occupied).toEqual([Date.parse('2026-10-25T01:30:00Z')]);
    expect(JSON.stringify(schedule)).not.toContain(linked.id);
    expect(schedule?.events.map((event) => event.id)).toEqual([first]);
    await q
      .updateTable('crmTasks')
      .set({ opportunityId: null })
      .where('id', '=', repeated)
      .execute();
    expect(await readCalendarOriginals(full)).toHaveLength(2);
    expect(await checks[0]()).toBe(false);
    await setTasks([first, repeated, randomUUID()]);
    expect(
      await readCalendarOriginals({ ...context, context: undefined }),
    ).toEqual([]);
    await setTasks([first, repeated, repeated]);
    expect(await readCalendarOriginals(context)).toEqual([]);
    await q
      .updateTable('officeProfileBindings')
      .set({ config: saved.config })
      .where('id', '=', profile.id)
      .execute();
    expect(await readCalendarOriginals(context)).toEqual(restored);
    await b.withdrawTasksGrant();
    expect(
      await readCalendarOriginals({
        ...context,
        actor: crmActor(authz, b.actor.user),
      }),
    ).toEqual([]);
    expect(
      await q
        .selectFrom('crmTasks')
        .select('id')
        .where('id', 'in', [first, repeated, allDay, unbound])
        .execute(),
    ).toHaveLength(4);
  } finally {
    await b.close();
  }
}, 40_000);
