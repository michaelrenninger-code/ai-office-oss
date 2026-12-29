import { randomUUID } from 'node:crypto';
import type { Profile } from '../../../client/c-contract.js';
import { mandate, type setup } from '../../playwright/c-access-backend.mts';
import { mutate } from '../../playwright/office-editor-lifecycle-api.js';

export async function mailContextData<T>(
  pending: Promise<Response>,
  status = 200,
): Promise<T> {
  const response = await pending;
  const body = await response.json();
  if (response.status !== status) {
    throw Error(
      `Expected HTTP ${status}, received ${response.status}: ${JSON.stringify(body)}`,
    );
  }
  return body.data as T;
}

export function profileDraft(
  account: string,
  name: string,
  personalOnly = false,
) {
  return {
    id: '',
    name,
    scope: mandate,
    revision: 0,
    icon: personalOnly ? 'private' : 'industry',
    color: 'sand',
    labels: [
      {
        id: randomUUID(),
        name: personalOnly ? 'Privatperson' : 'Kanzleiperson',
        kind: 'contact',
        active: true,
        icon: 'user',
        color: 'sand',
        related: [],
      },
    ],
    accounts: [account],
    companies: [],
    contacts: [],
    domains: [],
    excluded: [],
    draft: personalOnly,
    ...(personalOnly && { personalOnly: true }),
  };
}

export async function prepareLawOfficeMail(
  backend: Awaited<ReturnType<typeof setup>>,
  profileName = 'Kanzleipost',
) {
  const { actor } = backend;
  const query = backend.app.database.query();
  const address = 'mandate@synthetic-law.example.test';
  const subject = 'Synthetische Kanzleipost';
  const company = await mailContextData<{ id: string; name: string }>(
    mutate(actor, '/companies', { name: 'Synthetische Kanzlei' }),
    201,
  );
  await query
    .insertInto('officeAcqMembers')
    .values({
      id: randomUUID(),
      mandateId: mandate,
      companyId: company.id,
      externalId: randomUUID(),
      industry: 'print',
    })
    .execute();

  async function addContact(name: string) {
    const contact = await mailContextData<{ id: string; name: string }>(
      mutate(actor, '/contacts', {
        name,
        companyId: company.id,
        email: address,
      }),
      201,
    );
    await query
      .insertInto('officeAcqPeople')
      .values({
        id: randomUUID(),
        mandateId: mandate,
        companyId: company.id,
        contactId: contact.id,
        externalId: randomUUID(),
      })
      .execute();
    return contact;
  }

  const first = await addContact('Synthetische Kanzleiperson A');
  const second = await addContact('Synthetische Kanzleiperson B');
  const profile = await backend.call<Profile>('save', {
    profile: {
      ...profileDraft(backend.accounts[0], profileName),
      companies: [company.id],
      contacts: [first.id, second.id],
    },
  });
  const mail = await backend.addMail(subject, 0);
  await query
    .updateTable('mailMessages')
    .set({ sender: JSON.stringify({ address }) })
    .where('id', '=', mail)
    .execute();
  return {
    company,
    first,
    second,
    profile,
    mail,
    address,
    subject,
    message: () =>
      query
        .selectFrom('mailMessages')
        .selectAll()
        .where('id', '=', mail)
        .executeTakeFirstOrThrow(),
    records: () =>
      query
        .selectFrom('crmContacts')
        .select(['id', 'name', 'email'])
        .orderBy('id')
        .execute(),
  };
}
