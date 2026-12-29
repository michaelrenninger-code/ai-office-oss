// pnpm exec tsx tests/playwright/office-developer-handoff-isolated.mts
import { randomUUID } from 'node:crypto';
import { chromium, expect as check } from '@playwright/test';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { flowVersion } from '../../server/providers/crm/office-flows.js';
import { languageModelOf } from '../setup/model-fake.js';
import { buildEditorFixture } from './office-developer-bundle.js';
import {
  agents,
  flows,
  data,
  mutate,
  editorSession,
  startEditorTestApp,
  installEditorFixture,
  origin,
} from './office-editor-lifecycle-api.js';

const assets = await buildEditorFixture();
const expect = check.configure({ timeout: 12000 });
const app = await startEditorTestApp();
const browser = await chromium.launch();
const gateway = app.application.container.resolve(agentsToken).models.gateway;
const original = {
  catalog: gateway.catalog,
  languageModel: gateway.languageModel,
};
const oldFetch = globalThis.fetch;
let attempts = 0,
  plans = 0;
globalThis.fetch = async () => {
  attempts++;
  throw Error('No external requests');
};
const matchPlan = {
  count: 'Zähle Akten je Kennung.',
  none: 'Welche Akte fehlt?',
  one: 'Vergleiche die Version.',
  many: 'Welche Nummer ist gemeint?',
  result: 'Zeige die Prüfung.',
};
Object.assign(gateway, {
  catalog: async () => ({
    services: [
      {
        name: 'local',
        title: 'Fixture',
        provider: 'local',
        models: [
          { value: 'test', label: 'Fixture', kind: 'chat', dimensions: null },
        ],
      },
    ],
  }),
  languageModel: async (ref: unknown) =>
    languageModelOf(ref, async (call) => {
      plans++;
      if (call.prompt.includes('Nur den Schlüssel für eine Übergabe'))
        return JSON.stringify({
          name: call.prompt.includes('Schlüsselprüfung Mobil')
            ? 'Schlüsselprüfung Mobil'
            : 'Schlüsselprüfung Desktop',
          goals: ['O1', 'O3', 'O6'],
          handoff: true,
          folderChoice: true,
          outputSettings: {
            file: 'Bericht',
            subset: 'Nur Abweichung',
            payload: ['Schlüssel'],
          },
          append: [
            {
              type: 'Agent',
              instruction: 'Lies den Schlüssel.',
              skills: ['Extraktion'],
              scope: ['Schlüssel', 'Beleg'],
              model: 'Lokal',
            },
            { type: 'Zielaktion', instruction: 'Zeige den Schlüssel.' },
          ],
        });
      if (call.prompt.includes('Weitere Prüfung vor beiden Rückfragen')) {
        return JSON.stringify({
          insertions: [
            {
              from: 2,
              via: 'many',
              to: 5,
              insert: [
                {
                  type: 'Warten',
                  days: 2,
                  instruction: 'Zwei Tage auf die Aktenliste warten.',
                },
              ],
            },
            {
              from: 2,
              via: 'no',
              to: 3,
              insert: [
                {
                  type: 'Agent',
                  instruction: 'Lies die fehlende Kennung nach.',
                },
              ],
            },
          ],
        });
      }
      if (
        call.prompt.includes('Frage mich vor der Planung') &&
        !call.prompt.includes('Nur die Aktenkennung')
      )
        return JSON.stringify({ clarify: 'matching' });

      if (
        call.prompt.includes('Nur die Aktenkennung im gewählten Profil') &&
        !call.prompt.includes('30 Tage ab Eingang')
      )
        return JSON.stringify({ clarify: 'period' });
      return JSON.stringify({ name: 'Aktenzuordnung', matchPlan });
    }),
});
try {
  const session = await editorSession(app);
  const personId = session.user.id;
  const profile = 'Prüfstelle';
  const { profileId } = await data<{ profileId: string }>(
    await mutate(session, '/systemSettings/officeDirectory', {
      action: 'new',
      name: profile,
      kind: 0,
      private: true,
      blank: true,
    }),
  );
  const q = app.database.query();
  const mandateId = 'personal:' + personId;
  const modelId = 'local/test';
  const write = (id: string, value: unknown) =>
    q
      .insertInto('crmSettings')
      .values({
        id,
        value: JSON.stringify(value),
        updatedAt: new Date().toISOString(),
      })
      .execute();
  await write(officeModelPolicyId('editor'), {
    version: 1,
    primary: modelId,
    fallbacks: [],
    regions: ['test'],
    grants: [
      {
        key: modelId,
        provider: 'local',
        region: 'test',
        contexts: ['manual'],
        dataTypes: ['crm', 'text'],
        tools: [],
      },
    ],
  });
  await write(
    modelAuthorizationId(
      {
        personId,
        mandateId,
        profileId,
        runId: randomUUID(),
        operationId: randomUUID(),
      },
      'developer-plan',
    ),
    {
      enabled: true,
      personId,
      profileId,
      mandateId,
      price: { version: 'v1', modelId, input: '1', output: '1', tools: '0' },
      limits: {
        day: '900000',
        mandate: '900000',
        profile: '900000',
        person: '900000',
        run: '900000',
      },
      maximum: { input: 40000, output: 2000 },
      timeoutMs: 10000,
    },
  );
  const readers = [
    ['abc100000001', 'Aktensuche', 'Extraktion'],
    ['abc100000002', 'Versionsprüfung', 'Abgleich'],
    ['abc100000003', 'Zweitprüfung', 'Abgleich'],
  ] as const;
  for (const [slot, Name, Skills] of readers)
    await data(
      await mutate(session, agents, {
        action: 'save',
        profileId,
        slot,
        expectedUserId: personId,
        expected: null,
        value: {
          Name,
          Aufgabe: 'Prüfe bereitgestellte Daten.',
          Anweisung: 'Nur Belege prüfen.',
          Modell: 'Lokal',
          Werkzeuge: 'Postfach',
          Skills,
          Aktionen: 'lesen',
        },
      }),
    );
  const versions = async () =>
    flowVersion.array().parse(await data(await session.fetch(flows)));
  const page = await browser.newPage({
    viewport: { width: 1280, height: 850 },
    hasTouch: true,
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(12000);
  const errors = await installEditorFixture(page, app, assets, session);
  const writes: string[] = [];
  await page.route('**/*', async (r) => {
    const req = r.request();
    if (req.method() !== 'POST') return r.fallback();
    const url = new URL(req.url());
    if (
      url.origin === origin &&
      ['', '/audit', '/proposal', '/proposal/develop', '/checkRevision'].some(
        (s) => url.pathname === app.publicBasePath + '/api' + flows + s,
      )
    ) {
      if (url.pathname.endsWith(flows))
        writes.push(req.headers()['idempotency-key'] ?? '');
      return r.fallback();
    }
    errors.push('Blocked ' + url.pathname);
    return r.abort();
  });
  const url =
    origin +
    '/ablaeufe?' +
    new URLSearchParams({ profile, id: profileId, kind: 'workflow' });
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const click = async (name: string) => button(name).click();
  const fit = async () =>
    expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  const input = page.getByRole('textbox', {
    name: 'Dein Änderungswunsch oder deine Zusatzinfo',
  });
  const goal =
    'Zähle Akten und lasse bei genau einem Treffer die Version prüfen.';
  async function start(width: number, clarify = false) {
    const before = plans;
    await page.setViewportSize({ width, height: 850 });
    await page.goto(url);
    const originalGoal = clarify
      ? goal + ' Frage mich vor der Planung nach der Zuordnung.'
      : goal;
    await input.fill(originalGoal);
    await click('Auftrag mit Modell klären');
    await click('Modellanfrage bestätigen');
    await expect(
      page.getByText('Wer übernimmt den ersten Agentenschritt im Entwurf?'),
    ).toBeVisible();
    expect(plans).toBe(before);
    await click('Modellanfrage bestätigen · Aktensuche');
    if (clarify) {
      await expect(page.getByText(/Merkmalen.*Treffer/)).toBeVisible();
      const answer = page.getByRole('textbox', { name: 'Deine Antwort' });
      const send = button('Mit dieser Antwort weiterplanen');
      await expect(send).toBeDisabled();
      await answer.fill('Nur die Aktenkennung verwenden.');
      expect(plans).toBe(before + 1);
      await fit();
      await send.click();
      await expect(input).toHaveValue(originalGoal);
      await expect(page.getByText(/Wer übernimmt Schritt 4/)).toBeVisible();
      await click('Fachliche Antwort ändern');
      await expect(answer).toHaveValue('Nur die Aktenkennung verwenden.');
      await expect(page.getByText(/Wer übernimmt Schritt 4/)).toHaveCount(0);
      await answer.fill('Nur die Aktenkennung im gewählten Profil verwenden.');
      expect(plans).toBe(before + 2);
      await send.click();
      await expect(
        page.getByText(/Zeitraum und welches Bezugsdatum/),
      ).toBeVisible();
      await expect(answer).toHaveValue('');
      await expect(send).toBeDisabled();
      await fit();
      await answer.fill('30 Tage ab Eingang.');
      expect(plans).toBe(before + 3);
      await send.click();
    }
    await expect(page.getByText(/Wer übernimmt Schritt 4/)).toBeVisible();
    await expect(page.getByText(/Bisher zugeordnet: Aktensuche/)).toBeVisible();
    expect(plans).toBe(before + (clarify ? 4 : 1));
    await fit();
  }
  async function review(name: string) {
    await click('Auswählen · ' + name);
    await click('Weiter zum nächsten Bereich');
    const assignments = page
      .getByRole('list', { name: 'Fachagenten je Schritt' })
      .getByRole('listitem');
    await expect(assignments).toHaveCount(2);
    await expect(assignments.nth(0)).toContainText('1 · Aktensuche');
    await expect(assignments.nth(1)).toContainText('4 · ' + name);
    await expect(assignments.nth(1)).toContainText(matchPlan.one);
    await fit();
  }
  try {
    await start(1280, true);
    await review('Aktensuche');
    await click('Antwort korrigieren');
    await expect(page.getByText(/Wer übernimmt Schritt 4/)).toBeFocused();
    await review('Versionsprüfung');
    expect(plans).toBe(4);
    await click('Geprüfte Änderung in den Entwurf übernehmen');
    await click('Entwurf hier prüfen');
    await click('Geprüften Entwurf speichern');
    await expect(button('Mit Agent bearbeiten')).toBeVisible();
    await expect(button('Aktenzuordnung')).toBeFocused();
    await expect(button('Aktenzuordnung')).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const saved = await versions();
    expect(saved).toHaveLength(1);
    expect(saved[0].active).not.toBe(true);
    const steps = saved[0].definition.steps!;
    expect(
      steps.filter((s) => s.type === 'Agent').map((s) => s.agentSlot),
    ).toEqual([readers[0][0], readers[1][0]]);
    expect(steps[1].routes?.yes).toBe(steps[3].id);
    await click('Mit Agent bearbeiten');
    await expect(page.getByText(/Gespeicherte Fassung · V1/)).toBeVisible();
    await expect(page.getByText('Inaktiv', { exact: true })).toBeVisible();
    await expect(button('1 · ' + matchPlan.count)).toContainText('Aktensuche');
    await expect(button('4 · ' + matchPlan.one)).toContainText(
      'Versionsprüfung',
    );
    console.log(
      'PASS corrected business answer and handoff, two synthetic previews, inactive save and reopen',
    );
    await input.fill(
      'Weitere Prüfung vor beiden Rückfragen einfügen. Fehlt die Akte, lies die Kennung nach. Bei mehreren Treffern zwei Tage warten.',
    );
    await click('Auftrag mit Modell klären');
    await click('Modellanfrage bestätigen');
    await expect(page.getByText(/Wer übernimmt Schritt 3/)).toBeVisible();
    await click('Auswählen · Versionsprüfung');
    const assignments = page
      .getByRole('list', { name: 'Fachagenten je Schritt' })
      .getByRole('listitem');
    await expect(assignments.nth(1)).toContainText('3 · Versionsprüfung');
    await click('Antwort korrigieren');
    await click('Auswählen · Aktensuche');
    await expect(assignments.nth(1)).toContainText('3 · Aktensuche');
    await expect(assignments.nth(2)).toContainText('5 · Versionsprüfung');
    await fit();
    expect(await versions()).toEqual(saved);
    await click('Geprüfte Änderung in den Entwurf übernehmen');
    await click('Entwurf hier prüfen');
    await click('Geprüften Entwurf speichern');
    await expect(button('Mit Agent bearbeiten')).toBeVisible();
    await expect(button('Aktenzuordnung')).toBeFocused();
    await expect(button('Aktenzuordnung')).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const revised = await versions();
    expect(revised).toHaveLength(2);
    expect(revised[1]).toEqual(saved[0]);
    expect(revised[0].active).toBe(false);
    const changed = revised[0].definition.steps!;
    expect(changed).toHaveLength(8);
    expect(changed[1].routes).toEqual({
      yes: steps[3].id,
      no: changed[2].id,
      many: changed[5].id,
    });
    expect(changed[2]).toMatchObject({
      type: 'Agent',
      agentSlot: readers[0][0],
      routes: { next: steps[2].id },
    });
    expect(changed[5]).toMatchObject({
      type: 'Warten',
      days: 2,
      routes: { next: steps[4].id },
    });
    await click('Mit Agent bearbeiten');
    await expect(page.getByText(/Gespeicherte Fassung · V2/)).toBeVisible();
    await expect(button('3 · Lies die fehlende Kennung nach.')).toContainText(
      'Aktensuche',
    );
    await expect(button('5 · ' + matchPlan.one)).toContainText(
      'Versionsprüfung',
    );
    expect(plans).toBe(5);
    console.log(
      'PASS revised two branches, corrected one reader, reopened inactive V2 with V1 preserved',
    );
    await app.application.container
      .resolve(userPreferencesServiceToken)
      .set(personId, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': 'Weitergabe, Datei ablegen',
      });
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 850 });
      await page.goto(url);
      const press = async (name: string) => {
        await button(name).scrollIntoViewIfNeeded();
        if (width === 390) await button(name).tap();
        else await click(name);
      };
      const title =
        width === 390 ? 'Schlüsselprüfung Mobil' : 'Schlüsselprüfung Desktop';
      const request =
        'Name ' +
        title +
        '. ' +
        'Nur den Schlüssel für eine Übergabe vorbereiten. Lies dafür Schlüssel und Beleg lokal mit Extraktion und zeige den Schlüssel. Frage nach dem Ziel und ob der Bericht für Ordner „Akte/{id}“ oder Ordner „Team/{datum}“ vorgesehen ist.';
      if (width === 390) await input.tap();
      else await input.focus();
      await expect(input).toBeFocused();
      await input.fill(request);
      const ask = async () => {
        await press('Auftrag mit Modell klären');
        await press('Modellanfrage bestätigen');
        await press('Modellanfrage bestätigen · Aktensuche');
        await expect(
          page.getByText(
            'Welches Ordnerschema soll der inaktive Entwurf verwenden?',
          ),
        ).toBeVisible();
        await press('Auswählen · Akte/{id}');
        await expect(
          page.getByText(
            'Für welchen Fachagenten soll die Übergabe vorbereitet werden?',
          ),
        ).toBeVisible();
        await expect(button('Auswählen · Aktensuche')).toHaveCount(0);
        await fit();
      };
      const baseline = await versions();
      await ask();
      await press('Später entscheiden');
      await expect(input).toHaveValue(request);
      expect(await versions()).toEqual(baseline);
      await ask();
      const prior = plans;
      const inspect = async (name: string) => {
        await press('Auswählen · ' + name);
        await press('Weiter zum nächsten Bereich');
        await press('Weiter zum nächsten Bereich');
        await expect(
          button('Geprüfte Änderung in den Entwurf übernehmen'),
        ).toBeVisible();
        await fit();
      };
      await inspect('Zweitprüfung');
      await press('Antwort korrigieren');
      await inspect('Versionsprüfung');
      expect(plans).toBe(prior);
      await press('Geprüfte Änderung in den Entwurf übernehmen');
      await press('Entwurf hier prüfen');
      await press('Geprüften Entwurf speichern');
      const reopen = page
        .locator('.task-line')
        .filter({ has: button(title) })
        .getByRole('button', { name: 'Mit Agent bearbeiten', exact: true });
      await expect(reopen).toBeVisible();
      await expect(button(title)).toBeFocused();
      await expect(button(title)).toHaveAttribute('aria-expanded', 'true');
      const fresh = (await versions()).filter(
        (v) => !baseline.some((old) => old.flowId === v.flowId),
      );
      expect(fresh).toHaveLength(1);
      expect(fresh[0].active).not.toBe(true);
      expect(fresh[0].definition.outputSettings).toMatchObject({
        transferSlot: readers[1][0],
        folder: 'Akte/{id}',
        file: 'Bericht',
        payload: ['Schlüssel'],
      });
      expect(fresh[0].definition.steps?.[0]).toMatchObject({
        skills: ['Extraktion'],
        scope: ['Schlüssel', 'Beleg'],
        model: 'Lokal',
        agentSlot: readers[0][0],
      });
      await reopen.scrollIntoViewIfNeeded();
      if (width === 390) await reopen.tap();
      else await reopen.click();
      await expect(page.getByText(/Gespeicherte Fassung · V1/)).toBeVisible();
      console.log(
        'PASS transfer correction, native save and reopening at ' + width,
      );
    }
    const beforeWithdrawal = await versions();
    await start(375);
    await click('Später entscheiden');
    await expect(input).toHaveValue(goal);
    await expect(button('Auswählen · Zweitprüfung')).toHaveCount(0);
    await start(390, true);
    const slot = readers[2][0];
    const snapshots = await data<{ slot: string; stamp: string }[]>(
      await session.fetch(agents + '?profileId=' + profileId),
    );
    await data(
      await mutate(session, agents, {
        action: 'archive',
        profileId,
        slot,
        expectedUserId: personId,
        expected: snapshots.find((a) => a.slot === slot)!.stamp,
      }),
    );
    await click('Auswählen · Zweitprüfung');
    await expect(page.getByText(/Zugriff oder Fassung/)).toBeVisible();
    await expect(
      button('Geprüfte Änderung in den Entwurf übernehmen'),
    ).toHaveCount(0);
    expect(await versions()).toEqual(beforeWithdrawal);
    expect(writes).toHaveLength(4);
    expect(writes[1]).toBeTruthy();
    expect(writes[1]).not.toBe(writes[0]);
    expect(writes[0]).toBeTruthy();
    expect(plans).toBe(14);
    expect(attempts).toBe(0);
    expect(errors).toEqual([]);
    expect(
      await q.selectFrom('officeFlowStates').selectAll().execute(),
    ).toEqual([]);
    console.log(
      'PASS mobile deferral and withdrawal, no activation or external access',
    );
  } catch (e) {
    console.error(
      errors,
      plans,
      writes.length,
      (await page.locator('body').innerText()).slice(-1800),
    );
    throw e;
  }
} finally {
  globalThis.fetch = oldFetch;
  Object.assign(gateway, original);
  await browser.close();
  await app.close();
}
