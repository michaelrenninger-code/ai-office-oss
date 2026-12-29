// @vitest-environment node
import type { ModuleView } from '../../client/c-modules.js';
import { randomUUID } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type {
  AssignedMail,
  Catalog,
  Decision,
  MailDetail,
  MailPage,
  Profile,
  Receipt,
  Selection,
} from '../../client/c-contract.js';
import { deskPath, mandate, setup } from '../playwright/c-access-backend.mts';
import {
  editorSession,
  mutate,
} from '../playwright/office-editor-lifecycle-api.js';

import {
  mailContextData as data,
  prepareLawOfficeMail,
  profileDraft,
} from './helpers/coding06-mail-context.js';

register();

type Backend = Awaited<ReturnType<typeof setup>>;

async function isolated(run: (backend: Backend) => Promise<void>) {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  try {
    const backend = await setup();
    try {
      await run(backend);
      expect(offline).not.toHaveBeenCalled();
    } finally {
      await backend.close();
    }
  } finally {
    offline.mockRestore();
    vi.unstubAllEnvs();
  }
}

function selection(mail: MailDetail, profile: Profile): Selection {
  return {
    id: mail.id,
    revision: mail.revision,
    profileId: profile.id,
    profileRevision: profile.revision,
  };
}

async function fileMail(backend: Backend, id: string, profile: Profile) {
  const detail = await backend.call<MailDetail>('detail', { id });
  const preview = await backend.call<Decision>('preview', {
    selection: selection(detail, profile),
  });
  return backend.call<Receipt>('confirm', preview);
}

async function personalProfile(backend: Backend, name: string) {
  const draft = await backend.call<Profile>('save', {
    profile: profileDraft(backend.accounts[1], name, true),
  });
  return backend.call<Profile>('save', { profile: { ...draft, draft: false } });
}

async function newPersonPreview(
  backend: Backend,
  receipt: Receipt,
  name: string,
) {
  const detail = await backend.call<MailDetail>('detail', {
    id: receipt.messageId,
    afterAssignment: receipt.id,
  });
  const [profile] = detail.profiles;
  return backend.call<Decision>('preview', {
    selection: {
      ...selection(detail, profile),
      afterAssignment: receipt.id,
      newContact: name,
      contactType: profile.labels[0].id,
    },
  });
}

it('K03.03 keeps private sender identity out of delegated mail detail on the shared account', async () => {
  await isolated(async (backend) => {
    const administrator = await editorSession(backend.app);
    const credentials = {
      email: 'mail-team@example.test',
      password: randomUUID(),
    };
    expect(
      (
        await mutate(administrator, '/users', {
          ...credentials,
          name: 'Synthetische Team-Person',
          roleScopes: {
            app: ['crm-sales-manager', 'office-acq-import-' + mandate],
          },
        })
      ).status,
    ).toBe(201);
    const team = await editorSession(backend.app, credentials);
    const permissionSets =
      backend.app.application.container.resolve(
        authorizationToken,
      ).permissionSets;
    const permissionSet = 'synthetic-mail-team';
    await permissionSets.create({
      key: permissionSet,
      title: 'Synthetische gemeinsame Mailbearbeitung',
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

    const teamRequest = <T>(action: string, values: object = {}) =>
      data<T>(mutate(team, deskPath, { action, ...values }));
    const shared = backend.accounts[0];
    const personal = backend.accounts[1];
    await backend.call('responsibility', {
      account: shared,
      delegate: team.user.id,
    });
    const teamCatalog = await teamRequest<Catalog>('catalog');
    expect(teamCatalog.accounts).toEqual([
      expect.objectContaining({ id: shared, team: true }),
    ]);

    const teamMail = await backend.addMail('Synthetisch für das Team', 0);
    const original = await backend.addMail(
      'Synthetischer privater Ursprung',
      1,
    );
    const ownBefore = await backend.call<MailDetail>('detail', {
      id: original,
    });
    await backend.app.database
      .query()
      .updateTable('mailMessages')
      .set({ sender: JSON.stringify({ address: ownBefore.address }) })
      .where('id', '=', teamMail)
      .execute();
    const teamBefore = await teamRequest<MailDetail>('detail', {
      id: teamMail,
    });
    expect(teamBefore.address).toBe(ownBefore.address);
    expect(teamBefore).toMatchObject({
      account: shared,
      matches: [],
      sender: '',
      ambiguous: false,
      manualOnly: true,
    });

    const privateName = 'Vertraulicher Privatkontakt A';
    const profile = await personalProfile(
      backend,
      'Vertrauliches Privatprofil A',
    );
    const receipt = await fileMail(backend, original, profile);
    const contact = await backend.call<Receipt>(
      'confirm',
      await newPersonPreview(backend, receipt, privateName),
    );
    expect((await backend.catalog()).contacts).toContainEqual(
      expect.objectContaining({
        id: contact.contactId,
        name: privateName,
        email: ownBefore.address,
      }),
    );
    const followup = await backend.addMail('Synthetische private Folgepost', 1);
    expect(
      (await backend.list({ account: personal, search: 'Folgepost' })).rows,
    ).toEqual([]);
    expect(
      (await mutate(team, deskPath, { action: 'detail', id: followup })).status,
    ).toBe(403);

    const teamAfter = await teamRequest<MailDetail>('detail', { id: teamMail });
    expect(teamAfter).toEqual(teamBefore);
    for (const hidden of [
      profile.id,
      profile.name,
      privateName,
      contact.contactId!,
    ]) {
      expect(JSON.stringify(teamAfter)).not.toContain(hidden);
    }
    const teamPage = await teamRequest<MailPage>('list', { account: shared });
    expect(teamPage.rows).toHaveLength(1);
    expect(teamPage.rows[0]).toMatchObject({
      id: teamMail,
      ambiguous: false,
      manualOnly: true,
    });
    expect(teamPage.rows[0].operationId).toBeUndefined();
    const lateDetail = await backend.addMail(
      'Synthetische ausstehende Gruppendetails',
      0,
    );
    const detailService =
      backend.app.application.container.resolve(mailServiceToken);
    const nativeDetail = detailService.getManagedMessage.bind(detailService);
    const gotDetail = Promise.withResolvers<void>();
    const letDetailFinish = Promise.withResolvers<void>();
    vi.spyOn(detailService, 'getManagedMessage').mockImplementationOnce(
      async (...args) => {
        const current = await nativeDetail(...args);
        gotDetail.resolve();
        await letDetailFinish.promise;
        return current;
      },
    );
    const waiting = mutate(team, deskPath, {
      action: 'detail',
      id: lateDetail,
    });
    try {
      await gotDetail.promise;
      const assignment = (await backend.catalog()).responsibilities?.find(
        ({ delegate, account }) =>
          account === shared && delegate === team.user.id,
      );
      await backend.call('responsibility', {
        account: shared,
        delegate: team.user.id,
        remove: assignment!.id,
      });
    } finally {
      letDetailFinish.resolve();
    }
    const detailDenied = await waiting;
    expect(detailDenied.status).toBe(403);
    expect(await detailDenied.text()).not.toContain(
      'Synthetische ausstehende Gruppendetails',
    );
    await backend.call('responsibility', {
      account: shared,
      delegate: team.user.id,
    });
    const delegatedProfile = await teamRequest<Profile>('save', {
      profile: profileDraft(shared, 'Gemeinsames Postprofil'),
    });
    const isolatedProfile = await teamRequest<Profile>('save', {
      profile: profileDraft(shared, 'Anderes gemeinsames Postprofil'),
    });
    const namedMail = await teamRequest<MailDetail>('detail', { id: teamMail });
    await teamRequest<Receipt>(
      'confirm',
      await teamRequest<Decision>('preview', {
        selection: selection(namedMail, delegatedProfile),
      }),
    );
    const rows = await teamRequest<MailDetail[]>('history', {
      profileId: delegatedProfile.id,
    });
    const source = {
      account: shared,
      id: teamMail,
      profileId: delegatedProfile.id,
      revision: rows[0].revision,
    };
    expect(
      await teamRequest<AssignedMail>('assignedMail', { source }),
    ).toMatchObject({
      id: teamMail,
      profile: { id: delegatedProfile.id },
    });
    const request = (target: typeof source) =>
      mutate(team, deskPath, { action: 'assignedMail', source: target });
    expect(
      (await request({ ...source, profileId: isolatedProfile.id })).status,
    ).toBe(403);
    const service = backend.app.application.container.resolve(mailServiceToken);
    const getMessage = service.getManagedMessage.bind(service);
    const reading = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    vi.spyOn(service, 'getManagedMessage').mockImplementationOnce(
      async (...args) => {
        const current = await getMessage(...args);
        reading.resolve();
        await release.promise;
        return current;
      },
    );
    const pending = request(source);
    try {
      await reading.promise;
      const assignment = (await backend.catalog()).responsibilities?.find(
        ({ delegate, account }) =>
          account === shared && delegate === team.user.id,
      );
      expect(assignment?.id).toBeTruthy();
      await backend.call('responsibility', {
        account: shared,
        delegate: team.user.id,
        remove: assignment!.id,
      });
    } finally {
      release.resolve();
    }
    expect((await pending).status).toBe(403);
    expect((await request(source)).status).toBe(403);
    const restored = await backend.call<{ id: string }>('responsibility', {
      account: shared,
      delegate: team.user.id,
    });
    const nativeFolders = service.listManagedMessages.bind(service);
    const scanning = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    vi.spyOn(service, 'listManagedMessages').mockImplementationOnce(
      async (...args) => {
        const messages = await nativeFolders(...args);
        scanning.resolve();
        await finish.promise;
        return messages;
      },
    );
    const history = () =>
      mutate(team, deskPath, {
        action: 'history',
        profileId: delegatedProfile.id,
      });
    const pendingHistory = history();
    try {
      await scanning.promise;
      await backend.call('responsibility', {
        account: shared,
        delegate: team.user.id,
        remove: restored.id,
      });
    } finally {
      finish.resolve();
    }
    const withdrawnHistory = await pendingHistory;
    expect(withdrawnHistory.status).toBe(403);
    expect(await withdrawnHistory.text()).not.toContain(
      'Synthetisch für das Team',
    );
  });
}, 60000);

it('K03.04 rejects an unconfirmed person write after its mandate grant is withdrawn', async () => {
  await isolated(async (backend) => {
    const profile = await personalProfile(backend, 'Privater Widerrufsfall');
    const mail = await backend.addMail('Synthetischer Widerrufsfall', 1);
    const receipt = await fileMail(backend, mail, profile);
    const preview = await newPersonPreview(
      backend,
      receipt,
      'Person in offener Prüfung',
    );
    const query = backend.app.database.query();
    const records = () => query.selectFrom('crmContacts').selectAll().execute();
    expect(await records()).toEqual([]);
    const effectsBefore = await backend.effects();
    const withdrawn = await query
      .deleteFrom('authorizationPermissionSetAssignments')
      .where('permissionSetKey', '=', 'office-acq-import-' + mandate)
      .where('subjectId', '=', backend.actor.user.id)
      .execute();
    expect(withdrawn.deletedCount).toBe(1);
    expect(
      (await mutate(backend.actor, deskPath, { action: 'confirm', ...preview }))
        .status,
    ).toBe(403);
    expect(await records()).toEqual([]);
    expect(
      await query.selectFrom('officeContactProfiles').selectAll().execute(),
    ).toEqual([]);
    expect(await backend.effects()).toEqual(effectsBefore);
  });
}, 60000);

it('K03.04 files ambiguous law-office mail once and undo preserves a later contact edit', async () => {
  await isolated(async (backend) => {
    const { actor } = backend;
    const query = backend.app.database.query();
    const { address, company, first, second, profile, mail, message, records } =
      await prepareLawOfficeMail(backend);
    const original = await message();
    expect((await backend.list()).rows.map(({ id }) => id)).toEqual([mail]);
    const detail = await backend.call<MailDetail>('detail', { id: mail });
    expect(detail.profiles).toHaveLength(1);
    expect(detail.profiles[0].contacts).toEqual([first.id, second.id]);

    // Filing with a precise destination need not guess a person from the address.
    const postponed = await fileMail(backend, mail, profile);
    expect(postponed.contactId).toBeUndefined();
    expect((await backend.history(profile)).map(({ id }) => id)).toEqual([
      mail,
    ]);
    const base = { profileId: profile.id, profileRevision: profile.revision };
    const originalQuery = { ...base, module: 'mail', id: mail };
    const linked = (kind: string, id: string) => ({
      ...base,
      module: 'chatSources',
      kind,
      id,
      mailPage: 1,
    });
    const read = (query: object) =>
      backend.call<ModuleView>('profileModules', query);
    const rejected = async (query: object) => {
      const response = await mutate(actor, deskPath, {
        action: 'profileModules',
        ...query,
      });
      expect([403, 409]).toContain(response.status);
      expect(await response.text()).not.toContain(address);
    };
    const unbound = await read(originalQuery);
    expect(unbound.related ?? []).toEqual([]);
    expect(
      (await read(linked('contacts', second.id))).linkedMail?.rows,
    ).toEqual([]);
    const initialTarget = (await backend.effects()).targets;
    expect(initialTarget).toHaveLength(1);
    expect(JSON.parse(String(initialTarget[0].selection))).toEqual({});
    const recounted = await backend.call<MailDetail>('detail', {
      id: mail,
      afterAssignment: postponed.id,
    });
    const [targetProfile] = recounted.profiles;
    expect(targetProfile.id).toBe(profile.id);
    const laterSelection = {
      ...selection(recounted, targetProfile),
      afterAssignment: postponed.id,
      companyId: company.id,
      contactId: second.id,
      contactType: targetProfile.labels[0].id,
    };
    for (const invalid of [
      { newContact: 'Unzulässige gleichzeitige Neuanlage' },
      { companyId: randomUUID() },
      { contactType: randomUUID() },
      { contactId: randomUUID() },
    ]) {
      expect(
        (
          await mutate(actor, deskPath, {
            action: 'preview',
            selection: { ...laterSelection, ...invalid },
          })
        ).status,
      ).toBe(403);
    }
    await data(
      mutate(
        actor,
        '/contacts/' + first.id,
        {
          email: 'different@synthetic-law.example.test',
        },
        'PATCH',
      ),
    );
    expect(
      (
        await mutate(actor, deskPath, {
          action: 'preview',
          selection: { ...laterSelection, contactId: first.id },
        })
      ).status,
    ).toBe(403);
    await data(
      mutate(actor, '/contacts/' + first.id, { email: address }, 'PATCH'),
    );
    expect((await backend.effects()).targets).toEqual(initialTarget);
    const chosen = await backend.call<Decision>('preview', {
      selection: laterSelection,
    });
    const receipt = await backend.call<Receipt>('confirm', chosen);
    expect(receipt).toMatchObject({
      id: postponed.id,
      profileId: profile.id,
      messageId: mail,
      contactId: second.id,
    });
    const { targets: savedTarget, log } = await backend.effects();
    expect(savedTarget).toHaveLength(1);
    expect(savedTarget[0]).toMatchObject({
      id: initialTarget[0].id,
      operationId: postponed.id,
    });
    expect(JSON.parse(String(savedTarget[0].selection))).toMatchObject({
      contactId: second.id,
      companyId: company.id,
      contactType: targetProfile.labels[0].id,
    });
    expect(log).toHaveLength(2);
    expect(
      await query.selectFrom('crmContacts').select('id').execute(),
    ).toHaveLength(2);
    expect((await backend.history(profile)).map(({ id }) => id)).toEqual([
      mail,
    ]);

    const changed = 'Synthetische Kanzleiperson B geändert';
    await data(
      mutate(actor, '/contacts/' + second.id, { name: changed }, 'PATCH'),
    );
    const bound = await read(originalQuery);
    expect(bound.related).toEqual(
      expect.arrayContaining([
        { kind: 'contacts', id: second.id, name: changed },
        { kind: 'companies', id: company.id, name: company.name },
      ]),
    );
    expect(bound.related).toHaveLength(2);
    const origin = bound.rows[0].mailSource!;
    const listed = await read({ ...base, module: 'mail' });
    expect(listed.rows.map(({ mailSource }) => mailSource)).toEqual([origin]);
    expect(listed.related).toBeUndefined();
    expect(JSON.stringify(listed)).not.toContain('Nachrichteninhalt');
    for (const input of [
      linked('contacts', second.id),
      linked('companies', company.id),
    ]) {
      const result = await read(input);
      expect(result.linkedMail?.rows.map((r) => r.mailSource)).toEqual([
        origin,
      ]);
      expect(result.linkedMail?.incomplete).toBe(false);
      expect(JSON.stringify(result.linkedMail)).not.toContain(
        'Nachrichteninhalt',
      );
    }
    expect((await read(linked('contacts', first.id))).linkedMail?.rows).toEqual(
      [],
    );
    await rejected(linked('companies', second.id));
    await rejected({
      ...originalQuery,
      mailOrigin: { account: backend.accounts[1], revision: origin.revision },
    });
    await rejected({
      ...originalQuery,
      mailOrigin: { account: origin.account, revision: 'old' },
    });
    await backend.call('undo', { id: receipt.id });
    expect(await backend.history(profile)).toEqual([]);
    expect((await backend.list()).rows.map(({ id }) => id)).toEqual([mail]);
    await rejected(originalQuery);
    expect(
      (await read(linked('contacts', second.id))).linkedMail?.rows,
    ).toEqual([]);
    expect(await message()).toEqual(original);
    const people = await records();
    expect(people).toEqual(
      expect.arrayContaining([
        { id: first.id, name: first.name, email: address },
        { id: second.id, name: changed, email: address },
      ]),
    );
    expect(people).toHaveLength(2);
  });
}, 60000);

it('pages explicit mail relations by original key and withdraws both directions after mandate removal', async () => {
  await isolated(async (backend) => {
    const { profile, company, first, mail, address, subject } =
      await prepareLawOfficeMail(backend);
    const q = backend.app.database.query();
    const ids = [mail];
    for (let i = 1; i < 11; i++) ids.push(await backend.addMail(subject, 0));
    await q
      .updateTable('mailMessages')
      .set({ sender: JSON.stringify({ address }) })
      .where('id', 'in', ids)
      .execute();
    for (const id of ids) {
      const detail = await backend.call<MailDetail>('detail', { id });
      const preview = await backend.call<Decision>('preview', {
        selection: {
          ...selection(detail, profile),
          companyId: company.id,
          contactId: first.id,
          contactType: profile.labels[0].id,
        },
      });
      await backend.call('confirm', preview);
    }
    const base = { profileId: profile.id, profileRevision: profile.revision };
    const reverse = {
      ...base,
      module: 'chatSources',
      kind: 'contacts',
      id: first.id,
      mailPage: 1,
    };
    const page1 = await backend.call<ModuleView>('profileModules', reverse);
    const page2 = await backend.call<ModuleView>('profileModules', {
      ...reverse,
      mailPage: 2,
    });
    expect(page1.linkedMail).toMatchObject({
      total: 2,
      current: 1,
      incomplete: false,
    });
    expect(page1.linkedMail?.rows).toHaveLength(10);
    expect(page2.linkedMail?.rows).toHaveLength(1);
    expect(
      [...page1.linkedMail!.rows, ...page2.linkedMail!.rows]
        .map((r) => r.id)
        .sort(),
    ).toEqual([...ids].sort());
    const source = page2.linkedMail!.rows[0].mailSource!;
    const returned = await backend.call<ModuleView>('profileModules', {
      ...reverse,
      linkAnchor: {
        kind: 'mail',
        id: source.id,
        account: source.account,
        revision: source.revision,
      },
    });
    expect(returned.linkedMail).toEqual(page2.linkedMail);
    const forward = {
      ...base,
      module: 'mail',
      id: source.id,
      mailOrigin: { account: source.account, revision: source.revision },
    };
    expect(
      (await backend.call<ModuleView>('profileModules', forward)).related,
    ).toHaveLength(2);
    await q
      .deleteFrom('authorizationPermissionSetAssignments')
      .where('permissionSetKey', '=', 'office-acq-import-' + mandate)
      .where('subjectId', '=', backend.actor.user.id)
      .execute();
    for (const input of [forward, { ...reverse, mailPage: 2 }]) {
      const response = await mutate(backend.actor, deskPath, {
        action: 'profileModules',
        ...input,
      });
      expect(response.status).toBe(403);
      const body = await response.text();
      for (const hidden of [address, subject, first.name, company.name])
        expect(body).not.toContain(hidden);
    }
  });
}, 60000);

it('binds an assignment to the reviewed alias, mailbox and profile across alias rotation', async () => {
  await isolated(async (backend) => {
    const [work, other] = backend.accounts;
    const save = (box: string, name: string) =>
      backend.call<Profile>('save', { profile: profileDraft(box, name) });
    const first = await save(work, 'Synthetische Ablage A');
    const second = await save(work, 'Synthetische Ablage B');
    const unrelated = await save(other, 'Synthetische Ablage C');
    const id = randomUUID();
    const previousAddress = 'alias-first@example.test';
    const currentAddress = 'alias-current@example.test';
    const query = backend.app.database.query();
    await query
      .insertInto('mailIdentities')
      .values({ id, accountId: work, address: previousAddress, canSend: true })
      .execute();
    await query
      .insertInto('mailIdentities')
      .values({
        id: randomUUID(),
        accountId: other,
        address: currentAddress,
        canSend: true,
      })
      .execute();
    const original = await backend.addMail('Synthetische Aliaszuordnung', 0);
    const addressMailTo = (address: string) =>
      query
        .updateTable('mailMessages')
        .set({
          recipients: JSON.stringify({ to: [{ address }], cc: [], bcc: [] }),
        })
        .where('id', '=', original)
        .execute();
    await addressMailTo(previousAddress);

    const read = () => backend.call<MailDetail>('detail', { id: original });
    const before = await read();
    expect(before).toMatchObject({ account: work, alias: previousAddress });
    expect(before.profiles.map(({ id }) => id).sort()).toEqual(
      [first.id, second.id].sort(),
    );
    const request = <T>(action: string, values: object, status = 200) =>
      data<T>(mutate(backend.actor, deskPath, { action, ...values }), status);
    await request('preview', { selection: selection(before, unrelated) }, 403);
    const reviewed = await request<Decision>('preview', {
      selection: selection(before, first),
    });
    const unchanged = await backend.effects();

    await query
      .updateTable('mailIdentities')
      .set({ address: currentAddress })
      .where('id', '=', id)
      .execute();
    const withdrawn = await read();
    expect(withdrawn.alias).toBe('');
    expect(withdrawn.revision).not.toBe(before.revision);
    await request('confirm', reviewed, 409);
    expect(await backend.effects()).toEqual(unchanged);

    await addressMailTo(currentAddress);
    const current = await read();
    expect(current).toMatchObject({ account: work, alias: currentAddress });
    expect(current.revision).not.toBe(withdrawn.revision);
    await request('preview', { selection: selection(current, unrelated) }, 403);
    const revised = await request<Decision>('preview', {
      selection: selection(current, second),
    });
    const receipt = await request<Receipt>('confirm', revised);
    expect(receipt).toMatchObject({
      profileId: second.id,
      messageId: original,
    });
    expect(await backend.history(first)).toEqual([]);
    expect(await backend.history(unrelated)).toEqual([]);
    expect((await backend.history(second)).map(({ id }) => id)).toEqual([
      original,
    ]);
    expect((await backend.effects()).log).toHaveLength(1);
  });
}, 60000);

it('withholds a profile mail list when its saved revision changes while an authorized page is loading', async () => {
  await isolated(async (backend) => {
    const { mail, profile, subject } = await prepareLawOfficeMail(backend);
    await fileMail(backend, mail, profile);
    const input = {
      action: 'profileModules',
      module: 'mail',
      profileId: profile.id,
      profileRevision: profile.revision,
    };
    expect(
      (await backend.call<ModuleView>('profileModules', input)).rows,
    ).toContainEqual(expect.objectContaining({ id: mail, name: subject }));
    const service = backend.app.application.container.resolve(mailServiceToken);
    const get = service.listMessages.bind(service);
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    vi.spyOn(service, 'listMessages').mockImplementationOnce(
      async (...args) => {
        const rows = await get(...args);
        started.resolve();
        await finish.promise;
        return rows;
      },
    );
    const pending = mutate(backend.actor, deskPath, input);
    try {
      await started.promise;
      await backend.call<Profile>('save', {
        profile: { ...profile, name: 'Anderer aktueller Profilstand' },
      });
    } finally {
      finish.resolve();
    }
    const rejected = await pending;
    expect(rejected.status).toBe(409);
    expect(await rejected.text()).not.toContain(subject);
  });
}, 60000);

it('withholds an old queue detail if the exact message is assigned before its response arrives', async () => {
  await isolated(async (backend) => {
    const { mail, profile, subject } = await prepareLawOfficeMail(backend);
    const service = backend.app.application.container.resolve(mailServiceToken);
    const native = service.getMessage.bind(service);
    const read = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    vi.spyOn(service, 'getMessage').mockImplementationOnce(async (...args) => {
      const message = await native(...args);
      read.resolve();
      await finish.promise;
      return message;
    });
    const pending = mutate(backend.actor, deskPath, {
      action: 'detail',
      id: mail,
    });
    try {
      await read.promise;
      await fileMail(backend, mail, profile);
    } finally {
      finish.resolve();
    }
    const old = await pending;
    expect(old.status).toBe(409);
    expect(await old.text()).not.toContain(subject);
    expect(await backend.history(profile)).toHaveLength(1);
  });
}, 60000);
