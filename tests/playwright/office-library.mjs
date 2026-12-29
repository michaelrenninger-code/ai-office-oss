import { expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
export default async function ({ page }) {
  if (new URL(page.url()).origin !== 'http://127.0.0.1:13914' || !process.env.R)
    throw Error('Requires local R14');
  const catalog = JSON.parse(
    readFileSync(join(process.env.R, 'E01-R14_Katalog.json'), 'utf8'),
  ).schema.schema;
  const controls = JSON.parse(
    readFileSync(join(process.env.R, '..', 'Kontext-I01.json'), 'utf8'),
  ).controls;
  page.setDefaultTimeout(3800);
  await expect(
    page.locator('[aria-label="Fachprofil wechseln"]'),
  ).toContainText('Firma Nord');
  await page.locator('.home[data-area="0"]').click();
  await page.locator('[data-r9-control="existing"]').first().click();
  const f = (k) => page.locator('[data-f7="' + k + '"]');
  const lib = page.locator('[data-library]');
  const ctrl = (k, v) =>
    lib.locator(
      '[data-control-id="' +
        k +
        '"]' +
        (v === undefined ? '' : '[data-id="' + v + '"]'),
    );
  const probe = lib.locator('[data-recipe-check]');
  const result = lib.locator('[data-recipe-result]');
  const tested = new Set();
  const run = async () => {
    await probe.click();
    await expect(result).toHaveCount(1);
  };
  const leave = async () => {
    await ctrl('back').click();
    await lib.getByRole('button', { name: 'Verwerfen', exact: true }).click();
  };
  await f('legacyList').click();
  await expect(lib).toContainText('Gespeicherte Beispiele');
  await ctrl('back').click();
  await f('template').click();
  await expect(lib.locator('h1')).toContainText('Kundenanhänge ablegen');
  await run();
  await expect(result).toContainText('Muster passt');
  await leave();
  await ctrl('back').click();
  await f('legacy').click();
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(150);
    await page.screenshot({ path: 'storage/classic-shelf-' + width + '.png' });
    await expect(ctrl('newGroup')).toHaveCount(6);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await ctrl('newGroup', 0).click();
  await expect(ctrl('create')).toHaveCount(4);
  await ctrl('create', 'mechanical').click();
  async function verify(key, choice) {
    const spec = catalog[key];
    const id = (spec.values.length ? 'pick.' : 'value.') + key;
    const summary = lib.locator('[data-field-key="' + key + '"]');
    if ((await summary.locator('..').getAttribute('data-open')) === null)
      await summary.click();
    const widget = lib.locator(controls[id].selector);
    await run();
    const before = await summary.innerText();
    let value;
    if (spec.values.length) {
      const unselected = widget.and(page.locator('[aria-pressed=false]'));
      const on = !!choice || !!(await unselected.count());
      const button = choice
        ? ctrl(id, choice)
        : on
          ? unselected.first()
          : widget.first();
      value = await button.getAttribute('data-id');
      expect(spec.values).toContain(value);
      await button.click();
      if (key === 'startKind') await ctrl('confirmStart').click();
      await expect(ctrl(id, value)).toHaveAttribute('aria-pressed', String(on));
    } else {
      value =
        key === 'time'
          ? '15:40'
          : key === 'date'
            ? '2027-01-18'
            : key === 'until'
              ? '2027-02-18'
              : key === 'interval' || key === 'count'
                ? '4'
                : 'Muster ' + key;
      await widget.fill(value);
      await expect(widget).toHaveValue(value);
    }
    await expect(result).toHaveCount(0);
    await expect(lib.locator('[data-recipe-open]')).toBeDisabled();
    expect(await summary.innerText()).not.toBe(before);
    tested.add(id);
    console.log('RECIPE', id, JSON.stringify(value));
  }
  async function stage(title, keys) {
    await ctrl('step').filter({ hasText: title }).click();
    for (const k of keys.split(' ')) await verify(k);
  }
  await stage('Name', 'name');
  await stage('Auslöser', 'account mailbox direction mailEvent');
  await stage(
    'Bedingungen',
    'senders contactSearch addresses groupName members role types keyword subject logic exclude combine',
  );
  await stage(
    'Filtergruppen',
    'gateA negA customerA mimeA gateB negB customerB mimeB',
  );
  await stage('Zugriff', 'access');
  await stage(
    'Aktion',
    'actions mark folder folderSearch segment pattern dateSource zone conflict task due failure',
  );
  await stage('Test', 'from mailSubject fileName');
  await ctrl('step').filter({ hasText: 'Auslöser' }).click();
  await verify('startKind', 'Zeitplan');
  await verify('repeat', 'Wöchentlich');
  await stage(
    'Auslöser',
    'date time days month interval until count except dst',
  );
  await verify('startKind', 'CRM-Ereignis');
  await stage('Auslöser', 'entity event');
  await stage('Bedingungen', 'condition');
  await stage('Zugriff', 'readFields');
  await stage('Test', 'before after');
  await leave();
  await ctrl('switch').nth(1).click();
  await expect(ctrl('create')).toHaveCount(9);
  await ctrl('create', 'opportunity').click();
  await stage('Auslöser', 'paste');
  await stage(
    'KI-Experte',
    'expert model prompt knowledgeName knowledgeText skills',
  );
  await stage('Ergebnis', 'destination approval required onMissing');
  await leave();
  await ctrl('switch').nth(2).click();
  await ctrl('newGroup', 0).click();
  await stage('Ansicht', 'context view');
  await stage('Zugriff', 'scope');
  await stage('Antwort', 'format citations');
  await stage('Test', 'questionText');
  await run();
  expect(tested.size).toBe(75);
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(180);
    await page.screenshot({ path: 'storage/classic-work-' + width + '.png' });
    expect(
      await lib.evaluate((n) => n.scrollWidth - n.clientWidth),
    ).toBeLessThan(3);
  }
  await lib.locator('[data-recipe-open]').click();
  await expect(page.locator('#flow-name')).toHaveValue(/E-Mails befragen/);
}
