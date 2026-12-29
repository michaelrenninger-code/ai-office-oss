import { chooseTransferValue } from './transfer-select.js';
// pnpm exec tsx tests/playwright/office-case-questions-isolated.mts
// P04 · Q2.5.167. Synthetic stored rows only. No activation or mailbox import.
import { caseQuestionsText } from '../../client/locales/office-case-questions.js';
import { chooseTransferOption, openTransferSelect } from './transfer-select.js';
import { createHash, randomUUID } from 'node:crypto';
import { chromium, expect as check } from '@playwright/test';
import { build } from 'vite';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { profileModel } from '../../server/providers/crm/office-profile.js';
import { samplePdf } from '../logic/office-beleg-fixtures.js';
import {
  editorSession,
  startEditorTestApp,
  origin,
} from './office-editor-lifecycle-api.js';

const expect = check.configure({ timeout: 20000 });
const desk = '/workspace/profileDesk';
// The shell and unrelated task grid are outside the case flow. Keep the actual
// desk client, Modules, CaseModule, CaseQuestions and CaseBriefing.
const shell = `
const api=async(path,method,body)=>{
 const response=await fetch('/'+path,{method,body:JSON.stringify(body)});
 if(!response.ok)throw Error('access denied');
 return response.json();
};
const queries={};
export const useQueryClient=()=>queries,useSubmission=()=>({run:()=>{throw Error('read only')}}),
useCrmApi=()=>api,useCrmAccessRevision=()=>({user:'local'}),useLiveSessionUserId=()=>'local',
useCrmText=()=>({language:'de-DE'}),useTranslation=()=>({i18n:{language:'de-DE'}}),useLocale=()=>({locale:'de-DE'}),DataTable=()=>null;
`;
const entry = `
import {createElement as h,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import Modules from '/client/pages/profile-preview/Modules.tsx';
import {useProfileDesk} from '/client/components/crm/profile-desk.ts';
function App(){
 const {client}=useProfileDesk();
 const [profiles,set]=useState([]);
 useEffect(()=>{client.catalog().then(result=>set(result.profiles))},[client]);
 return h(Modules,{api:client,profiles});
}
createRoot(document.querySelector('#root')).render(h(App));`;
const bundle = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: 'error',
  plugins: [
    {
      name: 'case-questions',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id === 'case-questions') return '\0case-questions';
        if (
          importer?.endsWith('/crm/profile-desk.ts') &&
          [
            '@tanstack/react-query',
            '@nocobase/app-client',
            './api.js',
          ].includes(id)
        )
          return '\0shell';
        if (
          importer?.includes('/profile-preview/') &&
          ['#components/crm/api', '#components/data-table'].includes(id)
        )
          return '\0shell';
        if (
          (importer?.endsWith('/settings/office-case-briefing.tsx') ||
            importer?.endsWith('/profile-preview/CasePriorities.tsx')) &&
          id === '@nocobase/i18n/client'
        )
          return '\0shell';
      },
      load(id) {
        if (id === '\0shell') return shell;
        if (id === '\0case-questions') return entry;
      },
    },
  ],
  esbuild: { jsx: 'automatic', jsxDev: false },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    target: 'esnext',
    minify: false,
    rollupOptions: {
      input: 'case-questions',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(bundle) || !('output' in bundle))
  throw Error('Expected single build');

const contact = 'post@example.test';
const recipient = 'empfang@example.test';
const withoutHint = 'ablage@example.test';
const unconfirmed = 'Dazu finde ich keinen bestätigten Nachweis.';
const fileId = randomUUID();
const pdf = samplePdf('Frist: 2027-02-18');
const version = createHash('sha256').update(pdf).digest('hex');
function table(name: string, fields: Record<string, string>) {
  const data = {
    subject: 'R-8',
    purpose: 'Abgleich',
    account: 'local',
    source: name,
    day: '2025-01-03',
    version: 'v2',
    section: 'Seite 1',
    type: name,
    views: '9',
    catalog: 'K',
    destination: 'R-8',
    expires: '2099-01-01',
    revoked: '0',
    ...fields,
  };
  return {
    id: randomUUID(),
    name,
    kind: 'Eigene Tabelle',
    restricted: 'Eigentümer',
    fields: Object.entries(data).map(([field, recordValue]) => ({
      id: randomUUID(),
      name: field,
      type: 'Text',
      read: true,
      write: false,
      options: {
        fieldEN: 'case.' + field,
        recordValue,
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
const letter = table('Antrag', {
  source: 'archive:' + fileId,
  version,
  day: '2025-01-01',
  correspondent: contact,
  participantRole: 'Absender',
  required: 'Antrag|Bestätigung',
  hint: 'Antrag eingereicht',
  statement: 'assertion',
  deadlineOrigin: 'court',
  deadlineZone: 'Europe/Berlin',
  deadlineGap: 'delivery',
  deadlineBasis: 'Originalangabe S1',
  deadlineId: 'Antwort',
  deadlineDay: '2027-02-18',
  deadlineState: 'open',
});
const missing = table('Bestätigung', {
  source: 'archive:' + randomUUID(),
  version,
  day: '2025-01-02',
  deadlineId: 'Nachreichung',
  deadlineDay: '2027-02-28',
  deadlineState: 'open',
});
const deadlineBefore = table('Terminvermerk', {
  day: '2025-01-01',
  section: 'Abschnitt A',
  deadlineId: 'Rückruf',
  deadlineDay: '2027-01-20',
  deadlineState: 'open',
});
const deadlineAfter = table('Terminänderung', {
  day: '2025-01-02',
  section: 'Abschnitt B',
  deadlineId: 'Rückruf',
  deadlineDay: '2027-01-22',
  deadlineState: 'open',
  correspondent: recipient,
  participantRole: 'Empfänger',
  hint: 'Weitergeleiteter Terminhinweis',
});
const completed = table('Abschluss', {
  section: 'Abschnitt Abschluss',
  correspondent: withoutHint,
  participantRole: 'Absender',
  deadlineId: 'Eingangsbestätigung',
  deadlineDay: '2027-02-12',
  deadlineState: 'done',
});
const finance = {
  order: 'asset',
  line: '01',
  unit: 'h',
  ordered: '24',
  quantity: '6',
  currency: 'EUR',
  priceBasis: 'net',
  scenario: 'real',
  minor: '100',
  assigned: '1',
  period: 'P1',
  from: '2025-01-01',
  until: '2025-12-31',
  receivableId: 'r1',
};
const invoice = table('Rechnung', {
  ...finance,
  kind: 'invoice',
  creditor: 'Testfirma Nord',
  document: 'INV-17',
  reference: 'inv',
});
const reminder = table('Mahnung', {
  ...finance,
  kind: 'reminder',
  creditor: 'Testfirma Nord',
  collection: '1',
  reminderStage: 'Zweite Erinnerung',
  consequenceQuote: 'Wir kündigen eine Rückfrage an.',
  document: 'REM-17',
  reference: 'rem',
});
const unrelated = table('Weitere Rechnung', {
  ...finance,
  kind: 'invoice',
  document: 'INV-170',
  reference: 'other',
  receivableId: 'r10',
});
const differences = ['EUR', 'USD'].flatMap((currency, i) =>
  ['invoice', 'reminder'].map((kind, j) =>
    table('Differenz' + i + j, {
      ...finance,
      kind,
      document: 'DOC-' + i + j,
      reference: 'ref-' + i + j,
      receivableId: 'compare-' + i,
      currency: j ? currency : 'EUR',
      minor: j && !i ? '12345' : '2200',
    }),
  ),
);
const conflict = ['2027-01-11', '2027-01-12'].map((deadlineDay, i) =>
  table('Andere Akte ' + i, {
    subject: 'R-80',
    deadlineId: 'Streitfall',
    deadlineState: 'open',
    deadlineDay,
  }),
);
const app = await startEditorTestApp();
const originalFetch = globalThis.fetch;
const unexpected: string[] = [];
globalThis.fetch = async () => {
  unexpected.push('network');
  throw Error('offline');
};
try {
  const session = await editorSession(app);
  const ownerId = session.user.id;
  const db = app.database.query();
  const scope = 'd'.repeat(64);
  await db
    .insertInto('officeAcqMandates')
    .values({
      id: scope,
      ownerId,
      slug: 'p04-questions',
      label: 'Synthetische Prüfung',
      programIndustries: '[]',
    })
    .execute();
  const grant = (id: string, actions: string) =>
    app.application.container
      .resolve(userPreferencesServiceToken)
      .set(ownerId, profileRightsKey(id), {
        'Rolle der Testperson': 'Eigentümer',
        'Aktionen je Profil': actions,
      });
  async function fixture(tables: ReturnType<typeof table>[]) {
    const id = randomUUID();
    const name = 'Testprofil';
    const config = {
      id,
      name,
      scope,
      revision: 1,
      icon: '',
      color: '',
      labels: [],
      companies: [],
      contacts: [],
      accounts: [],
      domains: [],
      excluded: [],
      draft: false,
    };
    const model = profileModel.parse({
      info: { name, kind: 3, private: false },
      tables,
      receipts: [],
    });
    await db
      .insertInto('officeProfileData')
      .values({
        ownerId,
        profileId: id,
        revision: 1,
        model: JSON.stringify(model),
      })
      .execute();
    await db
      .insertInto('officeProfileBindings')
      .values({
        id,
        ownerId,
        scope,
        revision: 1,
        config: JSON.stringify(config),
      })
      .execute();
    await grant(id, 'Tabelle lesen, Anhänge, Preis');
    return id;
  }
  const profileId = await fixture([
    letter,
    missing,
    deadlineBefore,
    deadlineAfter,
    completed,
    invoice,
    reminder,
    unrelated,
    ...differences,
    ...conflict,
    table('Hidden', { views: '2' }),
  ]);
  const other = await fixture([
    table('Fremdbeleg', { correspondent: contact }),
  ]);
  const historyId = randomUUID(),
    date = '2025-01-01T12:00:00Z';
  const laterTerm = 'Synthetische Folgefundstelle';
  const batchCopies = Array.from({ length: 6 }, (_, index) => {
    const bytes = samplePdf(
      index === 4 ? laterTerm : 'Synthetischer Vergleichsbeleg',
    );
    const digest = createHash('sha256').update(bytes).digest('hex');
    const id = randomUUID();
    const name = `Kopie-${index + 1}.pdf`;
    const record = table('Kopie ' + (index + 1), {
      source: 'archive:' + id,
      version: digest,
    });
    return { id, name, bytes, digest, record };
  });
  const batchProfile = await fixture(batchCopies.map(({ record }) => record));
  const batchHistory = randomUUID();
  await db
    .insertInto('officeProfileHistory')
    .values({
      id: batchHistory,
      ownerId,
      profileId: batchProfile,
      sourceId: randomUUID(),
      sourceOperation: randomUUID(),
      target: version,
      mode: 'copy',
      createdAt: date,
      snapshot: JSON.stringify({
        subject: 'Synthetische Kopien',
        address: contact,
        received: date,
        body: 'Test',
      }),
    })
    .execute();
  await db
    .insertInto('officeProfileAttachments')
    .values(
      batchCopies.map(({ id, name, bytes, digest }) => ({
        id,
        name,
        version: digest,
        historyId: batchHistory,
        source: id,
        size: bytes.length,
        payload: JSON.stringify({
          base64: bytes.toString('base64'),
          sha256: digest,
        }),
      })),
    )
    .execute();
  await db
    .insertInto('officeProfileHistory')
    .values({
      id: historyId,
      ownerId,
      profileId,
      sourceId: randomUUID(),
      sourceOperation: randomUUID(),
      target: version,
      mode: 'copy',
      createdAt: date,
      snapshot: JSON.stringify({
        subject: 'Antrag',
        address: contact,
        received: date,
        body: 'Test',
      }),
    })
    .execute();
  await db
    .insertInto('officeProfileAttachments')
    .values({
      id: fileId,
      historyId,
      source: version,
      version,
      name: 'Antrag.pdf',
      size: pdf.length,
      payload: JSON.stringify({
        base64: pdf.toString('base64'),
        sha256: version,
      }),
    })
    .execute();

  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    page.setDefaultTimeout(20000);
    page.on('pageerror', (err) => {
      unexpected.push(err.message);
      console.error(err.message);
    });
    const reads: string[] = [];
    const original = {
      action: 'profileModules',
      module: 'cases',
      profileId,
      profileRevision: 1,
      caseOriginal: { rowId: letter.id, fileId, version, digest: version },
    };
    const lookup = {
      action: 'profileModules',
      module: 'cases',
      profileId,
      profileRevision: 1,
      caseSearch: { rowId: letter.id, query: 'Frist: 2027' },
    };
    async function denied(body: object) {
      const res = await session.fetch(desk, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect([403, 409]).toContain(res.status);
      expect(await res.text()).not.toContain('base64');
    }
    await page.route('**/*', async (route) => {
      const req = route.request();
      if (req.url() === origin + '/' && req.method() === 'GET')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="de"><script type="application/json" id="nocobase-runtime-config">{"version":1,"config":{"app":{"basePath":"/"}}}</script><div id="root"></div></html>',
        });
      if (req.url() === origin + desk && req.method() === 'POST') {
        const body = req.postDataJSON();
        if (
          body.action === 'catalog' ||
          ((body.caseOriginal || body.caseSearch) &&
            body.module === 'cases' &&
            [profileId, batchProfile].includes(body.profileId) &&
            body.action === 'profileModules') ||
          (body.action === 'profileModules' &&
            ['tasks', 'cases'].includes(body.module) &&
            [profileId, other, batchProfile].includes(body.profileId) &&
            body.profileRevision === 1 &&
            Object.keys(body).length === 4)
        ) {
          const res = await session.fetch(desk, {
            method: 'POST',
            headers: { Origin: origin, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          const text = await res.text();
          if (
            !res.ok ||
            !res.headers.get('cache-control')?.includes('no-store')
          )
            unexpected.push(body.action + ' ' + res.status);
          if (body.caseSearch && body.profileId === profileId) {
            expect(body).toEqual({
              ...lookup,
              caseSearch: {
                ...lookup.caseSearch,
                batch: [original.caseOriginal],
              },
            });
            expect(JSON.parse(text).data).toEqual({
              rows: [],
              truncated: false,
              caseMatches: {
                total: 2,
                checked: 1,
                hits: [letter.id],
                proofs: [
                  { ...original.caseOriginal, name: 'Antrag.pdf', pages: [1] },
                ],
              },
            });
          } else if (body.caseSearch) {
            expect(body.caseSearch.batch.length).toBeLessThanOrEqual(4);
            expect(JSON.parse(text).data.caseMatches.total).toBe(6);
            expect(text).not.toContain(laterTerm);
            expect(text).not.toContain('base64');
          } else if (body.caseOriginal) {
            if (body.profileId === profileId) {
              expect(body).toEqual(original);
              expect(JSON.parse(text).data.caseOriginal.base64).toBe(
                pdf.toString('base64'),
              );
            } else {
              const fifth = batchCopies[4];
              expect(body.caseOriginal).toEqual({
                rowId: fifth.record.id,
                fileId: fifth.id,
                version: fifth.digest,
                digest: fifth.digest,
              });
              expect(JSON.parse(text).data.caseOriginal.base64).toBe(
                fifth.bytes.toString('base64'),
              );
            }
          } else if (body.module === 'cases') {
            if (
              text.includes('base64') ||
              text.includes('Hidden') ||
              (body.profileId === profileId && text.includes('Fremdbeleg'))
            )
              unexpected.push('unscoped response');
            // Retain the first failed comparison even if a later read succeeds.
            // Report only its category, never the document or request body.
            const rows: { id: string; evidenceIssue?: string }[] =
              JSON.parse(text).data.cases;
            const issue = rows.find(
              (row) => row.id === letter.id,
            )?.evidenceIssue;
            if (issue) {
              const diagnostic =
                'Synthetic PDF check ' +
                (reads.length + 1) +
                ' failed: ' +
                issue;
              unexpected.push(diagnostic);
              console.error(diagnostic);
            }
            reads.push(body.profileId);
          }
          return route.fulfill({
            status: res.status,
            contentType: 'application/json',
            body: text,
          });
        }
      }
      unexpected.push(req.url());
      return route.abort();
    });
    await page.goto(origin);
    for (const file of bundle.output)
      if (file.type === 'chunk')
        await page.addScriptTag({ type: 'module', content: file.code });
    const pick = (name: string) =>
      page.getByRole('combobox', { name, exact: true });
    const open = async (id: string) => {
      await chooseTransferOption(
        pick('Arbeitsprofil'),
        `Testprofil · ${id.slice(0, 8)}`,
      );
      await chooseTransferOption(pick('Bereich'), 'Akten und Fristen');
      await expect(pick('Frage auswählen')).toBeVisible();
    };
    const answer = page.getByRole('region', {
      name: 'Antwort mit Fundstellen',
    });
    const questionText = caseQuestionsText('de-DE');
    const documents = [letter, reminder, ...differences];
    async function ask(
      value: string,
      field = 'Frage auswählen',
      id = profileId,
    ) {
      const previous = reads.length;
      if (field === 'input') {
        const input = page.getByRole('textbox', { name: 'Frage zur Akte' });
        await input.fill(value);
        await input.press('Enter');
      } else if (field === 'Frage auswählen') {
        await chooseTransferOption(
          pick(field),
          questionText(value as Parameters<typeof questionText>[0]),
        );
      } else if (field === 'Schreiben auswählen') {
        const document = documents.find(({ id }) => id === value);
        if (!document) throw Error('Unknown evidence fixture');
        await chooseTransferOption(
          pick(field),
          new RegExp(` · ${document.name} · `, 'u'),
        );
      } else {
        await chooseTransferOption(pick(field), value);
      }
      await expect.poll(() => reads.length).toBe(previous + 1);
      expect(reads.at(-1)).toBe(id);
      await expect(answer).toBeVisible();
    }
    await open(profileId);
    await page.setViewportSize({ width: 320, height: 760 });
    await chooseTransferValue(pick('Ansicht'), 'history');
    await page.getByRole('button', { name: 'Belegfilter' }).click();
    await chooseTransferValue(pick('Kontakt'), contact);
    await chooseTransferValue(pick('Belegdatum'), '2025-01-02');
    const empty = page.getByText('Keine Treffer in dieser Auswahl.');
    await expect(empty).toBeVisible();
    await chooseTransferValue(pick('Belegdatum'), '2025-01-01');
    await chooseTransferValue(pick('Art'), 'Antrag');
    await chooseTransferValue(pick('Frist'), '2027-02-18');
    const search = page.getByRole('searchbox', {
      name: 'Beleg, Fundstelle oder Posten suchen',
    });
    await search.fill('Frist: 2027');
    await expect(empty).toBeVisible();
    await page
      .getByRole('button', { name: 'Anhangstellen durchsuchen' })
      .click();
    await expect(page.getByText(/1 von 2 Anhangstellen geprüft/)).toBeVisible();
    await expect(
      page.getByRole('button', {
        name: /Profilkopie herunterladen.*Antrag.pdf/,
      }),
    ).toBeVisible();
    await search.fill('eingereicht');
    await expect(page.getByText(/1 von 2 Anhangstellen geprüft/)).toHaveCount(
      0,
    );
    await denied({ ...lookup, profileId: other });
    await denied({ ...lookup, profileRevision: 2 });
    await denied({ ...lookup, caseOriginal: original.caseOriginal });
    await denied({
      ...lookup,
      caseSearch: { ...lookup.caseSearch, rowId: missing.id },
    });
    const link = page.getByRole('button', {
      name: /Profilkopie herunterladen.*Antrag.pdf/,
    });
    await expect(link).toHaveCount(1);
    const copy = page.waitForEvent('download');
    await link.press('Enter');
    expect((await copy).suggestedFilename()).toBe('Antrag.pdf');
    await expect(link).toBeFocused();
    await expect(search).toHaveValue('eingereicht');
    await expect(pick('Kontakt')).toHaveAttribute('data-value', contact);
    await page
      .getByRole('button', { name: 'Filter zurücksetzen', exact: true })
      .click();
    await expect(search).toHaveValue('');
    await expect(pick('Kontakt')).toHaveAttribute('data-value', '');
    await ask('Was ist passiert?', 'input');
    const history = await answer.innerText();
    for (const token of [
      '2025-01-01',
      'Antrag.pdf',
      fileId,
      'Seite 1',
      version,
      'Behauptung',
      'Antrag eingereicht',
      '2025-01-02',
    ])
      expect(history).toContain(token);
    expect(history.indexOf('2025-01-01')).toBeLessThan(
      history.indexOf('2025-01-02'),
    );
    expect(history).not.toMatch(/Fremdbeleg|Andere Akte/);
    await ask('Wer war beteiligt?', 'input');
    const participants = answer.getByRole('listitem');
    const writer = participants.filter({ hasText: contact });
    await expect(writer).toContainText('Absender');
    await expect(writer).toContainText('2025-01-01');
    await expect(writer).toContainText('Antrag.pdf');
    const receivingParty = participants.filter({ hasText: recipient });
    await expect(receivingParty).toContainText('Empfänger');
    await expect(receivingParty).toContainText('2025-01-02');
    await expect(receivingParty).toContainText('Abschnitt B');
    await expect(participants.filter({ hasText: withoutHint })).toContainText(
      'Abschnitt Abschluss',
    );

    await ask('Was schrieb diese Person?', 'input');
    const writers = answer.getByRole('combobox', {
      name: 'Kontakt auswählen',
      exact: true,
    });
    const writerOptions = await openTransferSelect(writers);
    await expect(writerOptions.getByRole('option')).toHaveCount(2);
    await expect(
      writerOptions.getByRole('option', { name: contact, exact: true }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(writerOptions).toHaveCount(0);
    await expect(answer.getByRole('listitem')).toHaveCount(0);
    await ask(contact, 'Kontakt auswählen');
    await expect(answer.getByRole('listitem')).toHaveCount(1);
    await expect(answer).toContainText('2025-01-01');
    await expect(answer).toContainText('Antrag eingereicht');
    await expect(answer).toContainText('Antrag.pdf');
    await expect(answer).toContainText('Seite 1');
    await expect(answer).not.toContainText('Weitergeleiteter Terminhinweis');

    await ask('Was hat sich geändert?', 'input');
    const comparison = answer.getByRole('combobox', {
      name: 'Vergleichen ab',
      exact: true,
    });
    const comparisonOptions = await openTransferSelect(comparison);
    await expect(
      comparisonOptions.getByRole('option', {
        name: '2025-01-01',
        exact: true,
      }),
    ).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(comparisonOptions).toHaveCount(0);
    await ask('2025-01-02', 'Vergleichen ab');
    for (const token of [
      '2025-01-01',
      '2025-01-02',
      '2027-01-20',
      '2027-01-22',
      'Abschnitt A',
      'Abschnitt B',
    ])
      await expect(answer).toContainText(token);
    await expect(answer).not.toContainText(/2027-02-28|Abschnitt Abschluss/);
    await ask('2025-01-03', 'Vergleichen ab');
    await expect(answer).toContainText(unconfirmed);
    await expect(answer.getByRole('listitem')).toHaveCount(0);

    await ask('Welche Frist ist genannt?', 'input');
    await expect(answer).toContainText('Eingangsbestätigung · Erledigt');
    const done = answer
      .getByRole('listitem')
      .filter({ hasText: 'Abschnitt Abschluss' });
    await expect(done).toContainText('2027-02-12 Erledigt');
    await expect(done).toContainText('2025-01-03');
    await expect(answer).not.toContainText('2027-02-28');

    await ask('open');
    await expect(answer).toContainText('Bestätigung · Anforderung laut');
    await expect(answer).toContainText(
      'Datumsangabe im Beleg · 2027-02-18 Zu prüfen',
    );
    await expect(answer).toContainText('Dringend prüfen');
    await expect(answer).toContainText(
      'Gericht · Zustellung offen · Europe/Berlin · Herleitung · Originalangabe S1',
    );
    await expect(answer.locator('time[datetime="2027-02-18"]')).toHaveCount(0);
    await expect(answer).toContainText('Nachweis fehlt');
    await expect(answer).not.toContainText('2027-02-28');
    await expect(answer).not.toContainText('2027-02-12');
    await ask('Was fehlt?', 'input');
    await expect(answer).toContainText('Bestätigung · Anforderung laut');
    await expect(answer).toContainText('2025-01-01');
    await expect(answer).toContainText('Seite 1');
    await expect(answer).toContainText(fileId);
    await expect(answer).not.toContainText('2027-02-18');
    await ask('Wo steht das?', 'input');
    await ask(letter.id, 'Schreiben auswählen');
    await expect(answer.getByRole('list')).toContainText(version);
    await expect(answer).toContainText('2025-01-01');
    await expect(answer).toContainText('Seite 1');
    const usage = answer.getByRole('button', { name: 'Verwendet in' });
    await usage.press('Enter');
    const details = answer.getByRole('region', { name: 'Verwendet in' });
    await expect(details).toContainText('Zugeordneter Kontakt · ' + contact);
    await details.getByRole('button', { name: 'Chronologie' }).press('Enter');
    const trial = details.getByRole('region', { name: 'Ergebnis der Probe' });
    await expect(trial).toContainText('Prüfaufgabe · Antwort');
    await expect(trial).toContainText('Behauptung');
    await expect(trial).not.toContainText(contact);
    await expect(
      answer.getByRole('region', { name: 'Verwendet in' }),
    ).toContainText(version);
    await answer
      .getByRole('button', { name: 'Zurück zur Fundstelle' })
      .press('Enter');
    await expect(usage).toBeFocused();
    const download = page.waitForEvent('download');
    await answer
      .getByRole('button', { name: /Profilkopie herunterladen/ })
      .click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('Antrag.pdf');
    const digest = createHash('sha256');
    for await (const chunk of await file.createReadStream())
      digest.update(chunk);
    expect(digest.digest('hex')).toBe(version);
    await denied({ ...original, profileId: other });
    await denied({ ...original, profileRevision: 2 });
    await denied({
      ...original,
      caseOriginal: { ...original.caseOriginal, version: '0'.repeat(64) },
    });
    await denied({
      ...original,
      caseOriginal: { ...original.caseOriginal, digest: '0'.repeat(64) },
    });
    await ask('contact');
    await ask(contact, 'Kontakt auswählen');
    await expect(answer.getByRole('list')).toContainText('Antrag.pdf');
    await expect(answer.getByRole('listitem')).toHaveCount(1);
    await usage.press('Enter');
    await expect(details.getByRole('checkbox')).toHaveCount(0);
    await details.getByRole('button', { name: 'Nachschlagen' }).press('Enter');
    await expect(trial).toContainText('Antrag.pdf');
    await page.keyboard.press('Escape');
    await expect(usage).toBeFocused();
    await ask('Welche Rechnung gehört dazu?', 'input');
    await ask(reminder.id, 'Schreiben auswählen');
    const pair = answer.getByRole('list');
    await expect(pair.getByRole('listitem')).toHaveCount(2);
    for (const text of [
      'Testfirma Nord',
      'Zweite Erinnerung',
      'Inkassoschreiben',
      'Wir kündigen eine Rückfrage an.',
    ])
      await expect(pair).toContainText(text);
    await expect(pair).toContainText('INV-17');
    await expect(pair).toContainText('REM-17');
    for (const doc of ['INV-17', 'REM-17']) {
      const row = pair.getByRole('listitem').filter({ hasText: doc });
      await expect(row).toContainText('2025-01-03');
      await expect(row).toContainText('Seite 1');
    }
    await expect(pair).not.toContainText('INV-170');
    await ask('amounts');
    await expect(answer.getByText(/Abweichende Beträge/)).toHaveCount(2);
    for (const [doc, value] of [
      ['DOC-00', '22,00 EUR'],
      ['DOC-01', '123,45 EUR'],
      ['DOC-10', '22,00 EUR'],
      ['DOC-11', '22,00 USD'],
    ]) {
      await expect(
        answer.getByRole('listitem').filter({ hasText: doc }),
      ).toContainText(value);
    }
    await expect(answer).not.toContainText('Restbetrag');
    await ask('invoices');
    await ask(differences[1].id, 'Schreiben auswählen');
    await expect(answer).toContainText(unconfirmed);
    await grant(profileId, 'Tabelle lesen, Anhänge');
    await ask('amounts');
    await expect(answer).toContainText(unconfirmed);
    await expect(answer).not.toContainText(/USD|EUR|DOC-/);
    await expect(
      page.getByText(
        /Testfirma Nord|Zweite Erinnerung|Wir kündigen eine Rückfrage an/,
      ),
    ).toHaveCount(0);
    await ask('invoices');
    await expect(answer).toContainText(unconfirmed);
    await expect(page.getByText(/INV-17/)).toHaveCount(0);
    await ask('Bitte auch andere Profile durchsuchen', 'input');
    await expect(answer).toContainText('Welche der angebotenen Fragen');
    await chooseTransferOption(pick('Akte'), 'R-80 · Abgleich · local');
    await expect(answer).toHaveCount(0);
    await ask('deadlines');
    await expect(answer).toContainText('Widersprüchliche Fristen');
    await expect(answer).not.toContainText(/2027-01-1[12]/);
    await grant(profileId, 'Tabelle lesen');
    await denied(original);
    await denied(lookup);
    await chooseTransferOption(
      pick('Frage auswählen'),
      questionText('history'),
    );
    await expect(page.getByText(/Keine freigegebenen Akten/)).toBeVisible();
    await expect(answer).toHaveCount(0);
    await open(other);
    await ask('history', 'Frage auswählen', other);
    await expect(answer).toContainText('Fremdbeleg');
    await expect(answer).not.toContainText(fileId);
    await open(batchProfile);
    await chooseTransferValue(pick('Ansicht'), 'history');
    await search.fill(laterTerm);
    await page
      .getByRole('button', { name: 'Anhangstellen durchsuchen', exact: true })
      .click();
    await expect(
      page.getByText('4 von 6 Anhangstellen geprüft · 0 Treffer vor Filtern'),
    ).toBeVisible();
    await page
      .getByRole('button', { name: 'Weitere Anhangstellen durchsuchen' })
      .press('Enter');
    await expect(
      page.getByText('6 von 6 Anhangstellen geprüft · 1 Treffer vor Filtern'),
    ).toBeVisible();
    const fifthLink = page.getByRole('button', {
      name: /Profilkopie herunterladen.*Kopie-5.pdf/,
    });
    await expect(fifthLink).toBeVisible();
    const laterDownload = page.waitForEvent('download');
    await fifthLink.press('Enter');
    expect((await laterDownload).suggestedFilename()).toBe('Kopie-5.pdf');
    await expect(fifthLink).toBeFocused();
    await expect(search).toHaveValue(laterTerm);
    const changed = batchCopies[4];
    const changedRequest = {
      ...lookup,
      profileId: batchProfile,
      caseSearch: {
        rowId: changed.record.id,
        query: laterTerm,
        batch: [
          {
            rowId: changed.record.id,
            fileId: changed.id,
            version: changed.digest,
            digest: '0'.repeat(64),
          },
        ],
      },
    };
    await denied(changedRequest);
    await denied({ ...changedRequest, profileId: other });
    expect(unexpected).toEqual([]);
    console.log(
      'V04.04 / Q2.5.167: 8 contract questions and previous queries, signed API, ' +
        reads.length +
        ' case reads, two profiles, conflict, missing proof, price and attachment revocation',
    );
  } finally {
    await browser.close();
  }
} finally {
  globalThis.fetch = originalFetch;
  await app.close();
}
