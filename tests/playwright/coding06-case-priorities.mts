import { randomUUID } from 'node:crypto';
import { chromium, expect, type Response } from '@playwright/test';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import type { Profile } from '../../client/c-contract.js';
import type { CaseRow } from '../../server/providers/crm/office-fall-profile.js';
import { caseReport } from '../../server/providers/crm/office-fall-view.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { mailContextData as data } from '../logic/helpers/coding06-mail-context.js';
import {
  editorSession,
  mutate,
  origin,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';

process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';

const day = '2026-03-10';
const cutoff = '2026-03-20';
const clock = new Date(cutoff + 'T12:00:00.000Z');
const invoice = 'Rechnung Nord';
const deadline = 'Wartung Süd';
const purpose = 'Abgleich';
const due = '2026-03-25';
const desk = '/workspace/profileDesk';
const locale = 'de-DE';

function table(name: string, values: Record<string, string>) {
  return {
    id: randomUUID(),
    name,
    kind: 'Eigene Tabelle',
    fields: Object.entries({
      account: 'Box',
      version: '1',
      section: 'Seite 1',
      day,
      type: 'Beleg',
      purpose,
      expires: '2035-01-01',
      revoked: '0',
      views: '9',
      destination: 'Privat',
      catalog: 'K1',
      ...values,
    }).map(([field, value]) => ({
      name: field,
      id: randomUUID(),
      type: 'Text',
      read: true,
      write: false,
      options: {
        fieldEN: 'case.' + field,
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
}

function receivable(kind: string, minor: string) {
  return table(kind, {
    subject: invoice,
    source: 'evidence-' + kind,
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
    receivableId: 'R1-Nord',
    dueDay: '2026-03-18',
    disputed: '0',
  });
}

function isCaseModule(response: Response, profileId: string, revision: number) {
  const request = response.request();
  if (
    request.method() !== 'POST' ||
    !new URL(response.url()).pathname.endsWith('/api' + desk)
  )
    return false;
  const body = request.postDataJSON();
  return (
    body.action === 'profileModules' &&
    body.module === 'cases' &&
    body.profileId === profileId &&
    body.profileRevision === revision
  );
}

const activeFetch = globalThis.fetch;
const external: string[] = [];
globalThis.fetch = async (input) => {
  external.push(String(input));
  throw Error('Offline browser fixture');
};
try {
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
        ownerId: actor.user.id,
        label: 'Synthetisch',
        programIndustries: '[]',
      })
      .execute();
    const draft = await data<Profile>(
      mutate(actor, desk, {
        action: 'save',
        profile: {
          id: '',
          revision: 0,
          scope,
          name: 'Synthetisches Privatprofil',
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
      }),
    );
    const active = await data<Profile>(
      mutate(actor, desk, {
        action: 'save',
        profile: { ...draft, draft: false },
      }),
    );
    const profileId = active.id;
    const grant = (actions: string) =>
      app.application.container
        .resolve(userPreferencesServiceToken)
        .set(actor.user.id, profileRightsKey(profileId), {
          'Rolle der Testperson': 'Eigentümer',
          'Aktionen je Profil': actions,
        });
    await grant('Tabelle lesen, Tabelle ändern, Anhänge, Preis');

    const tables = [
      receivable('invoice', '12000'),
      receivable('reminder', '12000'),
      table('Wartung', {
        subject: deadline,
        source: 'evidence-maintenance',
        type: 'Fristbeleg',
        deadlineId: 'Termin-Süd',
        deadlineDay: due,
        deadlineState: 'open',
      }),
    ];
    const save = (revision: number, current: typeof tables) =>
      data<{ revision: number }>(
        mutate(actor, '/systemSettings/officeProfile', {
          profileId,
          revision,
          change: { action: 'schema', tables: current },
        }),
      );
    const open = async (profileRevision: number) =>
      (
        await data<{ cases: CaseRow[] }>(
          mutate(actor, desk, {
            action: 'profileModules',
            profileId,
            profileRevision,
            module: 'cases',
          }),
        )
      ).cases;
    const total = (rows: CaseRow[]) =>
      caseReport(
        rows,
        {
          profile: profileId,
          account: 'Box',
          subject: invoice,
          purpose,
          from: day,
          cutoff,
          scenario: 'real',
          period: 'P1',
        },
        clock.getTime(),
      ).summary?.total;

    const before = await save(active.revision, tables);
    expect(total(await open(before.revision))).toBe(12000);
    const paid = await save(before.revision, [
      ...tables,
      receivable('payment', '4000'),
    ]);
    const { revision } = paid;
    const rows = await open(revision);
    expect(rows.filter((row) => row.subject === invoice)).toHaveLength(3);
    expect(rows.find((row) => row.subject === deadline)?.deadline).toEqual({
      id: 'Termin-Süd',
      day: due,
      state: 'open',
    });
    expect(total(rows)).toBe(8000);

    const surface = await buildOffice(app, locale);
    const browser = await chromium.launch({
      executablePath: process.env.C_ACCESS_CHROMIUM,
    });
    try {
      const page = await browser.newPage({
        locale,
        timezoneId: 'Europe/Berlin',
        viewport: { width: 320, height: 740 },
      });
      await page.clock.setFixedTime(clock);
      const { unexpected } = await mountOffice(page, app, surface, actor);
      const readCases = () =>
        page.waitForResponse((response) =>
          isCaseModule(response, profileId, revision),
        );
      const params = new URLSearchParams({
        work: profileId,
        revision: String(revision),
        section: 'cases',
      });
      try {
        const firstRead = readCases();
        await page.goto(origin + surface.base + 'arbeitsprofile?' + params);
        const first = await firstRead;
        expect(first.status()).toBe(200);
        expect((await first.json()).data.cases).toEqual(rows);
        const overview = page.getByRole('region', { name: 'Fallübersicht' });
        const more = overview.getByRole('button', {
          name: 'Weitere Einträge',
          exact: true,
        });
        const action = (name: string) =>
          overview.getByRole('button', {
            name: new RegExp('Akte öffnen.*' + name, 'u'),
          });
        const subject = (name: string) =>
          page
            .locator('strong')
            .getByText(name + ' · ' + purpose, { exact: true });

        await expect(overview).toBeVisible();
        await expect(overview).toContainText(/80,00\s*€/u);
        await expect(action(invoice)).toBeVisible();
        await expect(action(deadline)).toBeHidden();
        await more.click();
        await expect(action(deadline)).toBeVisible();
        await expect(
          overview.locator('time[datetime="' + due + '"]'),
        ).toBeVisible();

        async function choose(name: string) {
          const fetching = readCases();
          await action(name).click();
          expect((await fetching).status()).toBe(200);
          await expect(subject(name)).toBeFocused();
        }

        await choose(deadline);
        await expect(
          page.getByRole('button', { name: /Termin-Süd/u }),
        ).toBeVisible();
        await expect(
          page.getByRole('button', { name: /R1-Nord/u }),
        ).toBeHidden();

        // The overview remains in the same profile when opening the other case.
        await choose(invoice);
        await expect(
          page.getByRole('button', { name: /R1-Nord.*80,00/u }),
        ).toBeVisible();
        await expect(
          page.getByRole('button', { name: /Termin-Süd/u }),
        ).toBeHidden();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(321);

        await grant('Tabelle lesen, Anhänge');
        const noPrices = readCases();
        await page.reload();
        expect((await (await noPrices).json()).data.cases).toEqual(
          rows.filter((row) => row.subject === deadline),
        );
        await expect(overview).toBeVisible();
        await expect(action(deadline)).toBeVisible();
        await expect(action(invoice)).toHaveCount(0);
        await expect(page.getByText(/80,00\s*€/u)).toHaveCount(0);
        await expect(subject(invoice)).toHaveCount(0);

        await grant('Anhänge');
        const noTables = readCases();
        await page.reload();
        expect((await (await noTables).json()).data.cases).toEqual([]);
        await expect(
          page.getByText(/Keine freigegebenen Akten/u),
        ).toBeVisible();
        await expect(overview).toHaveCount(0);
        await expect(page.getByText('Termin-Süd', { exact: true })).toHaveCount(
          0,
        );
        expect(unexpected).toEqual([]);
        expect(external).toEqual([]);
        console.info(
          'PASS V05 isolated case priorities, real payment and rights revocation at 320px',
        );
      } catch (error) {
        console.error(
          (await page.locator('body').innerText()).slice(-1800),
          unexpected.slice(0, 8),
        );
        throw error;
      } finally {
        await page.close();
      }
    } finally {
      await browser.close();
    }
  } finally {
    await app.close();
  }
} finally {
  globalThis.fetch = activeFetch;
}
