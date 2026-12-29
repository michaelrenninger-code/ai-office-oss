// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import {
  flowVersion,
  saveFlow,
} from '../../server/providers/crm/office-flows.js';
import { flowProposalResult } from '../../server/providers/crm/office-flow-proposal.js';
import {
  data,
  editorSession,
  flows,
  mutate,
  origin,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
register();

it('checks native rules, source history and template identity on the same isolated flow', async () => {
  const app = await startEditorTestApp();
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  try {
    const session = await editorSession(app);
    const post = (path: string, body: unknown) =>
      mutate(session, flows + path, body);
    const profileName = 'Synthetische Bibliothek';
    const { profileId } = await data<{ profileId: string }>(
      await mutate(session, '/systemSettings/officeDirectory', {
        action: 'new',
        name: profileName,
        kind: 0,
        private: true,
        blank: true,
      }),
    );
    const q = app.database.query();
    const row = await q
      .selectFrom('officeProfileData')
      .select(['model', 'revision'])
      .where('profileId', '=', profileId)
      .executeTakeFirstOrThrow();
    const rule = {
      id: randomUUID(),
      kind: 'currency',
      key: 'Angebot',
      value: 'EUR',
      source: 'Fiktive Freigabe',
      scope: 'general',
      customerId: '',
      priority: 1,
      approved: true,
      until: '',
    };
    const privateRule = {
      ...rule,
      id: randomUUID(),
      scope: 'customer',
      customerId: 'example',
    };
    const revoked = {
      ...rule,
      id: randomUUID(),
      key: 'Veraltet',
      approved: false,
    };
    const update = async (value: string, revision: number) =>
      q
        .updateTable('officeProfileData')
        .set({
          revision: Number(row.revision) + revision,
          model: JSON.stringify({
            ...JSON.parse(String(row.model)),
            rules: [{ ...rule, value }, privateRule, revoked],
          }),
        })
        .where('profileId', '=', profileId)
        .where('ownerId', '=', session.user.id)
        .execute();
    await update('EUR', 1);
    const src = {
      id: randomUUID(),
      name: 'Hinweis',
      text: 'Fiktiver Hinweis',
      read: true,
      version: 1,
    };
    const recipe = {
      id: 'file',
      sources: [src],
      values: { knowledgeText: '' },
      prompts: ['Ursprung'],
      groups: [
        { name: 'Prüfung', shared: false, members: ['a@example.invalid'] },
      ],
    };
    const draft = saveFlow.parse({
      flowId: randomUUID(),
      expectedRevision: 0,
      definition: {
        name: 'Prüfung',
        profileId,
        profileName,
        kind: 'automation',
        start: 'manual',
        event: '',
        goals: ['O1'],
        mapping: [],
        instructions: 'Nur Vorschau',
        recipe,
        ruleIds: [rule.id],
      },
    });
    const audit = async (definition: object) =>
      data<{ code: string }[]>(await post('/audit', definition));
    const save = async (input: unknown) =>
      flowVersion.parse(await data(await post('', input)));
    const versions = async () =>
      flowVersion.array().parse(await data(await session.fetch(flows)));
    expect(await audit(draft.definition)).toEqual([]);
    for (const id of [privateRule.id, revoked.id, randomUUID()]) {
      const definition = { ...draft.definition, ruleIds: [id] };
      expect(await audit(definition)).toContainEqual(
        expect.objectContaining({ code: 'missingGrant' }),
      );
      expect((await post('', { ...draft, definition })).status).toBe(403);
    }
    expect(await audit({ ...draft.definition, goals: ['O5'] })).toContainEqual(
      expect.objectContaining({ code: 'missingGrant' }),
    );
    const key = Date.now() + '.' + randomUUID();
    const retry = () =>
      session.fetch(flows, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
          Origin: origin,
        },
        body: JSON.stringify(draft),
      });
    const first = flowVersion.parse(await data(await retry()));
    expect(flowVersion.parse(await data(await retry()))).toEqual(first);
    expect(first.definition.ruleStamp).toMatch(/^[a-f0-9]{64}$/);
    const current = (v: typeof first, patch: object = {}) => ({
      flowId: v.flowId,
      expectedRevision: v.revision,
      definition: { ...v.definition, ...patch },
    });
    const replace = (v: typeof first, source: typeof src) =>
      current(v, { recipe: { ...recipe, sources: [source] } });
    const revised = { ...src, version: 2, text: 'Fassung zwei' };
    const next = replace(first, revised);
    for (const command of [
      current(first, { kind: 'workflow' }),
      current(first, { recipe: { ...recipe, id: 'other' } }),
      current(first, { recipe: undefined }),
      replace(first, { ...revised, version: 1 }),
    ]) {
      expect((await post('', command)).status).toBe(409);
    }
    for (const body of [
      next,
      current(first, { ruleIds: [], ruleStamp: undefined }),
      current(first, { recipe: { ...recipe, groups: [] } }),
    ]) {
      expect(
        (
          await post('/proposal', {
            ...body,
            changes: { name: 'Andere Änderung' },
          })
        ).status,
      ).toBe(409);
    }
    const offered = {
      ...current(first),
      changes: { name: 'Neue Beschreibung' },
    };
    const reviewed = flowProposalResult.parse(
      await data(await post('/proposal', offered)),
    );
    expect(reviewed.proof).toBeTruthy();
    const second = await save(next);
    expect(second.definition.recipe?.sources).toEqual([revised]);
    expect(
      (
        await post('/proposal/save', {
          ...offered,
          proof: reviewed.proof,
          confirm: true,
        })
      ).status,
    ).toBe(409);
    expect((await post('', replace(second, src))).status).toBe(409);
    const locked = { ...revised, read: false };
    const third = await save(replace(second, locked));
    expect(
      (
        await post(
          '',
          replace(third, { ...revised, version: 3, text: 'Überschrieben' }),
        )
      ).status,
    ).toBe(409);
    const restored = await save(replace(third, revised));
    expect(restored.definition.recipe?.sources).toEqual([revised]);
    const removed = await save(
      current(restored, { recipe: { ...recipe, sources: [] } }),
    );
    expect((await post('', replace(removed, src))).status).toBe(409);
    const pending = { ...current(removed), changes: { name: 'Noch offen' } };
    const approval = flowProposalResult.parse(
      await data(await post('/proposal', pending)),
    );
    await update('CHF', 2);
    expect([403, 409]).toContain((await retry()).status);
    expect([403, 409]).toContain(
      (
        await post('/proposal/save', {
          ...pending,
          confirm: true,
          proof: approval.proof,
        })
      ).status,
    );
    expect(await audit(removed.definition)).toContainEqual(
      expect.objectContaining({ code: 'missingGrant' }),
    );
    expect([403, 409]).toContain((await post('', current(removed))).status);
    expect([403, 409]).toContain(
      (
        await post('/proposal', {
          ...current(removed),
          changes: { name: 'Alte Bindung' },
        })
      ).status,
    );
    const refreshed = await save(current(removed, { ruleStamp: undefined }));
    expect(refreshed.definition.ruleStamp).not.toEqual(
      first.definition.ruleStamp,
    );
    const replacement = await save({
      ...draft,
      flowId: randomUUID(),
      definition: {
        ...draft.definition,
        recipe: { id: 'mark', values: {} },
        name: 'Neue Vorlage',
      },
    });
    const history = await versions();
    expect(
      history.find((v) => v.flowId === first.flowId && v.revision === 1)
        ?.definition,
    ).toEqual(first.definition);
    expect(history.filter((v) => v.flowId === first.flowId)).toHaveLength(6);
    expect(
      history.find((v) => v.flowId === replacement.flowId)?.definition.recipe
        ?.id,
    ).toBe('mark');
    expect(history.every((v) => !v.active)).toBe(true);
    expect(offline).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    await app.close();
  }
}, 90000);
