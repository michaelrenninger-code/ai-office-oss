// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { authorizationToken } from '@nocobase/app-plugin-authorization/server';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { mutationDigest } from '@nocobase/app-server/router';
import { databaseManagerToken } from '@nocobase/db';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { sourceDefaults } from '../../client/pages/settings/office-draft.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import type {
  officeProfileField,
  profileView,
} from '../../server/providers/crm/office-profile.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import {
  editorSession,
  mutate,
  origin,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { mailContextData as data } from './helpers/coding06-mail-context.js';

register();

type Field = z.infer<typeof officeProfileField>;
type View = z.infer<typeof profileView>;
type App = Awaited<ReturnType<typeof startEditorTestApp>>;
type Session = Awaited<ReturnType<typeof editorSession>>;
const endpoint = '/systemSettings/officeProfile';
const exactTonne = {
  ok: true,
  value: '1.000',
  unit: 't',
  numerator: '1',
  denominator: '1',
  rounded: false,
};
const almostTonne = {
  ...exactTonne,
  numerator: '9999',
  denominator: '10000',
  rounded: true,
};

const base: NonNullable<Field['options']> = {
  fieldEN: '',
  choices: '',
  currency: '',
  relation: '',
  mandatory: false,
  initial: '',
  recordValue: '',
  visible: ['Leitung', 'Vertrieb'],
  legacy: false,
};

const amount = (
  name: string,
  original: 'kg' | 't',
  recordValue: string,
): Field => ({
  id: randomUUID(),
  name,
  type: 'Dezimalzahl',
  read: true,
  write: true,
  options: {
    ...base,
    recordValue,
    measure: { version: 1, original, display: 't', precision: 3 },
  },
});

const calculated = (
  name: string,
  operator: 'add' | 'subtract',
  left: Field,
  right: Field,
  precision = 3,
): Field => ({
  id: randomUUID(),
  name,
  type: 'Formel',
  read: true,
  write: false,
  options: {
    ...base,
    formula: {
      version: 1,
      operator,
      left: left.id,
      right: right.id,
      result: 'decimal',
      unit: 't',
      precision,
      rounding: 'halfAwayFromZero',
    },
  },
});

const readProfile = (person: Session, profileId: string) =>
  data<View>(person.fetch(endpoint + '?profileId=' + profileId));

function profileCommand(profileId: string, revision: number, change: object) {
  return {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
    },
    body: JSON.stringify({ profileId, revision, change }),
  };
}

async function startFixture() {
  const app = await startEditorTestApp();
  try {
    const owner = await editorSession(app);
    const db = app.database.query();
    const profileId = randomUUID();
    const scope = randomUUID().replaceAll('-', '').repeat(2);
    await db
      .insertInto('officeAcqMandates')
      .values({
        id: scope,
        slug: 'coding06-formula',
        ownerId: owner.user.id,
        label: 'Synthetisches Feldmandat',
        programIndustries: '[]',
      })
      .execute();
    await db
      .insertInto('officeProfileBindings')
      .values({
        id: profileId,
        scope,
        ownerId: owner.user.id,
        revision: 1,
        config: JSON.stringify({ id: profileId, scope, draft: false }),
      })
      .execute();

    const prefs = app.application.container.resolve(
      userPreferencesServiceToken,
    );
    const setRights = (
      role: 'Eigentümer' | 'Leser' = 'Eigentümer',
      actions = 'Tabelle lesen, Tabelle ändern, Anhänge, Preis',
    ) =>
      prefs.set(owner.user.id, profileRightsKey(profileId), {
        'Rolle der Testperson': role,
        'Aktionen je Profil': actions,
      });
    await setRights();

    const delivery = amount('Lieferung', 'kg', '400');
    delivery.options!.visible = ['Leitung'];
    const extra = amount('Nachtrag', 't', '0,6');
    // Finance bindings are redacted independently of field visibility.
    extra.options!.fieldEN = 'case.minor';
    const target = amount('Mengenlimit', 't', '1');
    const sum = calculated('Gesamtgewicht', 'add', delivery, extra);
    const difference = calculated('Abstand', 'subtract', sum, target, 4);
    const table = {
      id: randomUUID(),
      kind: 'Eigene Tabelle',
      name: 'Abnahme Mengen',
      fields: [delivery, extra, target, sum, difference],
    };
    const schema = { action: 'schema', tables: [table] };
    const send = (revision: number, change: object) =>
      mutate(owner, endpoint, { profileId, revision, change });
    const edit = (value: string, name = delivery.name) => ({
      action: 'reviseColumn',
      table: table.id,
      field: delivery.id,
      name,
      options: { ...delivery.options, recordValue: value },
    });
    return {
      app,
      owner,
      profileId,
      scope,
      setRights,
      delivery,
      extra,
      target,
      sum,
      difference,
      table,
      schema,
      send,
      edit,
      read: () => readProfile(owner, profileId),
    };
  } catch (error) {
    await app.close();
    throw error;
  }
}

async function withFixture(
  run: (fixture: Awaited<ReturnType<typeof startFixture>>) => Promise<void>,
) {
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline fixture'));
  let fixture: Awaited<ReturnType<typeof startFixture>> | undefined;
  try {
    fixture = await startFixture();
    await run(fixture);
    expect(offline).not.toHaveBeenCalled();
  } finally {
    try {
      await fixture?.app.close();
    } finally {
      offline.mockRestore();
    }
  }
}

it('uses own currency fields in reports without converting or re-denominating the originals', async () => {
  await withFixture(async ({ owner, profileId, send, table, setRights }) => {
    const money = (name: string, currency: string): Field => ({
      id: randomUUID(),
      name,
      type: 'Währung',
      read: true,
      write: true,
      options: { ...base, currency },
    });
    const first = money('Berechneter Betrag', 'EUR');
    const fee = money('Gebühr', 'EUR');
    fee.options!.fieldEN = 'case.minor';
    const foreign = money('Fremdwährungsbetrag', 'USD');
    const total = calculated('Gesamtbetrag', 'add', first, fee, 2);
    total.options!.formula!.unit = 'EUR';
    const mixed = calculated('Gemischte Beträge', 'add', first, foreign, 2);
    mixed.options!.formula!.unit = 'EUR';
    const fields = [first, fee, foreign, total, mixed];
    const { revision } = await data<View>(
      send(0, { action: 'schema', tables: [{ ...table, fields }] }),
    );
    const records = endpoint + '/businessRecords';
    const amounts = {
      [first.id]: '000,105',
      [fee.id]: '0.1',
      [foreign.id]: '15.25',
    };
    const { id: recordId } = await data<{ id: string }>(
      mutate(owner, records, {
        profileId,
        tableId: table.id,
        schemaRevision: revision,
        revision: 0,
        name: 'Synthetische Rechnung',
        values: amounts,
      }),
    );
    const query = new URLSearchParams({
      profileId,
      tableId: table.id,
      view: 'records',
      recordId,
    });
    const report = () =>
      data<{ rows: { fieldId: string; result: unknown }[] }>(
        owner.fetch(endpoint + '/formulaResults?' + query),
      );
    const rows = new Map(
      (await report()).rows.map(({ fieldId, result }) => [fieldId, result]),
    );
    expect(rows.get(total.id)).toEqual({
      ok: true,
      unit: 'EUR',
      value: '0.21',
      rounded: true,
      numerator: '41',
      denominator: '200',
    });
    expect(rows.get(mixed.id)).toEqual({ ok: false, error: 'unit' });
    expect(
      await data(
        owner.fetch(
          records +
            '?' +
            new URLSearchParams({ profileId, tableId: table.id, recordId }),
        ),
      ),
    ).toMatchObject({ rows: [{ id: recordId, values: amounts }] });

    await data(
      send(revision, {
        action: 'reviseColumn',
        table: table.id,
        field: first.id,
        name: first.name,
        options: { ...first.options, currency: 'USD' },
      }),
      409,
    );
    await setRights('Eigentümer', 'Tabelle lesen, Tabelle ändern, Anhänge');
    expect(
      (await report()).rows.some(({ fieldId }) => fieldId === total.id),
    ).toBe(false);
  });
}, 60_000);

it('retains the confirmed exchange basis in saved reports and exports without altering either amount', async () => {
  await withFixture(async ({ owner, profileId, send, table, setRights }) => {
    const local: Field = {
      id: randomUUID(),
      name: 'Synthetischer Eurobetrag',
      type: 'Währung',
      read: true,
      write: true,
      options: { ...base, currency: 'EUR' },
    };
    const foreign: Field = {
      ...local,
      id: randomUUID(),
      name: 'Synthetischer Dollarbetrag',
      options: { ...base, fieldEN: 'case.minor', currency: 'USD' },
    };
    const total = calculated('Gesamtbetrag in Euro', 'add', local, foreign, 2);
    const rate = {
      from: 'USD',
      to: 'EUR',
      rate: '0,913',
      asOf: '2026-02-11',
      source: 'Synthetischer Kursbeleg SYN-K-11',
      confirmed: true,
    } as const;
    const formula = { ...total.options!.formula!, unit: 'EUR' as const };
    total.options!.formula = formula;
    const { revision } = await data<View>(
      send(0, {
        action: 'schema',
        tables: [{ ...table, fields: [local, foreign, total] }],
      }),
    );
    const records = endpoint + '/businessRecords';
    const values = { [local.id]: '02,00', [foreign.id]: '03.50' };
    const { id: recordId } = await data<{ id: string }>(
      mutate(owner, records, {
        profileId,
        tableId: table.id,
        schemaRevision: revision,
        revision: 0,
        name: 'Synthetische Rechnung',
        values,
      }),
    );
    const report = (purpose?: 'export') =>
      data<{ rows: { result: unknown }[] }>(
        owner.fetch(
          endpoint +
            '/formulaResults?' +
            new URLSearchParams({
              profileId,
              tableId: table.id,
              fieldId: total.id,
              recordId,
              view: 'records',
              ...(purpose && { purpose }),
            }),
        ),
      );
    expect((await report()).rows[0].result).toEqual({
      ok: false,
      error: 'unit',
    });
    const setRate = (currencyRate: typeof rate | object) =>
      send(revision, {
        action: 'reviseColumn',
        table: table.id,
        field: total.id,
        name: total.name,
        options: { ...total.options, formula: { ...formula, currencyRate } },
      });
    const { confirmed: _confirmed, ...unconfirmed } = rate;
    await data(setRate(unconfirmed), 400);
    await data(setRate(rate));
    const reviewed = await report();
    expect(reviewed.rows[0].result).toEqual({
      ok: true,
      unit: 'EUR',
      value: '5.20',
      rounded: true,
      numerator: '10391',
      denominator: '2000',
      currencyRates: [rate],
    });
    expect(await report('export')).toEqual(reviewed);
    expect(
      await data(
        owner.fetch(
          records +
            '?' +
            new URLSearchParams({ profileId, tableId: table.id, recordId }),
        ),
      ),
    ).toMatchObject({ rows: [{ id: recordId, values }] });
    await setRights('Eigentümer', 'Tabelle lesen, Tabelle ändern, Anhänge');
    expect((await report('export')).rows).toEqual([]);
  });
}, 60_000);

it('D09 recomputes exact derived values only after projecting readable operands', async () => {
  await withFixture(
    async ({
      app,
      owner,
      profileId,
      setRights,
      delivery,
      extra,
      target,
      sum,
      difference,
      table,
      schema,
      send,
      edit,
      read,
    }) => {
      const create = () => send(0, schema);
      const rule = sum.options!.formula!;
      rule.left = sum.id;
      await data(create(), 409);
      rule.left = delivery.id;
      sum.options!.recordValue = '123';
      await data(create(), 400);
      sum.options!.recordValue = '';
      const wrongUnit = { ...rule, unit: 'ZZZ' };
      await data(
        send(0, {
          action: 'schema',
          tables: [
            {
              ...table,
              fields: table.fields.map((field) =>
                field.id === sum.id
                  ? { ...sum, options: { ...sum.options, formula: wrongUnit } }
                  : field,
              ),
            },
          ],
        }),
        400,
      );
      expect((await read()).revision).toBe(0);
      expect((await data<View>(create())).revision).toBe(1);
      const saved = await read();
      expect(saved.model.formulaResults?.[sum.id]).toEqual(exactTonne);

      await setRights('Leser', 'Tabelle lesen, Anhänge, Preis');
      const limited = await read();
      const field = (view: View, id: string) =>
        view.model.tables[0].fields.find((field) => field.id === id);
      expect(field(limited, delivery.id)?.options?.recordValue).toBe('');
      expect(field(limited, extra.id)?.options?.recordValue).toBe('0,6');
      expect(limited.model.formulaResults).toBeUndefined();
      await data(send(1, edit('7')), 403);
      expect(field(limited, target.id)?.options?.recordValue).toBe('1');
      await data(
        send(1, {
          action: 'reviseColumn',
          table: table.id,
          field: target.id,
          name: target.name,
          options: { ...target.options, recordValue: '2' },
        }),
        403,
      );

      await setRights('Eigentümer', 'Tabelle lesen, Tabelle ändern, Anhänge');
      const noPrice = await read();
      expect(field(noPrice, extra.id)?.options?.recordValue).toBe('');
      expect(field(noPrice, delivery.id)?.options?.recordValue).toBe('400');
      expect(noPrice.model.formulaResults).toBeUndefined();
      await setRights();
      expect((await read()).model).toEqual(saved.model);

      const change = profileCommand(
        profileId,
        1,
        edit('399,9', 'Liefergewicht'),
      );
      const updated = await data<View>(owner.fetch(endpoint, change));
      expect(updated.model.formulaResults?.[sum.id]).toEqual(almostTonne);
      expect(updated.model.formulaResults?.[difference.id]).toEqual({
        ...exactTonne,
        value: '-0.0001',
        numerator: '-1',
        denominator: '10000',
      });
      expect(updated.model.tableRevisions?.[table.id]).toBe(2);
      expect(updated.model.fieldRevisions?.[delivery.id]).toEqual({
        display: 2,
        type: 1,
        value: 2,
      });
      expect(field(updated, sum.id)?.options?.formula).toEqual(rule);

      // Replayed writes return the current permission projection of the saved
      // revision, even if the original response displayed the operands.
      await setRights('Eigentümer', 'Tabelle ändern, Anhänge, Preis');
      const replay = await owner.fetch(endpoint, change);
      expect(replay.headers.get('Idempotency-Replayed')).toBe('true');
      const redacted = await data<View>(Promise.resolve(replay));
      expect(redacted.model.formulaResults).toBeUndefined();
      expect(field(redacted, delivery.id)?.options?.recordValue).toBe('');
      expect(field(redacted, extra.id)?.options?.recordValue).toBe('');

      await setRights();
      expect((await read()).model).toEqual(updated.model);
      await data(send(1, edit('7')), 409);
      const currentOptions = field(updated, delivery.id)!.options!;
      await data(
        send(2, {
          ...edit('399,9', 'Liefergewicht'),
          options: {
            ...currentOptions,
            measure: { ...currentOptions.measure!, original: 't' },
          },
        }),
        409,
      );
      expect((await read()).model).toEqual(updated.model);

      await data<View>(send(2, edit('', 'Liefergewicht')));
      expect((await read()).model.formulaResults?.[sum.id]).toEqual({
        ok: false,
        error: 'missing',
      });
      await data(owner.fetch(endpoint, change), 409);
      const raw = await app.database
        .query()
        .selectFrom('officeProfileData')
        .select('model')
        .where('profileId', '=', profileId)
        .executeTakeFirstOrThrow();
      expect(JSON.stringify(raw.model)).not.toContain('formulaResults');
    },
  );
}, 60_000);

it('D09 and D10 reopen the previous formula only as a permitted revision-bound draft', async () => {
  await withFixture(
    async ({
      app,
      owner,
      profileId,
      table,
      sum,
      target,
      schema,
      setRights,
      read,
      send,
    }) => {
      await data(send(0, schema));
      const path = (revision: number) =>
        endpoint +
        '/previousFormula?' +
        new URLSearchParams({
          profileId,
          revision: String(revision),
          tableId: table.id,
          fieldId: sum.id,
        });
      const previous = (revision: number, status = 200) =>
        data(owner.fetch(path(revision)), status);
      expect(await previous(1)).toEqual({ previous: null });
      const options = sum.options!;
      const rule = options.formula!;
      const editFormula = (formula: typeof rule) => ({
        action: 'reviseColumn',
        table: table.id,
        field: sum.id,
        name: sum.name,
        options: { ...options, formula },
      });
      const change = profileCommand(
        profileId,
        1,
        editFormula({ ...rule, right: target.id }),
      );
      const next = await data<View>(owner.fetch(endpoint, change));
      expect(next.revision).toBe(2);
      expect(next.model.formulaResults?.[sum.id]).toMatchObject({
        numerator: '7',
        denominator: '5',
      });
      await previous(1, 409);
      expect((await app.request(path(2))).status).toBe(401);
      const replay = await owner.fetch(endpoint, change);
      expect(replay.headers.get('Idempotency-Replayed')).toBe('true');
      await data(Promise.resolve(replay));
      expect(await previous(2)).toEqual({ previous: { revision: 1, rule } });
      expect((await read()).revision).toBe(2);
      await setRights('Eigentümer', 'Tabelle lesen, Tabelle ändern, Anhänge');
      expect(await previous(2)).toEqual({ previous: null });
      await setRights('Leser', 'Tabelle lesen, Anhänge, Preis');
      await previous(2, 403);
      await setRights();
      const restored = await data<View>(send(2, editFormula(rule)));
      expect(restored.model.fieldRevisions?.[sum.id]?.type).toBe(3);
      expect(restored.model.formulaResults?.[sum.id]).toEqual(exactTonne);
      expect(await previous(3)).toEqual({
        previous: { revision: 2, rule: { ...rule, right: target.id } },
      });
    },
  );
}, 60_000);

it('D09, D12 and D18 activate formula IDs and protect transitive inputs through schema undo', async () => {
  await withFixture(
    async ({
      owner,
      profileId,
      table,
      difference,
      delivery,
      setRights,
      send,
      read,
    }) => {
      const actions =
        'Tabelle lesen, Tabelle ändern, Anhänge, Preis, Freigeben';
      await setRights('Eigentümer', actions);
      const independent = amount('Stichprobe', 'kg', '7');
      await data(
        send(0, {
          action: 'schema',
          tables: [{ ...table, fields: [...table.fields, independent] }],
        }),
      );
      const original = await read();
      const schemaChange = (
        schemaRevision: number,
        fieldId: string,
        command: object,
      ) =>
        mutate(owner, endpoint + '/businessRecordSchema', {
          profileId,
          tableId: table.id,
          fieldId,
          schemaRevision,
          ...command,
        });
      const type = { kind: 'type', type: 'Ganzzahl' };
      const preview = (revision: number, fieldId = delivery.id) =>
        data<{ proof?: string; conflicts: number; targetType?: string }>(
          schemaChange(revision, fieldId, { action: 'preview', change: type }),
        );
      const beforeWithdrawal = await preview(1);
      expect(beforeWithdrawal.proof).toEqual(expect.any(String));
      await setRights('Leser', 'Tabelle lesen, Anhänge, Preis');
      await data(
        schemaChange(1, delivery.id, {
          action: 'apply',
          change: type,
          proof: beforeWithdrawal.proof,
        }),
        403,
      );
      await setRights('Eigentümer', actions);
      expect(await read()).toMatchObject({
        revision: original.revision,
        model: original.model,
      });
      const reviewed = await preview(1);
      await data(
        schemaChange(1, delivery.id, {
          action: 'apply',
          change: type,
          proof: reviewed.proof,
        }),
      );
      const converted = await read();
      expect(converted.model.formulaResults).toEqual(
        original.model.formulaResults,
      );
      expect(
        converted.model.tables[0].fields.find(({ id }) => id === delivery.id),
      ).toMatchObject({
        type: 'Ganzzahl',
        options: delivery.options,
      });

      const flowId = randomUUID();
      const flows = '/systemSettings/officeFlows';
      const formulaFields = [{ tableId: table.id, fieldId: difference.id }];
      const request = {
        flowId,
        expectedRevision: 0,
        definition: {
          profileId,
          profileName: 'Synthetisches Feldmandat',
          name: 'Synthetische Mengenprüfung',
          instructions: 'Beurteile die bestätigte Menge.',
          start: 'manual',
          kind: 'automation',
          goals: ['O1'],
          event: '',
          mapping: [],
          sourceSettings: {
            ...sourceDefaults,
            akView: '9',
            akChat: false,
            secondary: false,
            parts: [],
            origin: 'Kunde',
            view: 'Auswahl',
            readTables: ['crm:crmCompanies'],
          },
        },
        changes: { sourceSettings: { formulaFields } },
      };
      const review = await data<{ proof: string; definition: unknown }>(
        mutate(owner, flows + '/proposal', request),
      );
      expect(review.definition).toMatchObject({
        sourceSettings: { formulaFields },
      });
      const saved = await data<{ revision: number; definition: unknown }>(
        mutate(owner, flows + '/proposal/save', {
          ...request,
          proof: review.proof,
          confirm: true,
        }),
      );
      expect(saved.definition).toMatchObject({
        sourceSettings: { formulaFields },
      });
      const subject = {
        profileId,
        flowId,
        revision: saved.revision,
        sequence: 0,
      };
      const proof = await data<{ proofId: string; passed: boolean }>(
        mutate(owner, flows + '/checkRevision', subject),
      );
      expect(proof.passed).toBe(true);
      expect(
        await data(
          mutate(owner, flows + '/state', {
            ...subject,
            state: 'active',
            confirm: true,
            proofId: proof.proofId,
          }),
        ),
      ).toMatchObject({ state: 'active', revision: 1, sequence: 1 });
      const blocked = await data<{ proof?: string; conflicts: number }>(
        schemaChange(2, delivery.id, { action: 'undoPreview' }),
      );
      expect(blocked.conflicts).toBe(1);
      expect(blocked.proof).toBeUndefined();
      expect((await preview(2, independent.id)).proof).toEqual(
        expect.any(String),
      );
      expect(await read()).toMatchObject({
        revision: converted.revision,
        model: converted.model,
      });
      await data(
        mutate(owner, flows + '/dispatch', {
          ...subject,
          sequence: 1,
          startView: 9,
          trigger: 'manual',
          source: 'Ungeprüfter Modellwert',
          eventId: randomUUID(),
        }),
        403,
      );
      await data(
        mutate(owner, flows + '/state', {
          ...subject,
          sequence: 1,
          state: 'paused',
          confirm: true,
        }),
      );
      const undo = await data<{ proof?: string; conflicts: number }>(
        schemaChange(2, delivery.id, { action: 'undoPreview' }),
      );
      expect(undo).toMatchObject({ conflicts: 0, proof: expect.any(String) });
      await data(
        schemaChange(2, delivery.id, { action: 'undo', proof: undo.proof }),
      );
      const restored = await read();
      expect(restored.model.tables).toEqual(original.model.tables);
      expect(restored.model.formulaResults).toEqual(
        original.model.formulaResults,
      );
    },
  );
}, 60_000);

async function snapshot(app: App, destination: string) {
  const connection = app.config.testDatabases.connectionConfig('main');
  if (
    connection.dialect !== 'sqlite' ||
    !('filename' in connection) ||
    typeof connection.filename !== 'string'
  )
    throw new Error('Expected the provisioned SQLite test database');
  const source = new DatabaseSync(connection.filename, { readOnly: true });
  try {
    await backup(source, destination);
  } finally {
    source.close();
  }
}

async function restore<T>(
  app: App,
  image: string,
  point: string,
  workerId: number,
  run: (owner: Session, db: App['database']) => Promise<T>,
) {
  const directory = join(app.config.directory, point);
  await mkdir(directory);
  const filename = join(directory, 'restored.sqlite');
  const artifact = new DatabaseSync(image, { readOnly: true });
  try {
    await backup(artifact, filename);
  } finally {
    artifact.close();
  }
  const recovered = new DatabaseSync(filename, { readOnly: true });
  try {
    expect(
      recovered.prepare('pragma integrity_check').get()?.integrity_check,
    ).toBe('ok');
    expect(recovered.prepare('pragma foreign_key_check').all()).toEqual([]);
  } finally {
    recovered.close();
  }

  const config = JSON.parse(await readFile(app.config.path, 'utf8'));
  // The source is still running. Give each isolated recovery a distinct ID worker.
  config.snowflake = { workerId };
  config.database.connections.main = {
    ...config.database.connections.main,
    filename,
    migrations: { autoRun: false },
    seeds: { autoRun: false },
  };
  const configPath = join(directory, 'config.json');
  await writeFile(configPath, JSON.stringify(config));
  const server = await createStandaloneServer({
    configPath,
    viteDevUrl: false,
    env: {
      APP_STORAGE_DIR: join(directory, 'storage'),
      APP_SAMPLE_DATA: 'false',
      OFFICE_ACQUISITION_IMPORT: '0',
      OFFICE_SAMPLE_ROUND: '0',
      AI_OFFICE_PREVIEW_AUTOLOGIN: 'false',
      AI_OFFICE_RAILWAY_CLEAR_SAMPLES: '0',
    },
  });
  try {
    const owner = await signIn(
      {
        publicBasePath: server.application.publicBasePath,
        fetch: (request) => server.fetch(request),
      },
      DEFAULT_ADMIN_CREDENTIALS,
    );
    return await run(
      owner,
      server.application.container.resolve(databaseManagerToken),
    );
  } finally {
    await server.close();
  }
}

it('D10 keeps formula IDs, rights, exact quantities and receipts at two isolated recovery points', async () => {
  await withFixture(
    async ({
      app,
      owner,
      profileId,
      scope,
      table,
      delivery,
      extra,
      sum,
      schema,
      edit,
      read,
    }) => {
      const create = profileCommand(profileId, 0, schema);
      const revise = profileCommand(profileId, 1, edit('399,9'));
      const receiptId = (request: ReturnType<typeof profileCommand>) =>
        mutationDigest([
          owner.user.id,
          'officeProfile.update',
          request.headers['Idempotency-Key'],
        ]);
      async function stored(db: App['database']) {
        const q = db.query();
        const [binding, profile, grant, receipts] = await Promise.all([
          q
            .selectFrom('officeProfileBindings')
            .selectAll()
            .where('id', '=', profileId)
            .executeTakeFirstOrThrow(),
          q
            .selectFrom('officeProfileData')
            .selectAll()
            .where('profileId', '=', profileId)
            .where('ownerId', '=', owner.user.id)
            .executeTakeFirstOrThrow(),
          q
            .selectFrom('userPreferences')
            .select(['value', 'updatedAt'])
            .where('userId', '=', owner.user.id)
            .where('key', '=', profileRightsKey(profileId))
            .executeTakeFirstOrThrow(),
          q
            .selectFrom('mutationReceipts')
            .select(['id', 'result'])
            .where('id', 'in', [receiptId(create), receiptId(revise)])
            .orderBy('id')
            .execute(),
        ]);
        return { binding, profile, grant, receipts };
      }

      await data<View>(owner.fetch(endpoint, create));
      const first = {
        view: await read(),
        stored: await stored(app.database),
        image: join(app.config.directory, 'point-one.sqlite'),
      };
      await snapshot(app, first.image);
      await data<View>(owner.fetch(endpoint, revise));
      const second = {
        view: await read(),
        stored: await stored(app.database),
        image: join(app.config.directory, 'point-two.sqlite'),
      };
      await snapshot(app, second.image);

      async function verify(
        point: typeof first,
        name: string,
        result: typeof exactTonne,
        source: string,
        request: ReturnType<typeof profileCommand>,
        history: number,
      ) {
        await restore(
          app,
          point.image,
          name,
          history,
          async (restoredOwner, db) => {
            expect(restoredOwner.user.id).toBe(owner.user.id);
            const view = await readProfile(restoredOwner, profileId);
            expect(view.model).toEqual(point.view.model);
            expect(view).toMatchObject({
              profileId,
              revision: history,
              role: 'Eigentümer',
              canReadTables: true,
              canChangeTables: true,
              model: {
                formulaResults: { [sum.id]: result },
                tableRevisions: { [table.id]: history },
              },
            });
            expect(
              view.model.tables[0].fields.map((field) => field.id),
            ).toEqual(table.fields.map((field) => field.id));
            expect(
              view.model.tables[0].fields.find(({ id }) => id === delivery.id)
                ?.options?.recordValue,
            ).toBe(source);
            expect(
              view.model.tables[0].fields.find(({ id }) => id === extra.id)
                ?.options?.recordValue,
            ).toBe('0,6');
            expect(point.stored.binding).toMatchObject({
              scope,
              ownerId: owner.user.id,
            });
            expect(point.stored.receipts).toHaveLength(history);
            const replay = await restoredOwner.fetch(endpoint, request);
            expect(replay.headers.get('Idempotency-Replayed')).toBe('true');
            expect((await data<View>(Promise.resolve(replay))).model).toEqual(
              view.model,
            );
            if (history === 2)
              await data(restoredOwner.fetch(endpoint, create), 409);
            expect(await stored(db)).toEqual(point.stored);
          },
        );
      }

      await verify(first, 'recovery-one', exactTonne, '400', create, 1);
      await verify(second, 'recovery-two', almostTonne, '399,9', revise, 2);
      expect(await stored(app.database)).toEqual(second.stored);
    },
  );
}, 60_000);

type Report = {
  profileId: string;
  revision: number;
  rows: {
    tableId: string;
    tableName: string;
    fieldId: string;
    fieldName: string;
    result: unknown;
  }[];
  count: number;
  groups: { unit: string; count: number }[];
  canExport: boolean;
};

it('D09 isolates exact palette matches, personal report drill-down and export from CRM search and revoked values', async () => {
  await withFixture(
    async ({
      app,
      owner,
      profileId,
      setRights,
      target,
      sum,
      table,
      schema,
      send,
      edit,
    }) => {
      const reportPath = endpoint + '/formulaResults';
      const request = (params: Record<string, string>) =>
        reportPath + '?' + new URLSearchParams({ profileId, ...params });
      const search = (value: string) =>
        request({ view: 'search', search: value });
      const report = (params: Record<string, string>) =>
        data<Report>(owner.fetch(request(params)));
      const zero = amount('Bezugsnull', 't', '0');
      const reference = Array.from({ length: 6 }, (_, index) =>
        calculated(`Vergleichsgewicht ${index + 1}`, 'add', target, zero),
      );
      table.fields.push(zero, ...reference);
      await data(send(0, schema));
      await data(send(1, edit('399,9')));
      const crmPath = '/search?' + new URLSearchParams({ q: sum.name });
      const native = await data(owner.fetch(crmPath));
      expect(JSON.stringify(native)).not.toContain(sum.id);

      const opened = await owner.fetch(search('999,9 kg'));
      expect(opened.headers.get('Cache-Control')).toBe('private, no-store');
      const palette = await data<Report>(Promise.resolve(opened));
      expect(palette).toMatchObject({
        count: 1,
        rows: [{ fieldId: sum.id, result: almostTonne }],
        groups: [{ unit: 't', count: 1 }],
        canExport: false,
      });
      const exact = await report({ view: 'search', search: '1 t' });
      expect(exact.count).toBe(6);
      expect(exact.rows.map(({ fieldId }) => fieldId)).toEqual(
        reference.slice(0, 5).map(({ id }) => id),
      );
      expect(exact.groups).toEqual([{ unit: 't', count: 6 }]);
      expect(await report({ search: '1 t' })).toMatchObject({
        count: 6,
        rows: reference.map(({ id }) =>
          expect.objectContaining({ fieldId: id }),
        ),
      });

      const field = { tableId: table.id, fieldId: sum.id };
      expect(await report(field)).toMatchObject({
        count: 1,
        rows: palette.rows,
      });
      expect(await report({ ...field, purpose: 'export' })).toMatchObject({
        count: 1,
        rows: palette.rows,
      });
      expect(await report({ ...field, tableId: randomUUID() })).toMatchObject({
        count: 0,
        rows: [],
        groups: [],
      });
      await data(owner.fetch(request({ fieldId: sum.id })), 400);
      await data(
        owner.fetch(
          request({ view: 'search', search: '1 t', purpose: 'export' }),
        ),
        400,
      );
      expect((await app.request(search('999,9 kg'))).status).toBe(401);

      const accessPath = '/workspace/accessRevision';
      const formulaAccessPath =
        accessPath + '?' + new URLSearchParams({ formulaProfileId: profileId });
      const initialFormulaAccess = await data<string>(
        owner.fetch(formulaAccessPath),
      );
      const initialCrmAccess = await data<string>(owner.fetch(accessPath));
      await setRights('Eigentümer', 'Tabelle lesen, Tabelle ändern, Anhänge');
      expect(await data(owner.fetch(formulaAccessPath))).not.toBe(
        initialFormulaAccess,
      );
      expect(await data(owner.fetch(accessPath))).toBe(initialCrmAccess);
      const empty = { rows: [], count: 0, groups: [] };
      expect(
        await report({ view: 'search', search: '999,9 kg' }),
      ).toMatchObject(empty);
      expect(await report({ view: 'search', search: sum.name })).toMatchObject(
        empty,
      );
      expect(await report(field)).toMatchObject(empty);
      expect(await report({ ...field, purpose: 'export' })).toMatchObject(
        empty,
      );
      expect(await report({ view: 'search', search: '1 t' })).toEqual(exact);
      expect(await data(owner.fetch(crmPath))).toEqual(native);
    },
  );
}, 60_000);

it('D09 reports, filters, sorts and exports exact values with the current source rights', async () => {
  await withFixture(
    async ({
      app,
      owner,
      profileId,
      setRights,
      target,
      sum,
      difference,
      table,
      schema,
      send,
      edit,
    }) => {
      const reportPath = endpoint + '/formulaResults';
      const query = (params: Record<string, string> = {}) =>
        reportPath + '?' + new URLSearchParams({ profileId, ...params });
      const report = (params: Record<string, string> = {}) =>
        data<Report>(owner.fetch(query(params)));
      const zero = amount('Bezugsnull', 't', '0');
      // Keep the 1 t reference first in schema order to distinguish exact
      // ascending sort from an apparent tie on the displayed 1.000 t.
      const reference = calculated('Referenzgewicht', 'add', target, zero);
      table.fields.unshift(reference, zero);
      await data(send(0, schema));
      await data(send(1, edit('399,9')));
      const filter = { tableId: table.id, search: 'GEWICHT', unit: 't' };
      const row = (field: Field, result: typeof exactTonne) => ({
        tableId: table.id,
        tableName: table.name,
        fieldId: field.id,
        fieldName: field.name,
        result,
      });
      const actual = row(sum, almostTonne);
      const expected = row(reference, exactTonne);
      const ascending = await report({ ...filter, order: 'asc' });
      expect(ascending).toEqual({
        profileId,
        revision: 2,
        rows: [actual, expected],
        count: 2,
        groups: [{ unit: 't', count: 2 }],
        canExport: true,
      });
      const descending = await report({ ...filter, order: 'desc' });
      expect(descending.rows).toEqual([expected, actual]);
      expect(
        await report({ ...filter, comparison: 'lt', threshold: '1' }),
      ).toMatchObject({
        rows: [actual],
        count: 1,
        groups: [{ unit: 't', count: 1 }],
      });
      expect(
        await report({
          ...filter,
          unit: 'kg',
          comparison: 'eq',
          threshold: '1000',
        }),
      ).toMatchObject({
        rows: [expected],
        count: 1,
        groups: [{ unit: 't', count: 1 }],
      });
      expect(await report({ ...filter, unit: 'l' })).toMatchObject({
        rows: [],
        count: 0,
        groups: [],
      });
      expect(
        await report({ ...filter, purpose: 'export', order: 'asc' }),
      ).toEqual(ascending);

      await data(owner.fetch(query({ ...filter, unit: 'ZZZ' })), 400);
      await data(owner.fetch(query({ comparison: 'lt', threshold: '1' })), 400);
      await data(owner.fetch(query({ ...filter, threshold: '1' })), 400);

      const swagger = await owner.fetch('/swagger');
      expect(swagger.status).toBe(200);
      const { paths } = await swagger.json();
      expect(paths['/api' + reportPath]?.get).toMatchObject({
        operationId: 'readOfficeFormulaReport',
        responses: { '200': expect.any(Object), '400': expect.any(Object) },
      });
      expect(paths['/api' + endpoint + '/previousFormula']?.get).toMatchObject({
        operationId: 'readPreviousOfficeFormula',
        responses: { '200': expect.any(Object), '409': expect.any(Object) },
      });
      expect((await app.request(query())).status).toBe(401);

      const strangerCredentials = {
        email: 'formula-stranger@example.test',
        password: randomUUID(),
      };
      const ordinary = await data<{ id: string }>(
        mutate(owner, '/users', {
          ...strangerCredentials,
          name: 'Synthetische Leserin',
        }),
        201,
      );
      const stranger = await editorSession(app, strangerCredentials);
      await data(stranger.fetch(query()), 403);
      await data(stranger.fetch(query({ purpose: 'export' })), 403);

      const sets = '/authorization/permissionSets';
      async function assign(key: string, id: string, action: string) {
        await data(
          mutate(owner, sets, {
            key,
            title: key,
            grants: [{ resource: { type: 'crm', id }, actions: [{ action }] }],
          }),
          201,
        );
        return data<{ id: string }>(
          mutate(owner, `${sets}/${key}/assignments`, {
            subject: { type: 'user', id: ordinary.id },
          }),
          201,
        );
      }
      await assign('coding06-formula-settings', 'settings', 'manage');
      const exportGrant = await assign(
        'coding06-formula-export',
        'sales',
        'export',
      );
      const independentProfile = randomUUID();
      await data(
        mutate(stranger, endpoint, {
          profileId: independentProfile,
          revision: 0,
          change: {
            action: 'schema',
            tables: [
              {
                ...table,
                fields: [target, zero, reference],
              },
            ],
          },
        }),
      );
      const independentReport = query({ profileId: independentProfile });
      const independentExport = independentReport + '&purpose=export';
      await data(stranger.fetch(independentExport));
      const permissions =
        app.application.container.resolve(authorizationToken).permissionSets;
      await permissions.revoke(exportGrant.id);
      expect(
        await data<Report>(stranger.fetch(independentReport)),
      ).toMatchObject({
        count: 1,
        canExport: false,
      });
      await data(stranger.fetch(independentExport), 403);

      // Clearing the first source yields a missing error only while the second
      // source remains readable. The report cannot reveal it after price loss.
      await data(send(2, edit('')));
      expect((await report()).rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            fieldId: sum.id,
            result: { ok: false, error: 'missing' },
          }),
          expect.objectContaining({
            fieldId: difference.id,
            result: { ok: false, error: 'missing' },
          }),
        ]),
      );
      await setRights('Eigentümer', 'Tabelle lesen, Tabelle ändern, Anhänge');
      expect(await report()).toMatchObject({
        rows: [expected],
        count: 1,
        groups: [{ unit: 't', count: 1 }],
      });
      expect(
        await report({ search: sum.name, purpose: 'export' }),
      ).toMatchObject({
        rows: [],
        count: 0,
        groups: [],
      });

      await setRights('Eigentümer', 'Tabelle ändern, Anhänge, Preis');
      expect(await report()).toMatchObject({
        rows: [],
        count: 0,
        groups: [],
        canExport: false,
      });
      await data(owner.fetch(query({ purpose: 'export' })), 403);
      await setRights();
      expect((await report()).rows).toHaveLength(3);
    },
  );
}, 60_000);

it('rejects a business formula export when its CRM original changes during the read', async () => {
  await withFixture(
    async ({ app, owner, profileId, scope, table, send, setRights }) => {
      const db = app.database.query();
      const { id: ownerId } = await data<{ id: string }>(
        mutate(owner, '/users', {
          email: 'formula-export-owner@example.test',
          password: randomUUID(),
          name: 'Synthetische Sachbearbeitung',
          roleScopes: { app: ['crm-sales-representative'] },
        }),
        201,
      );
      const createCompany = (name: string) =>
        data<{ id: string }>(
          mutate(owner, '/companies?followUp=false', { name, ownerId }),
          201,
        );
      const parent = await createCompany('Ursprüngliche Firma');
      const otherParent = await createCompany('Andere berechtigte Firma');
      await db
        .insertInto('officeAcqMembers')
        .values(
          [parent, otherParent].map(({ id }) => ({
            id: randomUUID(),
            mandateId: scope,
            companyId: id,
            externalId: id,
            industry: 'Synthetischer Handel',
          })),
        )
        .execute();
      const deal = await data<{ id: string; name: string }>(
        mutate(owner, '/opportunities?followUp=false', {
          name: 'Synthetischer Auftrag',
          ownerId,
          companyId: parent.id,
          amount: 10.25,
          currency: 'EUR',
        }),
        201,
      );
      const pieces: Field = {
        id: randomUUID(),
        type: 'Ganzzahl',
        name: 'Stückzahl',
        read: true,
        write: true,
      };
      const total = calculated('Prüfbetrag', 'add', pieces, pieces, 2);
      Object.assign(total.options!.formula!, {
        operator: 'multiply',
        left: 'crm:opportunities.amount',
        unit: 'EUR',
      });
      const quantity = calculated('Prüfmenge', 'add', pieces, pieces, 0);
      quantity.options!.formula!.unit = 'scalar';
      const { revision: schemaRevision } = await data<View>(
        send(0, {
          action: 'schema',
          tables: [
            {
              ...table,
              restricted: 'Eigentümer',
              fields: [pieces, total, quantity],
            },
          ],
        }),
      );
      const createRow = (name: string, linked: boolean) =>
        data<{ id: string; revision: number }>(
          mutate(owner, endpoint + '/businessRecords', {
            profileId,
            tableId: table.id,
            schemaRevision,
            revision: 0,
            name,
            values: { [pieces.id]: '3' },
            ...(linked && { native: { entity: 'opportunities', id: deal.id } }),
          }),
        );
      const linked = await createRow('Verknüpfte Bestellung', true);
      const local = await createRow('Freie Bestellung', false);
      const query = (params: Record<string, string> = {}) =>
        endpoint +
        '/formulaResults?' +
        new URLSearchParams({
          profileId,
          tableId: table.id,
          view: 'records',
          purpose: 'export',
          ...params,
        });
      const moneyPath = query({ fieldId: total.id });
      type RecordReport = Report & {
        rows: (Report['rows'][number] & {
          recordId: string;
          recordRevision: number;
          native?: { id: string; name: string };
        })[];
      };
      const money = () => data<RecordReport>(owner.fetch(moneyPath));
      const exportRow = (value: string, name: string) => ({
        recordId: linked.id,
        recordRevision: linked.revision,
        native: { id: deal.id, name },
        result: { ok: true, value, unit: 'EUR' },
      });
      expect(await money()).toMatchObject({
        count: 1,
        rows: [exportRow('30.75', deal.name)],
      });

      // Let the real query read the authorized amount before committing the
      // concurrent CRM change. The export must not release its first snapshot.
      const select = db.selectFrom('crmOpportunities');
      const prototype = Object.getPrototypeOf(select) as Pick<
        typeof select,
        'execute'
      >;
      const execute = prototype.execute;
      const duringOriginalRead = async (
        change: () => Promise<unknown>,
        status: number,
      ) => {
        let changed = false;
        const hook = vi
          .spyOn(prototype, 'execute')
          .mockImplementation(async function <T>(this: typeof select) {
            const rows = (await execute.call(this)) as T[];
            if (
              !changed &&
              rows.some(
                (row) =>
                  !!row &&
                  typeof row === 'object' &&
                  'id' in row &&
                  row.id === deal.id &&
                  'amount' in row,
              )
            ) {
              changed = true;
              await change();
            }
            return rows;
          });
        try {
          const response = await owner.fetch(moneyPath);
          const body = await response.text();
          expect({ status: response.status, changed }).toEqual({
            status,
            changed: true,
          });
          expect(JSON.parse(body)).not.toHaveProperty('data');
          expect(body).not.toContain(linked.id);
        } finally {
          hook.mockRestore();
        }
      };
      const renamed = 'Geänderter Auftrag';
      const changeDeal = (change: object) =>
        data(mutate(owner, '/opportunities/' + deal.id, change, 'PATCH'));
      await duringOriginalRead(
        () => changeDeal({ name: renamed, amount: 20.25 }),
        409,
      );
      expect(await money()).toMatchObject({
        count: 1,
        rows: [exportRow('60.75', renamed)],
      });

      // A transfer within the same mandate still invalidates the previously
      // bound parent. Isolated SQL also covers origins with an older timestamp.
      await duringOriginalRead(
        () =>
          db
            .updateTable('crmOpportunities')
            .set({ companyId: otherParent.id })
            .where('id', '=', deal.id)
            .execute(),
        403,
      );
      expect(await money()).toMatchObject({ rows: [], count: 0, groups: [] });
      await data(owner.fetch(query({ recordId: linked.id })), 403);
      expect(
        await data<RecordReport>(owner.fetch(query({ fieldId: quantity.id }))),
      ).toMatchObject({
        count: 1,
        rows: [{ recordId: local.id, result: { ok: true, value: '6' } }],
      });

      await db
        .updateTable('crmOpportunities')
        .set({ companyId: parent.id })
        .where('id', '=', deal.id)
        .execute();
      expect(await money()).toMatchObject({
        count: 1,
        rows: [exportRow('60.75', renamed)],
      });
      await duringOriginalRead(
        () => setRights('Eigentümer', 'Tabelle lesen, Tabelle ändern, Anhänge'),
        403,
      );
      expect(await money()).toMatchObject({
        rows: [],
        count: 0,
        groups: [],
        canExport: true,
      });
      const accessRevision = () =>
        data<string>(
          owner.fetch(
            '/workspace/accessRevision?' +
              new URLSearchParams({ formulaProfileId: profileId }),
          ),
        );
      const visibleBefore = await accessRevision();
      await changeDeal({ name: 'Sichtbare Änderung' });
      expect(await accessRevision()).not.toBe(visibleBefore);

      await setRights('Leser', 'Tabelle lesen, Anhänge');
      const hiddenBefore = await accessRevision();
      await changeDeal({ name: 'Änderung im gesperrten Bericht' });
      expect(await accessRevision()).toBe(hiddenBefore);
      await data(owner.fetch(moneyPath), 403);
    },
  );
}, 60_000);
