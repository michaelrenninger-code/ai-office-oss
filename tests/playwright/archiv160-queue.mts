import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
import { chooseTransferOption } from './transfer-select.js';
import { inboxText } from '../../client/locales/c-inbox.js';
const t = inboxText('de-DE');
await inspectApp(
  'tests/playwright/archiv160-queue-fixture.tsx',
  async (page, width, mount) => {
    await mount('/');
    const proof = async (state: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBe(width);
      await page.screenshot({
        path:
          'node_modules/.tmp/archiv160/queue-' + state + '-' + width + '.png',
        animations: 'disabled',
      });
    };
    const button = (key: Parameters<typeof t>[0]) =>
      page.getByRole('button', { name: t(key), exact: true });
    const query = page.getByRole('textbox', { name: t('search') });
    const history = button('assignedHistory');
    const dialog = page.getByRole('dialog');
    const source = dialog.getByRole('combobox', { name: t('currentProfile') });
    const filter = dialog.getByRole('searchbox', { name: t('historyFilter') });
    await query.fill('Prüfung 8');
    await expect(page.locator('.desk-item')).toHaveCount(1);
    await proof('open');
    await history.click();
    await chooseTransferOption(source, 'Einkauf');
    await expect(filter).toBeVisible();
    await filter.fill('Prüfung 4');
    await expect(dialog.getByText('Prüfung 4', { exact: true })).toBeVisible();
    await proof('filtered');
    await filter.fill('unbekannt');
    await expect(
      dialog.getByRole('status').filter({ hasText: t('emptyQuery') }),
    ).toBeVisible();
    await proof('empty');
    await dialog.getByRole('button', { name: t('reset') }).click();
    await expect(filter).toBeFocused();
    await expect(filter).toHaveValue('');
    await proof('reset');
    const loadMore = dialog.getByRole('button', {
      name: t('loadMore'),
      exact: true,
    });
    await loadMore.click();
    const single = dialog
      .getByRole('listitem')
      .filter({ hasText: 'Einzelpost 19' });
    const trigger = single.getByRole('button', {
      name: t('openOriginal'),
      exact: true,
    });
    await trigger.click();
    await expect(single).toContainText('Original zu Einzelpost 19');
    await single.scrollIntoViewIfNeeded();
    await proof('single-19');
    await single
      .getByRole('button', { name: t('closeOriginal'), exact: true })
      .press('Escape');
    await expect(trigger).toBeFocused();
    await proof('single-return');
    await filter.fill('Beleg 22');
    const originals = dialog.getByRole('button', { name: /Originale prüfen/ });
    await expect(originals).toContainText('22');
    await originals.click();
    await loadMore.click();
    const local = dialog.getByRole('searchbox', { name: t('moveGroupSearch') });
    await local.fill('Beleg 21');
    const open = dialog.getByRole('button', {
      name: t('openOriginal'),
      exact: true,
    });
    await open.click();
    await expect(dialog.getByRole('alert')).toContainText(t('detailError'));
    await expect(dialog.getByText('Original zu Beleg 21')).toHaveCount(0);
    await proof('group-denied');
    await local.fill('Beleg 22');
    await open.click();
    await expect(dialog.getByText('Original zu Beleg 22')).toBeVisible();
    await dialog.getByText('Original zu Beleg 22').scrollIntoViewIfNeeded();
    await proof('group-open');
    await dialog
      .getByRole('button', { name: t('closeOriginal'), exact: true })
      .press('Escape');
    await expect(open).toBeFocused();
    await expect(filter).toHaveValue('Beleg 22');
    await expect(local).toHaveValue('Beleg 22');
    await proof('group-return');
    await chooseTransferOption(source, 'Vertrieb');
    await expect(
      dialog.getByRole('status').filter({ hasText: t('emptyHistory') }),
    ).toBeVisible();
    await expect(filter).toHaveCount(0);
    await proof('empty-profile');
    await dialog
      .getByRole('button', { name: t('dismissPanel'), exact: true })
      .click();
    await expect(history).toBeFocused();
    await expect(query).toHaveValue('Prüfung 8');
    await proof('return');
    console.log('queue', width, 'passed');
  },
  [320, 390, 1440],
);
