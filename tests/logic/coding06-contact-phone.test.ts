// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';

import type { ContactPhoneClient, Profile } from '../../client/c-contract.js';
import {
  deskPath,
  mandate,
  origin,
  setup,
} from '../playwright/c-access-backend.mts';
import { mutate } from '../playwright/office-editor-lifecycle-api.js';
import {
  mailContextData as data,
  prepareLawOfficeMail,
} from './helpers/coding06-mail-context.js';

register();

type Lookup = Awaited<ReturnType<ContactPhoneClient['findPhone']>>;
type Review = Awaited<ReturnType<ContactPhoneClient['reviewPhone']>>;
type Saved = Awaited<ReturnType<ContactPhoneClient['savePhone']>>;
type RecordData = { record: { id: string; name: string; phone?: string } };

it('D18 selects a duplicate contact across pages and saves the reviewed native phone exactly once', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline fixture'));
  let fixture: Awaited<ReturnType<typeof setup>> | undefined;
  try {
    const b = (fixture = await setup());
    const { company, first, second, profile, message } =
      await prepareLawOfficeMail(b);
    const { actor } = b;
    const patch = (path: string, value: unknown) =>
      data(mutate(actor, path, value, 'PATCH'));
    const read = async (path: string) =>
      (await data<RecordData>(actor.fetch(path))).record;
    const contactPath = (id: string) => '/contacts/' + id;
    const companyPath = '/companies/' + company.id;
    const firstPhone = '+49305550101';
    const secondPhone = '+49305550102';
    await patch(contactPath(first.id), { name: 'Müller', phone: firstPhone });
    await patch(contactPath(second.id), { name: 'Müller', phone: secondPhone });

    const query = b.app.database.query();
    const fillers = [];
    for (let index = 1; index <= 20; index++) {
      const received = await data<{ id: string; name: string }>(
        mutate(actor, '/contacts', {
          companyId: company.id,
          name: 'Müller ' + String(index).padStart(2, '0'),
          email: `mueller-${index}@synthetic-law.example.test`,
        }),
        201,
      );
      fillers.push(received);
    }
    await query
      .insertInto('officeAcqPeople')
      .values(
        fillers.map(({ id }) => ({
          id: randomUUID(),
          mandateId: mandate,
          companyId: company.id,
          contactId: id,
          externalId: randomUUID(),
        })),
      )
      .execute();
    const selected = await b.call<Profile>('save', {
      profile: {
        ...profile,
        contacts: [
          ...profile.contacts,
          ...fillers.slice(0, 19).map(({ id }) => id),
        ],
      },
    });
    expect(selected.contacts).toHaveLength(21);
    const originalMail = await message();
    const beforeFirst = await read(contactPath(first.id));
    const beforeSecond = await read(contactPath(second.id));
    const beforeCompany = await read(companyPath);
    expect(beforeFirst.phone).toBe(firstPhone);
    expect(beforeSecond.phone).toBe(secondPhone);
    expect(beforeCompany.name).toBe(company.name);

    const operation = randomUUID();
    const context = {
      profileId: selected.id,
      profileRevision: selected.revision,
      operation,
    };
    const find = (page: number, patch: Partial<typeof context> = {}) =>
      b.call<Lookup>('findPhone', {
        ...context,
        ...patch,
        search: 'Ｍｕ̈ｌｌｅｒ',
        page,
      });
    const review = (ref: string, value?: string) =>
      b.call<Review>('reviewPhone', { ...context, ref, value });
    const request = (body: unknown, key = Date.now() + '.' + randomUUID()) =>
      actor.fetch(deskPath, {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        body: JSON.stringify(body),
      });
    const firstPage = await find(1);
    const secondPage = await find(2);
    expect(firstPage.total).toBe(21);
    expect(firstPage.rows.map(({ name }) => name)).toEqual([
      'Müller',
      'Müller',
      ...fillers.slice(0, 18).map(({ name }) => name),
    ]);
    expect(secondPage).toEqual({
      total: 21,
      rows: [
        {
          ref: expect.stringMatching(/^[a-f0-9]{64}$/u),
          name: fillers[18].name,
          company: company.name,
        },
      ],
    });
    expect(await find(3)).toEqual({ total: 21, rows: [] });
    expect(
      new Set([...firstPage.rows, ...secondPage.rows].map(({ ref }) => ref))
        .size,
    ).toBe(21);
    expect(
      firstPage.rows.every(
        ({ company: contextName }) => contextName === company.name,
      ),
    ).toBe(true);

    const exact = await Promise.all(
      firstPage.rows
        .slice(0, 2)
        .map(async ({ ref }) => ({ ref, preview: await review(ref) })),
    );
    expect(exact.map(({ preview }) => preview)).toEqual(
      expect.arrayContaining([
        { name: 'Müller', company: company.name, current: firstPhone },
        { name: 'Müller', company: company.name, current: secondPhone },
      ]),
    );
    const choice = exact.find(({ preview }) => preview.current === secondPhone);
    if (!choice) throw new Error('Second Müller reference missing');
    const { ref } = choice;
    const direct = () =>
      b.call<Lookup>('findPhone', { ...context, contactId: second.id });
    expect(await direct()).toEqual({
      total: 1,
      rows: [{ ref, name: 'Müller', company: company.name }],
    });
    expect(
      (
        await request({
          action: 'findPhone',
          ...context,
          contactId: randomUUID(),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request({
          action: 'findPhone',
          ...context,
          contactId: first.id,
          search: 'Müller',
          page: 1,
        })
      ).status,
    ).toBe(400);
    const otherOp = randomUUID();
    const isolatedRef = (await find(1, { operation: otherOp })).rows[0].ref;
    expect(firstPage.rows.some((row) => row.ref === isolatedRef)).toBe(false);
    for (const patch of [{ operation: otherOp }, { ref: isolatedRef }])
      expect(
        (await request({ action: 'reviewPhone', ...context, ref, ...patch }))
          .status,
      ).toBe(403);
    expect(
      (
        await request({
          action: 'reviewPhone',
          ...context,
          ref,
          value: '123x4',
        })
      ).status,
    ).toBe(400);

    const entered = '+49 (30) 555-0200';
    const normalized = '+49305550200';
    const reviewed = await review(ref, entered);
    expect(reviewed).toEqual({
      name: 'Müller',
      company: company.name,
      current: secondPhone,
      next: normalized,
      proof: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    const save = (proof: string | undefined, value = entered) => ({
      action: 'savePhone',
      ...context,
      ref,
      value,
      proof,
      confirm: true,
    });
    const renamed = 'Müller ZZ';
    await patch(contactPath(second.id), { name: renamed });
    expect((await direct()).rows).toEqual([
      { ref, company: company.name, name: renamed },
    ]);
    expect(await find(2)).toEqual({
      total: 21,
      rows: [{ ref, company: company.name, name: renamed }],
    });
    expect((await request(save(reviewed.proof))).status).toBe(409);
    expect((await read(contactPath(second.id))).phone).toBe(secondPhone);
    expect(
      (await b.catalog()).profiles.find(({ id }) => id === profile.id)
        ?.revision,
    ).toBe(selected.revision);

    const refreshed = await review(ref, entered);
    expect(refreshed).toEqual({
      ...reviewed,
      name: renamed,
      proof: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    expect(refreshed.proof).not.toBe(reviewed.proof);
    const key = Date.now() + '.' + randomUUID();
    const confirmed = await data<Saved>(request(save(refreshed.proof), key));
    expect(confirmed.id).toMatch(/^[a-f0-9-]{36}$/u);
    const after = await read(contactPath(second.id));
    expect(after).toMatchObject({ name: renamed, phone: normalized });
    expect(await data<Saved>(request(save(refreshed.proof), key))).toEqual(
      confirmed,
    );
    expect(await read(contactPath(second.id))).toEqual(after);
    expect((await request(save(refreshed.proof))).status).toBe(409);

    const followup = '+49305550201';
    const duplicate = await review(ref, followup);
    expect(duplicate).toMatchObject({
      current: normalized,
      next: followup,
      proof: expect.any(String),
    });
    expect((await request(save(duplicate.proof, followup))).status).toBe(409);
    expect(await read(contactPath(second.id))).toEqual(after);
    expect(await read(contactPath(first.id))).toEqual(beforeFirst);
    expect(await read(companyPath)).toEqual(beforeCompany);
    expect(await message()).toEqual(originalMail);
    expect(await b.effects()).toEqual({ targets: [], log: [] });

    const revocation = { ...context, operation: randomUUID() };
    const pending = await find(2, revocation);
    const revokedRef = pending.rows[0].ref;
    const pendingReview = await b.call<Review>('reviewPhone', {
      ...revocation,
      ref: revokedRef,
      value: followup,
    });
    expect(pendingReview).toMatchObject({
      current: normalized,
      proof: expect.any(String),
    });
    const removed = await query
      .deleteFrom('authorizationPermissionSetAssignments')
      .where('permissionSetKey', '=', 'office-acq-import-' + mandate)
      .where('subjectId', '=', actor.user.id)
      .execute();
    expect(removed.deletedCount).toBe(1);
    for (const action of [
      { action: 'findPhone', ...revocation, contactId: second.id },
      { action: 'findPhone', ...revocation, search: 'Müller', page: 1 },
      { action: 'reviewPhone', ...revocation, ref: revokedRef },
      {
        ...save(pendingReview.proof, followup),
        ...revocation,
        ref: revokedRef,
      },
    ])
      expect((await request(action)).status).toBe(403);
    expect((await request(save(refreshed.proof), key)).status).toBe(403);
    const row = await query
      .selectFrom('crmContacts')
      .select('phone')
      .where('id', '=', second.id)
      .executeTakeFirstOrThrow();
    expect(row.phone).toBe(normalized);
    expect(offline).not.toHaveBeenCalled();
  } finally {
    try {
      await fixture?.close();
    } finally {
      offline.mockRestore();
      vi.unstubAllEnvs();
    }
  }
}, 60_000);
