import { interceptOfficePreferenceWrites } from './helpers/office-preferences.mjs';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(5000);
  const api = origin + '/main/api';
  const url = api + '/users/me/preferences';
  const prefs = (await (await page.request.get(url)).json()).data;
  const key = Object.keys(prefs)
    .find((k) => k.endsWith('.sample') && prefs[k].profile === 'P-N')
    .slice(0, -6);
  const saved = key + 'knowledge',
    savedValues = [];
  prefs[saved] = { edition: '1', blocked: 'no' };
  const unexpected = [];
  const stopWrites = await interceptOfficePreferenceWrites(
    page,
    api,
    (route, input) => {
      if (input?.key !== saved) {
        unexpected.push(route.request().url());
        return route.abort();
      }
      expect(route.request().headers()['idempotency-key']).toBeTruthy();
      expect(input.expected).toEqual(prefs[saved]);
      savedValues.push(input.value);
      prefs[saved] = input.value;
      return route.fulfill({ json: { data: { key: saved, saved: true } } });
    },
  );
  const hook = (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { data: prefs } })
      : route.fallback();
  const read = (requestUrl) => requestUrl.origin + requestUrl.pathname === url;
  await page.route(read, hook);
  try {
    const b = (k) => page.locator('[data-f7="' + k + '"]:visible').first();
    const go = async () => {
      await page.goto(origin + '/main/settings?area=1&topic=0');
      await expect(
        page.locator('[aria-label="Fachprofil wechseln"]'),
      ).toContainText('Firma Nord');
      await b('pdf').click();
      await expect(
        page.getByText('Prüfblatt.pdf', { exact: true }),
      ).toBeVisible();
    };
    await go();
    const pane = page
      .locator('.r-pane')
      .filter({ hasText: 'Prüfblatt.pdf' })
      .last();
    await expect(pane).toContainText('Gültig · V1');
    await b('old').click();
    await expect(pane).toContainText('V1 · aktuell');
    await b('replace').click();
    await expect(pane).toContainText('Entwurf V2');
    await b('release').click();
    await b('no').click();
    expect(savedValues.length).toBe(1);
    await b('release').click();
    await b('yes').click();
    await expect(pane).toContainText('Gültig · V2');
    await b('old').click();
    await expect(pane).toContainText('bis 30.11.');
    await b('withdraw').click();
    await b('yes').click();
    await expect(pane).toContainText('Gesperrt');
    await expect(pane).not.toContainText('°C');
    await b('regrant').click();
    await b('yes').click();
    await expect(pane).toContainText('Gültig · V2');
    await expect(pane).toContainText('75 °C');
    expect(savedValues.map((v) => [v.edition, v.blocked, v.next])).toEqual([
      ['1', 'no', 'yes'],
      ['2', 'no', 'no'],
      ['2', 'yes', 'no'],
      ['2', 'no', 'no'],
    ]);
    prefs[key + '5.0']['Aktionen je Profil'] = 'Mailtext';
    await go();
    await expect(pane).toContainText('Gesperrt');
    await expect(pane).not.toContainText('°C');
    await expect(b('regrant')).toHaveCount(0);
    console.log(
      'KNOWLEDGE 4 intercepted edits including V2 release, old, cancel, revoke, regrant. Missing permission blocks version and self-grant.',
    );
    expect(unexpected).toEqual([]);
  } finally {
    await page.unroute(read, hook);
    await stopWrites();
  }
}
