// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type { Profile } from '../../client/c-contract.js';
import { digest } from '../../server/providers/crm/c-profile.js';
import { setup, origin } from '../playwright/c-access-backend.mts';
import { profileDraft } from './helpers/coding06-mail-context.js';
register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');

type Review = {
  profile: Profile;
  version: number;
  older: boolean;
  retained: number;
  template: boolean;
};
function tools(b: Awaited<ReturnType<typeof setup>>) {
  const post = (body: unknown, operation = Date.now() + '.' + randomUUID()) =>
    b.actor.fetch('/workspace/profileDesk', {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': operation,
      },
      body: JSON.stringify(body),
    });
  const save = (profile: unknown, source?: Profile) =>
    b.call<Profile>('save', {
      profile,
      origin: source && {
        sourceId: source.id,
        sourceRevision: source.revision,
      },
    });
  const read = (p: Profile, version?: number) =>
    b.call<Review>('previousProfile', {
      id: p.id,
      revision: p.revision,
      version,
    });
  const tryRead = (p: Profile, version?: number) =>
    post({
      action: 'previousProfile',
      id: p.id,
      revision: p.revision,
      version,
    });
  return { post, save, read, tryRead };
}

it('restores a selected configuration across batches, retains added IDs, and refuses broken history or a changed successor', async () => {
  const b = await setup();
  try {
    const { save, post, read, tryRead } = tools(b);
    const q = b.app.database.query();
    const first = await save(profileDraft(b.accounts[0], 'Start'));
    expect((await b.catalog()).recovery?.[first.id]).toBeUndefined();
    const added = { ...first.labels[0], id: randomUUID(), name: 'Later type' };
    let current = await save({
      ...first,
      name: 'Second',
      subtitle: 'Temporary',
      labels: [...first.labels, added],
    });
    for (let i = 3; i <= 19; i++)
      current = await save({ ...current, name: 'Saved ' + i });
    const hints = (await b.catalog()).recovery;
    expect(hints?.[first.id]).toEqual({ revision: 19, copy: false });
    expect((await read(current)).version).toBe(18);
    expect(await read(current, 2)).toMatchObject({
      version: 2,
      older: true,
      retained: 0,
      profile: { name: 'Second' },
    });
    const selected = await read(current, 1);
    expect(selected).toMatchObject({
      version: 1,
      older: false,
      retained: 1,
      profile: {
        revision: 19,
        name: 'Start',
        labels: [...first.labels, { ...added, active: false }],
      },
    });
    const target = digest('profile-edit-v1', b.actor.user.id, first.id, 8);
    const row = await q
      .selectFrom('officeAssignmentLog')
      .selectAll()
      .where('target', '=', target)
      .executeTakeFirstOrThrow();
    const duplicate = randomUUID();
    await q
      .insertInto('officeAssignmentLog')
      .values({ ...row, id: duplicate })
      .execute();
    expect((await tryRead(current, 1)).status).toBe(409);
    await q
      .deleteFrom('officeAssignmentLog')
      .where('id', '=', duplicate)
      .execute();
    const effect =
      typeof row.effect === 'string' ? JSON.parse(row.effect) : row.effect;
    await q
      .updateTable('officeAssignmentLog')
      .set({
        effect: JSON.stringify({
          ...effect,
          before: { ...effect.before, name: 'Changed' },
        }),
      })
      .where('id', '=', row.id)
      .execute();
    expect((await tryRead(current, 1)).status).toBe(409);
    await q
      .updateTable('officeAssignmentLog')
      .set({ effect: row.effect })
      .where('id', '=', row.id)
      .execute();
    const restore = {
      action: 'save',
      profile: selected.profile,
      restoreVersion: 1,
    };
    expect(
      (
        await post({
          ...restore,
          profile: { ...selected.profile, name: 'Other' },
        })
      ).status,
    ).toBe(409);
    expect((await post({ ...restore, restoreVersion: 2 })).status).toBe(409);
    const key = Date.now() + '.' + randomUUID();
    const saved = await post(restore, key);
    expect(saved.status).toBe(200);
    const state = (await saved.json()).data;
    expect(state).toEqual({ ...selected.profile, revision: 20 });
    expect((await post(restore, key)).status).toBe(200);
    expect((await post(restore)).status).toBe(409);
    expect((await tryRead(current, 1)).status).toBe(409);
    expect((await read(state)).profile).toEqual({ ...current, revision: 20 });
    await save({ ...state, name: 'Subsequent change' });
    expect((await post(restore, key)).status).toBe(409);
    expect((await b.catalog()).profiles[0].name).toBe('Subsequent change');
  } finally {
    await b.close();
  }
}, 90000);

it('withdraws a new active copy into drafts with a verified origin and can restore activation without changing the source', async () => {
  const b = await setup();
  try {
    const { post, save, read, tryRead } = tools(b);
    const base = await save(profileDraft(b.accounts[0], 'Source'));
    const copy = await save(profileDraft(b.accounts[1], 'Copy'), base);
    expect((await b.catalog()).recovery?.[copy.id]).toEqual({
      revision: 1,
      copy: true,
    });
    expect((await tryRead(base, 0)).status).toBe(409);
    const paused = await read(copy, 0);
    expect(paused.profile).toEqual({ ...copy, draft: true });
    const pause = {
      action: 'save',
      profile: paused.profile,
      restoreVersion: 0,
    };
    expect(
      (await post({ ...pause, profile: { ...paused.profile, accounts: [] } }))
        .status,
    ).toBe(409);
    const response = await post(pause);
    expect(response.status).toBe(200);
    const draft = (await response.json()).data;
    expect(draft).toEqual({ ...copy, draft: true, revision: 2 });
    const switcher = () => b.call<{ id: string }[]>('workProfiles', {});
    expect((await switcher()).map((p) => p.id)).toEqual([base.id]);
    const activation = await read(draft, 1);
    expect(activation.profile).toEqual({ ...copy, revision: 2 });
    const back = await post({
      action: 'save',
      profile: activation.profile,
      restoreVersion: 1,
    });
    expect(back.status).toBe(200);
    expect((await switcher()).map((p) => p.id).sort()).toEqual(
      [base.id, copy.id].sort(),
    );
    const another = await save(
      profileDraft(b.accounts[1], 'Independent'),
      base,
    );
    await save({ ...base, name: 'New version' });
    expect((await b.catalog()).recovery?.[another.id]).toBeUndefined();
    expect((await tryRead(another, 0)).status).toBe(409);
    expect(
      (await b.catalog()).profiles.find((p) => p.id === another.id),
    ).toEqual(another);
    expect((await b.effects()).targets).toEqual([]);
  } finally {
    await b.close();
  }
}, 90000);

it('does not reattach the same account key after its original address was replaced', async () => {
  const b = await setup();
  try {
    const { save, tryRead, post, read } = tools(b);
    const base = await save(profileDraft(b.accounts[0], 'Private history'));
    const current = await save({ ...base, accounts: [] });
    const previous = await read(current);
    await b.app.database
      .query()
      .updateTable('mailAccounts')
      .set({ address: 'changed@example.test' })
      .where('id', '=', b.accounts[0])
      .execute();
    const denied = await tryRead(current);
    expect(denied.status).toBe(403);
    expect(await denied.text()).not.toContain(b.accounts[0]);
    expect(
      (
        await post({
          action: 'save',
          profile: previous.profile,
          restoreVersion: 1,
        })
      ).status,
    ).toBe(403);
    expect((await b.catalog()).profiles[0].accounts).toEqual([]);
  } finally {
    await b.close();
  }
}, 90000);

it('preserves later copy edits and rows, refuses active dependencies and respects the last published state even with a newer flow draft', async () => {
  const b = await setup();
  try {
    const { save, read, post, tryRead } = tools(b);
    const q = b.app.database.query(),
      ownerId = b.actor.user.id;
    const base = await save(profileDraft(b.accounts[0], 'Source'));
    const initial = await save(profileDraft(b.accounts[1], 'Copy'), base);
    const copy = await save({
      ...initial,
      name: 'Adjusted',
      subtitle: 'Keep me',
    });
    const hint = async () => (await b.catalog()).recovery?.[copy.id];
    expect(await hint()).toEqual({ revision: 2, copy: true, previous: true });
    const withdraw = await read(copy, 0);
    expect(withdraw.profile).toEqual({ ...copy, draft: true });
    expect((await read(copy, 1)).profile.name).toBe('Copy');
    const input = {
      action: 'save',
      profile: withdraw.profile,
      restoreVersion: 0,
    };
    const flowId = randomUUID(),
      now = new Date().toISOString();
    for (const [revision, profileId] of [
      [1, copy.id],
      [2, base.id],
    ] as const)
      await q
        .insertInto('officeFlowVersions')
        .values({
          id: randomUUID(),
          ownerId,
          flowId,
          revision,
          savedAt: now,
          definition: JSON.stringify({ profileId }),
        })
        .execute();
    const state = (sequence: number, status: string) =>
      q
        .insertInto('officeFlowStates')
        .values({
          ownerId,
          flowId,
          revision: 1,
          sequence,
          state: status,
          changedAt: now,
        })
        .execute();
    await state(1, 'active');
    expect(await hint()).toMatchObject({ inUse: true });
    expect((await post(input)).status).toBe(409);
    expect(
      (await post({ action: 'save', profile: withdraw.profile })).status,
    ).toBe(409);
    await state(2, 'paused');
    expect((await hint())?.inUse).toBeUndefined();
    const target = randomUUID();
    await q
      .insertInto('officeMessageTargets')
      .values({
        id: target,
        ownerId,
        accountId: b.accounts[1],
        messageId: randomUUID(),
        profileId: copy.id,
        operationId: randomUUID(),
        due: now,
        zone: 'UTC',
        at: now,
        revision: 1,
        selection: '{}',
      })
      .execute();
    expect((await hint())?.inUse).toBe(true);
    expect((await tryRead(copy, 0)).status).toBe(409);
    await q
      .deleteFrom('officeMessageTargets')
      .where('id', '=', target)
      .execute();
    const id = randomUUID();
    await q
      .insertInto('officeBusinessRecords')
      .values({
        id,
        ownerId,
        profileId: copy.id,
        scopeId: copy.scope,
        tableId: randomUUID(),
        revision: 3,
        schemaRevision: 2,
        name: 'Retained row',
        values: '{}',
      })
      .execute();
    const row = () =>
      q
        .selectFrom('officeBusinessRecords')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
    const before = await row();
    const result = await post(input);
    expect(result.status).toBe(200);
    const draft = (await result.json()).data;
    expect(draft).toEqual({ ...copy, draft: true, revision: 3 });
    expect(await row()).toEqual(before);
    const reactivate = await read(draft, 2);
    expect(
      (
        await post({
          action: 'save',
          profile: reactivate.profile,
          restoreVersion: 2,
        })
      ).status,
    ).toBe(200);
    expect(await row()).toEqual(before);
    expect((await b.catalog()).profiles).toEqual(
      expect.arrayContaining([base, { ...copy, revision: 4 }]),
    );
  } finally {
    await b.close();
  }
}, 90000);

it('reverses first subscription on a saved draft, then restores the same template, rejecting a changed origin', async () => {
  const b = await setup();
  try {
    const { save, post, read, tryRead } = tools(b);
    const source = await save(profileDraft(b.accounts[0], 'Template'));
    const draft = await save(
      { ...profileDraft(b.accounts[1], 'Independent'), draft: true },
      source,
    );
    const labelMap = { [source.labels[0].id]: draft.labels[0].id };
    const activation = await post({
      action: 'save',
      profile: { ...draft, draft: false },
      origin: {
        sourceId: source.id,
        sourceRevision: source.revision,
        template: { labelMap },
      },
    });
    expect(activation.status).toBe(200);
    const active = (await activation.json()).data;
    expect((await b.catalog()).templateLinks?.[draft.id]?.labelMap).toEqual(
      labelMap,
    );
    const undo = await read(active, 1);
    expect(undo).toMatchObject({
      template: true,
      link: { subscribed: false, name: source.name, revision: 1 },
      profile: { ...draft, revision: 2 },
    });
    const change = {
      action: 'save',
      profile: undo.profile,
      restoreVersion: 1,
      restoreTemplate: true,
    };
    expect((await post({ ...change, restoreTemplate: undefined })).status).toBe(
      409,
    );
    const response = await post(change);
    expect(response.status).toBe(200);
    const restored = (await response.json()).data;
    expect(restored).toEqual({ ...draft, revision: 3 });
    expect((await b.catalog()).templateLinks?.[draft.id]).toBeUndefined();
    const redo = await read(restored, 2);
    expect(redo).toMatchObject({
      link: { subscribed: true, name: source.name, revision: 1 },
      profile: { ...active, revision: 3 },
    });
    expect((await tryRead(restored, 1)).status).toBe(409);
    const repeated = await post({
      ...change,
      profile: redo.profile,
      restoreVersion: 2,
    });
    expect(repeated.status).toBe(200);
    expect((await b.catalog()).templateLinks?.[draft.id]?.labelMap).toEqual(
      labelMap,
    );
    const final = (await repeated.json()).data;
    await save({ ...source, name: 'Edited template' });
    expect((await tryRead(final, 3)).status).toBe(409);
    expect((await b.catalog()).profiles).toContainEqual(final);
  } finally {
    await b.close();
  }
}, 90000);

it('reverses a single saved edit without rolling back later choices, and protects overlapping edits even after the value returns', async () => {
  const b = await setup();
  try {
    const { save, post } = tools(b);
    const a = await save({
      ...profileDraft(b.accounts[0], 'Before'),
      domains: ['old.example.test'],
    });
    const extra = { ...a.labels[0], id: randomUUID(), name: 'Imported' };
    const changed = await save({
      ...a,
      name: 'After',
      labels: [{ ...a.labels[0], name: 'New label' }, extra],
      domains: ['new.example.test'],
    });
    const later = { ...a.labels[0], id: randomUUID(), name: 'Added later' };
    const head = await save({
      ...changed,
      subtitle: 'Independent edit',
      labels: [{ ...changed.labels[0], color: 'copper' }, extra, later],
      domains: [...changed.domains, 'later.example.test'],
    });
    const request = {
      action: 'previousProfile',
      id: a.id,
      revision: head.revision,
      version: 1,
      isolate: true,
    };
    const reviewed = await post(request);
    expect(reviewed.status).toBe(200);
    const data = (await reviewed.json()).data;
    expect(data).toMatchObject({ isolated: true, version: 1, retained: 1 });
    expect(data.profile).toEqual({
      ...head,
      name: 'Before',
      labels: [
        { ...a.labels[0], color: 'copper' },
        { ...extra, active: false },
        later,
      ],
      domains: ['old.example.test', 'later.example.test'],
    });
    const body = {
      action: 'save',
      profile: data.profile,
      isolate: true,
      restoreVersion: 1,
    };
    for (const wrong of [
      { ...body, isolate: undefined },
      { ...body, restoreVersion: undefined },
      { ...body, profile: { ...data.profile, subtitle: 'Forged' } },
      { ...request, version: 0 },
      { ...request, version: 2 },
    ]) {
      expect((await post(wrong)).status).toBe(409);
    }
    const key = Date.now() + '.' + randomUUID();
    const saved = await post(body, key);
    expect(saved.status).toBe(200);
    const state = (await saved.json()).data;
    expect(state).toEqual({ ...data.profile, revision: 4 });
    expect((await post(body, key)).status).toBe(200);
    const changedAgain = await save({ ...state, name: 'After' });
    expect(
      (await post({ ...request, revision: changedAgain.revision })).status,
    ).toBe(409);
    expect((await post(body, key)).status).toBe(409);
    const dependent = await save({
      ...changedAgain,
      labels: [
        changedAgain.labels[0],
        extra,
        { ...later, related: [extra.id] },
      ],
    });
    expect(
      (await post({ ...request, revision: dependent.revision, version: 4 }))
        .status,
    ).toBe(200);
    expect(
      (await post({ ...request, revision: dependent.revision, version: 3 }))
        .status,
    ).toBe(409);
    expect((await b.catalog()).profiles).toContainEqual(dependent);
  } finally {
    await b.close();
  }
}, 90000);

it('reverses only a template subscription and keeps the later subtitle and distinct label', async () => {
  const b = await setup();
  try {
    const { save, post } = tools(b);
    const source = await save(profileDraft(b.accounts[0], 'Base'));
    const copy = await save(profileDraft(b.accounts[1], 'Copy'), source);
    const labelMap = { [source.labels[0].id]: copy.labels[0].id };
    const subscribe = await post({
      action: 'save',
      profile: { ...copy, name: 'Subscribed' },
      origin: {
        sourceId: source.id,
        sourceRevision: 1,
        template: { labelMap },
      },
    });
    expect(subscribe.status).toBe(200);
    const active = (await subscribe.json()).data;
    const later = await save({
      ...active,
      subtitle: 'Later',
      labels: [
        ...active.labels,
        { ...active.labels[0], name: 'Independent', id: randomUUID() },
      ],
    });
    const request = {
      action: 'previousProfile',
      id: copy.id,
      revision: later.revision,
      version: 1,
      isolate: true,
    };
    const response = await post(request);
    expect(response.status).toBe(200);
    const preview = (await response.json()).data;
    expect(preview).toMatchObject({
      isolated: true,
      template: true,
      link: { subscribed: false },
      retained: 0,
    });
    expect(preview.profile).toEqual({ ...later, name: copy.name });
    const confirm = {
      action: 'save',
      isolate: true,
      restoreTemplate: true,
      restoreVersion: 1,
      profile: preview.profile,
    };
    expect(
      (await post({ ...confirm, restoreTemplate: undefined })).status,
    ).toBe(409);
    expect((await post(confirm)).status).toBe(200);
    const catalog = await b.catalog();
    expect(catalog.templateLinks?.[copy.id]).toBeUndefined();
    expect(catalog.profiles).toContainEqual({
      ...later,
      name: copy.name,
      revision: 4,
    });
    expect(catalog.profiles).toContainEqual(source);
  } finally {
    await b.close();
  }
}, 90000);

it('keeps new links on the same label while reversing a different relationship and rejects a later reattachment', async () => {
  const b = await setup();
  try {
    const { save, post } = tools(b);
    const start = profileDraft(b.accounts[0], 'Relations');
    const targets = ['Previous', 'First', 'Second'].map((name) => ({
      ...start.labels[0],
      kind: 'company',
      id: randomUUID(),
      name,
    }));
    const links = (p: Profile, ...indices: number[]) =>
      save({
        ...p,
        labels: [
          { ...p.labels[0], related: indices.map((i) => targets[i].id) },
          ...p.labels.slice(1),
        ],
      });
    const base = await save({
      ...start,
      labels: [{ ...start.labels[0], related: [targets[0].id] }, ...targets],
    });
    const first = await links(base, 1);
    const second = await links(first, 1, 2);
    const request = {
      action: 'previousProfile',
      id: base.id,
      version: 1,
      isolate: true,
    };
    const pending = await post({ ...request, revision: second.revision });
    expect(pending.status).toBe(200);
    const { profile } = (await pending.json()).data;
    expect(profile.labels[0].related).toEqual([targets[0].id, targets[2].id]);
    const result = await post({
      action: 'save',
      profile,
      isolate: true,
      restoreVersion: 1,
    });
    expect(result.status).toBe(200);
    const restored = (await result.json()).data;
    expect(restored.labels).toEqual(profile.labels);
    const again = await links(restored, 1, 2);
    expect((await post({ ...request, revision: again.revision })).status).toBe(
      409,
    );
    expect((await b.catalog()).profiles).toContainEqual(again);
  } finally {
    await b.close();
  }
}, 90000);

it('reviews the exact chain across repeated template changes and rejects unreviewed or stale crossings', async () => {
  const b = await setup();
  try {
    const { save, post, read } = tools(b);
    const source = await save(profileDraft(b.accounts[0], 'Original'));
    const copy = await save(profileDraft(b.accounts[1], 'First'), source);
    const local = await save({ ...copy, name: 'Local' });
    const mapping = { [source.labels[0].id]: copy.labels[0].id };
    const subscribe = await post({
      action: 'save',
      profile: { ...local, name: 'Subscribed' },
      origin: {
        sourceId: source.id,
        sourceRevision: 1,
        template: { labelMap: mapping },
      },
    });
    expect(subscribe.status).toBe(200);
    const subscribed = (await subscribe.json()).data;
    const undo = await read(subscribed);
    const independent = await post({
      action: 'save',
      profile: undo.profile,
      restoreTemplate: true,
      restoreVersion: 2,
    });
    expect(independent.status).toBe(200);
    const back = (await independent.json()).data;
    const next = await read(back);
    const redo = await post({
      action: 'save',
      profile: next.profile,
      restoreTemplate: true,
      restoreVersion: 3,
    });
    expect(redo.status).toBe(200);
    const head = await save({ ...(await redo.json()).data, subtitle: 'Later' });
    const request = {
      action: 'previousProfile',
      id: head.id,
      revision: head.revision,
      version: 1,
    };
    expect((await post(request)).status).toBe(409);
    const traced = { ...request, traceLinks: true };
    expect((await post({ ...traced, isolate: true })).status).toBe(409);
    const preview = await post(traced);
    expect(preview.status).toBe(200);
    const data = (await preview.json()).data;
    expect(data.transitions).toEqual(
      [4, 3, 2].map((version) => ({
        version,
        revision: 1,
        subscribed: version === 3,
      })),
    );
    expect(data.profile).toEqual({ ...copy, revision: 6 });
    expect(data.linkReview).toMatch(/^[a-f0-9]{64}$/);
    const confirm = {
      action: 'save',
      profile: data.profile,
      restoreTemplate: true,
      restoreVersion: 1,
      linkReview: data.linkReview,
    };
    for (const wrong of [
      { linkReview: undefined },
      { linkReview: '0'.repeat(64) },
      { restoreVersion: 2 },
      { restoreTemplate: undefined },
      { profile: { ...data.profile, subtitle: 'Wrong' } },
    ]) {
      expect((await post({ ...confirm, ...wrong })).status).toBe(409);
    }
    expect((await b.catalog()).profiles).toContainEqual(head);
    const key = Date.now() + '.' + randomUUID();
    const saved = await post(confirm, key);
    expect(saved.status).toBe(200);
    const restored = (await saved.json()).data;
    expect(restored).toEqual({ ...copy, revision: 7 });
    expect((await b.catalog()).templateLinks?.[head.id]).toBeUndefined();
    expect((await post(confirm, key)).status).toBe(200);
    const fresh = { ...traced, revision: 7, version: 3 };
    const rev = await post(fresh);
    expect(rev.status).toBe(200);
    const staged = (await rev.json()).data;
    await save({ ...source, subtitle: 'Changed source' });
    expect(
      (
        await post({
          ...confirm,
          restoreVersion: 3,
          profile: staged.profile,
          linkReview: staged.linkReview,
        })
      ).status,
    ).toBe(409);
    expect((await post(fresh)).status).toBe(409);
    expect((await b.catalog()).profiles).toContainEqual(restored);
  } finally {
    await b.close();
  }
}, 90000);

it('retains the live image across configuration recovery without storing deleted image bytes or accepting an unreviewed substitution', async () => {
  const b = await setup();
  try {
    const { save, post } = tools(b);
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=';
    const first = await save({
      ...profileDraft(b.accounts[0], 'Earlier'),
      logo: { png },
    });
    const edited = await save({ ...first, name: 'Renamed' });
    const remove = await post({
      action: 'save',
      profile: { ...edited, logo: undefined },
      removeLogoId: edited.logo!.id,
    });
    expect(remove.status).toBe(200);
    const erased = (await remove.json()).data;
    expect(erased.logo).toBeUndefined();
    const request = {
      action: 'previousProfile',
      id: first.id,
      revision: erased.revision,
    };
    const justLogo = await post(request);
    expect((await justLogo.json()).data).toMatchObject({
      unchanged: true,
      older: true,
      preserveLogo: true,
    });
    expect(
      (
        await post({
          action: 'save',
          profile: erased,
          restoreVersion: 2,
          preserveLogo: true,
        })
      ).status,
    ).toBe(409);
    const review = await post({ ...request, version: 1, isolate: true });
    expect(review.status).toBe(200);
    const preview = (await review.json()).data;
    expect(preview.profile).toEqual({ ...erased, name: first.name });
    expect(preview.preserveLogo).toBe(true);
    const confirm = {
      action: 'save',
      profile: preview.profile,
      restoreVersion: 1,
      isolate: true,
    };
    expect((await post(confirm)).status).toBe(409);
    expect(
      (
        await post({
          ...confirm,
          preserveLogo: true,
          profile: { ...preview.profile, logo: first.logo },
        })
      ).status,
    ).toBe(409);
    const result = await post({ ...confirm, preserveLogo: true });
    expect(result.status).toBe(200);
    const restored = (await result.json()).data;
    expect(restored.logo).toBeUndefined();
    const uploaded = await save({
      ...restored,
      logo: { png, hidden: true },
      subtitle: 'Changed with image',
    });
    const again = await post({
      ...request,
      revision: uploaded.revision,
      version: 2,
    });
    expect(again.status).toBe(200);
    const stage = (await again.json()).data;
    expect(stage.profile).toEqual({
      ...edited,
      logo: uploaded.logo,
      revision: uploaded.revision,
    });
    const stored = await post({
      action: 'save',
      restoreVersion: 2,
      preserveLogo: true,
      profile: stage.profile,
    });
    expect(stored.status).toBe(200);
    expect((await stored.json()).data.logo).toEqual(uploaded.logo);
    const entries = await b.app.database
      .query()
      .selectFrom('officeAssignmentLog')
      .select('effect')
      .execute();
    expect(JSON.stringify(entries)).not.toContain(png);
  } finally {
    await b.close();
  }
}, 90000);

it('bridges unchanged saves and rejects a modified image-free checkpoint before returning it', async () => {
  const b = await setup();
  try {
    const { save, post } = tools(b);
    const start = await save(profileDraft(b.accounts[0], 'First'));
    const edited = await save({ ...start, name: 'New' });
    const repeated = await save(edited);
    const read = {
      action: 'previousProfile',
      id: start.id,
      revision: repeated.revision,
    };
    expect((await (await post(read)).json()).data).toMatchObject({
      unchanged: true,
      older: true,
    });
    const across = await post({ ...read, version: 1 });
    expect((await across.json()).data.profile.name).toBe('First');
    const upload = await save({
      ...repeated,
      logo: {
        png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=',
      },
    });
    const q = b.app.database.query();
    const row = await q
      .selectFrom('officeAssignmentLog')
      .selectAll()
      .where('ownerId', '=', b.actor.user.id)
      .where(
        'target',
        '=',
        digest('profile-edit-v1', b.actor.user.id, start.id, 2),
      )
      .executeTakeFirstOrThrow();
    const entry =
      typeof row.effect === 'string' ? JSON.parse(row.effect) : row.effect;
    const changed = {
      ...entry,
      before: { ...entry.before, subtitle: 'Unexpected hidden text' },
    };
    await q
      .updateTable('officeAssignmentLog')
      .set({ effect: JSON.stringify(changed) })
      .where('id', '=', row.id)
      .execute();
    const response = await post({
      ...read,
      revision: upload.revision,
      version: 1,
    });
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain('Unexpected hidden text');
    expect((await b.catalog()).profiles).toContainEqual(upload);
  } finally {
    await b.close();
  }
}, 90000);
