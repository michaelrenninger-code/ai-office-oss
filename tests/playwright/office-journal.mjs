import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { chooseTransferOption } from './transfer-select.ts';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  const api = origin + '/main/api';
  expect(
    (await (await page.request.get(api + '/auth/get-session')).json()).user
      .email,
  ).toBe('admin@r14.invalid');
  const path = api + '/systemSettings/officeProfile',
    profileId = randomUUID();
  const post = (revision, change) =>
    page.request.post(path, {
      headers: {
        Origin: origin,
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      data: { profileId, revision, change },
    });
  const get = async () =>
    (await (await page.request.get(path + '?profileId=' + profileId)).json())
      .data;
  expect(
    (await post(0, { action: 'schema', tables: [], sample: 'north' })).status(),
  ).toBe(200);
  // Redirect only this test tab's profile requests to a new disposable profile.
  // The actual authenticated server and SQLite validate each read and write.
  const url = path + '**';
  const isolate = async (route) => {
    const req = route.request();
    if (req.method() === 'GET') {
      const source = new URL(req.url()).searchParams.get('profileId');
      const data = await get();
      return route.fulfill({ json: { data: { ...data, profileId: source } } });
    }
    if (req.method() !== 'POST' || req.url() !== path) return route.abort();
    const { revision, change } = req.postDataJSON();
    if (change.action !== 'preview') return route.abort();
    return route.fulfill({ response: await post(revision, change) });
  };
  await page.route(url, isolate);
  try {
    page.setDefaultTimeout(5000);
    const open = async () => {
      await page.reload();
      await expect(page.locator('#fBadge')).toContainText('Firma Nord');
      await page.locator('#work9').click();
    };
    const root = page.locator('#ak9'),
      body = root.locator('.aContent');
    const ak = (k, v) =>
      root
        .locator(
          '[data-ak="' +
            k +
            '"]' +
            (v === undefined ? '' : '[data-v="' + v + '"]'),
        )
        .first();
    const f = (k) => root.locator('[data-r9-control="AK9.field.' + k + '"]');
    const go = (label) =>
      chooseTransferOption(
        root.locator('[data-r9-control="AK9.field.s.view"]'),
        label,
      );
    const close = async () => {
      await ak('close').click();
      await expect(root).toHaveCount(0);
    };
    await open();
    await ak('mark', 'M-82').click();
    await root
      .locator('[data-fold=events] [data-slot=collapsible-trigger]')
      .click();
    await chooseTransferOption(
      f('s.trigger').getByRole('combobox'),
      'Gesendet',
    );
    await ak('event', 2).click();
    await expect(body).toContainText('Anderes Ereignis');
    await ak('cancel').click();
    await chooseTransferOption(f('s.trigger').getByRole('combobox'), 'Eingang');
    await ak('event', 2).click();
    await body.getByText('Zuständigkeit & Erinnerung').first().click();
    await f('z.owner1').fill('Einkauf Nord');
    await ak('later').click();
    await go('Rückfragen');
    await expect(ak('resume')).toContainText('M-82');
    await go('Kalender & Besuche');
    await root.getByText('Besuch nachbereiten').click();
    await root.getByText('Bericht vorbereiten').click();
    await f('s.visitNote').fill('Musterbericht 18.12.');
    await ak('visitReport').click();
    await ak('storeReport').click();
    await close();
    const first = await get();
    expect(first.revision).toBe(2);
    expect(first.model.preview.work.report).toBe('Musterbericht 18.12.');
    expect(first.model.preview.pending).toHaveLength(1);
    expect(
      (
        await post(1, { action: 'preview', preview: first.model.preview })
      ).status(),
    ).toBe(409);
    expect(
      (
        await post(2, {
          action: 'preview',
          preview: { ...first.model.preview, receipts: [] },
        })
      ).ok(),
    ).toBe(false);
    await open();
    await go('Rückfragen');
    await ak('resume').click();
    await expect(f('z.owner1')).toHaveValue('Einkauf Nord');
    await expect(ak('mark', 'M-82')).toHaveAttribute('aria-pressed', 'true');
    await ak('commit').click();
    await expect(body).toContainText('Einkauf Nord');
    await ak('home').click();
    await ak('mark', 'M-82').click();
    await ak('mark', 'M-84').click();
    await ak('candidate', 'B-42').click();
    await f('s.rule').check();
    await ak('submit').click();
    await ak('saveRule').click();
    await close();
    const second = await get();
    expect(second.revision).toBe(3);
    expect(second.model.preview.pending).toHaveLength(0);
    expect(second.model.preview.results).toHaveLength(2);
    expect(second.model.receipts).toHaveLength(0);
    expect(Object.values(second.model.preview.rules)).toEqual(['B-42']);
    const dup = {
      ...second.model.preview,
      results: [
        ...second.model.preview.results,
        second.model.preview.results[0],
      ],
    };
    expect((await post(3, { action: 'preview', preview: dup })).ok()).toBe(
      false,
    );
    await open();
    await ak('mark', 'M-88').click();
    await expect(body.locator('.aPath')).toContainText('Kunde Süd');
    await ak('box', 1).click();
    await ak('mark', 'M-87').click();
    await expect(body.locator('.aPath')).toContainText('Kunde Nord');
    await go('Aufgaben');
    await expect(root.locator('[data-receipt]')).toHaveCount(2);
    await close();
    expect((await get()).revision).toBe(3);
    console.log(
      'JOURNAL',
      profileId,
      'SQLite revisions 1/2/3, 409, duplicate rejected, M-82 task draft restored, visit report, rule incoming only, no business receipt',
    );
  } finally {
    await page.unroute(url, isolate);
  }
}
