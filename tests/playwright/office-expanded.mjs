import { writeOfficeFixturePreference } from './helpers/office-preferences.mjs';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914' || !process.env.R)
    throw Error('Local R14 fixture and R required');
  page.setDefaultTimeout(15000);
  const api = origin + '/main/api';
  const session = await (
    await page.request.get(api + '/auth/get-session')
  ).json();
  expect(session.user.email).toBe('admin@r14.invalid');
  const prefs = api + '/users/me/preferences';
  const state = async () => (await (await page.request.get(prefs)).json()).data;
  const before = await state();
  const base =
    'office.r14.' + before['office.r14.default'].profile.toLowerCase() + '.';
  expect(before[base + 'sample'].profile).toBe('P-N');
  const ref = await page.context().newPage();
  const names = [
    '',
    'Zugänge & Modelle',
    'Dienste & Zugriff',
    'Darstellung & Sprache',
    'Kanäle & Ruhezeiten',
    'Personen & Rollen',
    '',
    'Einzelne Regeln',
    'Schutz & Sitzungen',
  ];
  const areas = [
    '',
    'KI & Modelle',
    'Verbindungen',
    'Mein Profil',
    'Mitteilungen',
    'Team & Rechte',
    '',
    'Regeln & Freigaben',
    'System & Sicherheit',
  ];
  const loc = (id) => page.locator('#expanded [data-control-id="' + id + '"]');
  const row = (id) => page.locator('.reveal[data-id="' + id + '"]');
  let count = 0;
  try {
    for (const i of [1, 2, 3, 4, 5, 7, 8]) {
      await page.goto(origin + '/main/settings?area=' + i + '&topic=1');
      await ref.goto(
        'file://' +
          process.env.R +
          '/E01-R14_AI_OFFICE_Einstellungen_Entwurf.html',
      );
      await ref
        .getByRole('button', { name: new RegExp(areas[i]) })
        .last()
        .click();
      await ref
        .getByRole('button', { name: new RegExp(names[i]) })
        .first()
        .click();
      const ids = await ref
        .locator('#bodybox .reveal')
        .evaluateAll((a) => a.map((e) => e.dataset.id));
      expect(ids.length).toBeGreaterThan(4);
      await expect(page.locator('#bodybox .reveal')).toHaveCount(ids.length, {
        timeout: 20000,
      });
      for (const id of ids) {
        const k = id.split('|')[1];
        await ref.locator('.reveal[data-id="' + id + '"]').click();
        await row(id).click();
        const panel = page.locator('#expanded');
        await expect(panel).toBeVisible();
        await expect(panel.locator('#question')).toHaveText(
          await ref.locator('#question').textContent(),
        );
        if (process.env.R14_FIELD_PROOF) {
          await Promise.all(
            [page, ref].map(async (target, j) => {
              await target.waitForTimeout(300);
              const el = target.locator('#expanded');
              const box = await el.boundingBox();
              console.log(
                'BOX',
                i,
                k,
                j,
                Math.round(box.width),
                Math.round(box.height),
              );
              await target.screenshot({
                path:
                  process.env.R14_FIELD_PROOF +
                  '/' +
                  i +
                  '-' +
                  k +
                  '-' +
                  j +
                  '.jpg',
                quality: 76,
              });
            }),
          );
        }
        const picks = loc('pick.' + k);
        const choices = await ref
          .locator('#expanded [data-control-id="pick.' + k + '"]')
          .evaluateAll((a) => a.map((e) => e.dataset.id));
        expect(
          await picks.evaluateAll((a) => a.map((e) => e.dataset.id)),
        ).toEqual(choices);
        if (choices.length) {
          const button =
            (await picks.last().getAttribute('aria-pressed')) === 'true'
              ? picks.first()
              : picks.last();
          const before = await button.getAttribute('aria-pressed');
          await button.click();
          await expect(button).toHaveAttribute(
            'aria-pressed',
            before === 'true' ? 'false' : 'true',
          );
          if (k === 'mailProvider' || k === 'provider')
            await picks.first().click();
          if (k === 'services') {
            await picks.last().click();
            await picks.first().click();
          }
          if (k === 'theme') await loc('undo').click();
          if (k === 'member') {
            await loc('value.personOwn').fill('Testperson');
            await expect(loc('value.personOwn')).toHaveValue('Testperson');
          }
          if (k === 'provider') {
            await panel.locator('[data-slot=collapsible-trigger]').click();
            for (const x of ['providerOwn', 'modelOwn']) {
              await loc('value.' + x).fill('Muster');
              await expect(loc('value.' + x)).toHaveValue('Muster');
            }
          }
          if (k === 'provider') await picks.first().click();
          if (k === 'linkState' || k === 'key') {
            await loc('impact').click();
            await expect(panel.locator('ul')).toBeVisible();
            if (k === 'linkState') {
              await loc('reconnect').click();
              await expect(picks.first()).toHaveAttribute(
                'aria-pressed',
                'true',
              );
            }
          }
        } else if (await loc('probe').count()) {
          await loc('probe').click();
          await expect(panel.locator('b[role=status]')).toContainText(
            'Lokale Probe',
          );
        } else {
          const input = loc('value.' + k);
          if (k.startsWith('quiet')) {
            await input.fill('26:00');
            await expect(panel.getByRole('alert')).toBeVisible();
            await input.fill('23:55');
            await loc('nudge').last().click();
            await expect(input).toHaveValue('00:00');
            await loc('clockUnit').last().click();
            await expect(input).toHaveValue('00:55');
          } else {
            if (['threshold', 'email', 'entryName'].includes(k)) {
              await input.fill(k === 'entryName' ? ' ' : '125');
              await expect(panel.getByRole('alert')).toBeVisible();
            }
            const v =
              k === 'threshold'
                ? '14'
                : k === 'email'
                  ? 'test@example.org'
                  : 'R14 Test';
            await input.fill(v);
            await expect(input).toHaveValue(v);
          }
        }
        console.log('FIELD', i, id);
        count++;
      }
      const key = base + i + '.1';
      try {
        const save = page.locator('[data-r9-control="orient9.save"]');
        if (i === 1) {
          await save.click();
          await expect(page.locator('#feedback')).toContainText(
            'Test fehlgeschlagen',
          );
          await row('keyStep|key').click();
          await loc('pick.key').first().click();
          await save.click();
          await expect(page.locator('#feedback')).toContainText(
            'Zuerst Verbindung testen',
          );
          await row('keyCheck|keyState').click();
          await loc('probe').click();
          await expect(page.locator('#expanded [role="status"]')).toContainText(
            'Gültiger Platzhalter',
          );
          await row('permission|release').click();
          await loc('pick.release').first().click();
          await save.click();
          await expect(page.locator('#feedback')).toContainText(
            'Zuerst Verbindung testen',
          );
          await row('keyCheck|keyState').click();
          await loc('probe').click();
        }
        if (i === 8) {
          await save.click();
          await expect(page.locator('#feedback')).toContainText(
            'Mindestens eine Anmeldung',
          );
          await row(ids.find((x) => x.endsWith('|login'))).click();
          await loc('pick.login').nth(1).click();
        }
        await save.click();
        await expect(page.locator('#feedback')).toContainText(
          'Entwurf gespeichert',
        );
        const stored = (await state())[key];
        expect(stored['Name des Eintrags']).toBe('R14 Test');
        await page.reload();
        await expect(
          page.locator('.reveal [data-preview="entryName"]'),
        ).toHaveText('R14 Test', { timeout: 20000 });
        if (i === 4) {
          expect(stored['Ruhezeit ab']).toBe('00:55');
          expect(stored['Ruhezeit bis']).toBe('00:55');
        }
        console.log('SAVED', i);
      } finally {
        const result = await writeOfficeFixturePreference(
          page.request,
          api,
          session.user.id,
          key,
          before[key] ?? {},
        );
        expect(result.ok()).toBe(true);
        expect((await state())[key]).toEqual(before[key] ?? {});
      }
    }
    expect(count).toBe(50);
  } finally {
    await ref.close();
  }
}
