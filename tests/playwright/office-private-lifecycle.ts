import {
  chooseTransferValue,
  chooseTransferOption,
} from './transfer-select.js';
import { expect, type Page } from '@playwright/test';
export async function checkPrivateLifecycle(page: Page, width: number) {
  const btn = (name: string | RegExp) =>
    page.getByRole('button', { name, exact: typeof name === 'string' }).first();
  const title = page.getByLabel(/^Profilname/);
  const workspace = page.getByLabel('Arbeitsbereich', { exact: true });
  const dest = page.getByLabel('Wie soll das Profil heißen?', { exact: true });
  const confirm = page.getByRole('alertdialog', {
    name: 'Ungespeicherte Änderungen verwerfen?',
  });
  const saved = () =>
    page.evaluate(() => JSON.parse(document.body.dataset.saved ?? '{}'));
  const writes = () =>
    page.evaluate(() => Number(document.body.dataset.writes ?? 0));
  const fit = async (w = width) =>
    expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(w + 1);
  const name = 'Private Prüfung';
  const tile = btn(/^Private Prüfung/);
  await btn(/^Private Unterlagen/).click();
  await title.fill(name);
  await chooseTransferValue(page.getByLabel(/^Mandat/), 'north');
  await btn('Abbrechen').click();
  await btn('Weiter bearbeiten').click();
  await expect(title).toHaveValue(name);
  await btn('Zum Formular').click();
  await btn('Vorschau').click();
  await btn('Entwurf speichern').click();
  await expect.poll(writes).toBe(1);
  const draft = await saved();
  expect(draft).toMatchObject({
    name,
    scope: 'north',
    personalOnly: true,
    draft: true,
    revision: 1,
  });
  expect(draft.labels.map((x: { name: string }) => x.name)).toContain(
    'Vertrauliche Akte',
  );
  await btn('Abbrechen').click();
  await tile.click();
  await btn('Vorschau').click();
  await btn('Profil speichern').click();
  await expect(tile).toBeVisible();
  const first = await saved();
  expect(first).toMatchObject({
    id: draft.id,
    name,
    scope: 'north',
    personalOnly: true,
    draft: false,
    revision: 2,
  });
  expect(first.labels).toEqual(draft.labels);
  await tile.click();
  await btn('Als neues Profil speichern').click();
  await expect(btn('Weiter')).toBeDisabled();
  await expect(
    page.getByText(
      'Dieses Privatprofil steht für die Profilübernahme nicht zur Verfügung.',
    ),
  ).toBeVisible();
  await btn('Abbrechen').click();
  await expect(tile).toBeVisible();
  expect(await writes()).toBe(2);
  const business = btn(/^Planung 0/);
  await business.click();
  await title.fill('Verwerfen');
  await btn('Als neues Profil speichern').click();
  await btn('Entwurf verwerfen').click();
  await dest.fill('Lokale Kopie');
  await chooseTransferOption(workspace, 'Nord');
  await fit();
  const back = btn('Zurück');
  await back.press('Enter');
  await expect(confirm).toBeVisible();
  await expect(
    confirm.getByRole('button', { name: 'Weiter bearbeiten' }),
  ).toBeFocused();
  if (width === 1280) {
    for (const next of [390, 320, 1280]) {
      await page.setViewportSize({ width: next, height: 900 });
      await fit(next);
      await expect(confirm).toBeVisible();
    }
  }
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await expect(back).toBeFocused();
  await expect(dest).toHaveValue('Lokale Kopie');
  await btn('Abbrechen').click();
  await expect(confirm).toBeVisible();
  await btn('Weiter bearbeiten').click();
  await expect(dest).toHaveValue('Lokale Kopie');
  await btn('Abbrechen').click();
  await btn('Entwurf verwerfen').click();
  await expect(tile).toBeVisible();
  expect(await writes()).toBe(2);
  await business.click();
  await expect(title).toHaveValue(/^Planung 0/);
  await btn('Als neues Profil speichern').click();
  await dest.fill('Eigenständige Kopie');
  await chooseTransferOption(workspace, 'Nord');
  await btn('Weiter').click();
  await btn('Entwurf speichern').click();
  await expect(
    page.getByText('Profilentwurf gespeichert. Du kannst hier weiterarbeiten.'),
  ).toBeVisible();
  const copy = await saved();
  expect(copy.id).not.toBe('target-0');
  expect(copy).toMatchObject({
    draft: true,
    name: 'Eigenständige Kopie',
    scope: 'north',
  });
  expect(copy.labels).toHaveLength(4);
  const prior = new Set(['extra0-0', 'extra1-0', 'extra2-0', 'type0']);
  expect(copy.labels.some((l: { id: string }) => prior.has(l.id))).toBe(false);
  await back.click();
  await expect(tile).toBeVisible();
  await expect(confirm).toHaveCount(0);
  await tile.click();
  await btn('Vorschau').click();
  await btn('Deaktivierung prüfen').click();
  await btn('Profil deaktivieren').click();
  await expect.poll(writes).toBe(4);
  expect(await saved()).toMatchObject({
    id: first.id,
    revision: 3,
    draft: true,
  });
  await btn('Abbrechen').click();
  await expect(tile).toBeVisible();
  await tile.click();
  await expect(title).toHaveValue(name);
  await btn('Vorschau').click();
  await btn('Profil speichern').click();
  await expect(tile).toBeVisible();
  expect(await saved()).toMatchObject({
    id: first.id,
    revision: 4,
    draft: false,
  });
  expect(await writes()).toBe(5);
}
