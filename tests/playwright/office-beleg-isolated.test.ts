import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import tailwind from '@tailwindcss/vite';
import { expect, test } from '@playwright/test';
import { build } from 'vite';
import { CrmError } from '../../server/providers/crm/schema.js';
import { createBelegBrowserData } from './office-beleg-browser-data.js';
import { chooseTransferValue } from './transfer-select.js';

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  serviceWorkers: 'block',
});

function deferredSignal() {
  let release!: () => void;
  const promise = new Promise<void>((done) => {
    release = done;
  });
  return { promise, release };
}

test('reviews a corrected multipage order and reconciles the original after a lost archive response', async ({
  page,
}) => {
  page.setDefaultTimeout(8000);
  const bundle = await build({
    configFile: false,
    envFile: false,
    logLevel: 'error',
    plugins: [
      tailwind(),
      {
        name: 'isolated-evidence-transport',
        enforce: 'pre',
        resolveId(id, importer) {
          if (
            importer?.includes('/client/') &&
            (id === '#components/crm/api' || /\/crm\/api\.js$/u.test(id))
          )
            return resolve(
              'tests/playwright/office-beleg-browser-transport.ts',
            );
        },
      },
    ],
    esbuild: { jsx: 'automatic' },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      write: false,
      rollupOptions: {
        input: 'tests/playwright/office-beleg-browser-fixture.tsx',
        output: { inlineDynamicImports: true },
      },
    },
  });
  if (Array.isArray(bundle) || !('output' in bundle))
    throw Error('Expected one fixture bundle');

  const dir = await mkdtemp(join(tmpdir(), 'office-beleg-r8-'));
  const sourcePath = join(dir, 'source.json');
  const env = {
    OFFICE_EVIDENCE_SOURCE_FILE: sourcePath,
    OFFICE_LOCAL_PROBES: '1',
    APP_SERVER_HOST: '127.0.0.1',
    APP_SERVER_PORT: '14914',
    OFFICE_TENANT_ID: 'isolated-test',
  };
  const existing = Object.fromEntries(
    Object.keys(env).map((key) => [key, process.env[key]]),
  );
  let fixture: Awaited<ReturnType<typeof createBelegBrowserData>> | undefined;
  try {
    Object.assign(process.env, env);
    const data = (fixture = await createBelegBrowserData(sourcePath));
    await data.publish(false);
    const scope = {
      profileId: data.scope.profileId,
      relationshipId: data.scope.relationshipId,
    };
    const origin = 'https://office-beleg.invalid';
    const pageErrors: string[] = [];
    const execution: { request: unknown; status: number | 'lost' }[] = [];
    let loseResponse = false;
    let corruptReadback = false;
    let loseReturn = false;
    let loseOriginFile = false;
    let loseOriginLookup = false;
    let holdOrigin:
      | {
          started: ReturnType<typeof deferredSignal>;
          release: ReturnType<typeof deferredSignal>;
        }
      | undefined;
    let holdReturn: typeof holdOrigin;
    let holdAttachment: typeof holdOrigin;
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="de"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div></html>',
        });
      if (
        url.pathname !== '/systemSettings/officeEvidence' ||
        request.method() !== 'POST'
      )
        return route.abort();
      const input = request.postDataJSON() as {
        action?: string;
        command?: { action?: string };
      };
      const isExecute =
        input.action === 'review' && input.command?.action === 'execute';
      let reply: Awaited<ReturnType<typeof data.call>>;
      try {
        reply = await data.call(input);
      } catch (error) {
        if (!(error instanceof CrmError)) throw error;
        if (isExecute) execution.push({ request: input, status: error.status });
        return route.fulfill({
          status: error.status,
          json: { error: error.code },
        });
      }
      if (isExecute && loseResponse) {
        loseResponse = false;
        execution.push({ request: input, status: 'lost' });
        return route.abort('connectionreset');
      }
      if (isExecute) execution.push({ request: input, status: 200 });
      if (input.action === 'view' && loseReturn) {
        loseReturn = false;
        return route.abort('connectionreset');
      }
      if (input.action === 'origin' && loseOriginLookup) {
        loseOriginLookup = false;
        return route.abort('connectionreset');
      }
      if (input.action === 'originFile' && loseOriginFile) {
        loseOriginFile = false;
        return route.abort('connectionreset');
      }
      const held =
        input.action === 'origin'
          ? holdOrigin
          : input.action === 'view'
            ? holdReturn
            : input.action === 'originFile'
              ? holdAttachment
              : undefined;
      if (held) {
        if (input.action === 'origin') holdOrigin = undefined;
        else if (input.action === 'view') holdReturn = undefined;
        else holdAttachment = undefined;
        held.started.release();
        await held.release.promise;
        await route.fulfill({ json: { data: reply } }).catch(() => undefined);
        return;
      }
      if (corruptReadback && 'archived' in reply) {
        return route.fulfill({
          json: {
            data: {
              archived: {
                ...reply.archived,
                base64: Buffer.from('different original').toString('base64'),
              },
            },
          },
        });
      }
      return route.fulfill({ json: { data: reply } });
    });
    await page.goto(
      origin +
        '/?' +
        new URLSearchParams({ flow: data.flowId, profile: scope.profileId }),
    );
    for (const asset of bundle.output) {
      if (asset.type === 'asset' && asset.fileName.endsWith('.css'))
        await page.addStyleTag({ content: String(asset.source) });
      if (asset.type === 'chunk')
        await page.addScriptTag({ content: asset.code, type: 'module' });
    }
    const pane = page.locator('[data-evidence-review]');
    await pane
      .getByRole('button', { name: 'Belege und Freigabe prüfen' })
      .click();
    await pane.getByLabel('Kundenbeziehung').fill(scope.relationshipId);
    const supply = async (version: number) => {
      const response = page.waitForResponse(
        (response) =>
          response.url().endsWith('/systemSettings/officeEvidence') &&
          response.request().postDataJSON().action === 'supply',
        { timeout: 30000 },
      );
      await pane
        .getByRole('button', { name: 'Bereitgestellten Quellenstand anwenden' })
        .click();
      expect((await response).status()).toBe(200);
      await expect(
        pane.getByText('Quellenstand ' + version + ' übernommen.'),
      ).toBeVisible();
      await pane.getByRole('button', { name: 'Quellen prüfen' }).click();
    };
    await supply(1);
    for (const [file, reason] of [
      ['position.pdf', 'Original und Bestellposition eindeutig zuordnen.'],
      ['einheit.pdf', 'Liefermenge, Einheit oder Korrekturkette klären.'],
      ['waehrung.pdf', 'Währung oder Umrechnung klären.'],
      ['bestellung.pdf', 'Bestellwerte oder Preisbasis abgleichen.'],
    ])
      await expect(
        pane.getByText(
          'Kaufmännische Klärung erforderlich · ' +
            file +
            ' · Fassung v1 · ' +
            reason,
          { exact: true },
        ),
      ).toBeVisible();
    for (const issue of [
      'Zahl ist mehrdeutig',
      'Auf der angegebenen Seite fehlt lesbarer Text.',
    ])
      await expect(pane.getByText(issue, { exact: false })).toBeVisible();
    await expect(
      pane.getByRole('checkbox', { name: /Prüfbeleg im Testarchiv/ }),
    ).toHaveCount(0);
    await expect(
      pane.getByText('Position 02 · Seite 2 · Zeile 1 · Spalte 6'),
    ).toBeVisible();
    await expect(
      pane.getByText('Position 02 · Seite 2 · Zeile 1 · Spalte 8'),
    ).toBeVisible();
    expect(await data.objects()).toHaveLength(0);

    await data.publish(true);
    await supply(2);
    const choices = pane.getByRole('checkbox', {
      name: /Prüfbeleg im Testarchiv/,
    });
    await expect(choices).toHaveCount(2);
    await pane
      .getByRole('button', { name: /Feldherkunft.*Auftrag ORDER-A/ })
      .click();
    const proven = pane.getByRole('region', { name: 'Feldherkunft' });
    await expect(proven.getByText('19,95', { exact: true })).toBeVisible();
    await expect(proven.getByText('10.00', { exact: true })).toBeVisible();
    await expect(
      proven.getByText('Seite 2 · Zeile 1 · Spalte 8', { exact: true }),
    ).toBeVisible();
    await expect(proven.getByText('pcs', { exact: true }).last()).toBeVisible();
    await expect(proven.getByText('EUR', { exact: true }).last()).toBeVisible();
    await expect(pane.getByText('12.000 pcs · 239,40 EUR')).toBeVisible();
    await expect(pane.getByText('7.000 pcs · 139,65 EUR')).toBeVisible();
    await expect(pane.getByText('74,75 EUR')).toBeVisible();
    for (const width of [375, 390]) {
      await page.setViewportSize({ width, height: 844 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    }

    await pane
      .getByRole('checkbox', {
        name: /Prüfbeleg im Testarchiv ablegen.*TEST-A/u,
      })
      .check();
    await pane.getByRole('button', { name: 'Auswahl vorlegen' }).click();
    await expect(
      pane.getByRole('button', { name: 'Auswahl übernehmen' }),
    ).toHaveCount(0);
    await pane.getByRole('button', { name: 'Persönlich bestätigen' }).click();

    const call = (action: object) => data.call({ ...scope, ...action });
    const checked = await call({
      action: 'view',
      filter: { phrase: '', party: '' },
    });
    if (!('choices' in checked)) throw Error('Expected evidence view');
    const chosen = checked.choices.find(
      (c) => (c.detail as { fileId?: string }).fileId === data.correction.id,
    );
    if (!chosen) throw Error('Expected the same order target');
    const competing = await call({
      action: 'propose',
      choices: [chosen.id],
      flowId: data.flowId,
      revision: 1,
      sequence: 1,
    });
    if (!('id' in competing)) throw Error('Expected a competing review');
    await call({
      action: 'review',
      command: { action: 'confirm', id: competing.id, revision: 1 },
    });

    data.swap(true);
    await pane.getByRole('button', { name: 'Auswahl übernehmen' }).click();
    await expect(pane.getByRole('alert')).toContainText(
      'Das Ergebnis ist offen',
    );
    expect(execution.map((attempt) => attempt.status)).toEqual([403]);
    expect(await data.objects()).toHaveLength(0);

    data.swap(false);
    loseResponse = true;
    await pane.getByRole('button', { name: 'Ergebnis abgleichen' }).click();
    await expect(pane.getByRole('alert')).toContainText(
      'Das Ergebnis ist offen',
    );
    expect(execution.map((attempt) => attempt.status)).toEqual([403, 'lost']);
    expect(await data.objects()).toHaveLength(1);
    await pane.getByRole('button', { name: 'Ergebnis abgleichen' }).click();
    await expect(pane.getByText('1 Wirkung belegt')).toBeVisible();
    expect(execution.map((attempt) => attempt.status)).toEqual([
      403,
      'lost',
      200,
    ]);
    expect(execution[2].request).toEqual(execution[1].request);
    await expect(
      call({
        action: 'review',
        command: { action: 'execute', id: competing.id, revision: 2 },
      }),
    ).rejects.toBeInstanceOf(CrmError);

    await pane.getByRole('button', { name: 'Prüfbeleg zurücklesen' }).click();
    await expect(pane.getByText('Prüfbeleg zurückgelesen')).toBeVisible();
    await expect(
      pane.getByText('bestellung.pdf · Fassung v2 · TEST-A'),
    ).toBeVisible();
    await expect(choices).toHaveCount(1);
    await expect(choices.first()).toHaveAccessibleName(/TEST-B/u);
    const download = page.waitForEvent('download', { timeout: 10000 });
    await pane
      .getByRole('button', { name: 'Original aus Prüfbeleg laden' })
      .click();
    const original = await download;
    expect(original.suggestedFilename()).toBe('bestellung.pdf');
    expect((await readFile(await original.path())).toString('base64')).toBe(
      data.correction.base64,
    );
    expect(await data.objects()).toHaveLength(1);
    expect(
      await call({
        action: 'archive',
        fileId: data.correction.id,
        version: 'v2',
      }),
    ).toMatchObject({
      archived: {
        digest: data.correction.digest,
        base64: data.correction.base64,
        positionReview: [
          { amounts: { total: '2000' } },
          { amounts: { credited: '2500', netDelivered: '7475' } },
        ],
      },
    });
    const unexpectedDownloads: string[] = [];
    page.on('download', (file) =>
      unexpectedDownloads.push(file.suggestedFilename()),
    );
    corruptReadback = true;
    await pane
      .getByRole('button', { name: 'Original aus Prüfbeleg laden' })
      .click();
    await expect(pane.getByRole('alert')).toContainText(
      'Original und Quittung konnten nicht',
    );
    expect(unexpectedDownloads).toEqual([]);
    await data.publish(true, true);
    await supply(3);
    await pane
      .getByRole('button', { name: 'Lieferungen und Rechnungen prüfen' })
      .click();
    await chooseTransferValue(
      pane.getByRole('combobox', { name: 'Auftrag für die Prüfung' }),
      'ORDER-A',
    );
    for (const [label, value] of [
      ['Rechnungsfrist ab bestätigtem Liefertag', '30'],
      ['Liefertoleranz in beide Richtungen', '1'],
      ['Auswertung ab Monatstag', '1'],
      ['Auswertung bis Monatstag', '5'],
      ['Maximales Berichtsalter', '60'],
      ['Zeitzone', 'UTC'],
    ])
      await pane.getByLabel(new RegExp(label, 'u')).fill(value);
    await pane.getByRole('button', { name: 'Abgleich starten' }).click();
    const evidence = pane.getByRole('button', {
      name: /Originalnachricht öffnen · commercial-delivery · L1/u,
    });
    const result = pane.getByRole('region', {
      name: /Ergebnis des Belegabgleichs/u,
    });
    const lineFilter = result.getByRole('searchbox', {
      name: 'Position oder Fundstelle suchen',
    });
    await lineFilter.fill('ORDER-A');
    await expect(evidence).toHaveCount(0);
    await result
      .getByRole('button', { name: 'Weiter', exact: true })
      .press('Enter');
    await expect(
      result.getByRole('group', { name: 'Passende Positionen' }),
    ).toBeFocused();
    await expect(evidence).toBeVisible();
    await page.setViewportSize({ width: 320, height: 844 });
    const back = pane.getByRole('button', {
      name: 'Zurück zu den Fundstellen',
    });
    const held = {
      started: deferredSignal(),
      release: deferredSignal(),
    };
    holdOrigin = held;
    await evidence.press('Enter');
    await held.started.promise;
    const cancelLookup = pane.getByRole('button', {
      name: 'Originalabruf abbrechen',
    });
    await expect(cancelLookup).toBeFocused();
    await cancelLookup.press('Escape');
    held.release.release();
    await expect(evidence).toBeFocused();
    await expect(lineFilter).toHaveValue('ORDER-A');
    await expect(back).toHaveCount(0);
    await expect(result.getByRole('status')).toContainText('9');
    loseOriginLookup = true;
    await evidence.press('Enter');
    await expect(pane.getByRole('alert')).toContainText(
      'Das Original konnte gerade nicht geprüft werden',
    );
    await expect(evidence).toBeFocused();
    await expect(lineFilter).toHaveValue('ORDER-A');
    await expect(result.getByRole('status')).toContainText('9');
    await expect(back).toHaveCount(0);
    await evidence.press('Enter');
    await expect(back).toBeFocused();
    await expect(back.locator('..')).toContainText('msg-commercial-delivery');
    const triggerDownload = pane.getByRole('button', {
      name: /Originalanlage herunterladen/u,
    });
    let acceptedDownloads = 0;
    page.on('download', () => acceptedDownloads++);
    const heldAttachment = {
      started: deferredSignal(),
      release: deferredSignal(),
    };
    holdAttachment = heldAttachment;
    await triggerDownload.press('Enter');
    await heldAttachment.started.promise;
    await expect(cancelLookup).toBeFocused();
    await cancelLookup.press('Escape');
    await expect(triggerDownload).toBeFocused();
    heldAttachment.release.release();
    loseOriginFile = true;
    await triggerDownload.press('Enter');
    await expect(pane.getByRole('alert')).toContainText(
      'Der Download wurde unterbrochen',
    );
    await expect(triggerDownload).toBeFocused();
    expect(acceptedDownloads).toBe(0);
    const attachment = page.waitForEvent('download');
    await triggerDownload.press('Enter');
    const downloaded = await attachment;
    expect(acceptedDownloads).toBe(1);
    expect(downloaded.suggestedFilename()).toBe(data.commercialDelivery.name);
    expect((await readFile(await downloaded.path())).toString('base64')).toBe(
      data.commercialDelivery.base64,
    );
    loseReturn = true;
    await back.press('Escape');
    const retryReturn = pane.getByRole('button', {
      name: 'Fundstellen erneut prüfen',
    });
    await expect(retryReturn).toBeFocused();
    const heldReturn = { started: deferredSignal(), release: deferredSignal() };
    holdReturn = heldReturn;
    await retryReturn.press('Enter');
    await heldReturn.started.promise;
    const cancelReturn = pane.getByRole('button', {
      name: 'Fundstellenprüfung abbrechen',
    });
    await expect(cancelReturn).toBeFocused();
    await cancelReturn.press('Escape');
    await expect(retryReturn).toBeFocused();
    heldReturn.release.release();
    await expect(result).toHaveCount(0);
    await expect(
      pane.getByRole('button', { name: /Originalanlage herunterladen/u }),
    ).toHaveCount(0);
    await retryReturn.press('Enter');
    await expect(evidence).toBeFocused();
    await expect(lineFilter).toHaveValue('ORDER-A');
    await expect(result.getByRole('status')).toContainText('9');
    await expect(
      pane.getByRole('combobox', { name: 'Auftrag für die Prüfung' }),
    ).toHaveAttribute('data-value', 'ORDER-A');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await expect(
      data.call({
        ...scope,
        action: 'origin',
        messageId: 'msg-commercial-delivery',
        commercialOrigin: {
          sourceVersion: '1',
          fileId: 'commercial-delivery',
          version: 'L1',
        },
      }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      data.call({
        ...scope,
        action: 'origin',
        messageId: 'msg-credit',
        commercialOrigin: {
          sourceVersion: '3',
          fileId: 'commercial-delivery',
          version: 'L1',
        },
      }),
    ).rejects.toMatchObject({ status: 403 });
    await evidence.press('Enter');
    await expect(back).toBeFocused();
    loseReturn = true;
    await back.press('Escape');
    await expect(retryReturn).toBeFocused();
    await data.allowPrices(false);
    await expect(
      data.call({
        ...scope,
        action: 'originFile',
        messageId: 'msg-commercial-delivery',
        commercialOrigin: {
          sourceVersion: '3',
          fileId: 'commercial-delivery',
          version: 'L1',
        },
      }),
    ).rejects.toMatchObject({ status: 403 });
    await retryReturn.press('Enter');
    const deniedReturn = pane.getByRole('alert');
    await expect(deniedReturn).toContainText('Zugriff oder Stand geändert');
    await expect(deniedReturn).toBeFocused();
    await expect(evidence).toHaveCount(0);
    await expect(
      pane.getByRole('button', { name: 'Zurück zu den Fundstellen' }),
    ).toHaveCount(0);
    expect(await data.objects()).toHaveLength(1);
    expect(pageErrors).toEqual([]);
  } finally {
    try {
      await fixture?.close();
    } finally {
      for (const [key, value] of Object.entries(existing)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rm(dir, { recursive: true, force: true });
    }
  }
});
