// @vitest-environment node
import { register } from 'tsx/esm/api';
import { samplePdf } from './office-beleg-fixtures.js';
import { createHash, randomUUID } from 'node:crypto';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { it, expect, vi } from 'vitest';
import {
  editorSession,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { caseColumns } from '../../client/pages/settings/office-case-mapping.js';
import {
  caseMappingText,
  type MappingKey,
} from '../../client/locales/office-case-mapping.js';
import { caseDay } from '../../client/pages/settings/office-case-day.js';
register();

async function data(response: Promise<Response>) {
  const result = await response;
  const payload = await result.json();
  expect({ status: result.status, payload }).toMatchObject({ status: 200 });
  return payload.data;
}

it('P05 binds an activated plan to the same date column and switches back to an inaccessible draft', async () => {
  const app = await startEditorTestApp();
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(Error('offline'));
  try {
    const session = await editorSession(app);
    const scope = 'a'.repeat(64);
    const desk = '/workspace/profileDesk';
    const native = '/systemSettings/officeProfile';
    const post = (path: string, body: unknown) => mutate(session, path, body);
    const run = (body: unknown) => data(post(desk, body));
    await app.database
      .query()
      .insertInto('officeAcqMandates')
      .values({
        id: scope,
        slug: 'case-test',
        label: 'Verein',
        ownerId: session.user.id,
        programIndustries: '[]',
      })
      .execute();
    const plan = await run({
      action: 'reviewProfilePlan',
      scope,
      proposal: {
        name: 'Werkstatt',
        labels: [
          { key: 'repairs', name: 'Reparatur', kind: 'area', related: ['due'] },
          { key: 'due', name: 'Rückgabe', kind: 'field', type: 'Datum' },
        ],
      },
    });
    const { profile, review } = plan.choices[0];
    const draft = await run({ action: 'save', profile, review });
    const profileId = draft.id;
    const read = () => session.fetch(native + '?profileId=' + profileId);
    const cases = (profileRevision: number) => ({
      action: 'profileModules',
      profileId,
      profileRevision,
      module: 'cases',
    });
    expect((await read()).status).toBe(403);
    expect((await post(desk, cases(draft.revision))).status).toBe(403);
    const active = await run({
      action: 'save',
      profile: { ...draft, draft: false },
    });
    const rights = (actions: string, role = 'Eigentümer') =>
      app.application.container
        .resolve(userPreferencesServiceToken)
        .set(session.user.id, profileRightsKey(profileId), {
          'Rolle der Testperson': role,
          'Aktionen je Profil': actions,
        });
    await rights('Tabelle lesen, Tabelle ändern, Anhänge');
    const source = (await data(read())).model.tables[0];
    const column = source.fields[0];
    expect(column).toMatchObject({
      id: draft.labels[1].id,
      type: 'Datum',
      read: true,
      write: false,
    });
    const options = {
      fieldEN: 'returnDate',
      choices: '',
      mandatory: false,
      initial: '',
      relation: '',
      legacy: false,
      visible: ['Leitung'],
      currency: '',
      recordValue: '2027-01-02',
    };
    const revise = (revision: number, recordValue: string) =>
      data(
        post(native, {
          profileId,
          revision,
          change: {
            action: 'reviseColumn',
            table: source.id,
            field: column.id,
            name: column.name,
            options: { ...options, recordValue },
          },
        }),
      );
    const withDate = await revise(active.revision, options.recordValue);
    const table = withDate.model.tables[0];
    const input = {
      subject: 'Reparatur R-3',
      purpose: 'Rückgabe prüfen',
      source: 'Auftrag-3',
      day: '2025-03-03',
      version: 'v2',
      section: 'Seite 4',
      expires: '2099-01-01',
    };
    const text = caseMappingText('de');
    const build = (id: string) =>
      caseColumns(
        profileId,
        table,
        id,
        input,
        randomUUID,
        (k) => 'Akte · ' + text(k as MappingKey),
      );
    expect(build(randomUUID())).toEqual([]);
    const extra = build(column.id);
    expect(extra.every((f) => f.read && !f.write)).toBe(true);
    const tables = [{ ...table, fields: [...table.fields, ...extra] }];
    const revision = withDate.revision;
    expect(
      await data(post(native + '/probe', { profileId, revision, tables })),
    ).toMatchObject({ revision });
    expect((await run(cases(revision))).cases).toEqual([]);
    const linked = await data(
      post(native, {
        profileId,
        revision,
        change: { action: 'schema', tables },
      }),
    );
    expect((await post(desk, cases(revision))).status).toBe(409);
    const reopened = (await run({ action: 'catalog' })).profiles[0];
    expect(reopened.revision).toBe(linked.revision);
    const rows = (await run(cases(reopened.revision))).cases;
    expect(rows).toMatchObject([
      {
        id: table.id,
        profile: profileId,
        source: input.source,
        section: input.section,
        deadline: { id: column.name, day: options.recordValue },
      },
    ]);
    expect(caseDay(rows, '2027-01-02', false).items[0].status).toBe('today');
    const correction = await revise(linked.revision, '2027-02-01');
    const open = () => run(cases(correction.revision));
    expect((await open()).cases[0].deadline.day).toBe('2027-02-01');
    await rights('Tabelle lesen');
    expect((await open()).cases).toEqual([]);
    await rights('Tabelle lesen, Anhänge', 'Team');
    expect((await open()).cases).toEqual([]);
    await rights('Tabelle lesen, Anhänge');
    expect((await open()).cases).toHaveLength(1);
    await rights('Tabelle lesen');
    const files = { ...cases(correction.revision), caseFiles: true };
    expect((await post(desk, files)).status).toBe(403);
    await rights('Tabelle lesen, Tabelle ändern, Anhänge');
    const historyId = randomUUID();
    const id = randomUUID();
    const version = 'b'.repeat(64);
    const bytes = samplePdf('Frist: 01.02.2027');
    const payload = JSON.stringify({
      base64: bytes.toString('base64'),
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
    const db = app.database.query();
    await db
      .insertInto('officeProfileHistory')
      .values({
        id: historyId,
        ownerId: session.user.id,
        sourceId: randomUUID(),
        profileId,
        sourceOperation: randomUUID(),
        target: 'a'.repeat(64),
        mode: 'copy',
        createdAt: new Date().toISOString(),
        snapshot: JSON.stringify({
          subject: 'Test',
          address: 'test@example.invalid',
          received: new Date().toISOString(),
          body: 'Private',
        }),
      })
      .execute();
    await db
      .insertInto('officeProfileAttachments')
      .values({
        id,
        historyId,
        source: 'c'.repeat(64),
        version,
        name: 'Test.pdf',
        size: bytes.length,
        payload,
      })
      .execute();
    expect((await run(files)).caseFiles).toEqual([
      { id, version, name: 'Test.pdf' },
    ]);
    const attach = async (
      revision: number,
      key: string,
      recordValue: string,
    ) => {
      const field = extra.find((f) => f.options.fieldEN === 'case.' + key)!;
      return (
        await data(
          post(native, {
            profileId,
            revision,
            change: {
              action: 'reviseColumn',
              table: source.id,
              field: field.id,
              name: field.name,
              options: { ...field.options, recordValue },
            },
          }),
        )
      ).revision;
    };
    let next = await attach(correction.revision, 'source', 'archive:' + id);
    expect((await run(cases(next))).cases[0].evidenceIssue).toBe('missing');
    next = await attach(next, 'version', version);
    expect((await run(cases(next))).cases[0].evidenceIssue).toBe('location');
    next = await attach(next, 'section', '1');
    const checked = (await run(cases(next))).cases;
    expect(checked[0].proof).toEqual({ name: 'Test.pdf', pages: [1] });
    expect(caseDay(checked, '2027-02-01', false).items[0].status).toBe('today');
    next = (await revise(next, '2027-02-03')).revision;
    const mismatch = (await run(cases(next))).cases;
    expect(mismatch[0].evidenceIssue).toBe('mismatch');
    expect(caseDay(mismatch, '2027-02-01', false).items[0]).toMatchObject({
      status: 'review',
      due: undefined,
    });
    // Keep the existing document binding while removing the deadline mapping.
    // The real case read must still expose the exact copy and its location.
    for (const key of ['deadlineField', 'deadlineState']) {
      const field = extra.find((f) => f.options.fieldEN === 'case.' + key)!;
      next = (
        await data(
          post(native, {
            profileId,
            revision: next,
            change: {
              action: 'reviseColumn',
              table: source.id,
              field: field.id,
              name: field.name,
              options: { ...field.options, fieldEN: key },
            },
          }),
        )
      ).revision;
    }
    const [document] = (await run(cases(next))).cases;
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    expect(document).toMatchObject({
      source: 'archive:' + id,
      version,
      section: '1',
      proof: { name: 'Test.pdf', pages: [1] },
      copyDigest: sha256,
    });
    expect(document.deadline).toBeUndefined();
    expect(document.evidenceIssue).toBeUndefined();
    expect(caseDay([document], '2027-02-01', false).items).toEqual([]);
    const exact = {
      ...cases(next),
      caseOriginal: { rowId: document.id, fileId: id, version, digest: sha256 },
    };
    expect((await run(exact)).caseOriginal).toEqual({
      name: 'Test.pdf',
      base64: bytes.toString('base64'),
    });
    await db
      .updateTable('officeProfileHistory')
      .set({ mode: 'share' })
      .where('id', '=', historyId)
      .execute();
    const detached = await run(cases(next));
    expect(detached.cases[0].evidenceIssue).toBe('missing');
    expect(detached.cases[0].proof).toBeUndefined();
    expect((await post(desk, exact)).status).toBe(403);
    expect((await run({ ...cases(next), caseFiles: true })).caseFiles).toEqual(
      [],
    );
    await rights('Tabelle lesen');
    expect((await run(cases(next))).cases).toEqual([]);
    // E-3.08. Five independent case bindings, served by the real copy reader.
    await rights('Tabelle lesen, Tabelle ändern, Anhänge');
    await db
      .updateTable('officeProfileHistory')
      .set({ mode: 'copy' })
      .where('id', '=', historyId)
      .execute();
    const saved = (await data(read())).model
      .tables[0] as (typeof tables)[number];
    const copies = Array.from({ length: 4 }, (_, i) => ({
      id: randomUUID(),
      historyId,
      source: String(i + 1).repeat(64),
      version,
      name: 'Anlage ' + (i + 2) + '.pdf',
      size: bytes.length,
      payload,
    }));
    for (const file of copies)
      await db.insertInto('officeProfileAttachments').values(file).execute();
    const more = copies.map((file, i) => ({
      ...saved,
      id: randomUUID(),
      name: 'Beleg ' + (i + 2),
      fields: saved.fields.map((field: (typeof extra)[number]) => ({
        ...field,
        id: randomUUID(),
        options: {
          ...field.options,
          ...(field.options.fieldEN === 'case.source' && {
            recordValue: 'archive:' + file.id,
          }),
        },
      })),
    }));
    const added = await data(
      post(native, {
        profileId,
        revision: next,
        change: { action: 'schema', tables: [saved, ...more] },
      }),
    );
    const query = cases(added.revision);
    const five = await run(query);
    expect(five.cases).toHaveLength(5);
    expect(five.canReviewCopies).toBe(true);
    expect(
      five.cases
        .slice(0, 4)
        .every((r: { copyDigest?: string }) => r.copyDigest === sha256),
    ).toBe(true);
    const last = five.cases[4];
    expect(last.evidenceIssue).toBe('pending');
    expect(last.proof).toBeUndefined();
    expect(last.copyDigest).toBeUndefined();
    const prioritized = await run({ ...query, reviewCopy: last.id });
    expect(prioritized.cases[4]).toMatchObject({
      id: last.id,
      copyDigest: sha256,
      proof: { pages: [1] },
    });
    expect(prioritized.cases[3].evidenceIssue).toBe('pending');
    const original = {
      ...query,
      caseOriginal: {
        rowId: last.id,
        fileId: last.source.slice(8),
        version,
        digest: sha256,
      },
    };
    expect((await run(original)).caseOriginal.base64).toBe(
      bytes.toString('base64'),
    );
    expect(
      (await post(desk, { ...query, reviewCopy: randomUUID() })).status,
    ).toBe(403);
    await rights('Tabelle lesen');
    expect((await post(desk, original)).status).toBe(403);
    expect((await post(desk, { ...query, reviewCopy: last.id })).status).toBe(
      403,
    );
    const current = (await run({ action: 'catalog' })).profiles[0];
    const paused = await run({
      action: 'save',
      profile: { ...current, draft: true },
    });
    expect((await read()).status).toBe(403);
    expect((await post(desk, cases(paused.revision))).status).toBe(403);
    expect(offline).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    await app.close();
  }
}, 180000);
