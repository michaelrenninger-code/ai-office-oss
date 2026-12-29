// @vitest-environment node
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type { Profile } from '../../client/c-contract.js';
import { setup } from '../playwright/c-access-backend.mts';
import { mutate } from '../playwright/office-editor-lifecycle-api.js';
import { profileDraft } from './helpers/coding06-mail-context.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');

it('reviews only the saved profile mailbox and drops results after membership or revision changes', async () => {
  const b = await setup();
  try {
    const [first, second] = b.accounts;
    const save = (profile: ReturnType<typeof profileDraft> | Profile) =>
      b.call<Profile>('save', { profile });
    const main = await save(profileDraft(first, 'Synthetische Ablage A'));
    const other = await save(profileDraft(second, 'Synthetische Ablage B'));
    await b.addMail('Synthetische Nachricht im ersten Postfach', 0);
    const mail = b.app.application.container.resolve(mailServiceToken);
    const readMessages = mail.listMessages.bind(mail);
    const listing = vi.spyOn(mail, 'listMessages');
    const review = (
      accountId: string,
      profileId?: string,
      profileRevision?: number,
    ) =>
      mutate(b.actor, '/officeMail/review', {
        expectedUserId: b.actor.user.id,
        accountId,
        profileId,
        profileRevision,
      });
    expect((await review(first, randomUUID())).status).toBe(403);
    expect((await review(first, other.id, other.revision)).status).toBe(403);
    expect((await review(first, main.id, main.revision + 1)).status).toBe(409);
    expect((await review(first, undefined, main.revision)).status).toBe(400);
    expect(listing).not.toHaveBeenCalled();

    const opened = await review(first, main.id, main.revision);
    expect(opened.status).toBe(200);
    expect(opened.headers.get('Cache-Control')).toContain('no-store');
    expect((await opened.json()).data).toMatchObject({
      accountId: first,
      incoming: 1,
    });
    const saved = await review(second, other.id, other.revision);
    expect(saved.status).toBe(200);
    expect((await saved.json()).data).toMatchObject({ accountId: second });

    const entered = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    listing.mockImplementationOnce(async (...args) => {
      entered.resolve();
      await finish.promise;
      return readMessages(...args);
    });
    const pending = review(first, main.id, main.revision);
    try {
      await entered.promise;
      const revised = await save({ ...main, accounts: [second] });
      expect(revised.revision).toBe(main.revision + 1);
    } finally {
      finish.resolve();
    }
    const denied = await pending;
    expect(denied.status).toBe(403);
    expect(await denied.text()).not.toContain('buyer@example.test');
    expect((await review(first)).status).toBe(200);
    expect(await b.effects()).toMatchObject({ targets: [] });
  } finally {
    await b.close();
  }
}, 30000);
