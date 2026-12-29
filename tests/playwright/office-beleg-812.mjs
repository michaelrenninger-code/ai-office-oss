import { expect } from '@playwright/test';
// Only on the disposable local copy. The harness supplies a fully provisioned
// synthetic, active O5 version and the ID of its server-side evidence binding.
export default async function ({ page, flowId, relationshipId }) {
  if (
    new URL(page.url()).origin !== 'http://127.0.0.1:14914' ||
    !relationshipId ||
    !flowId
  )
    throw Error('Isolated evidence fixture required');
  const trial = page
    .locator('[data-trial]')
    .filter({ has: page.locator('[data-evidence-review]') });
  const chosen = trial
    .and(page.locator('[data-trial="' + flowUuid(flowId) + '"]'))
    .first();
  if ((await chosen.getAttribute('data-open')) === null)
    await chosen.locator(':scope > [data-slot=collapsible-trigger]').click();
  const pane = chosen.locator('[data-evidence-review]');
  await pane.locator('[data-slot=collapsible-trigger]').first().click();
  await pane.getByLabel('Kundenbeziehung').fill(relationshipId);
  await pane.getByLabel('Suchtext').fill('Nachweis');
  await pane.getByText('Quellen prüfen').click();
  await expect(pane).toContainText('Zeichen 1602');
  await pane
    .getByRole('checkbox', { name: /Aufgabe anlegen/ })
    .last()
    .check();
  await pane.getByText('Auswahl vorlegen').click();
  await expect(pane.getByText('Auswahl übernehmen')).toHaveCount(0);
  await pane.getByText('Persönlich bestätigen').click();
  await pane.getByText('Abbrechen').click();
  await expect(pane).toContainText('Abgebrochen');
  await pane.getByText('Quellen prüfen').click();
  await expect(
    pane.getByRole('checkbox', { name: /Aufgabe anlegen/ }),
  ).toHaveCount(2);
}
function flowUuid(value) {
  if (!/^[a-f0-9-]{36}$/i.test(value)) throw Error('Flow UUID required');
  return value;
}
