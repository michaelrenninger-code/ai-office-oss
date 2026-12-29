import { readFileSync } from 'node:fs';
import { seedCaseCopy } from '../setup/office-case-dialog.js';
import { samplePdf } from './office-beleg-fixtures.js';
import { reviewMailHistory } from '../../server/providers/crm/mail-history-review.js';
import type { CaseRow } from '../../server/providers/crm/office-fall-profile.js';
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { it, expect } from 'vitest';
import {
  editorSession,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { caseReport } from '../../server/providers/crm/office-fall-view.js';
register();

it.each([false, true])(
  'V01/K03.07 · private ledger with archived MIME evidence: %s',
  async (archive) => {
    const app = await startEditorTestApp();
    try {
      const actor = await editorSession(app);
      const scope = 'd'.repeat(64);
      await app.database
        .query()
        .insertInto('officeAcqMandates')
        .values({
          id: scope,
          slug: 'personal-test',
          label: 'Synthetic',
          ownerId: actor.user.id,
          programIndustries: '[]',
        })
        .execute();
      const post = async (path: string, body: unknown) => {
        const response = await mutate(actor, path, body);
        const payload = await response.json();
        expect({ status: response.status, payload }).toMatchObject({
          status: 200,
        });
        return payload.data;
      };
      const desk = '/workspace/profileDesk',
        native = '/systemSettings/officeProfile';
      const draft = await post(desk, {
        action: 'save',
        profile: {
          id: '',
          revision: 0,
          scope,
          name: 'Privat',
          personalOnly: true,
          icon: 'private',
          color: 'sand',
          labels: [],
          companies: [],
          contacts: [],
          accounts: [],
          domains: [],
          excluded: [],
          draft: true,
        },
      });
      const active = await post(desk, {
        action: 'save',
        profile: { ...draft, draft: false },
      });
      const profileId = active.id;
      const grant = async (actions: string) =>
        app.application.container
          .resolve(userPreferencesServiceToken)
          .set(actor.user.id, profileRightsKey(profileId), {
            'Rolle der Testperson': 'Eigentümer',
            'Aktionen je Profil': actions,
          });
      await grant('Tabelle lesen, Tabelle ändern, Anhänge, Preis');
      const day = '2026-03-10';
      const table = (kind: string, minor: string) => {
        const values = {
          subject: 'Rechnung',
          account: 'Box',
          source: 'evidence-' + kind,
          version: '1',
          section: 'Seite 1',
          day,
          type: 'Beleg',
          purpose: 'Abgleich',
          expires: '2035-01-01',
          revoked: '0',
          order: 'A',
          line: '01',
          unit: 'Stück',
          ordered: '1',
          quantity: '1',
          document: kind,
          currency: 'EUR',
          priceBasis: 'net',
          scenario: 'real',
          minor,
          kind,
          assigned: '1',
          period: 'P1',
          from: day,
          until: day,
          reference: 'ref-' + kind,
          receivableId: 'R1',
          dueDay: '2026-04-01',
          views: '9',
          destination: 'Privat',
          catalog: 'K1',
          disputed: '0',
        };
        return {
          id: randomUUID(),
          name: kind,
          kind: 'Eigene Tabelle',
          fields: Object.entries(values).map(([name, value]) => ({
            name,
            id: randomUUID(),
            type: 'Text',
            read: true,
            write: false,
            options: {
              fieldEN: 'case.' + name,
              recordValue: value,
              visible: ['Leitung'],
              choices: '',
              mandatory: false,
              initial: '',
              relation: '',
              legacy: false,
              currency: '',
            },
          })),
        };
      };
      const tables = [
        table('invoice', '12000'),
        table('reminder', '12000'),
        table('payment', '4000'),
      ];
      const copies: Awaited<ReturnType<typeof seedCaseCopy>>[] = [];
      if (archive) {
        const bill = samplePdf('Rechnung R1 EUR 120,00');
        const protectedFile = readFileSync(
          new URL(
            '../fixtures/office-beleg-extract-user-protected.pdf',
            import.meta.url,
          ),
        );
        const variants = [
          { subject: 'Rechnung R1 Newsletter Rabatt', bytes: bill },
          { subject: 'WG: Rechnung R1', bytes: bill, forwarded: true },
          { subject: 'Mahnung R1', bytes: samplePdf('Mahnung R1 EUR 150,00') },
          { subject: 'Anlage R1', bytes: protectedFile },
        ];
        tables.splice(
          0,
          3,
          table('invoice', '12000'),
          table('invoice', '12000'),
          table('reminder', '15000'),
          table('invoice', '0'),
        );
        for (const [i, v] of variants.entries()) {
          const file = await seedCaseCopy(
            app,
            actor.user.id,
            profileId,
            i === 2 ? 1 : 0,
            new Date(day),
            v,
          );
          copies.push(file);
          const t = tables[i];
          t.name = 'Fundort ' + i;
          const set = (key: string, value: string) => {
            t.fields.find((f) => f.name === key)!.options.recordValue = value;
          };
          set('source', 'archive:' + file.id);
          set('version', file.part.hash);
          set('reference', 'Fundort ' + i);
          if (i === 2) set('dueDay', '2026-04-04');
          if (i === 3)
            t.fields = t.fields.filter((f) =>
              [
                'subject',
                'account',
                'source',
                'version',
                'section',
                'day',
                'type',
                'purpose',
                'expires',
                'revoked',
                'views',
                'destination',
                'catalog',
              ].includes(f.name),
            );
        }
        expect(copies[1].metadata.hasHtml).toBe(true);
        expect(copies[1].metadata.parts[1]).toMatchObject({
          disposition: 'inline',
          mimeType: 'image/png',
        });
        expect(copies[3].part.review).toBe('encrypted');
        const incoming = copies.map(({ id, metadata: m }) => ({
          id,
          direction: 'inbound' as const,
          from: m.from,
          to: m.to,
          date: m.date!,
          subject: m.subject,
          hasAttachments: m.parts.length > 0,
          spamFlag: true,
        }));
        const [decision] = reviewMailHistory([
          ...incoming,
          {
            ...incoming[0],
            id: 'ad',
            subject: 'Newsletter Rabatt',
            hasAttachments: false,
          },
        ]);
        expect(decision.candidates).toEqual(['ad']);
        expect(decision.exceptions).toEqual(copies.map((c) => c.id));
        expect(decision.rule).toBe('message');
      }
      const saved = await post(native, {
        profileId,
        revision: active.revision,
        change: { action: 'schema', tables },
      });
      const open = async (profileRevision: number) =>
        (
          await post(desk, {
            action: 'profileModules',
            profileId,
            profileRevision,
            module: 'cases',
          })
        ).cases;
      const totals = async (revision: number) =>
        caseReport(
          await open(revision),
          {
            profile: profileId,
            account: 'Box',
            subject: 'Rechnung',
            purpose: 'Abgleich',
            from: day,
            cutoff: '2026-04-01',
            scenario: 'real',
            period: 'P1',
          },
          Date.now(),
        ).summary;
      if (archive) {
        const rows: CaseRow[] = await open(saved.revision);
        expect(rows).toHaveLength(4);
        expect(
          rows.find((r) => r.version === copies[3].part.hash)?.evidenceIssue,
        ).toBe('encrypted');
        const result = await totals(saved.revision);
        expect(result?.items).toHaveLength(1);
        expect(result?.items[0]).toMatchObject({
          status: 'unresolved',
          remaining: null,
        });
        expect(result?.items[0].dueDay).toBeUndefined();
        expect(result?.rows).toHaveLength(2);
        expect(result?.items[0].evidence.map((e) => e.source).sort()).toEqual(
          copies
            .slice(0, 3)
            .map((c) => 'archive:' + c.id)
            .sort(),
        );
        const file = copies[1];
        const row = rows.find((r) => r.source === 'archive:' + file.id)!;
        const request = {
          action: 'profileModules',
          profileId,
          profileRevision: saved.revision,
          module: 'cases',
          caseOriginal: {
            rowId: row.id,
            fileId: file.id,
            version: row.version,
            digest: row.copyDigest,
          },
        };
        const original = await post(desk, request);
        expect(Buffer.from(original.caseOriginal.base64, 'base64')).toEqual(
          samplePdf('Rechnung R1 EUR 120,00'),
        );
        await grant('Tabelle lesen, Preis');
        expect((await mutate(actor, desk, request)).status).toBe(403);
        return;
      }
      for (let i = 0; i < 2; i++)
        expect(await totals(saved.revision)).toMatchObject({
          total: 8000,
          incomplete: false,
          items: [{ id: 'R1', status: 'open', remaining: 8000 }],
        });
      const flag = tables[1].fields.find((f) => f.name === 'disputed')!;
      const changed = await post(native, {
        profileId,
        revision: saved.revision,
        change: {
          action: 'reviseColumn',
          table: tables[1].id,
          field: flag.id,
          name: flag.name,
          options: { ...flag.options, recordValue: '1' },
        },
      });
      expect(await totals(changed.revision)).toMatchObject({
        incomplete: true,
        items: [{ status: 'disputed' }],
      });
      const due = tables[1].fields.find((f) => f.name === 'dueDay')!;
      const conflict = await post(native, {
        profileId,
        revision: changed.revision,
        change: {
          action: 'reviseColumn',
          table: tables[1].id,
          field: due.id,
          name: due.name,
          options: { ...due.options, recordValue: '2026-04-04' },
        },
      });
      const report = await totals(conflict.revision);
      expect(report).toMatchObject({
        incomplete: true,
        items: [{ status: 'unresolved', disputed: true, remaining: null }],
      });
      expect(report.items[0].dueDay).toBeUndefined();
      await grant('Tabelle lesen, Anhänge');
      expect(await open(conflict.revision)).toEqual([]);
    } finally {
      await app.close();
    }
  },
);
