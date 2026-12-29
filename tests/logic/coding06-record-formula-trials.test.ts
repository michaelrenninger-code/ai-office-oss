// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { step } from '../../client/pages/settings/office-draft.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { sourceDefaults } from '../../server/providers/crm/office-flow-defaults.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { isolatedCheckpoints } from '../../server/providers/crm/office-report-trial.js';
import { runTrial } from '../../server/providers/crm/office-trials.js';
import {
  agents,
  data,
  editorSession,
  flows,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';

register();

it('shares exact record formula inputs across isolated workflow and dialogue agents and closes revoked results', async () => {
  const net = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Isolated agent trial'));
  const app = await startEditorTestApp();
  try {
    const session = await editorSession(app);
    const ownerId = session.user.id;
    const db = app.database;
    const actor = crmActor(
      app.application.container.resolve(authorizationToken),
      session.user,
    );
    const prefs = app.application.container.resolve(
      userPreferencesServiceToken,
    );
    const profileName = 'Isolierte Lieferprüfung';
    const { profileId } = await data<{ profileId: string }>(
      await mutate(session, '/systemSettings/officeDirectory', {
        action: 'new',
        name: profileName,
        kind: 0,
        private: true,
        blank: true,
      }),
    );
    const mandateId = randomUUID().replaceAll('-', '').repeat(2);
    await db
      .query()
      .insertInto('officeAcqMandates')
      .values({
        id: mandateId,
        slug: profileId,
        ownerId,
        label: profileName,
        programIndustries: '[]',
      })
      .execute();
    await db
      .query()
      .insertInto('officeProfileBindings')
      .values({
        id: profileId,
        ownerId,
        scope: mandateId,
        revision: 1,
        config: JSON.stringify({
          id: profileId,
          scope: mandateId,
          draft: false,
        }),
      })
      .execute();
    const permissions = (read: boolean) =>
      prefs.set(ownerId, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Eigentümer',
        'Aktionen je Profil': read
          ? 'Tabelle lesen, Tabelle ändern'
          : 'Tabelle ändern',
      });
    await permissions(true);
    const tableId = randomUUID();
    const amountId = randomUUID();
    const extraId = randomUUID();
    const fieldId = randomUUID();
    const options = {
      fieldEN: '',
      choices: '',
      currency: '',
      relation: '',
      mandatory: false,
      initial: '',
      recordValue: '',
      visible: ['Leitung'],
      legacy: false,
    };
    const number = (id: string, name: string) => ({
      id,
      name,
      type: 'Dezimalzahl',
      read: true,
      write: true,
      options,
    });
    const profileUrl = '/systemSettings/officeProfile';
    const profile = await data<{
      revision: number;
      model: { tables: unknown[] };
    }>(
      await session.fetch(
        profileUrl + '?' + new URLSearchParams({ profileId }),
      ),
    );

    const { revision: schemaRevision } = await data<{ revision: number }>(
      await mutate(session, profileUrl, {
        profileId,
        revision: profile.revision,
        change: {
          action: 'schema',
          tables: [
            ...profile.model.tables,
            {
              id: tableId,
              name: 'Lieferungen',
              kind: 'Eigene Tabelle',
              fields: [
                number(amountId, 'Menge'),
                number(extraId, 'Zugabe'),
                {
                  id: fieldId,
                  name: 'Summe',
                  type: 'Formel',
                  read: true,
                  write: false,
                  options: {
                    ...options,
                    formula: {
                      version: 1,
                      operator: 'add',
                      left: amountId,
                      right: extraId,
                      result: 'decimal',
                      unit: 'scalar',
                      precision: 3,
                      rounding: 'halfAwayFromZero',
                    },
                  },
                },
              ],
            },
          ],
        },
      }),
    );
    const { id: recordId } = await data<{ id: string }>(
      await mutate(session, profileUrl + '/businessRecords', {
        profileId,
        tableId,
        schemaRevision,
        revision: 0,
        name: 'Ausgewählte Lieferung',
        values: { [amountId]: '4,99', [extraId]: '0,004' },
      }),
    );
    const { rows } = await data<{
      rows: {
        result: { numerator: string; denominator: string; unit: string };
      }[];
    }>(
      await session.fetch(
        profileUrl +
          '/formulaResults?' +
          new URLSearchParams({
            profileId,
            tableId,
            recordId,
            fieldId,
            view: 'records',
          }),
      ),
    );
    expect(rows).toHaveLength(1);
    const { numerator, denominator, unit } = rows[0].result;
    expect([numerator, denominator, unit]).toEqual(['2497', '500', 'scalar']);
    const slot = 'abcdee000001';
    await data(
      await mutate(session, agents, {
        action: 'save',
        profileId,
        slot,
        expectedUserId: ownerId,
        expected: null,
        value: {
          Name: 'Lieferprüfung',
          Aufgabe: 'Vergleiche freigegebene Mengen.',
          Anweisung: 'Nur freigegebene Eingaben lesen.',
          Modell: 'Lokal',
          Skills: 'Abgleich',
          Aktionen: 'lesen',
        },
      }),
    );
    const historyPaths: string[] = [];
    const reruns: (() => Promise<void>)[] = [];
    for (const kind of ['workflow', 'chat'] as const) {
      const flowId = randomUUID();
      const last = step('Zielaktion', 'Ergebnis anzeigen');
      const reader = {
        ...step('Agent', 'Prüfe die freigegebene Menge.', 'Lieferprüfung'),
        scope: ['Beleg', 'Wert'],
        agentSlot: slot,
        skills: ['Abgleich'],
        action: 'Lesen',
        ...(kind === 'workflow' && { routes: { next: last.id } }),
      };
      const start = kind === 'workflow' ? 'manual' : 'dialog';
      const { revision } = await data<{ revision: number }>(
        await mutate(session, flows, {
          flowId,
          expectedRevision: 0,
          definition: {
            kind,
            start,
            profileId,
            profileName,
            name: 'Datensatz prüfen',
            event: '',
            goals: ['O1'],
            mapping: [],
            instructions: 'Zeige die freigegebene Berechnung.',
            sourceSettings: {
              ...sourceDefaults,
              origin: 'Tabelle',
              parts: [],
              secondary: false,
              formulaFields: [{ tableId, fieldId, recordId }],
            },
            steps: [reader, last],
          },
        }),
      );
      const input = {
        profileId,
        flowId,
        revision,
        eventId: randomUUID(),
        trigger: start,
        source: 'Isolierte Probe',
      };
      const plan = () =>
        kind === 'workflow'
          ? {
              ...isolatedCheckpoints(db),
              event: { type: 'start' as const },
              now: Date.now(),
              observe: vi.fn(),
            }
          : undefined;
      const review = vi.fn<NonNullable<Parameters<typeof runTrial>[5]>>(
        async (packet) => {
          expect(packet.formulaInputs).toEqual([
            {
              reference: expect.stringMatching(/^[0-9a-f]{24}$/u),
              name: 'Lieferungen · Summe',
              numerator,
              denominator,
              unit,
            },
          ]);
          for (const privateValue of [
            recordId,
            tableId,
            fieldId,
            amountId,
            extraId,
            'Ausgewählte Lieferung',
            '4,99',
          ])
            expect(JSON.stringify(packet)).not.toContain(privateValue);
          return { stepId: packet.stepId, text: numerator + '/' + denominator };
        },
      );
      const report = await runTrial(
        db,
        actor,
        input,
        undefined,
        undefined,
        review,
        plan(),
      );
      expect(report.status).toBe('completed');
      expect(review).toHaveBeenCalledOnce();
      const history =
        flows +
        '/trial?' +
        new URLSearchParams({ profileId, flowId, revision: String(revision) });
      historyPaths.push(history);
      expect(await data(await session.fetch(history))).toMatchObject([
        { eventId: input.eventId, outputs: report.outputs },
      ]);

      const publicRun = await mutate(session, flows + '/trial', {
        ...input,
        eventId: randomUUID(),
      });
      expect(publicRun.status).toBe(403);
      await permissions(false);
      const noCall = vi.fn();
      await expect(
        runTrial(
          db,
          actor,
          { ...input, eventId: randomUUID() },
          undefined,
          undefined,
          noCall,
          plan(),
        ),
      ).rejects.toMatchObject({ status: 403 });
      expect(noCall).not.toHaveBeenCalled();
      expect((await session.fetch(history)).status).toBe(403);
      await permissions(true);

      const revokeInCall = vi.fn<NonNullable<Parameters<typeof runTrial>[5]>>(
        async (packet) => {
          await permissions(false);
          return {
            stepId: packet.stepId,
            text: 'Dieser Text darf nicht erscheinen.',
          };
        },
      );
      await expect(
        runTrial(
          db,
          actor,
          { ...input, eventId: randomUUID() },
          undefined,
          undefined,
          revokeInCall,
          plan(),
        ),
      ).rejects.toMatchObject({ status: 403 });
      expect(revokeInCall).toHaveBeenCalledOnce();
      await permissions(true);
      expect(await data(await session.fetch(history))).toHaveLength(1);
      reruns.push(async () => {
        const eventId = randomUUID();
        const current = await runTrial(
          db,
          actor,
          { ...input, eventId },
          undefined,
          undefined,
          review,
          plan(),
        );
        expect(current.status).toBe('completed');
        expect(review).toHaveBeenCalledTimes(2);
        expect(await data(await session.fetch(history))).toMatchObject([
          { eventId, outputs: current.outputs },
        ]);
      });
    }
    const migration = {
      profileId,
      tableId,
      fieldId: amountId,
      schemaRevision,
      change: { kind: 'type', type: 'Zahl' },
    };
    const schema = profileUrl + '/businessRecordSchema';
    const preview = await data<{
      proof?: string;
      affected: number;
      conflicts: number;
    }>(await mutate(session, schema, { ...migration, action: 'preview' }));
    expect(preview).toMatchObject({
      affected: 1,
      conflicts: 0,
      proof: expect.any(String),
    });
    const applied = await data<{ schemaRevision: number }>(
      await mutate(session, schema, {
        ...migration,
        action: 'apply',
        proof: preview.proof,
      }),
    );
    for (const path of historyPaths)
      expect(await data(await session.fetch(path))).toEqual([]);
    for (const rerun of reruns) await rerun();

    await data(
      await mutate(session, profileUrl + '/businessRecords', {
        profileId,
        tableId,
        schemaRevision: applied.schemaRevision,
        recordId,
        revision: 2,
        name: 'Lieferung mit neuer Revision',
        values: {},
      }),
    );
    for (const path of historyPaths)
      expect(await data(await session.fetch(path))).toEqual([]);
    expect(net).not.toHaveBeenCalled();
  } finally {
    try {
      await app.close();
    } finally {
      net.mockRestore();
    }
  }
});
