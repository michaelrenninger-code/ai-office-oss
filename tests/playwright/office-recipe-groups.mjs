import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  page.setDefaultTimeout(5000);
  const path = origin + '/main/api/systemSettings/officeFlows';
  const l = page.locator('[data-library]'),
    c = (k) => l.locator('[data-control-id="' + k + '"]'),
    field = (k) => l.locator('[data-field-key="' + k + '"]'),
    stage = (title) => c('step').filter({ hasText: title }).click(),
    dlg = l.locator('dialog[open]');
  async function open() {
    await page.goto(origin + '/main/settings');
    await expect(page.locator('#fBadge')).toContainText('Firma Nord');
    await page.locator('.home[data-area="0"]').click();
    await page.locator('[data-r9-control=existing]').first().click();
    await page.locator('[data-f7=template]').click();
    await stage('Bedingungen');
  }
  const run = async (text) => {
    await l.locator('[data-recipe-check]').click();
    await expect(l.locator('[data-recipe-result]')).toContainText(text);
  };
  await open();
  await run('Muster passt');
  for (const name of ['Einkauf', 'Kunden Nord'])
    await c('pick.senders').filter({ hasText: name }).click();
  await c('addGroup').click();
  await dlg.getByLabel('Gruppenname').fill('Muster Süd');
  await dlg.getByLabel('Adressen oder Domänen').fill('Fehler');
  const save = dlg.getByText('Gruppe übernehmen', { exact: true });
  await save.click();
  await expect(dlg.getByRole('alert')).toContainText('Wiederholung');
  await c('removeMember').click();
  await c('contactsOpen').click();
  await dlg.getByRole('searchbox').fill('nord');
  await expect(c('contact')).toHaveCount(1);
  await c('contact').click();
  await expect(c('contact')).toHaveAttribute('aria-pressed', 'true');
  await dlg.getByText('Auswahl übernehmen').click();
  await c('shareGroup').click();
  await expect(c('shareGroup')).toHaveAttribute('aria-pressed', 'true');
  await save.click();
  await expect(l.locator('[data-recipe-result]')).toHaveCount(0);
  await run('Absender passt nicht');
  await c('editGroup').filter({ hasText: 'Muster Süd' }).click();
  await c('contactsOpen').click();
  await c('contact').filter({ hasText: 'einkauf' }).click();
  await dlg.getByText('Auswahl übernehmen').click();
  await c('removeMember').filter({ hasText: 'nord' }).click();
  await save.click();
  await run('Muster passt');
  await stage('Aktion');
  await field('folder').click();
  await c('storage').click();
  await run('Ziel nur lesbar');
  await c('storage').click();
  await c('drive').click();
  await run('Ziel nur lesbar');
  await c('drive').click();
  await field('segment').click();
  await c('value.segment').fill('../Privat');
  await c('addFolder').click();
  await expect(l.getByRole('alert')).toContainText('gültigen Ordnernamen');
  await c('value.segment').fill('Dezember');
  await c('addFolder').click();
  await expect(field('folder')).toContainText('/Dezember');
  await run('Muster passt');
  await l.locator('[data-recipe-open]').click();
  const saved = page.waitForResponse(
    (r) => r.url() === path && r.request().method() === 'POST',
  );
  await page.locator('[data-f7=save]').click();
  const res = await saved;
  expect(res.status()).toBe(200);
  const { flowId, revision, definition } = (await res.json()).data;
  expect(definition.recipe.groups.at(-1)).toEqual({
    name: 'Muster Süd',
    shared: true,
    members: ['einkauf@example.org'],
  });
  for (const sender of ['einkauf@example.org', 'nord@example.org']) {
    const response = await page.request.post(path + '/trial', {
      headers: { Origin: origin },
      data: {
        flowId,
        revision,
        profileId: definition.profileId,
        eventId: randomUUID(),
        trigger: definition.event,
        source: 'Angebot',
        eventFacts: {
          sender,
          attachment: true,
          before: '',
          after: '',
          weekday: 1,
          time: '09:00',
        },
      },
    });
    expect(response.status()).toBe(200);
    const report = (await response.json()).data;
    expect(report.status).toBe(
      sender.startsWith('einkauf') ? 'completed' : 'ignored',
    );
    if (report.status === 'completed')
      expect(report.outputs[0].channel).toContain('/Dezember');
    else expect(report.outputs).toEqual([]);
  }
  await open();
  await c('useGroup').filter({ hasText: 'Muster Süd' }).click();
  await expect(
    c('pick.senders').filter({ hasText: 'Muster Süd' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await c('editGroup').filter({ hasText: 'Muster Süd' }).click();
  await expect(c('shareGroup')).toHaveAttribute('aria-pressed', 'false');
}
