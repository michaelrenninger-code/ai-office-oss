import { expect } from '@playwright/test';
import { chooseTransferOption } from './transfer-select.ts';
export default async function ({ page }) {
  if (new URL(page.url()).origin !== 'http://127.0.0.1:13914')
    throw Error('Local test instance required');
  page.setDefaultTimeout(4500);
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  const writes = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && r.url().includes('/api/'))
      writes.push(new URL(r.url()).pathname);
  });
  await page.locator('.startDev12').click();
  const wish = page.locator('#wish12');
  await expect(wish).toBeFocused();
  await page.locator('[data-dev=plan]').click();
  await expect(page.getByRole('alert')).toContainText('Beschreibe dein Ziel');
  await expect(wish).toBeFocused();
  await page.keyboard.press('Escape');
  await page.locator('#work9').click();
  const ak = (k, v) =>
    page.locator(
      '#ak9 [data-ak="' +
        k +
        '"]' +
        (v === undefined ? '' : '[data-v="' + v + '"]'),
    );
  const field = (k) => page.locator('[data-r9-control="AK9.field.' + k + '"]');
  const select = page.locator('[data-r9-control="AK9.field.s.view"]');
  const panel = page.locator('#ak9 .aContent');
  const mark = async (id) => ak('mark', id).click();
  await mark('M-82');
  await expect(panel.locator('.aPath')).toContainText(
    'DEMOPOLY › Kunde Nord (K-17) › Werk Ulm › PO 4711 › Pos. 02',
  );
  await page
    .locator('[data-fold=events] [data-slot=collapsible-trigger]')
    .click();
  await ak('event', 4).click();
  await expect(panel.getByRole('alert')).toHaveText(
    'Anderes Ereignis gewählt.',
  );
  await ak('cancel').click();
  for (const [i, target, text] of [
    [0, 'Dateien & Wissen', 'K-17_4711_2026-12-18_Bestellung.pdf'],
    [1, 'Eigene Listen', '12.01.2027'],
    [2, 'Aufgaben', '2026-12-18'],
    [3, 'Entwürfe', 'ricardo@partner.example'],
    [5, 'Entwürfe', 'einkauf.nord@gruppe.example'],
    [4, 'Kalender & Besuche', '90 min'],
  ]) {
    if (i === 3 || i === 5) {
      if ((await ak('more').getAttribute('aria-pressed')) === 'false')
        await ak('more').click();
    }
    if (i === 4) {
      await ak('box', 1).click();
      await mark('M-87');
    }
    if (i === 2)
      await page
        .locator('[data-fold=events] [data-slot=collapsible-trigger]')
        .click();
    await ak(i === 2 ? 'event' : 'start', i).click();
    const proposal = panel.locator('[data-proposal]');
    const revise = async (name, op) => {
      const before = await proposal.getAttribute('data-proposal');
      expect(before).toBeTruthy();
      await op();
      await expect(proposal).not.toHaveAttribute('data-proposal', before);
      await expect(ak('commit', before)).toHaveCount(0);
      console.log('REVISED', 'AK9.' + name);
    };
    const change = async (k, v) => {
      const f = field('z.' + k);
      const details = f.locator(
        'xpath=ancestor::*[@data-office-disclosure][1]',
      );
      if ((await details.count()) && !(await f.isVisible()))
        await details
          .locator(':scope > [data-slot=collapsible-trigger]')
          .click();
      await revise('field.z.' + k, async () => {
        if (typeof v === 'boolean') {
          await f.setChecked(v);
          expect(await f.isChecked()).toBe(v);
        } else if (await f.getByRole('combobox').count()) {
          const picker = f.getByRole('combobox');
          await chooseTransferOption(picker, v);
          await expect(picker).toContainText(v);
        } else {
          await f.fill(v);
          await expect(f).toHaveValue(v);
        }
      });
    };
    if (i === 0) {
      await change('unknown', 'Technische Anlage');
      await change('original', false);
      await change('invoice', false);
      await expect(ak('commit')).toBeVisible();
      await change('unknown', 'Später klären');
      await expect(ak('commit')).toHaveCount(0);
      await change('unknown', 'Technische Anlage');
      await change('original', true);
    }
    if (i === 1) {
      await change('format', 'Geschützt');
      await expect(ak('commit')).toHaveCount(0);
      await change('format', 'Scan');
      await change('one', false);
      await change('two', true);
      await change('one', true);
      await change('two', false);
    }
    if (i === 2) {
      for (const j of ['1', '']) {
        await change('due' + j, '2026-12-22');
        await change('time' + j, '10:15');
        await change('priority' + j, 'Hoch');
        await change('owner' + j, 'Team ' + (j || '2'));
        await change('kind' + j, 'Wiedervorlage');
      }
      await revise('due', () => ak('due', '2026-12-18').click());
    }
    if (i === 3) {
      await expect(ak('commit')).toHaveCount(0);
      await revise('who', () => ak('who', 0).click());
      await change('lang', 'Englisch');
      await change('second', false);
      await change('quoted', true);
      await change('attach', true);
      await change('flag', true);
      await expect(ak('commit')).toHaveCount(0);
      await change('attach', false);
    }
    if (i === 4) {
      await change('slots.0', false);
      await expect(field('z.slots.1')).not.toBeChecked();
      await expect(ak('commit')).toHaveCount(0);
      await change('slots.0', true);
      await change('slots.1', true);
      await change('date', '2027-01-13');
      await change('date2', '2027-01-13');
      await expect(ak('commit')).toHaveCount(0);
      await change('at', '09:00');
      await change('at2', '13:30');
      await change('subject', 'Besprechung');
      await change('room', 'Raum A');
      await change('zone', 'Unbekannt');
      await expect(ak('commit')).toHaveCount(0);
      await change('zone', 'Europe/Vienna');
      await change('minutes', '90');
    }
    await expect(ak('commit')).toHaveAttribute(
      'data-v',
      await proposal.getAttribute('data-proposal'),
    );
    await ak('commit').click();
    await panel.getByText('Ergebnis öffnen').click();
    await expect(page.locator('.aWork > h2:first-child')).toHaveText(target);
    await expect(page.locator('.aWork')).toContainText(text);
    for (const detail of {
      0: ['Technische Anlage'],
      2: ['Team 1', 'Team 2', '10:15', 'Hoch', 'Wiedervorlage'],
      3: ['Dates', 'PO 4711 · neue Termine'],
      4: ['Besprechung', 'Raum A', 'Europe/Vienna', '13:30', '09:00'],
    }[i] ?? [])
      await expect(page.locator('.aWork')).toContainText(detail);
    await chooseTransferOption(select, 'Postfach');
    console.log('PREVIEW', i, target, text);
  }
  await ak('box', 0).click();
  await mark('M-82');
  await ak('start', 0).click();
  await expect(ak('commit')).toBeVisible();
  await field('z.invoice').uncheck();
  await expect(panel.getByRole('alert')).toHaveText('Bereits übernommen.');
  await ak('cancel').click();
  await mark('M-82');
  await mark('M-84');
  await ak('start', 1).click();
  await expect(ak('commit')).toHaveCount(0);
  await expect(panel).toContainText('Im Dokument steht K-42');
  await expect(ak('candidate', 'B-17')).toBeVisible();
  expect(writes).toEqual([]);
}
