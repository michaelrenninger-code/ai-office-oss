import { chooseTransferValue } from './transfer-select.js';
import { fixture } from '../logic/acquisition-fixture.js';
import { chromium, expect } from '@playwright/test';
import { open, origin, shell } from './acquisition-panel-browser.mjs';
const evidence = process.env.VERTRIEB160 === '1';
const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
try {
  for (const width of evidence
    ? [320, 375, 390, 1440]
    : [320, 375, 390, 1280]) {
    const page = await browser.newPage({
      hasTouch: true,
      viewport: { width, height: 800 },
    });
    page.setDefaultTimeout(4000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const commits: { key: string; body: string }[] = [];
    let previews = 0;
    await page.route('**/*', async (route) => {
      const req = route.request();
      if (req.url() === origin + '/') return route.fulfill(shell);
      if (req.url() !== origin + '/preview-test') return route.abort();
      const body = JSON.parse(req.postData()!);
      const companies = body.bundle.companies;
      const committed = body.action === 'commit';
      if (committed) {
        commits.push({
          key: req.headers()['idempotency-key'],
          body: req.postData()!,
        });
        if (commits.length === 1) return route.abort();
      } else previews++;
      const ambiguous = companies.length === 2;
      const rows = companies.map(
        ({ externalId }: { externalId: string }, index: number) => ({
          externalId,
          source: 'CSV',
          code: ambiguous ? (index ? 'new' : 'ambiguous') : 'linked',
          issues:
            ambiguous && !index
              ? ['1: Namens-/Domain-Kollision; CRM-ID explizit zuordnen']
              : [],
          contacts: [],
          differences: [],
          moreCandidates: ambiguous && !index,
          candidates:
            ambiguous && !index
              ? ['one', 'two'].map((id) => ({
                  id,
                  name: 'Industrieunternehmen der Verbindungstechnik GmbH',
                  city: 'Frankfurt am Main',
                  country: 'DE',
                  website: id + '.example.invalid',
                }))
              : [],
        }),
      );
      return route.fulfill({
        json: {
          data: {
            token: (ambiguous ? 'a' : 'b').repeat(64),
            enabled: true,
            committed,
            rows,
            companies: companies.length,
            conflicts: ambiguous
              ? ['1: Namens-/Domain-Kollision; CRM-ID explizit zuordnen']
              : [],
            contacts: 0,
            facts: 0,
            events: 0,
            participants: 0,
            newCompanies: ambiguous ? 1 : 0,
            newContacts: 0,
            linkedCompanies: ambiguous ? 0 : 1,
            linkedContacts: 0,
          },
        },
      });
    });
    const fit = async () =>
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    const press = async (name: RegExp) => {
      const button = page.getByRole('button', { name });
      if (width < 500) await button.tap();
      else await button.press('Enter');
    };
    const capture = async (state: string) => {
      if (!evidence || width === 375) return;
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await fit();
      await page.screenshot({
        path:
          'node_modules/.tmp/vertrieb160/check-' + state + '-' + width + '.png',
        animations: 'disabled',
      });
    };
    await open(page);
    if (width === 375) {
      // The confirmed package can be downloaded and reselected even on
      // an origin where the optional encrypted review choices cannot be saved.
      await page.evaluate(() =>
        Object.defineProperty(crypto, 'subtle', { value: undefined }),
      );
    }
    await page
      .locator('textarea')
      .fill(
        'externalId,name\n1,Industrieunternehmen der Verbindungstechnik GmbH\n2,Andere Firma',
      );
    await press(/^Eingabe prüfen/);
    const choice = page.getByRole('combobox');
    await expect(choice).toBeVisible();
    await choice.scrollIntoViewIfNeeded();
    await capture('ambiguous');
    const conflict = page.getByRole('button', { name: /Übernahme gesperrt/ });
    await conflict.click();
    await expect(page.getByText(/Namens-.*Kollision/).first()).toBeVisible();
    await capture('explanation');
    await conflict.click();
    const counts = page.getByRole('button', { name: /Firmen 2 · Kontakte/ });
    await counts.click();
    await expect(page.getByText(/Neu 1 .*Verknüpft/)).toBeVisible();
    await capture('counts');
    await counts.click();
    await choice.click();
    await expect(page.getByRole('option', { name: /two/ })).toBeVisible();
    await capture('candidates');
    await page.keyboard.press('Escape');
    await fit();
    await press(/^Nur offene oder gesperrte Zeilen/);
    await expect(page.getByRole('checkbox')).toHaveCount(1);
    await chooseTransferValue(choice, 'two');
    await capture('filtered');
    await press(/^Nur offene oder gesperrte Zeilen/);
    await expect(choice).toHaveAttribute('data-value', 'two');
    const manual = page.getByLabel(/^Weitere Treffer vorhanden/);
    await expect(manual).toHaveValue('two');
    if (width === 320) {
      await manual.fill('other-id');
      await expect(choice).toHaveAttribute('data-value', '');
      await fit();
    }
    await page.getByRole('checkbox').nth(1).click();
    await expect(page.getByText('Geprüfte Übernahme bestätigen')).toHaveCount(
      0,
    );
    await capture('excluded');
    await press(/^Auswahl neu prüfen/);
    await page
      .getByRole('button', { name: /^Geprüfte Übernahme bestätigen/ })
      .scrollIntoViewIfNeeded();
    await capture('reviewed');
    await press(/^Geprüfte Übernahme bestätigen/);
    await expect(page.getByText(/^Ergebnis unbekannt/)).toBeVisible();
    await capture('unknown');
    await fit();
    const first = JSON.parse(commits[0].body);
    expect(first.bundle.companies).toMatchObject([
      { externalId: '1', companyId: width === 320 ? 'other-id' : 'two' },
    ]);
    expect(first.confirmation).toBe('b'.repeat(64));
    expect(commits[0].key).toBeTruthy();
    await open(page);
    await expect(page.getByText(/^Ergebnis unbekannt/)).toBeVisible();
    if (width === 375) {
      await page.locator('input[type=file]').setInputFiles({
        name: 'reviewed.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(first.bundle)),
      });
    } else {
      await page
        .locator('textarea')
        .fill(
          'externalId,name\n1,Industrieunternehmen der Verbindungstechnik GmbH\n2,Andere Firma',
        );
      await press(/^Eingabe prüfen/);
    }
    await press(/^Ursprüngliche Übernahme/);
    await expect(page.getByText('Übernahme abgeschlossen.')).toBeVisible();
    await capture('receipt');
    expect(commits).toEqual([commits[0], commits[0]]);
    expect(previews).toBe(2);
    expect(errors).toEqual([]);
    await fit();
    await page.close();
    console.log(width, 'passed');
  }
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  page.setDefaultTimeout(4000);
  const source = fixture('shared');
  const [former, current] = source.companies;
  former.name = current.name = 'Synthetische Firma';
  former.companyId = 'crm-old-employer';
  current.companyId = 'crm-new-employer';
  former.contacts[0].contactId = 'crm-same-person';
  const corrected = structuredClone(source);
  const [oldRow, newRow] = corrected.companies;
  newRow.contacts.push(...oldRow.contacts.splice(0));
  oldRow.facts[0].source = 'https://example.invalid/corrected';

  const commits: { key: string; body: string }[] = [];
  let previousEmployer = true;
  let loseNextPreview = false;
  let denied = true;
  let heldCommit = false;
  let releaseCommit: (() => void) | undefined;
  let persisted: { key: string; body: string } | undefined;
  const previews: string[] = [];
  await page.route('**/*', async (route) => {
    const req = route.request();
    if (req.url() === origin + '/') return route.fulfill(shell);
    if (req.url() !== origin + '/preview-test') return route.abort();
    const raw = req.postData()!;
    const body = JSON.parse(raw);
    const companies = body.bundle.companies as typeof source.companies;
    const contacts = companies.flatMap((row) => row.contacts);
    const hasStaleEmployer =
      !previousEmployer &&
      companies.some(
        (row) =>
          row.externalId === former.externalId && row.contacts.length > 0,
      );
    const issues = hasStaleEmployer
      ? ['Pshared: Kontakt gehört nicht zur zugeordneten Firma']
      : [];
    const token = (previousEmployer ? 'a' : 'b').repeat(64);
    if (body.action === 'commit') {
      const entry = { key: req.headers()['idempotency-key'], body: raw };
      commits.push(entry);
      if (heldCommit) {
        await new Promise<void>((resolve) => {
          releaseCommit = resolve;
        });
        return route.abort().catch(() => undefined);
      }
      if (commits.length === 1) {
        previousEmployer = false;
        loseNextPreview = true;
        return route.fulfill({
          status: 409,
          json: { error: { domain: 'crm', reason: 'CONFLICT' } },
        });
      }
      expect(body.confirmation).toBe(token);
      if (!persisted) {
        persisted = entry;
        return route.abort();
      }
      expect(entry).toEqual(persisted);
      if (denied)
        return route.fulfill({
          status: 403,
          json: { error: { domain: 'crm', reason: 'FORBIDDEN' } },
        });
    } else {
      previews.push(raw);
      if (loseNextPreview) {
        loseNextPreview = false;
        return route.abort();
      }
    }
    const committed = body.action === 'commit';
    return route.fulfill({
      json: {
        data: {
          token,
          enabled: true,
          committed,
          conflicts: issues,
          companies: companies.length,
          contacts: contacts.length,
          facts: 1,
          events: 1,
          participants: 1,
          linkedCompanies: companies.length,
          linkedContacts: contacts.length,
          newCompanies: 0,
          newContacts: 0,
          ...(committed
            ? {}
            : {
                rows: companies.map((row) => ({
                  externalId: row.externalId,
                  companyId: row.companyId,
                  source: body.bundle.label,
                  candidates: [],
                  differences: [],
                  issues: row.contacts.length ? issues : [],
                  code:
                    row.contacts.length && issues.length ? 'blocked' : 'linked',
                  contacts: row.contacts.map((person) => ({
                    externalId: person.externalId,
                    contactId: person.contactId,
                    candidates: [],
                    code: issues.length ? 'blocked' : 'linked',
                  })),
                })),
              }),
        },
      },
    });
  });
  const button = (name: RegExp) => page.getByRole('button', { name });
  const upload = (bundle: typeof source) =>
    page.locator('input[type=file]').setInputFiles({
      name: 'synthetic.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(bundle)),
    });
  const paste = async (value: string) => {
    await page.locator('textarea').fill(value);
    await button(/^Eingabe prüfen/).click();
  };
  const confirmation = button(/^Geprüfte Übernahme bestätigen/);
  const retry = button(/^Ursprüngliche Übernahme/);
  const unknown = page.getByText(/^Ergebnis unbekannt/);
  const refreshed = page.getByTestId('receipts');
  await open(page);
  await paste('externalId;name\n1;"Firma\nMit Umbruch"\n2;=SUM(A1)');
  await expect(page.getByRole('alert')).toContainText('4');
  expect(previews).toHaveLength(0);
  await upload(source);
  await expect(page.getByText(/crm-old-employer/)).toBeVisible();
  // Enter plus a second submit in the same frame can only start one commit.
  await confirmation.evaluate((element: HTMLButtonElement) => {
    element.form!.requestSubmit(element);
    element.form!.requestSubmit(element);
  });
  await expect(page.getByText(/^Anfrage abgelehnt/)).toBeVisible();
  expect(commits).toHaveLength(1);
  await expect(confirmation).toHaveCount(0);
  await button(/^Vorhandenes Paket erneut prüfen/).click();
  await expect(
    page.getByText(/Kontakt gehört nicht zur zugeordneten Firma/).first(),
  ).toBeVisible();
  expect(JSON.parse(previews.at(-1)!).bundle).toEqual(
    JSON.parse(previews[0]).bundle,
  );
  await paste(JSON.stringify(corrected));
  await expect(confirmation).toBeVisible();
  await expect(page.getByText(/crm-same-person/).first()).toBeVisible();
  await confirmation.press('Enter');
  await expect(unknown).toBeVisible();
  expect(commits[1].key).not.toBe(commits[0].key);
  expect(JSON.parse(commits[1].body).bundle).toMatchObject({
    companies: [
      {
        companyId: former.companyId,
        contacts: [],
        facts: [{ source: oldRow.facts[0].source }],
      },
      {
        companyId: current.companyId,
        contacts: [{ contactId: 'crm-same-person' }],
      },
    ],
    events: source.events,
  });
  await button(/^Schließen$/).click();
  await button(/^Open import$/).click();
  await expect(unknown).toBeVisible();
  await button(/^Switch account$/).click();
  await expect(unknown).toHaveCount(0);
  await button(/^Switch account$/).click();
  await expect(unknown).toBeVisible();
  await button(/^Switch mandate$/).click();
  await expect(unknown).toHaveCount(0);
  await button(/^Switch mandate$/).click();
  await expect(unknown).toBeVisible();
  const changed = structuredClone(corrected);
  changed.label = 'Different package';
  await upload(changed);
  await retry.click();
  await expect(page.getByText(/^Bitte das ursprüngliche Paket/)).toBeVisible();
  expect(commits).toHaveLength(2);
  await upload(corrected);
  await retry.click();
  await expect(page.getByText(/keine Berechtigung/)).toBeVisible();
  await expect(unknown).toBeVisible();
  await expect(refreshed).toHaveText('0');
  denied = false;
  await retry.click();
  await expect(page.getByText('Übernahme abgeschlossen.')).toBeVisible();
  await expect(refreshed).toHaveText('1');
  expect(commits.slice(1)).toEqual([persisted, persisted, persisted]);

  // A session change aborts an in-flight browser request. No late result
  // refreshes the new account, and the original scope still offers recovery.
  heldCommit = true;
  await upload(corrected);
  await confirmation.click();
  await expect.poll(() => !!releaseCommit).toBe(true);
  await expect(button(/^Schließen$/)).toBeDisabled();
  const aborted = page.waitForEvent(
    'requestfailed',
    (request) =>
      request.url() === origin + '/preview-test' &&
      request.headers()['idempotency-key'] === commits.at(-1)?.key,
  );
  await button(/^Switch account$/).click();
  expect((await aborted).failure()?.errorText).toBe('net::ERR_ABORTED');
  releaseCommit?.();
  await expect(unknown).toHaveCount(0);
  await expect(refreshed).toHaveText('1');
  await button(/^Switch account$/).click();
  await expect(unknown).toBeVisible();

  heldCommit = false;
  persisted = undefined;
  await button(/^Switch account$/).click();
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('Unavailable', 'SecurityError');
    };
  });
  await upload(corrected);
  await confirmation.click();
  await expect(unknown).toBeVisible();
  await expect(page.getByText(/^Sitzungsspeicher gesperrt/)).toBeVisible();
  await retry.click();
  await expect(page.getByText('Übernahme abgeschlossen.')).toBeVisible();
  await expect(refreshed).toHaveText('2');
  await page.close();
  console.log(
    'Stale employer, corrected source, scoped recovery and revocation passed',
  );
} finally {
  await browser.close();
}
