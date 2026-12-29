import { randomUUID } from 'node:crypto';
import { chromium, expect, type Response } from '@playwright/test';
import { fixture } from '../logic/acquisition-fixture.js';
import { mailContextData as data } from '../logic/helpers/coding06-mail-context.js';
import { mandate, origin, setup } from './c-access-backend.mts';
import { mutate } from './office-editor-lifecycle-api.js';
import { captureProfile, profileSurface, widths } from './profil150-browser.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';

process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';

const gmailId = 'abcdef1234567890';
const subject = 'Synthetische Zustellprüfung';
const text = 'Nur dieser aktuelle Originaltext gehört zur geöffneten Mail.';
const imported = 'Nicht freigegebener Text aus Altbestand';
const sender = 'Synthetischer Rücklauf';
const decoy = 'Unabhängiger Absender';
const locale = 'de-DE';
const network = globalThis.fetch;
const external: string[] = [];
globalThis.fetch = async (input) => {
  external.push(String(input));
  throw Error('Offline browser fixture');
};

function timeline(response: Response, kind: string) {
  const url = new URL(response.url());
  return (
    url.pathname.endsWith('/api/workspace/acquisition') &&
    url.searchParams.get('timeline') === kind
  );
}

const output = 'node_modules/.tmp/vertrieb160';
const evidence = process.env.VERTRIEB160 === '1';
let shell: Awaited<ReturnType<typeof buildOffice>> | undefined;
async function check(
  width: number,
  role: 'crm-sales-manager' | 'crm-sales-representative',
) {
  const b = await setup(role);
  try {
    const query = b.app.database.query();
    async function mail(
      index: number,
      providerMessageId: string,
      name: string,
      body: string,
    ) {
      const id = await b.addMail(subject, index, new Date().toISOString());
      await query
        .updateTable('mailAccounts')
        .set({ providerType: 'office-gmail' })
        .where('id', '=', b.accounts[index])
        .execute();
      await query
        .updateTable('mailMessages')
        .set({
          providerMessageId,
          read: true,
          text: body,
          contentStatus: 'complete',
          sender: JSON.stringify({
            address: 'sender-' + id + '@example.test',
            name,
          }),
        })
        .where('id', '=', id)
        .execute();
      return id;
    }

    const company = await data<{ id: string; name: string }>(
      mutate(b.actor, '/companies', {
        name: 'Synthetische Firma Nord',
      }),
      201,
    );
    await query
      .insertInto('officeAcqMembers')
      .values({
        id: randomUUID(),
        mandateId: mandate,
        companyId: company.id,
        externalId: 'NORD',
        industry: 'Hydraulik',
      })
      .execute();
    const event = {
      ...fixture('NORD').events![0],
      externalId: 'W4',
      gmailId,
      title: subject,
      companyName: company.name,
      labels: ['|BOUNCE|'],
      summary: imported,
      detail: imported,
      people: [],
    };
    await query
      .insertInto('officeAcqEvents')
      .values({
        id: randomUUID(),
        eventKey: event.externalId,
        companyId: company.id,
        mandateId: mandate,
        at: event.at,
        revision: 1,
        payload: JSON.stringify(event),
      })
      .execute();
    const original = await mail(0, gmailId, sender, text);
    await mail(
      0,
      '0123456789abcdef',
      decoy,
      'Andere Mail mit dem gleichen Betreff.',
    );
    const savedOriginal = () =>
      query
        .selectFrom('mailMessages')
        .selectAll()
        .where('id', '=', original)
        .executeTakeFirstOrThrow();
    const before = await savedOriginal();

    const surface = (shell ??= await (evidence
      ? profileSurface(b.app, output)
      : buildOffice(b.app, locale)));
    const browser = await chromium.launch({
      executablePath: process.env.C_ACCESS_CHROMIUM,
    });
    try {
      const page = await browser.newPage({
        locale,
        viewport: { width, height: width < 500 ? 810 : 900 },
        hasTouch: width < 500,
        reducedMotion: 'reduce',
      });
      const capture = async (name: string) => {
        if (evidence)
          await captureProfile(page, width, role + '-' + name, output);
      };
      const { unexpected } = await mountOffice(page, b.app, surface, b.actor);
      try {
        const firstLinks = page.waitForResponse((response) =>
          timeline(response, 'mail'),
        );
        await page.goto(origin + surface.base + 'mail');
        const linkResponse = await firstLinks;
        expect(linkResponse.status()).toBe(200);
        const { data: links } = await linkResponse.json();
        expect(links).toEqual([
          expect.objectContaining({
            gmailId,
            companyId: company.id,
            originalAvailable: true,
            bounce: true,
          }),
        ]);
        expect(JSON.stringify(links)).not.toContain(imported);
        const eventId: string = links[0].id;

        const list = page.locator('[data-slot=mail-list-pane]');
        const detail = page.locator('[data-slot=mail-conversation-pane]');
        const row = list
          .getByRole('button')
          .filter({ hasText: sender })
          .filter({ hasText: subject });
        const other = list
          .getByRole('button')
          .filter({ hasText: decoy })
          .filter({ hasText: subject });
        await expect(row).toContainText('Akquise · Adresse prüfen');
        await expect(other).toBeVisible();
        await expect(other).not.toContainText(
          /Akquise|Rückläufer|Adresse prüfen/iu,
        );
        await capture('return-list');
        await row.click();
        await expect(detail.getByText(text, { exact: true })).toBeVisible();
        await expect(
          detail.getByText('Rückläufer', { exact: true }),
        ).toBeVisible();

        const dialog = page.getByRole('dialog', { name: 'Kaltakquise' });
        const open = detail.getByRole('button', {
          name: 'Adresse prüfen',
          exact: true,
        });
        async function openEvent() {
          const fetching = page.waitForResponse((response) =>
            timeline(response, 'original'),
          );
          await open.click();
          await expect(dialog).toBeVisible();
          const response = await fetching;
          expect(response.status()).toBe(200);
          expect(new URL(response.url()).searchParams.get('eventId')).toBe(
            eventId,
          );
          return (await response.json()).data;
        }
        await capture('return-source');
        const history = await openEvent();
        expect(history).toEqual([
          expect.objectContaining({
            id: eventId,
            gmailId,
            title: subject,
            labels: ['|BOUNCE|'],
          }),
        ]);
        expect(JSON.stringify(history)).not.toContain(imported);
        await expect(dialog.getByText(subject, { exact: true })).toBeVisible();
        await expect(dialog).not.toContainText(imported);
        expect(
          await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        ).toBe(true);
        if (evidence && process.env.PROFIL150_REUSE_BUNDLE === '1')
          await page.addStyleTag({
            path: 'client/pages/settings/acquisition-timeline.css',
          });
        const entry = dialog.locator('.act-event').first();
        const content = entry.locator('.act-company');
        await content.scrollIntoViewIfNeeded();
        await entry.hover();
        if (width < 500) {
          const companyRect = (await content.boundingBox())!;
          expect(companyRect.width).toBeGreaterThan(width * 0.55);
          expect(
            (await entry.locator('.act-people').boundingBox())!.y,
          ).toBeGreaterThanOrEqual(companyRect.y + companyRect.height - 1);
        }
        await capture('return-event');
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(detail.getByText(text, { exact: true })).toBeVisible();

        await capture('return-back');
        // The already-open original remains readable, but the next event
        // request has to reject its now-ambiguous provider identifier.
        await mail(
          1,
          gmailId,
          'Synthetische Kopie im zweiten Konto',
          'Anderes Original',
        );
        expect(await openEvent()).toEqual([]);
        await capture('return-ambiguous');
        await expect(dialog.getByText(subject, { exact: true })).toHaveCount(0);
        await expect(dialog).not.toContainText(imported);
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(detail.getByText(text, { exact: true })).toBeVisible();

        const refreshedLinks = page.waitForResponse((response) =>
          timeline(response, 'mail'),
        );
        await page.reload();
        expect((await (await refreshedLinks).json()).data).toEqual([
          expect.objectContaining({ gmailId, originalAvailable: false }),
        ]);
        await expect(row).toBeVisible();
        await expect(row).not.toContainText(
          /Akquise|Rückläufer|Adresse prüfen/iu,
        );
        await row.click();
        await expect(detail.getByText(text, { exact: true })).toBeVisible();
        await expect(open).toHaveCount(0);
        await capture('return-neutral');
        expect(await savedOriginal()).toEqual(before);
        expect(unexpected).toEqual([]);
        expect(external).toEqual([]);
        console.info(
          'PASS F07 acquisition row, original dialog, return and duplicate ID',
          role,
          width,
        );
      } catch (error) {
        console.error(
          (await page.locator('body').innerText()).slice(-1800),
          unexpected.slice(0, 8),
        );
        throw error;
      } finally {
        await page.close();
      }
    } finally {
      await browser.close();
    }
  } finally {
    await b.close();
  }
}
try {
  if (evidence) {
    for (const role of [
      'crm-sales-manager',
      'crm-sales-representative',
    ] as const)
      for (const width of widths) await check(width, role);
  } else await check(320, 'crm-sales-manager');
} finally {
  globalThis.fetch = network;
}
