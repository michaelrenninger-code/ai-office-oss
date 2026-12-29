import { chooseTransferValue, openTransferSelect } from './transfer-select.ts';
import { interceptOfficePreferenceWrites } from './helpers/office-preferences.mjs';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local test instance required');
  page.setDefaultTimeout(4000);
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  const api = origin + '/main/api';
  const url = api + '/users/me/preferences';
  const { data: initial } = await (await page.request.get(url)).json();
  const unexpected = [];
  let key;
  let stored,
    fail = true;
  const stopWrites = await interceptOfficePreferenceWrites(
    page,
    api,
    (route, input) => {
      if (
        !input ||
        !/^office\.r14\.[a-f0-9-]{36}\.preview$/.test(input.key) ||
        (key && key !== input.key)
      ) {
        unexpected.push(route.request().url());
        return route.abort();
      }
      key = input.key;
      expect(route.request().headers()['idempotency-key']).toBeTruthy();
      expect(input.expected).toEqual(initial[key] ?? null);
      if (fail) return route.fulfill({ status: 409, json: { error: 'test' } });
      stored = input.value;
      return route.fulfill({ json: { data: { key, saved: true } } });
    },
  );
  const route = async (r) => {
    if (r.request().method() !== 'GET') return r.fallback();
    const response = await r.fetch(),
      json = await response.json();
    if (stored) json.data[key] = stored;
    return r.fulfill({ response, json });
  };
  const read = (requestUrl) => requestUrl.origin + requestUrl.pathname === url;
  await page.route(read, route);
  try {
    await page.locator('#work9').click();
    const ak = (k) => page.locator('#ak9 [data-ak="' + k + '"]').first();
    const f = (k) => page.locator('[data-r9-control="AK9.field.' + k + '"]');
    const go = (n) => chooseTransferValue(f('s.config'), String(n));
    const save = async () => {
      await ak('publish').click();
      await expect(f('s.config')).toHaveCount(0);
    };
    await ak('config').click();
    await chooseTransferValue(f('s.action'), '2');
    await chooseTransferValue(f('s.action'), '0');
    const expected = {};
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
      await go(n);
      const body = page.locator('[data-preview-config]');
      for (const el of await body
        .locator('[data-office-disclosure] > [data-slot=collapsible-trigger]')
        .all())
        await el.click();
      for (const el of await body
        .locator('[data-r9-control^="AK9.field."]')
        .all()) {
        const k = (await el.getAttribute('data-r9-control')).slice(10);
        if (k.startsWith('s.') || ['a.flow', 'a.mode'].includes(k)) continue;
        const id = k.startsWith('a.') ? 'a0.' + k.slice(2) : k.slice(2);
        if ((await el.getAttribute('role')) === 'combobox') {
          if (!(await el.isEnabled())) continue;
          const old = await el.getAttribute('data-value');
          const menu = await openTransferSelect(el);
          const choices = menu.getByRole('option');
          const values = await choices.evaluateAll((items) =>
            items.map((item) => item.getAttribute('data-value')),
          );
          const next = values.findIndex(
            (value) => value !== null && value !== old,
          );
          if (next === -1) {
            await page.keyboard.press('Escape');
            continue;
          }
          expected[id] = values[next];
          await choices.nth(next).click();
          continue;
        }
        const type = await el.evaluate((e) => e.type);
        const old = await el.inputValue();
        if (type === 'checkbox') {
          await el.click();
          expected[id] = (await el.isChecked()) ? '1' : '0';
        } else {
          expected[id] =
            type === 'date'
              ? old.replace(/-01$|-31$/, '-12')
              : type === 'number'
                ? id === 'level'
                  ? '1'
                  : String(+old + 1)
                : id === 'zone'
                  ? 'Europe/Paris'
                  : old + 'X';
          await el.fill(expected[id]);
        }
      }
      if (n === 1) {
        expected['a0.mode'] = '0';
        await chooseTransferValue(f('a.mode'), '0');
      }
      if (n === 3) {
        await ak('check').click();
        await expect(body.getByRole('status')).toContainText('gesperrt');
      }
    }
    page.once('dialog', (d) => d.dismiss());
    await page.keyboard.press('Escape');
    await expect(f('s.config')).toHaveAttribute('data-value', '9');
    await f('c.retention').fill('0');
    await ak('publish').click();
    await expect(
      page.locator('[data-preview-config] [role=status]'),
    ).toContainText('Fristen');
    await f('c.retention').fill(expected.retention);
    await ak('publish').click();
    await expect(
      page.locator('[data-preview-config] [role=status]'),
    ).toContainText('bleibt geöffnet');
    fail = false;
    await save();
    expect(stored).toMatchObject({
      ...expected,
      'a0.version': '2',
      'a1.version': '1',
    });
    console.log(
      'Feldwerte',
      Object.keys(expected).length,
      Object.keys(expected).join(' '),
    );
    await expect(page.locator('.aContent')).toContainText('Vorschau gesperrt');
    await expect(page.locator('.aRoot')).not.toContainText(expected.addr);
    await ak('config').click();
    await go(3);
    await f('c.read').check();
    await go(6);
    await f('c.access').check();
    await f('c.crm').check();
    await go(4);
    await chooseTransferValue(f('c.defaultView'), '4');
    await save();
    await page.locator('[data-ak=mark][data-v=M-82]').click();
    await expect(page.locator('[data-ak=start][data-v="0"]')).toHaveCount(0);
    await expect(page.locator('[data-ak=start][data-v="1"]')).toHaveCount(0);
    await expect(page.locator('.aContent [data-ak=confirm]')).toHaveCount(0);
    expect(unexpected).toEqual([]);
  } finally {
    await page.unroute(read, route);
    await stopWrites();
  }
}
