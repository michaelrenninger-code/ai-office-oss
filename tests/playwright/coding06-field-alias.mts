import { chooseTransferValue } from './transfer-select.js';
import { randomUUID } from 'node:crypto';
import { chromium, expect } from '@playwright/test';
import type { z } from 'zod';

import type { profileView } from '../../server/providers/crm/office-profile.js';
import {
  data,
  editorSession,
  mutate,
  origin,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';

type Profile = z.infer<typeof profileView> & {
  capacity?: { fields: { id: string; occupied: number; reserved: number }[] };
};
const endpoint = '/systemSettings/officeProfile';
const field = (name: string) => ({
  id: randomUUID(),
  name,
  type: 'Text',
  read: true,
  write: true,
});
const mobile = field('Mobilnummer');
const central = field('Zentrale');
const table = {
  id: randomUUID(),
  name: 'Synthetische Erreichbarkeit',
  kind: 'Eigene Tabelle',
  fields: [mobile, central],
};
const priorFetch = globalThis.fetch;
let outbound = 0;
globalThis.fetch = async () => {
  outbound++;
  throw new Error('D13 Chromium fixture is offline');
};

let app: Awaited<ReturnType<typeof startEditorTestApp>> | undefined;
try {
  app = await startEditorTestApp();
  const application = app;
  const session = await editorSession(app);
  const { profileId } = await data<{ profileId: string }>(
    await mutate(session, '/systemSettings/officeDirectory', {
      action: 'new',
      name: 'Synthetisches Feldprofil',
      kind: 0,
      private: true,
      blank: true,
    }),
  );
  const read = async () =>
    data<Profile>(await session.fetch(`${endpoint}?profileId=${profileId}`));
  const blank = await read();
  const tables = [...blank.model.tables, table];
  const seeded = await data<Profile>(
    await mutate(session, endpoint, {
      profileId,
      revision: blank.revision,
      change: { action: 'schema', tables },
    }),
  );
  expect(seeded.model.tables).toEqual(tables);
  const before = await read();
  expect(
    before.capacity?.fields.find(({ id }) => id === table.id),
  ).toMatchObject({ occupied: 2, reserved: 0 });

  const surface = await buildOffice(app, 'de-DE');
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    const page = await browser.newPage({
      locale: 'de-DE',
      viewport: { width: 320, height: 740 },
    });
    const { unexpected } = await mountOffice(page, app, surface, session);
    const requests: {
      path: string;
      status: number;
      body: Record<string, unknown>;
    }[] = [];
    const api = `${surface.base}api`;
    await page.route(
      (url) =>
        url.origin === origin &&
        [api + endpoint, api + endpoint + '/probe'].includes(url.pathname),
      async (route) => {
        const request = route.request();
        if (request.method() !== 'POST') return route.fallback();
        const headers = new Headers(await request.allHeaders());
        headers.set('Cookie', session.cookie);
        const url = new URL(request.url());
        const response = await application.fetch(
          new Request(url, {
            method: 'POST',
            headers,
            body: request.postData(),
          }),
        );
        requests.push({
          path: url.pathname.slice(api.length),
          status: response.status,
          body: request.postDataJSON(),
        });
        return route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        });
      },
    );

    const url =
      origin +
      surface.base +
      'settings?' +
      new URLSearchParams({ area: '6', topic: '1', profile: profileId });
    const card = page.locator('section.dataCard').filter({
      has: page.getByRole('heading', { name: table.name, exact: true }),
    });
    const column = (label: string) =>
      card.locator('[data-control-id="editColumn"]').filter({ hasText: label });
    const draft = page.locator('[data-table-draft]');
    const name = draft.getByRole('textbox', { name: 'Feldname', exact: true });
    const comparison = draft.locator('[data-field-name-comparison]');
    const purpose = comparison.getByRole('textbox', {
      name: 'Grund für das neue Feld',
      exact: true,
    });
    const button = (label: string) =>
      draft.getByRole('button', { name: label, exact: true });
    async function openColumn(label: string) {
      await card
        .getByRole('button', { name: 'Feld hinzufügen', exact: true })
        .click();
      await chooseTransferValue(
        draft.getByRole('combobox', { name: 'Datenart', exact: true }),
        'Text',
      );
      await draft
        .getByRole('checkbox', { name: 'Leitung', exact: true })
        .check();
      await name.fill(label);
      await expect(comparison).toBeVisible();
      await expect
        .poll(() =>
          comparison.evaluate((node) => {
            const bounds = node.getBoundingClientRect();
            return (
              bounds.left >= -1 &&
              bounds.right <= window.innerWidth + 1 &&
              node.scrollWidth <= node.clientWidth + 1
            );
          }),
        )
        .toBe(true);
    }

    try {
      await page.goto(url);
      await expect(column('Mobilnummer')).toBeVisible();
      await expect(card).toContainText('2 eigene Felder');
      await openColumn('Handy');
      await expect(comparison).toHaveAccessibleName(
        'Mobilnummer gibt es bereits. Hier als ‚Handy‘ anzeigen?',
      );
      await expect(button('Übernehmen')).toBeDisabled();
      await comparison.getByRole('button', { name: 'Anderer Zweck …' }).click();
      await purpose.fill('Synthetischer ungespeicherter Zweck');
      await comparison
        .getByRole('button', { name: 'Abbrechen', exact: true })
        .click();
      await expect(purpose).toHaveCount(0);
      await expect(name).toHaveValue('Handy');
      await expect(
        comparison.getByRole('button', { name: 'Verwenden', exact: true }),
      ).toBeVisible();
      expect(await read()).toMatchObject({
        revision: before.revision,
        model: { tables },
      });
      expect(requests).toEqual([]);
      await button('Abbrechen').click();
      await expect(draft).toHaveCount(0);
      await expect(column('Mobilnummer')).toBeVisible();
      expect(requests).toEqual([]);

      await openColumn('Handy');
      await comparison
        .getByRole('button', { name: 'Verwenden', exact: true })
        .click();
      await expect(draft).toHaveCount(0);
      await expect(column('Handy')).toBeVisible();
      await expect(column('Zentrale')).toBeVisible();
      await expect(card).toContainText('2 eigene Felder');
      expect(requests).toEqual([
        {
          path: endpoint,
          status: 200,
          body: {
            profileId,
            revision: before.revision,
            change: {
              action: 'fieldAlias',
              table: table.id,
              field: mobile.id,
              label: 'Handy',
            },
          },
        },
      ]);
      const applied = await read();
      expect(applied).toMatchObject({
        revision: before.revision + 1,
        model: { tables, fieldAliases: { [mobile.id]: 'Handy' } },
        capacity: { fields: before.capacity?.fields },
      });
      await page.reload();
      await expect(column('Handy')).toBeVisible();
      await expect(column('Mobilnummer')).toHaveCount(0);

      await openColumn('Telefon privat');
      await expect(comparison).toContainText('Zentrale');
      await expect(
        comparison.getByRole('button', { name: 'Verwenden', exact: true }),
      ).toHaveCount(0);
      await expect(button('Übernehmen')).toBeDisabled();
      await comparison.getByRole('button', { name: 'Anderer Zweck …' }).click();
      await expect(button('Struktur prüfen')).toBeDisabled();
      await purpose.fill('Private Rückrufe');
      await button('Struktur prüfen').click();
      await expect(draft.locator('[data-schema-probe]')).toBeVisible();
      expect((await read()).revision).toBe(applied.revision);
      await button('Übernehmen').click();
      await expect(draft).toHaveCount(0);
      await expect(card).toContainText('3 eigene Felder');
      await page.reload();
      await expect(column('Handy')).toBeVisible();
      await expect(column('Zentrale')).toBeVisible();
      await expect(column('Telefon privat')).toBeVisible();
      const stored = await read();
      const all = stored.model.tables.find(({ id }) => id === table.id)?.fields;
      const created = all?.find(({ name }) => name === 'Telefon privat');
      expect(created).toMatchObject({ type: 'Text', read: true, write: true });
      if (!created) throw new Error('Missing separately created field');
      expect(all?.filter(({ id }) => id !== created.id)).toEqual([
        mobile,
        central,
      ]);
      expect(stored.model.fieldPurposes).toEqual({
        [created.id]: 'Private Rückrufe',
      });
      expect(stored.model.fieldAliases).toEqual({ [mobile.id]: 'Handy' });
      expect(stored.revision).toBe(applied.revision + 1);
      expect(requests.map(({ path, status }) => [path, status])).toEqual([
        [endpoint, 200],
        [endpoint + '/probe', 200],
        [endpoint, 200],
      ]);
      expect(
        stored.capacity?.fields.find(({ id }) => id === table.id),
      ).toMatchObject({ occupied: 3, reserved: 0 });
      expect(unexpected).toEqual([]);
      expect(outbound).toBe(0);
      console.log('PASS D13.05/.06 field alias and distinct purpose at 320px');
    } catch (error) {
      console.error(
        (await page.locator('body').innerText()).slice(0, 900),
        requests,
        unexpected.slice(0, 6),
      );
      throw error;
    }
  } finally {
    await browser.close();
  }
} finally {
  try {
    await app?.close();
  } finally {
    globalThis.fetch = priorFetch;
  }
}
