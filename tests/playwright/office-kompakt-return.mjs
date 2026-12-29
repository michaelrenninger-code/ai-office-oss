import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  const path = origin + '/main/api/systemSettings/officeFlows',
    evidence = origin + '/main/api/systemSettings/officeEvidence';
  const prefs = (
    await (
      await page.request.get(origin + '/main/api/users/me/preferences')
    ).json()
  ).data;
  const profileId = Object.keys(prefs)
    .find((k) => k.endsWith('.sample') && prefs[k].profile === 'P-N')
    .split('.')[2];
  const flowId = randomUUID();
  const version = {
    flowId,
    revision: 1,
    sequence: 1,
    active: true,
    savedAt: new Date().toISOString(),
    definition: {
      name: 'Belegprobe',
      profileName: 'Firma Nord',
      profileId,
      kind: 'chat',
      start: 'dialog',
      event: '',
      goals: ['O1'],
      mapping: [],
      instructions: 'Prüfe Belege',
    },
  };
  const binding = {
    id: 't1',
    order: 'PO1',
    period: '2026-03',
    position: '01',
    company: 'Kunde',
    contact: 'Person',
    visit: 'v1',
    role: 'Besuch',
    message: 'm1',
    original: ['Alt'],
    stage: 'Angebot',
    priceMissing: true,
  };
  const context = {
    purpose: 'Preisrunde',
    sources: [],
    mailbox: [{ id: 'm1', direction: 'in', at: 10 }],
    bindings: [binding, { ...binding, id: 't2', order: 'PO2' }],
  };
  const view = {
    facts: [],
    labels: [],
    invitations: [],
    rows: [],
    mail: { hits: [], missing: '', limit: false },
    caseView: { choices: [], status: [], history: [], steps: [], refresh: [] },
    choices: [],
    context,
  };
  const calls = [];
  await page.route(path, (r) => r.fulfill({ json: { data: [version] } }));
  await page.route(evidence, (r) => {
    const req = r.request().postDataJSON();
    calls.push(req);
    const data =
      req.action === 'view'
        ? view
        : req.action === 'origin'
          ? { original: { id: 'm1', at: 10, text: 'Ursprung' } }
          : {
              correspondence: {
                answer: {
                  stamp: 'v1',
                  facts: [],
                  gaps: ['Lücke'],
                  automatic: [],
                  interpretation: 'prüfen',
                  internal: 'intern',
                },
              },
            };
    return r.fulfill({ json: { data } });
  });
  try {
    page.setDefaultTimeout(5000);
    await page.setViewportSize({ width: 390, height: 740 });
    await page.reload();
    await page.locator('.home[data-area="0"]').click();
    await page.locator('[data-r9-control=existing]').nth(2).click();
    const trial = page.locator('[data-trial="' + flowId + '"]').first();
    await trial.locator(':scope > [data-slot=collapsible-trigger]').click();
    await trial.getByText('Belege und Freigabe prüfen').click();
    await trial.getByLabel('Kundenbeziehung', { exact: true }).fill('relation');
    await trial.getByText('Quellen prüfen', { exact: true }).click();
    const filter = trial.getByLabel('Auftrag oder Monat filtern');
    await filter.fill('PO1');
    await expect(trial.getByText(/Aufgabe t2/)).toHaveCount(0);
    const task = trial.getByText(/Aufgabe t1/);
    await task.press('Enter');
    await trial.getByText(/Firma Kunde/).press('Enter');
    await expect(trial.getByText(/Kontakt Person/)).toBeVisible();
    await trial.getByText(/Bestellung PO1/).press('Enter');
    await expect(trial.getByText(/Besuch v1/)).toBeVisible();
    const back = trial.getByText(/Preis fehlt · Angebot/);
    await back.press('Enter');
    await trial.getByText('Zurück zu den Fundstellen').press('Escape');
    await expect(back).toBeFocused();
    await expect(task).toHaveAttribute('aria-pressed', 'true');
    await back.press('Escape');
    await expect(task).toBeFocused();
    await expect(filter).toHaveValue('PO1');
    await trial.getByLabel(/Eingang · m1/).check();
    const question = trial.getByLabel('Frage zur Auswahl');
    await question.fill('Preis?');
    await trial.getByText('Frage stellen', { exact: true }).press('Enter');
    await expect(trial.getByText(/Deutung · prüfen/)).toBeVisible();
    await trial
      .getByRole('button', { name: 'Rückfrage schließen' })
      .press('Escape');
    await expect(question).toBeFocused();
    await expect(trial.getByText(/Deutung · prüfen/)).toHaveCount(0);
    await expect(filter).toHaveValue('PO1');
    expect(calls.at(-1)).toMatchObject({
      action: 'correspondence',
      selection: { messages: ['m1'], question: 'Preis?' },
    });
  } finally {
    await page.unroute(path);
    await page.unroute(evidence);
  }
}
