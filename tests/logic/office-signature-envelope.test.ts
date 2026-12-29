// @vitest-environment node
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type {
  AssignedMail,
  Decision,
  MailDetail,
  MailSignatureResult,
  Receipt,
} from '../../client/c-contract.js';
import { deskPath, setup } from '../playwright/c-access-backend.mts';
import { mutate } from '../playwright/office-editor-lifecycle-api.js';
import { prepareLawOfficeMail } from './helpers/coding06-mail-context.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');

it('refuses a signature write when the original reply address changes during the native read', async () => {
  const b = await setup();
  try {
    const { mail, company, first, second, profile, address } =
      await prepareLawOfficeMail(b);
    const q = b.app.database.query();
    await q
      .updateTable('mailMessages')
      .set({
        text: [
          'Grüße',
          '-- ',
          'Telefon: +49 123 456',
          'E-Mail: ' + address,
        ].join('\n'),
      })
      .where('id', '=', mail)
      .execute();
    const choose = (item: MailDetail) => ({
      id: item.id,
      revision: item.revision,
      profileId: profile.id,
      profileRevision: profile.revision,
    });
    const detail = await b.call<MailDetail>('detail', { id: mail });
    const firstReceipt = await b.call<Receipt>(
      'confirm',
      await b.call<Decision>('preview', {
        selection: choose(detail),
      }),
    );
    const filed = await b.call<MailDetail>('detail', {
      id: mail,
      afterAssignment: firstReceipt.id,
    });
    await b.call<Receipt>(
      'confirm',
      await b.call<Decision>('preview', {
        selection: {
          ...choose(filed),
          afterAssignment: firstReceipt.id,
          contactId: first.id,
          companyId: company.id,
          contactType: profile.labels[0].id,
        },
      }),
    );
    const [row] = await b.history(profile);
    const source = {
      account: b.accounts[0],
      id: mail,
      revision: row.revision,
      profileId: profile.id,
    };
    const original = await b.call<AssignedMail>('assignedMail', { source });
    const evidence = await b.call<MailSignatureResult>('runMailAction', {
      source,
      actionId: 'mail.signature',
      version: 1,
      sourceRevision: original.actions?.find(
        ({ id }) => id === 'mail.signature',
      )?.sourceRevision,
    });
    const proof = evidence.findings.find(({ field }) => field === 'phone')
      ?.change?.proof;
    expect(proof).toBeTruthy();
    const service = b.app.application.container.resolve(mailServiceToken);
    const getMessage = service.getMessage.bind(service);
    const read = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    vi.spyOn(service, 'getMessage').mockImplementationOnce(async (...args) => {
      const current = await getMessage(...args);
      read.resolve();
      await release.promise;
      return current;
    });
    const people = () =>
      q.selectFrom('crmContacts').selectAll().orderBy('id').execute();
    const before = await people();
    const apply = () =>
      mutate(b.actor, deskPath, {
        action: 'applySignatureChange',
        source,
        proof,
        confirm: true,
      });
    const pending = apply();
    try {
      await read.promise;
      await q
        .updateTable('mailMessages')
        .set({
          replyTo: JSON.stringify([{ address: 'different@example.test' }]),
        })
        .where('id', '=', mail)
        .execute();
    } finally {
      release.resolve();
    }
    expect((await pending).status).toBe(409);
    expect(await people()).toEqual(before);
    await q
      .updateTable('mailMessages')
      .set({ replyTo: '[]' })
      .where('id', '=', mail)
      .execute();
    expect((await apply()).status).toBe(200);
    expect(await people()).toEqual(
      before.map((person) =>
        person.id === first.id
          ? expect.objectContaining({ id: first.id, phone: '+49123456' })
          : person,
      ),
    );
    expect((await people()).some((person) => person.id === second.id)).toBe(
      true,
    );
    const checking = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const listAccounts = service.listAccounts.bind(service);
    const checkingAccounts = vi
      .spyOn(service, 'listAccounts')
      .mockImplementationOnce(listAccounts)
      .mockImplementationOnce(async (...args) => {
        const accounts = await listAccounts(...args);
        checking.resolve();
        await finish.promise;
        return accounts;
      });
    const running = mutate(b.actor, deskPath, {
      action: 'runMailAction',
      source,
      actionId: 'mail.signature',
      version: 1,
      sourceRevision: original.actions?.find(
        ({ id }) => id === 'mail.signature',
      )?.sourceRevision,
    });
    try {
      await checking.promise;
      await b.call('save', {
        profile: { ...profile, name: 'Synthetische neue Fassung' },
      });
    } finally {
      finish.resolve();
    }
    const invalidated = await running;
    expect(invalidated.status).toBe(409);
    expect(await invalidated.text()).not.toContain('123 456');
    checkingAccounts.mockRestore();
  } finally {
    await b.close();
  }
}, 30000);
