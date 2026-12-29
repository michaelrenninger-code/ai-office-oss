import {
  officePreferencePayload,
  writeOfficeFixturePreference,
} from './helpers/office-preferences.mjs';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  const api = origin + '/main/api';
  const { user } = await (
    await page.request.get(api + '/auth/get-session')
  ).json();
  expect(user.email).toBe('admin@r14.invalid');
  const values = async () =>
    (await (await page.request.get(api + '/users/me/preferences')).json()).data;
  const before = await values();
  const prefix = Object.keys(before)
    .find((k) => k.endsWith('.sample') && before[k].profile === 'P-N')
    .slice(0, -6);
  // Isolate the per-field invalidation from the persistent dictation warning.
  const preview = prefix + 'preview';
  expect(
    (
      await writeOfficeFixturePreference(page.request, api, user.id, preview, {
        ...before[preview],
        allowVoice: '0',
      })
    ).ok(),
  ).toBe(true);
  const c = (k) => page.locator('[data-r9-control="' + k + '"]:visible');
  const audit = c('Audit10.open');
  for (const [area, items] of [
    [
      2,
      [
        ['account', 'Konto', 'Eingang Nord'],
        ['naming', 'Name je Version', '{version}_{id}'],
      ],
    ],
    [
      3,
      [
        ['sender', 'Anzeigename', 'Versand Nord'],
        ['zone', 'Zeitzone', 'UTC'],
      ],
    ],
    [
      4,
      [
        ['channel', 'Art der Erinnerung', 'Kalender'],
        ['end', 'Wann endet die Erinnerung?', 'Nachweis liegt vor'],
      ],
    ],
    [
      7,
      [
        ['approver', 'Prüft', 'Prüfdienst'],
        ['limit', 'Freigabe', 'Je Zeile'],
      ],
    ],
    [5, [['access', 'Aktionen je Profil', 'Wissen']]],
  ]) {
    await page.goto(origin + '/main/settings?area=' + area + '&topic=0');
    await expect(c('orient9.profile')).toContainText('Firma Nord');
    const key = prefix + area + '.0';
    const expected = { ...before[key] };
    for (const [id, label, v] of items) {
      console.log('Checking', id);
      await audit.click();
      await expect(page.locator('[data-audit10=run]')).toBeEnabled();
      await page.locator('[data-audit10=close]').click();
      await expect(audit).toHaveAttribute('data-state', 'open');
      const input = c('F7.field.' + id);
      if (
        await input.evaluate((n) => n.hasAttribute('data-office-disclosure'))
      ) {
        await input.locator('[data-slot=collapsible-trigger]').click();
        await input.getByRole('button', { name: v, exact: true }).click();
      } else await input.fill(v);
      expected[label] =
        id === 'access'
          ? before[key][label]
              .split(', ')
              .filter((x) => x !== v)
              .join(', ')
          : v;
      await expect(audit).toHaveAttribute('data-state', 'idle');
      await expect(c('orient9.save')).toBeEnabled();
      expect((await values())[key]).toEqual(before[key]);
    }
    const wait = page.waitForResponse(
      (r) => officePreferencePayload(r.request(), api)?.key === key,
    );
    await c('orient9.save').click();
    expect((await wait).ok()).toBe(true);
    await page.reload();
    await expect(c('orient9.save')).toBeDisabled();
    expect((await values())[key]).toEqual(expected);
    for (const [id, , v] of items) {
      const input = c('F7.field.' + id);
      if (id === 'access') {
        await input.locator('[data-slot=collapsible-trigger]').click();
        await expect(
          input.getByRole('button', { name: v, exact: true }),
        ).toHaveAttribute('aria-pressed', 'false');
      } else if (
        await input.evaluate((n) => n.hasAttribute('data-office-disclosure'))
      )
        await expect(
          input.locator('[data-slot=collapsible-trigger]'),
        ).toContainText(v);
      else await expect(input).toHaveValue(v);
    }
    console.log(
      'Invalidated, persisted, reopened',
      items.map(([id]) => id).join(', '),
    );
  }
  const after = await values();
  for (const [k, v] of Object.entries(before))
    if (k.startsWith('office.r14.') && !k.startsWith(prefix))
      expect(after[k]).toEqual(v);
}
