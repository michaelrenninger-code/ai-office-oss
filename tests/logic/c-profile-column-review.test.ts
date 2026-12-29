// @vitest-environment node
import { register } from 'tsx/esm/api';
import { it, expect, vi } from 'vitest';
import { profileModel } from '../../server/providers/crm/office-profile.js';
import { jsonValue } from '../../server/providers/crm/values.js';
import { profileReview } from '../../server/providers/crm/c-profile-planner.js';
import { profile } from '../../server/providers/crm/c-profile.js';
import {
  data,
  editorSession,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { provisionSyntheticSeller } from './acquisition-owner.js';
import { z } from 'zod';
register();

it('reviews all 13 profile column types and reopens stable options and related tables after edits', async () => {
  const app = await startEditorTestApp();
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  try {
    const session = await editorSession(app);
    await provisionSyntheticSeller(session);
    const scope = 'a'.repeat(64);
    const q = app.database.query();
    await q
      .insertInto('officeAcqMandates')
      .values({
        id: scope,
        slug: 'synthetic-columns',
        label: 'Synthetische Sammlung',
        ownerId: session.user.id,
        programIndustries: '[]',
      })
      .execute();
    const post = (body: unknown) =>
      mutate(session, '/workspace/profileDesk', body);
    const read = async (body: unknown) => data(await post(body));
    const scalar = [
      'Text',
      'Datum',
      'Datum und Uhrzeit',
      'Ja/Nein',
      'E-Mail',
      'Betrag',
      'Ganzzahl',
      'Dezimalzahl',
      'Zahl',
    ].map((type, i) => ({
      kind: 'field',
      key: 'f' + i,
      name: 'Spalte ' + i,
      type,
      related: ['items'],
      ...(type === 'Dezimalzahl' && {
        settings: {
          fieldEN: 'Weight',
          measure: { version: 1, original: 'kg', display: 't', precision: 3 },
        },
      }),
    }));
    const typed = [
      { name: 'Preis', type: 'Währung', settings: { currency: 'EUR' } },
      {
        name: 'Ausleihe',
        type: 'Beziehung',
        settings: { relation: 'Leihstellen' },
      },
      {
        name: 'Bestand',
        type: 'Auswahlliste',
        settings: {
          labels: ['Im Haus', 'Verliehen'],
          initialLabels: ['Im Haus'],
        },
      },
      {
        name: 'Material',
        type: 'Mehrfachauswahl',
        settings: {
          labels: ['Leinen', 'Baumwolle', 'Seide'],
          initialLabels: ['Seide', 'Leinen'],
        },
      },
    ].map((item, i) => ({
      ...item,
      key: 't' + i,
      kind: 'field',
      related: ['items'],
    }));
    const areas = [
      { kind: 'area', key: 'items', name: 'Sammlung' },
      { kind: 'area', key: 'locations', name: 'Leihstellen' },
      {
        kind: 'field',
        key: 'location',
        name: 'Ort',
        related: ['locations'],
        type: 'Text',
      },
    ];
    const command = (fields: unknown[]) => ({
      action: 'reviewProfilePlan',
      scope,
      proposal: { name: 'Museum', labels: [...areas, ...fields] },
    });
    for (const field of [
      { ...typed[0], settings: undefined },
      { ...typed[1], settings: { relation: 'Unbekannt' } },
      { ...typed[2], settings: { labels: ['Gleich', 'gleich'] } },
      {
        ...typed[2],
        settings: { labels: ['Alt', 'Neu'], initialLabels: ['Alt', 'Neu'] },
      },
      {
        ...typed[3],
        settings: { labels: ['Leinen'], initialLabels: ['Unklar'] },
      },
      { ...scalar[0], settings: { currency: 'EUR' } },
    ])
      expect(await read(command([field]))).toEqual({ status: 'blocked' });
    const review = await read(command([...scalar, ...typed]));
    const schema = z.object({ profile, review: profileReview });
    const original = schema.parse(
      z.object({ choices: z.array(schema) }).parse(review).choices[0],
    );
    const { columns, context } = original.review;
    expect(new Set(columns.map((c) => c.type)).size).toBe(13);
    const find = (type: string) => columns.find((c) => c.type === type)!;
    const multi = find('Mehrfachauswahl').settings!.items!;
    const relation = find('Beziehung').settings!.relationId;
    const before = original.profile;
    const edited = {
      ...before,
      labels: before.labels.map((l) =>
        l.id === relation ? { ...l, name: 'Partnerhäuser' } : l,
      ),
    };
    const recheck = {
      action: 'recheckProfilePlan',
      profile: edited,
      context,
      columns: [...columns].reverse(),
    };
    const collision = structuredClone(recheck);
    collision.columns.find(
      (c) => c.type === 'Auswahlliste',
    )!.settings!.items![0].id = multi[0].id;
    expect((await post(collision)).status).toBe(409);
    const checked = schema.parse(await read(recheck));
    expect(checked.review.columns).toEqual(recheck.columns);
    expect(
      (await post({ action: 'save', profile: edited, review: original.review }))
        .status,
    ).toBe(409);
    const saved = profile.parse(await read({ action: 'save', ...checked }));
    expect(saved.draft).toBe(true);
    const row = await q
      .selectFrom('officeProfileData')
      .select('model')
      .where('profileId', '=', saved.id)
      .executeTakeFirstOrThrow();
    const tables = profileModel.parse(jsonValue(row.model)).tables;
    const fields = tables.flatMap((t) => t.fields);
    expect(fields.every((f) => f.read && !f.write)).toBe(true);
    expect(fields.map((f) => f.id).sort()).toEqual(
      columns.map((c) => c.id).sort(),
    );
    expect(fields.find((f) => f.type === 'Beziehung')?.options).toMatchObject({
      relation: 'Partnerhäuser',
      relationTableId: relation,
    });
    expect(fields.find((f) => f.type === 'Währung')?.options?.currency).toBe(
      'EUR',
    );
    expect(
      fields.find((f) => f.type === 'Mehrfachauswahl')?.options?.selection,
    ).toEqual({
      version: 1,
      items: multi.map(({ id, label }) => ({ id, label })),
      initialIds: multi.filter((i) => i.initial).map((i) => i.id),
      recordIds: [],
    });
    expect(fields.find((f) => f.type === 'Dezimalzahl')?.options).toMatchObject(
      {
        fieldEN: 'Weight',
        measure: { original: 'kg', display: 't', precision: 3 },
      },
    );
    const long = Array.from({ length: 32 }, (_, i) => ({
      name: 'Position ' + (i + 1),
      type: 'Text',
    }));
    const request = (columns: typeof long) => ({
      action: 'reviewProfilePlan',
      scope,
      proposal: {
        name: 'Synthetische Sammlung',
        areas: [{ name: 'Materialliste', fields: columns }],
      },
    });
    const {
      choices: [joined],
    } = await read(request(long));
    expect(
      joined.parts.map((p: { fieldIds: string[] }) => p.fieldIds.length),
    ).toEqual([31, 1]);
    expect(joined.parts[0].areaId).toBe(joined.parts[1].areaId);
    const proposed = schema.parse(joined);
    expect(proposed.review.columns.map((c) => c.id)).toEqual([
      ...joined.parts[0].fieldIds,
      ...joined.parts[1].fieldIds,
    ]);
    expect(proposed.profile.labels.at(-1)?.name).toBe('Position 32');
    const beforeSave = await q
      .selectFrom('officeProfileData')
      .select('profileId')
      .execute();
    expect(beforeSave).toHaveLength(1);
    expect(await read(request([...long.slice(0, 31), long[0]]))).toEqual({
      status: 'blocked',
    });
    expect(
      (
        await post(
          request(
            Array.from({ length: 121 }, (_, i) => ({
              name: 'X' + i,
              type: 'Text',
            })),
          ),
        )
      ).status,
    ).toBe(400);
    const { context: ctx, columns: all } = proposed.review;
    const corrections = {
      action: 'recheckProfilePlan',
      profile: proposed.profile,
      context: ctx,
      columns: all,
    };
    expect(
      (await post({ ...corrections, columns: all.slice(0, 31) })).status,
    ).toBe(409);
    const verified = schema.parse(await read(corrections));
    const final = profile.parse(await read({ action: 'save', ...verified }));
    const stored = await q
      .selectFrom('officeProfileData')
      .select('model')
      .where('profileId', '=', final.id)
      .executeTakeFirstOrThrow();
    const rows = profileModel.parse(jsonValue(stored.model)).tables;
    expect(rows).toHaveLength(1);
    expect(rows[0].fields.map((f) => f.id)).toEqual(all.map((c) => c.id));
    expect(rows[0].fields.every((f) => f.read && !f.write)).toBe(true);
    expect(offline).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    await app.close();
  }
}, 60000);
