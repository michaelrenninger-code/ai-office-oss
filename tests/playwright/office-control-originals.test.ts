import { chooseTransferValue } from './transfer-select.js';
import { inspectRenderedSurface } from './office-layout-probe.js';
import { expect, test } from '@playwright/test';
import {
  data,
  editorSession,
  mutate,
  origin,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';
test('N06 reviews long authorized lists and returns to the original trigger', async ({
  page,
}, info) => {
  const app = await startEditorTestApp();
  try {
    const { randomUUID } = await import('node:crypto');
    const { databaseManagerToken } = await import('@nocobase/db');
    const session = await editorSession(app);
    const surface = await buildOffice(app, 'de-DE');
    const { unexpected } = await mountOffice(page, app, surface, session);
    const scope = randomUUID().replaceAll('-', '').repeat(2);
    await app.application.container
      .resolve(databaseManagerToken)
      .query()
      .insertInto('officeAcqMandates')
      .values({
        id: scope,
        slug: 'nord' + scope.slice(0, 6),
        label: 'Handelsvertretung',
        ownerId: session.user.id,
        programIndustries: '[]',
      })
      .execute();
    const credentials = {
      email: 'synthetic-owner@example.test',
      password: 'synthetic-record-password',
    };
    const created = await mutate(session, '/users', {
      ...credentials,
      name: 'Synthetic owner',
      roleScopes: { app: ['crm-sales-representative'] },
    });
    expect(created.status, await created.text()).toBe(201);
    const owner = await editorSession(app, credentials);
    const companies: string[] = [];
    for (let index = 0; index < 19; index++) {
      const response = await mutate(owner, '/companies', {
        name:
          'Synthetische Unternehmensgruppe ' + String(index).padStart(2, '0'),
      });
      const body = await response.text();
      expect(response.status, body).toBe(201);
      const id = JSON.parse(body).data.id as string;
      companies.push(id);
      await app.application.container
        .resolve(databaseManagerToken)
        .query()
        .insertInto('officeAcqMembers')
        .values({
          id: randomUUID(),
          mandateId: scope,
          companyId: id,
          externalId: id,
          industry: '',
        })
        .execute();
    }
    const { id: profileId } = await data<{ id: string }>(
      await mutate(session, '/workspace/profileDesk', {
        action: 'save',
        profile: {
          id: '',
          revision: 0,
          scope,
          name: 'Vertrieb Nord',
          icon: 'sales',
          color: 'copper',
          labels: [],
          companies,
          contacts: [],
          accounts: [],
          domains: [],
          excluded: [],
          draft: false,
        },
      }),
    );

    await page.goto(origin + surface.base + 'settings');
    await page.getByRole('link', { name: 'Wirksame Einstellungen' }).click();
    const host = page.locator('[data-office-control]');
    await expect(
      host.getByRole('heading', { name: 'Wirksame Einstellungen' }),
    ).toBeVisible();
    await chooseTransferValue(
      host.getByRole('combobox', { name: 'Arbeitsprofil' }),
      profileId,
    );
    for (const width of [1280, 390, 375, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(
        host.getByText('Für dieses Profil sind keine Abläufe sichtbar.'),
      ).toBeVisible();
      await expect(
        host.locator('[data-control-return=kind-filter]'),
      ).toHaveCount(0);
      const toggle = host.getByRole('button', { name: /Firmen.*19/ });
      await toggle.press('Enter');
      const search = host.getByRole('searchbox', { name: /Firmen/ });
      await search.fill('Unternehmensgruppe');
      await expect(
        host.getByRole('link', { name: /Synthetische Unternehmensgruppe/ }),
      ).toHaveCount(6);
      await host.getByRole('button', { name: 'Weiter', exact: true }).click();
      const original = host.getByRole('link', {
        name: /Unternehmensgruppe 08/,
      });
      await expect(original).toBeVisible();
      expect((await original.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await original.hover();
      await expect(original).not.toHaveCSS(
        'background-color',
        'rgba(0, 0, 0, 0)',
      );
      await inspectRenderedSurface(page, info, 'sources-' + width);
      await page.screenshot({
        path: info.outputPath('sources-' + width + '.png'),
      });
      if (width === 320 || width === 1280) {
        await original.press('Enter');
        await expect(page).toHaveURL(
          origin + surface.base + 'companies/' + companies[8],
        );
        await expect(
          page
            .getByRole('heading')
            .filter({ hasText: /Unternehmensgruppe 08/ })
            .first(),
        ).toBeVisible({ timeout: 15000 });
        await page.goBack();
        await expect(original).toBeFocused();
        await expect(search).toHaveValue('Unternehmensgruppe');
      }
      await search.press('Escape');
      await expect(toggle).toBeFocused();
      await expect(original).toBeHidden();
    }
    const query = app.application.container
      .resolve(databaseManagerToken)
      .query();
    await host.getByRole('button', { name: /Firmen.*19/ }).click();
    await host.getByRole('button', { name: 'Weiter', exact: true }).click();
    const moved = host.getByRole('link', { name: /Unternehmensgruppe 06/ });
    await moved.press('Enter');
    await expect(page).toHaveURL(
      origin + surface.base + 'companies/' + companies[6],
    );
    await expect(
      page
        .getByRole('heading')
        .filter({ hasText: /Unternehmensgruppe 06/ })
        .first(),
    ).toBeVisible({ timeout: 15000 });
    await query
      .deleteFrom('officeAcqMembers')
      .where('mandateId', '=', scope)
      .where('companyId', '=', companies[0])
      .execute();
    await page.goBack();
    await expect(moved).toBeFocused();
    await expect(
      host.getByRole('button', { name: /Firmen.*18/ }),
    ).toBeVisible();
    await moved.press('Enter');
    await expect(page).toHaveURL(
      origin + surface.base + 'companies/' + companies[6],
    );
    await expect(
      page
        .getByRole('heading')
        .filter({ hasText: /Unternehmensgruppe 06/ })
        .first(),
    ).toBeVisible({ timeout: 15000 });
    await query
      .deleteFrom('officeAcqMembers')
      .where('mandateId', '=', scope)
      .where('companyId', '=', companies[6])
      .execute();
    await page.goBack();
    await expect(
      host.getByRole('combobox', { name: 'Arbeitsprofil' }),
    ).toBeFocused();
    await expect(
      host.getByRole('button', { name: /Firmen.*17/ }),
    ).toBeVisible();
    await expect(host.getByText(/Unternehmensgruppe 06/)).toHaveCount(0);
    expect(unexpected).toEqual([]);
  } finally {
    await app.close();
  }
});
