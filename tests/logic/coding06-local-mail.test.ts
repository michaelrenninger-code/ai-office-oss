// @vitest-environment node
import { randomUUID } from 'node:crypto';
import type { TestSession } from '@nocobase/app-plugin-authentication/testing';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { Catalog, MailPage, Profile } from '../../client/c-contract.js';
import { reviewResult } from '../../server/providers/crm/mail-review.js';
import { deskPath, mandate, setup } from '../playwright/c-access-backend.mts';
import {
  editorSession,
  mutate,
} from '../playwright/office-editor-lifecycle-api.js';
import {
  mailContextData as data,
  profileDraft,
} from './helpers/coding06-mail-context.js';

register();

const reviewPath = '/officeMail/review';
const localReview = reviewResult.extend({
  local: z.strictObject({
    revision: z.int().nonnegative(),
    proof: z.string().min(1),
    eligible: z.int().nonnegative(),
    approved: z.int().nonnegative(),
    hidden: z.array(
      z.strictObject({
        id: z.string(),
        subject: z.string(),
        address: z.string(),
        reason: z.enum(['advertising', 'spam']),
      }),
    ),
  }),
});
type Review = z.infer<typeof localReview>;

async function assignTeamReader(
  backend: Awaited<ReturnType<typeof setup>>,
  account: string,
) {
  const admin = await editorSession(backend.app);
  const credentials = {
    email: 'local-mail-team@example.test',
    password: randomUUID(),
  };
  await data(
    mutate(admin, '/users', {
      ...credentials,
      name: 'Synthetische Leserin der Team-Inbox',
      roleScopes: { app: ['crm-sales-manager', 'office-acq-read-' + mandate] },
    }),
    201,
  );
  const team = await editorSession(backend.app, credentials);
  const permissionSets =
    backend.app.application.container.resolve(
      authorizationToken,
    ).permissionSets;
  const permissionSet = 'synthetic-local-mail-team';
  await permissionSets.create({
    key: permissionSet,
    title: 'Synthetischer Team-Mailzugriff',
    grants: [
      {
        resource: MAIL_ACCESS.teamView.resource,
        actions: [MAIL_ACCESS.teamView, MAIL_ACCESS.teamProcess].map(
          ({ action }) => ({ action }),
        ),
      },
    ],
  });
  await permissionSets.assign({
    permissionSet,
    subject: { type: 'user', id: team.user.id },
  });
  await backend.call('responsibility', { account, delegate: team.user.id });
  return team;
}

it('M09/M10 reviews and hides only approved advertising locally, retaining one restored message and team access', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  try {
    const backend = await setup();
    try {
      const { actor } = backend;
      const [account, otherAccount] = backend.accounts;
      const query = backend.app.database.query();
      const sender = 'angebote@local-review.example.test';
      async function seedMessage(
        subject: string,
        day: string,
        accountIndex = 0,
      ) {
        const id = await backend.addMail(
          subject,
          accountIndex,
          day + 'T09:00:00.000Z',
        );
        await query
          .updateTable('mailMessages')
          .set({ sender: JSON.stringify({ address: sender }) })
          .where('id', '=', id)
          .execute();
        return id;
      }

      const marchSubject = 'Newsletter Rabatt März';
      const aprilSubject = 'Newsletter Rabatt April';
      const maySubject = 'Newsletter Rabatt Mai';
      const march = await seedMessage(marchSubject, '2026-03-08');
      const april = await seedMessage(aprilSubject, '2026-04-08');
      const bill = await seedMessage('Rechnung R-701', '2026-04-09');
      const personal = await seedMessage('Persönliche Nachricht', '2026-04-10');
      const elsewhere = await seedMessage(
        'Newsletter Rabatt zweites Postfach',
        '2026-04-10',
        1,
      );

      const team = await assignTeamReader(backend, account);
      const teamCatalog = await data<Catalog>(
        mutate(team, deskPath, { action: 'catalog' }),
      );
      expect(teamCatalog.accounts).toEqual([
        expect.objectContaining({ id: account, team: true }),
      ]);
      const list = (session: TestSession, accountId = account) =>
        data<MailPage>(
          mutate(session, deskPath, { action: 'list', account: accountId }),
        );
      const ids = async (session: TestSession, accountId = account) =>
        (await list(session, accountId)).rows.map(({ id }) => id).sort();
      const allOriginals = [march, april, bill, personal].sort();
      expect(await ids(actor)).toEqual(allOriginals);
      expect(await ids(team)).toEqual(allOriginals);
      expect(await ids(actor, otherAccount)).toEqual([elsewhere]);

      const nativeMailbox = async () => ({
        accounts: await query
          .selectFrom('mailAccounts')
          .selectAll()
          .orderBy('id')
          .execute(),
        folders: await query
          .selectFrom('mailFolders')
          .selectAll()
          .orderBy('id')
          .execute(),
        messages: await query
          .selectFrom('mailMessages')
          .selectAll()
          .orderBy('id')
          .execute(),
        membership: await query
          .selectFrom('mailMessageFolders')
          .selectAll()
          .orderBy('accountId')
          .orderBy('messageId')
          .orderBy('providerFolderId')
          .execute(),
      });
      const nativeBefore = await nativeMailbox();
      const inspect = (session: TestSession, accountId = account) =>
        mutate(session, reviewPath, {
          accountId,
          expectedUserId: session.user.id,
        });
      async function review() {
        const response = inspect(actor);
        expect((await response).headers.get('Cache-Control')).toContain(
          'no-store',
        );
        return localReview.parse(await data(response));
      }
      const initial = await review();
      expect(initial.accountId).toBe(account);
      expect(initial.local).toMatchObject({
        eligible: 0,
        approved: 0,
        hidden: [],
      });
      const row = initial.rows.find(({ address }) => address === sender);
      expect(row).toMatchObject({
        count: 4,
        candidates: 2,
        exceptions: 2,
        rule: 'message',
      });
      if (!row) throw Error('Expected review row for the synthetic sender');
      expect((await inspect(team)).status).toBe(403);

      const vote = async (current: Review, value: 'keep' | 'spam') => {
        await data(
          mutate(actor, '/officePreferences/write', {
            expectedUserId: actor.user.id,
            key: initial.key,
            expected: current.selection ?? null,
            value: { [row.id]: value },
          }),
        );
        const reread = await review();
        expect(reread.selection).toEqual({ [row.id]: value });
        return reread;
      };

      type Decision =
        | { decision: 'approve' | 'apply' }
        | { decision: 'restore'; messageId: string };
      const decide = (
        current: Review,
        choice: Decision,
        session: TestSession = actor,
      ) =>
        mutate(session, deskPath, {
          action: 'localMailDecision',
          accountId: account,
          revision: current.local.revision,
          proof: current.local.proof,
          ...choice,
          confirm: true,
        });
      async function accept(current: Review, choice: Decision) {
        const { revision } = z
          .strictObject({ revision: z.int().positive() })
          .parse(await data(decide(current, choice)));
        expect(revision).toBeGreaterThan(current.local.revision);
        const reread = await review();
        expect(reread.local.revision).toBe(revision);
        return reread;
      }

      const voted = await vote(initial, 'spam');
      expect(voted.local).toMatchObject({
        eligible: 2,
        approved: 0,
        hidden: [],
      });
      expect((await decide(voted, { decision: 'apply' })).status).toBe(409);
      expect((await decide(voted, { decision: 'approve' }, team)).status).toBe(
        403,
      );
      const approval = await accept(voted, { decision: 'approve' });
      expect(approval.local).toMatchObject({
        eligible: 2,
        approved: 2,
        hidden: [],
      });
      expect(await ids(actor)).toEqual(allOriginals);
      expect((await decide(voted, { decision: 'apply' })).status).toBe(409);
      const applied = await accept(approval, { decision: 'apply' });
      expect(applied.local).toMatchObject({ eligible: 2, approved: 0 });
      expect(applied.local.hidden).toEqual(
        expect.arrayContaining([
          {
            id: march,
            subject: marchSubject,
            address: sender,
            reason: 'advertising',
          },
          {
            id: april,
            subject: aprilSubject,
            address: sender,
            reason: 'advertising',
          },
        ]),
      );
      expect(applied.local.hidden).toHaveLength(2);
      expect(await ids(actor)).toEqual([bill, personal].sort());
      expect(await ids(team)).toEqual(allOriginals);
      expect(await ids(actor, otherAccount)).toEqual([elsewhere]);
      expect((await inspect(team)).status).toBe(403);
      expect(await nativeMailbox()).toEqual(nativeBefore);

      expect(
        (await decide(applied, { decision: 'restore', messageId: bill }))
          .status,
      ).toBe(409);
      const restored = await accept(applied, {
        decision: 'restore',
        messageId: march,
      });
      expect(restored.local).toMatchObject({
        eligible: 1,
        approved: 0,
        hidden: [
          {
            id: april,
            subject: aprilSubject,
            address: sender,
            reason: 'advertising',
          },
        ],
      });
      expect(await ids(actor)).toEqual([bill, march, personal].sort());
      expect(await nativeMailbox()).toEqual(nativeBefore);

      const may = await seedMessage(maySubject, '2026-05-08');
      const nativeBeforeFinal = await nativeMailbox();
      const fresh = await review();
      expect(fresh.local).toMatchObject({ eligible: 2, approved: 0 });
      const beforeVoteChange = await accept(fresh, { decision: 'approve' });
      expect(beforeVoteChange.local.approved).toBe(2);
      const changedVote = await vote(beforeVoteChange, 'keep');
      expect(
        (await decide(beforeVoteChange, { decision: 'apply' })).status,
      ).toBe(409);
      expect(changedVote.local).toMatchObject({ eligible: 0, approved: 0 });
      expect((await decide(changedVote, { decision: 'apply' })).status).toBe(
        409,
      );

      const votedAgain = await vote(changedVote, 'spam');
      expect(votedAgain.local).toMatchObject({ eligible: 2, approved: 0 });
      expect(
        (await decide(beforeVoteChange, { decision: 'apply' })).status,
      ).toBe(409);
      const finalApproval = await accept(votedAgain, { decision: 'approve' });
      expect(finalApproval.local.approved).toBe(2);
      const final = await accept(finalApproval, { decision: 'apply' });
      expect(final.local.approved).toBe(0);
      expect(final.local.hidden).toHaveLength(2);
      expect(final.local.hidden).toEqual(
        expect.arrayContaining([
          {
            id: april,
            subject: aprilSubject,
            address: sender,
            reason: 'advertising',
          },
          {
            id: may,
            subject: maySubject,
            address: sender,
            reason: 'advertising',
          },
        ]),
      );
      expect(await ids(actor)).toEqual([bill, march, personal].sort());
      expect(await ids(team)).toEqual([...allOriginals, may].sort());
      expect(await ids(actor, otherAccount)).toEqual([elsewhere]);
      expect(await nativeMailbox()).toEqual(nativeBeforeFinal);

      const june = await seedMessage('Newsletter Rabatt Juni', '2026-06-08');
      const nativeBeforeUnapprovedVote = await nativeMailbox();
      const withNewMail = await review();
      expect(withNewMail.local).toMatchObject({
        eligible: 3,
        approved: 0,
        hidden: final.local.hidden,
      });
      const allWithJune = [...allOriginals, may, june].sort();
      const keepAfterApply = await vote(withNewMail, 'keep');
      expect(keepAfterApply.local).toMatchObject({
        eligible: 0,
        approved: 0,
        hidden: [],
      });
      expect(await ids(actor)).toEqual(allWithJune);

      const spamAfterApply = await vote(keepAfterApply, 'spam');
      expect(spamAfterApply.local).toMatchObject({
        eligible: 3,
        approved: 0,
        hidden: [],
      });
      expect((await decide(spamAfterApply, { decision: 'apply' })).status).toBe(
        409,
      );
      expect(await ids(actor)).toEqual(allWithJune);
      const againApproval = await accept(spamAfterApply, {
        decision: 'approve',
      });
      expect(againApproval.local).toMatchObject({ approved: 3, hidden: [] });
      expect(await ids(actor)).toEqual(allWithJune);
      const reapplied = await accept(againApproval, { decision: 'apply' });
      expect(reapplied.local.approved).toBe(0);
      expect(reapplied.local.hidden.map(({ id }) => id).sort()).toEqual(
        [april, may, june].sort(),
      );
      expect(await ids(actor)).toEqual([bill, march, personal].sort());
      expect(await ids(team)).toEqual(allWithJune);
      expect(await nativeMailbox()).toEqual(nativeBeforeUnapprovedVote);
      expect(await backend.effects()).toEqual({ targets: [], log: [] });
      expect(offline).not.toHaveBeenCalled();
    } finally {
      await backend.close();
    }
  } finally {
    offline.mockRestore();
    vi.unstubAllEnvs();
  }
}, 60000);

it('binds local filtering confirmations and replay to the profile that reviewed the mailbox', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const backend = await setup();
  try {
    const { actor } = backend;
    const [account, alternate] = backend.accounts;
    const first = await backend.call<Profile>('save', {
      profile: profileDraft(account, 'Synthetische Prüfung A'),
    });
    const namesake = await backend.call<Profile>('save', {
      profile: profileDraft(account, 'Synthetische Prüfung B'),
    });
    const scope = (p: Profile) => ({ id: p.id, revision: p.revision });
    const query = backend.app.database.query();
    for (const [month, subject] of [
      ['03', 'Newsletter Rabatt März'],
      ['04', 'Newsletter Rabatt April'],
    ]) {
      const id = await backend.addMail(
        subject,
        0,
        '2026-' + month + '-05T09:00:00Z',
      );
      await query
        .updateTable('mailMessages')
        .set({
          sender: JSON.stringify({ address: 'synthetic-offers@example.test' }),
        })
        .where('id', '=', id)
        .execute();
    }
    const preview = (p?: Profile) =>
      data<Review>(
        mutate(actor, reviewPath, {
          accountId: account,
          expectedUserId: actor.user.id,
          ...(p && { profileId: p.id, profileRevision: p.revision }),
        }),
      );
    const initial = await preview(first);
    expect(initial.rows[0]).toMatchObject({
      category: 'advertising',
      candidates: 2,
    });
    await data(
      mutate(actor, '/officePreferences/write', {
        expectedUserId: actor.user.id,
        key: initial.key,
        expected: initial.selection,
        value: { [initial.rows[0].id]: 'spam' },
      }),
    );
    const checked = await preview(first);
    expect(checked.local).toMatchObject({ eligible: 2, approved: 0 });
    const generic = await preview();
    const wrong = await preview(namesake);
    expect(
      new Set([checked.local.proof, generic.local.proof, wrong.local.proof])
        .size,
    ).toBe(3);
    const command = (
      review: Review,
      decision: 'approve' | 'apply',
      p?: Profile,
    ) => ({
      action: 'localMailDecision',
      accountId: account,
      revision: review.local.revision,
      proof: review.local.proof,
      ...(p && { profile: scope(p) }),
      decision,
      confirm: true,
    });
    expect(
      (await mutate(actor, deskPath, command(checked, 'approve'))).status,
    ).toBe(409);
    expect(
      (await mutate(actor, deskPath, command(checked, 'approve', namesake)))
        .status,
    ).toBe(409);
    const approvedData = command(checked, 'approve', first);
    const key = Date.now() + '.' + randomUUID();
    const approve = () =>
      actor.fetch(deskPath, {
        method: 'POST',
        headers: {
          Origin: 'http://localhost',
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        body: JSON.stringify(approvedData),
      });
    const receipt = await approve();
    expect(receipt.status).toBe(200);
    expect(await (await approve()).json()).toEqual(await receipt.json());
    const approved = await preview(first);
    expect(approved.local.approved).toBe(2);

    const revised = await backend.call<Profile>('save', {
      profile: { ...first, accounts: [alternate] },
    });
    expect(revised.revision).toBe(first.revision + 1);
    expect((await approve()).status).toBe(403);
    expect(
      (await mutate(actor, deskPath, command(approved, 'apply', first))).status,
    ).toBe(403);
    expect((await preview()).local).toMatchObject({
      revision: approved.local.revision,
      approved: 2,
      hidden: [],
    });
    expect((await backend.list({ account })).rows).toHaveLength(2);
  } finally {
    await backend.close();
    vi.unstubAllEnvs();
  }
}, 30000);

it('allows the owner to revoke a prior delegation while its mailbox is suspended', async () => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const b = await setup();
  try {
    const account = b.accounts[0];
    const other = b.accounts[1];
    const delegate = await assignTeamReader(b, account);
    const active = (await b.catalog()).responsibilities?.find(
      (row) => row.account === account && row.delegate === delegate.user.id,
    );
    expect(active).toBeDefined();
    const q = b.app.database.query();
    await q
      .updateTable('mailAccounts')
      .set({ status: 'suspended' })
      .where('id', 'in', [account, other])
      .execute();
    expect(
      (
        await mutate(b.actor, deskPath, {
          action: 'responsibility',
          account: other,
          delegate: delegate.user.id,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await mutate(delegate, deskPath, {
          action: 'responsibility',
          account,
          delegate: b.actor.user.id,
          remove: active!.id,
        })
      ).status,
    ).toBe(403);
    expect(
      await b.call('responsibility', {
        account,
        delegate: delegate.user.id,
        remove: active!.id,
      }),
    ).toEqual({ id: active!.id });
    await q
      .updateTable('mailAccounts')
      .set({ status: 'active' })
      .where('id', '=', account)
      .execute();
    const current = await data<Catalog>(
      mutate(delegate, deskPath, { action: 'catalog' }),
    );
    expect(current.accounts).toEqual([]);
  } finally {
    await b.close();
    vi.unstubAllEnvs();
  }
}, 60000);
