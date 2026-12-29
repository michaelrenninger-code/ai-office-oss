// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';

import type {
  PersonalContactPreview,
  Profile,
} from '../../client/c-contract.js';
import { digest } from '../../server/providers/crm/c-profile.js';
import { deskPath, mandate, setup } from '../playwright/c-access-backend.mts';
import {
  editorSession,
  mutate,
} from '../playwright/office-editor-lifecycle-api.js';
import { rehearseContactRecovery } from './helpers/coding06-recovery.js';

register();

const count = 4_001;
const at = '2026-04-04T12:00:00.000Z';
const fixtureSource = 'Synthetischer Altbestand.csv';
const people = Array.from({ length: count }, (_, index) => {
  const number = index + 1;
  const label = String(number).padStart(5, '0');
  return {
    id: '00000000-0000-4000-8000-' + String(number).padStart(12, '0'),
    name: 'Synthetische Privatperson ' + label,
    email: `storage-${label}@example.test`,
    key: String(number),
  };
});

it('D16.04 keeps a stored personal profile and its 4,001 contacts readable when the next list exceeds the local quota', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline fixture'));
  let fixture: Awaited<ReturnType<typeof setup>> | undefined;
  try {
    const b = (fixture = await setup());
    const save = (profile: Profile) => b.call<Profile>('save', { profile });
    const type = {
      id: randomUUID(),
      name: 'Synthetische Kontaktart',
      kind: 'contact' as const,
      active: false,
      icon: 'neutral',
      color: 'sand',
      related: [],
    };
    const draft = await save({
      id: '',
      name: 'Privater Speicherbestand',
      scope: mandate,
      revision: 0,
      personalOnly: true,
      icon: 'private',
      color: 'sand',
      labels: [],
      draft: true,
      accounts: b.accounts,
      companies: [],
      contacts: [],
      domains: [],
      excluded: [],
    });
    const opened = await save({ ...draft, draft: false });
    const typed = await save({ ...opened, labels: [type] });
    const active = await save({
      ...typed,
      labels: [{ ...type, active: true }],
    });
    const ownerId = b.actor.user.id;

    // Fixture preparation only. Every stored person has an existing profile membership.
    await b.app.database.transaction(async ({ query }) => {
      for (let offset = 0; offset < people.length; offset += 90) {
        const batch = people.slice(offset, offset + 90);
        await query
          .insertInto('crmContacts')
          .values(
            batch.map(({ id, name, email }) => ({
              id,
              name,
              email,
              ownerId,
              createdById: ownerId,
              companyId: null,
              gender: 'unknown',
              employed: true,
              createdAt: at,
              updatedAt: at,
            })),
          )
          .execute();
        await query
          .insertInto('officeContactProfiles')
          .values(
            batch.map(({ id, key, name, email }) => ({
              id: randomUUID(),
              ownerId,
              mandateId: mandate,
              profileId: active.id,
              contactId: id,
              contactType: type.id,
              accountId: null,
              messageId: null,
              sourceKind: 'list',
              sourceKey: digest(ownerId, active.id, 'list', fixtureSource, key),
              sourceDigest: digest(name, email, type.id),
              revision: active.revision + 1,
              confirmedAt: at,
            })),
          )
          .execute();
      }
    });

    const ids = people.map(({ id }) => id);
    const persisted = await save({ ...active, contacts: ids });
    expect(persisted).toMatchObject({
      revision: active.revision + 1,
      contacts: ids,
    });
    const checkCatalog = async () => {
      const catalog = await b.catalog();
      expect(
        catalog.profiles.find((profile) => profile.id === persisted.id),
      ).toEqual(persisted);
      expect(
        catalog.contacts
          .map(({ id, name, email, companyId, contactType, scope }) => ({
            id,
            name,
            email,
            companyId,
            contactType,
            scope,
          }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      ).toEqual(
        people.map(({ id, name, email }) => ({
          id,
          name,
          email,
          companyId: '',
          contactType: type.id,
          scope: mandate,
        })),
      );
    };
    await checkCatalog();

    await using provision = await rehearseContactRecovery(
      b.app.database,
      ownerId,
      persisted.id,
      persisted.revision,
    );
    provision(1);

    const request = {
      profileId: persisted.id,
      profileRevision: persisted.revision,
      source: 'Naechste-synthetische-Liste.csv',
      rows: [
        {
          key: '1',
          name: 'Anstehende Privatperson',
          email: 'next-storage@example.test',
          contactType: type.id,
        },
      ],
    };
    const plan = await b.call<PersonalContactPreview>(
      'previewContacts',
      request,
    );
    expect(plan.checks).toEqual(['new']);
    expect(plan.storage).toMatchObject({
      status: 'insufficient',
      available: 0,
      blocked: expect.arrayContaining(['quota']),
    });
    expect(plan.storage?.required).toBeGreaterThan(0);
    expect(
      (
        await mutate(b.actor, deskPath, {
          action: 'confirmContacts',
          ...request,
          confirm: true,
          proof: plan.proof,
        })
      ).status,
    ).toBe(409);

    await checkCatalog();
    const last = people[people.length - 1];
    expect(
      await b.call('records', { profileId: persisted.id, search: last.name }),
    ).toMatchObject([{ id: last.id, kind: 'contacts' }]);
    expect(
      await b.call('records', {
        profileId: persisted.id,
        search: request.rows[0].name,
      }),
    ).toEqual([]);
    const other = await editorSession(b.app);
    expect(
      (
        await mutate(other, deskPath, {
          action: 'records',
          profileId: persisted.id,
          search: last.name,
        })
      ).status,
    ).toBe(403);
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
