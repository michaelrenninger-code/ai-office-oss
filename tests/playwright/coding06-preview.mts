import { chromium, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { Profile } from '../../client/c-contract.js';
import { setup, origin, mandate } from './c-access-backend.mts';
import { buildOffice, mountOffice } from './office-shell-transport.js';
import { mutate } from './office-editor-lifecycle-api.js';

process.env.NODE_ENV = 'test';
process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';
const smoke = process.argv.includes('--check');
globalThis.fetch = async () => {
  throw Error('Offline preview');
};
const b = await setup();
try {
  const surface = await buildOffice(b.app, 'de-DE');
  const taskName = 'Musterangebot prüfen';
  const response = await mutate(b.actor, '/tasks', {
    name: taskName,
    dueAt: new Date(Date.now() + 3600000).toISOString(),
  });
  expect(response.status).toBe(201);
  const task = (await response.json()).data.id as string;
  for (const name of ['Privat', 'DEMOMETAL', 'DEMOPOLY']) {
    const personal = name === 'Privat';
    const draft = await b.call<Profile>('save', {
      profile: {
        id: '',
        revision: 0,
        scope: mandate,
        name,
        ...(personal && { personalOnly: true }),
        icon: 'private',
        color: 'sand',
        draft: true,
        accounts: b.accounts,
        companies: [],
        contacts: [],
        tasks: name === 'DEMOMETAL' ? [task] : [],
        domains: [],
        excluded: [],
        labels: personal
          ? [
              {
                id: randomUUID(),
                name: 'Privatperson',
                kind: 'contact',
                active: true,
                icon: 'user',
                color: 'sand',
                related: [],
              },
            ]
          : [],
      },
    });
    await b.call<Profile>('save', { profile: { ...draft, draft: false } });
  }
  await b.addMail(
    'Beispiel · Rückfrage zum Termin',
    0,
    new Date().toISOString(),
  );
  const browser = await chromium.launch({
    headless: smoke,
    executablePath: process.env.C_ACCESS_CHROMIUM,
    args: ['--disable-background-networking', '--disable-sync'],
  });
  try {
    const context = await browser.newContext({
      locale: 'de-DE',
      serviceWorkers: 'block',
      acceptDownloads: false,
      viewport: smoke ? { width: 1280, height: 840 } : null,
    });
    await context.route('**/*', (route) => route.abort());
    await context.routeWebSocket('**/*', (socket) => socket.close());
    const page = await context.newPage();
    context.on('page', (popup) => {
      if (popup !== page) void popup.close();
    });
    const { unexpected } = await mountOffice(page, b.app, surface, b.actor, [
      'detail',
      'preview',
      'confirm',
      'undo',
      'assignedMail',
      'history',
      'previewContacts',
      'confirmContacts',
      'findPhone',
      'reviewPhone',
      'savePhone',
    ]);
    await page.goto(origin + surface.base);
    await expect(
      page.locator('[data-office-switch]:visible').first(),
    ).toBeVisible();
    if (smoke) {
      await page.locator('[data-office-switch]:visible').first().click();
      await expect(page.locator('[data-profile-choice]')).toHaveCount(3);
      await page
        .locator('[data-profile-choice]')
        .filter({ hasText: 'DEMOMETAL' })
        .click();
      await page.getByRole('button', { name: taskName, exact: true }).click();
      await expect(page.locator('[data-profile-task]')).toContainText(taskName);
      await page.goBack();
      await expect(
        page.getByRole('button', { name: taskName, exact: true }),
      ).toBeFocused();
      expect(unexpected).toEqual([]);
      console.info('PASS offline preview');
    } else {
      console.info(
        'AI OFFICE · Lokale Vorschau mit Testdaten. Zum Beenden das Vorschaufenster schließen.',
      );
      if (!page.isClosed()) await page.waitForEvent('close', { timeout: 0 });
    }
  } finally {
    await browser.close();
  }
} finally {
  await b.close();
}
