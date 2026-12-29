import { originalScenarios } from './helpers/coding06-original-scenarios.js';
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import {
  officeSettings,
  settingChange,
} from '../../server/providers/crm/office-b-settings.js';
import { flowProposalResult } from '../../server/providers/crm/office-flow-proposal.js';
import { flowVersion } from '../../server/providers/crm/office-flows.js';
import { auditorReport } from '../../server/providers/crm/office-auditor-contract.js';
import { developerResult } from '../../server/providers/crm/office-developer.js';
import {
  stateResult,
  originalsResult,
  calculationResult,
} from '../../server/providers/crm/office-state.js';
import {
  editorSession,
  flows,
  mutate,
  origin,
} from '../playwright/office-editor-lifecycle-api.js';
import { planModel } from './helpers/coding06-plan-model.js';
import { startCoding06Activated } from './helpers/coding06-activated.js';
import {
  assignedInbox,
  projectTables,
  originalTables,
  bindOriginalCompany,
} from './helpers/coding06-originals.js';
register();

it.each([
  ['demometal-employer', 'view'],
  ['demometal-follow-up', 'view'],
  ['demometal-project', 'view'],
  ['demometal-potenzial', 'view'],
  ['akquise-ruecklauf', 'view'],
  ['np-visit-change', 'view'],
  ['np-calloff', 'view'],
  ['np-batch', 'view'],
  ['np-antwort', 'view'],
  ['demometal-employer', 'filter'],
  ['demometal-project', 'filter'],
  ['demometal-project', 'except'],
  ['demometal-employer', 'except'],
] as const)(
  'configures, reopens, executes and reverses the original scope in both editors for %s / %s',
  async (id, option) => {
    const fixture = await startCoding06Activated(false);
    try {
      const { session, app, profileId } = fixture;
      const crm = await bindOriginalCompany(fixture);
      if (id === 'demometal-project')
        await projectTables(await originalTables(fixture, crm));
      const { contactId, scope } = crm;
      const sales = await editorSession(app, {
        email: 'seller-original@example.test',
        password: 'isolated-seller-originals-password',
      });
      const scenario = async () => {
        if (id === 'demometal-employer' || id === 'demometal-follow-up')
          return { context: { entity: 'contacts', id: contactId } };
        const add = await assignedInbox(fixture, crm);
        if (id === 'demometal-project')
          return {
            mail: await add(
              'Projektanfrage',
              'Zeichnungsnummer: Z42\nZeichnungsindex: C',
            ),
          };
        const samples = originalScenarios({
          fixture,
          crm,
          table: await originalTables(fixture, crm),
          add,
        });
        switch (id) {
          case 'np-antwort':
            return { mail: (await samples.price()).mail };
          case 'np-calloff':
            return { mail: (await samples.calloff()).documents[0] };
          case 'np-batch':
            return {
              mail: await (await samples.batch()).certificate('Z4', 'v1', 'C3'),
            };
          case 'np-visit-change':
            return {
              calendar: {
                taskId: (await samples.tour()).tasks[1],
                start: '2027-01-12T14:00:00.000Z',
              },
            };
          case 'akquise-ruecklauf':
            return { mail: (await samples.campaign()).inquiry.mail };
          case 'demometal-potenzial': {
            const { claim } = await samples.potential();
            await claim('part-class', 'Verbindungselemente', 'company', 'A');
            return { context: { entity: 'contacts', id: contactId } };
          }
        }
      };
      const anchor = await scenario();
      const expected = {
        'np-antwort': 'compared',
        'np-batch': 'match',
        'np-calloff': 'open',
        'np-visit-change': 'conflict',
        'demometal-employer': 'employer-change-unconfirmed',
        'demometal-project': 'project-question',
        'demometal-follow-up': 'follow-up-reply-question',
        'akquise-ruecklauf': 'review',
        'demometal-potenzial': 'potential-supported',
      };
      const { flowId, version } = fixture.business.find((v) => v.id === id)!;
      const answer = await planModel(
        app,
        session.user.id,
        profileId,
        flowId,
        randomUUID(),
        scope,
      );
      // Same signed-in user and valid active version, but outside the desktop
      // ingress. A cached proposal, proof or source token cannot grant access.
      const blocked = async (path: string, body: unknown) => {
        const response = await app.application.fetch(
          new Request(origin + '/api' + flows + path, {
            method: 'POST',
            headers: {
              Cookie: session.cookie,
              Origin: origin,
              'Content-Type': 'application/json',
              'Idempotency-Key': randomUUID(),
            },
            body: JSON.stringify(body),
          }),
        );
        expect(response.status).toBe(403);
        const denial: unknown = await response.json();
        expect(denial).toMatchObject({
          error: { reason: 'OFFICE_DESKTOP_REQUIRED' },
        });
        expect(denial).not.toHaveProperty('data');
      };
      const post = async (path: string, body: unknown) => {
        const r = await mutate(session, flows + path, body);
        const json = await r.json();
        if (r.status !== 200)
          throw Error(
            String(r.status) + JSON.stringify(json.error).slice(0, 240),
          );
        return json.data as unknown;
      };
      const read = async () =>
        flowVersion
          .array()
          .parse((await (await session.fetch(flows)).json()).data);
      let current = flowVersion.parse(version);
      let prior: object | undefined;
      const hit = id === 'demometal-project' ? 'z42' : contactId;
      const miss = 'unavailable-73214';
      const variants =
        option === 'view' ? ['Aktueller Verlauf', 'Auswahl'] : [hit, miss, ''];
      for (const agent of [false, true])
        for (const value of variants) {
          const excluded =
            option === 'filter'
              ? value === miss
              : option === 'except' && value === hit;
          const base = {
            flowId,
            expectedRevision: current.revision,
            definition: current.definition,
          };
          const catalog = flowProposalResult.parse(
            await post('/proposal', { ...base, changes: null }),
          );
          const settings = officeSettings(catalog.schema, base);
          const field = settings.fields.find(
            (f) => f.path === 'sourceSettings.' + option,
          )!;
          expect(field.current).toBe(
            current.definition.sourceSettings![option],
          );
          const changes = settingChange(field, value);
          const guided = { path: field.path, context: settings.context };
          const manual = flowProposalResult.parse(
            await post('/proposal', { ...base, guided, changes }),
          );
          let preview = manual;
          await blocked(agent ? '/proposal/develop' : '/proposal', base);
          if (agent) {
            const dev = developerResult.parse(
              await post('/proposal/develop', base),
            );
            answer.mockResolvedValueOnce(JSON.stringify(changes));
            const proposed = developerResult.parse(
              await post('/proposal/develop', {
                ...base,
                goal: 'Ändere ' + field.path + ' auf ' + JSON.stringify(value),
                context: dev.context,
                operationId: randomUUID(),
              }),
            );
            if (proposed.status !== 'preview')
              throw Error(JSON.stringify(proposed).slice(0, 350));
            expect(proposed.review.definition).toEqual(manual.definition);
            preview = proposed.review;
          }
          const payload = {
            ...base,
            ...(!agent && { guided }),
            changes,
            proof: preview.proof,
            confirm: true,
          };
          if (value) {
            const attempt = agent ? { ...base } : { ...base, guided, changes };
            expect(
              (
                await mutate(
                  sales,
                  flows + (agent ? '/proposal/develop' : '/proposal'),
                  attempt,
                )
              ).status,
            ).toBe(403);
            expect(
              (await mutate(sales, flows + '/proposal/save', payload)).status,
            ).toBe(403);
          }
          await blocked('/proposal/save', payload);
          const saved = flowVersion.parse(
            await post('/proposal/save', payload),
          );
          const key = {
            profileId,
            flowId,
            revision: saved.revision,
            sequence: current.sequence,
          };
          await blocked('/checkRevision', key);
          const proof = auditorReport.parse(await post('/checkRevision', key));
          expect(proof.passed).toBe(true);
          const state = stateResult.parse(
            await post('/state', {
              ...key,
              state: 'active',
              confirm: true,
              proofId: proof.proofId,
            }),
          );
          const history = (await read()).filter((v) => v.flowId === flowId);
          current = history.find((v) => v.active)!;
          expect(current.definition.sourceSettings![option]).toBe(value);
          expect(history.find((v) => v.revision === 1)!.definition).toEqual(
            version.definition,
          );
          const input = { ...key, sequence: state.sequence };
          const visible = originalsResult.parse(
            await post('/originals', input),
          );
          if (value !== 'Aktueller Verlauf' && !excluded) {
            if (id === 'demometal-potenzial')
              expect(visible.length).toBeGreaterThan(0);
            else expect(visible).toHaveLength(1);
          } else expect(visible).toHaveLength(0);
          if (prior)
            expect(
              (await mutate(session, flows + '/calculate', prior)).status,
            ).toBe(409);
          if (excluded) {
            expect(await post('/originals', { ...input, ...anchor })).toEqual(
              [],
            );
            continue;
          }
          const [row] = originalsResult.parse(
            await post('/originals', { ...input, ...anchor }),
          );
          prior = { ...input, ...anchor, original: row.token };
          await blocked('/originals', { ...input, ...anchor });
          await blocked('/calculate', prior);
          const result = calculationResult.parse(
            await post('/calculate', {
              ...input,
              ...anchor,
              original: row.token,
            }),
          );
          expect(result.review.branch).toBe(expected[id]);
          expect(result.review.binding.id).toBe(id);
          // Both entry paths must bind the active version and the same
          // authorized original, including after reverting the setting.
          const reopened = originalsResult.parse(
            await post('/originals', { ...input, ...anchor }),
          );
          expect(
            reopened.find((candidate) => candidate.token === row.token),
          ).toEqual(row);
          const replay = calculationResult.parse(
            await post('/calculate', prior),
          );
          expect(replay).toEqual(result);
          expect(
            (await mutate(sales, flows + '/calculate', prior)).status,
          ).toBe(403);
          expect(
            (await mutate(sales, flows + '/originals', { ...input, ...anchor }))
              .status,
          ).toBe(403);
          if (value === 'Auswahl' || !value) {
            expect(current.definition).toEqual(version.definition);
            const other = fixture.business.find((item) => item.id !== id)!;
            const crossed = await mutate(session, flows + '/calculate', {
              ...prior,
              flowId: other.flowId,
              revision: other.version.revision,
              sequence: other.version.sequence,
            });
            expect([403, 409]).toContain(crossed.status);
          }
        }
      expect(answer).toHaveBeenCalledTimes(variants.length);
      await fixture.setRights('Tabelle lesen, Freigeben');
      expect(prior).toBeDefined();
      const revoked = await mutate(session, flows + '/calculate', prior);
      expect([403, 409]).toContain(revoked.status);
      expect((await revoked.json()).data).toBeUndefined();
      const denied = await session.fetch(flows + '/originals', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId,
          flowId,
          revision: current.revision,
          sequence: current.sequence,
          ...anchor,
        }),
      });
      expect([403, 409]).toContain(denied.status);
    } finally {
      vi.restoreAllMocks();
      await fixture.close();
    }
  },
  120000,
);
