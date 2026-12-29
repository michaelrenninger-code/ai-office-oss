import { chooseTransferOption } from './transfer-select.ts';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  expect(new URL(page.url()).origin).toBe('http://127.0.0.1:14914');
  page.setDefaultTimeout(4500);
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  const writes = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && r.url().includes('/api/'))
      writes.push(r.method());
  });
  await page.locator('#work9').click();
  const root = page.locator('#ak9'),
    nav = root.locator('[data-r9-control="AK9.field.s.view"]'),
    work = root.locator('.aWork');
  const btn = (k) => root.locator('[data-ak="' + k + '"]').first();
  const filter = work.locator('[data-ak-field="s.filter"]');
  await btn('filter').click();
  await filter.fill('4711');
  await btn('apply').click();
  const selected = work.locator('[data-ak=mark][data-v="M-82"]');
  await selected.click();
  const cues = [
    'Fall öffnen',
    'Rückfragen klären',
    'Rückfragen',
    'PO 4711',
    'M-82 · PO 4711 · neue Termine',
    'Entwürfe',
    'Kontakt zuordnen',
    'Preisquelle',
    'Offene Aufträge',
    'Historische Mail',
    'Stand zusammenfassen',
    'Besuch nachbereiten',
    '18 t von 24 t',
    'Gesonderte Freigabe offen',
    'Werkzeuge',
    'Fachchat',
    'Position 02 · bestätigt',
    'Fassung vergleichen',
    'Antwort zuordnen',
    'Ausführungen',
  ];
  const labels = [
    'Suche',
    'Übersicht',
    'Rückfragen',
    'Postfach',
    'Lesebereich',
    'Entwürfe',
    'Leads',
    'Verkaufschancen',
    'Unternehmen',
    'Kontakte',
    'Aufgaben',
    'Kalender & Besuche',
    'Berichte',
    'Genehmigungen',
    'Agenten',
    'Fachchat',
    'Eigene Listen',
    'Dateien & Wissen',
    'Weitere Kanäle',
    'Ausführungen',
  ];
  const restore = async () => {
    await expect(nav).toHaveAttribute('data-value', 'Postfach');
    await expect(nav).toBeFocused();
    await expect(selected).toHaveAttribute('aria-pressed', 'true');
    await expect(filter).toHaveValue('4711');
    await expect(work.locator('[data-ak=mark][data-v="M-83"]')).toHaveCount(0);
    await expect(root.locator('.aTop')).toContainText('Firma Nord');
  };
  for (const [i, label] of labels.entries()) {
    if (i + 1 < Number(process.env.R14_FIRST ?? 1)) continue;
    await chooseTransferOption(nav, label);
    if (i === 15) {
      const chat = root.locator('.bubble12');
      await expect(chat).toBeVisible();
      await chat.locator('[data-ak=tip]').first().click();
      await chat.locator('[data-ak=ask]').click();
      await expect(chat.locator('.aResult')).toContainText('4711');
      await chat.locator('[data-ak=collapse12]').click();
    } else {
      await expect(work.locator('h2').first()).toHaveText(label);
      await expect(work).toContainText(cues[i]);
      await expect(root.locator('.aTop')).toContainText('Firma Nord');
      await btn('config').click();
      await expect(root.locator('[data-preview-config]')).toHaveCount(1);
      await btn('return').click();
      await expect(nav).toHaveAttribute('data-value', label);
      await expect(btn('config')).toBeFocused();
      await expect(work).toContainText(cues[i]);
      await btn('return').click();
    }
    await restore();
    expect(writes).toEqual([]);
    console.log(
      'V' + String(i + 1).padStart(2, '0'),
      label,
      'Firma Nord · M-82 · 4711 · Rückkehr · Fokus',
    );
  }
}
