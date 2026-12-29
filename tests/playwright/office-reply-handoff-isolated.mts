// Run with Node 24 and the workspace Chromium: node --import=tsx tests/playwright/office-reply-handoff-isolated.mts
import { chromium, expect } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';
import {
  customer,
  instruction,
  recipient,
  replyBody,
  setupReplyHandoff,
  subject,
  task,
} from './office-reply-handoff-backend.mts';
import type { PlanView } from '../../server/providers/crm/plans/engine.js';

// Mandate admission reads these switches from the probe process itself.
process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';

const output = await build({
  configFile: false,
  envFile: false,
  base: '/fixture/assets/',
  logLevel: 'error',
  plugins: [tailwind()],
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    target: 'esnext',
    write: false,
    minify: false,
    rollupOptions: {
      input: 'tests/playwright/office-reply-handoff-fixture.tsx',
    },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw Error('Expected one fixture bundle');
const assets = new Map(
  output.output.map((asset) => [
    '/fixture/assets/' + asset.fileName,
    asset.type === 'asset'
      ? { contentType: 'text/css', body: String(asset.source) }
      : { contentType: 'text/javascript', body: asset.code },
  ]),
);
const entry = output.output.find(
  (asset) => asset.type === 'chunk' && asset.isEntry,
);
if (!entry) throw Error('Fixture entry is missing');
const styles = Array.from(assets)
  .filter(([, asset]) => asset.contentType === 'text/css')
  .map(([path]) => `<link rel="stylesheet" href="${path}">`)
  .join('');
const html = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>${styles}<script type="module" src="/fixture/assets/${entry.fileName}"></script></html>`;
function preview(
  plan: PlanView,
  fixture: Awaited<ReturnType<typeof setupReplyHandoff>>,
) {
  return plan.steps.map(({ op, status, check }) => ({
    op,
    status,
    id: check?.id === fixture.buyer.id ? 'seeded recipient' : check?.id,
    entity: check?.entity,
    name: check?.name,
    changes: check?.changes.map(({ field, from, to }) => ({
      field,
      from,
      to:
        field === 'companyId' && to === fixture.company.id
          ? 'seeded company'
          : to,
    })),
    mail: check?.mail && {
      from: check.mail.from,
      to: check.mail.to,
      cc: check.mail.cc,
      subject: check.mail.subject,
      text: check.mail.text,
    },
  }));
}

const browser = await chromium.launch();
const previews: ReturnType<typeof preview>[] = [];
try {
  for (const entry of ['direct', 'assistant'] as const) {
    // Each entry gets its own database, user, mailbox, and browser context.
    const fixture = await setupReplyHandoff(entry);
    const context = await browser.newContext({
      viewport: { width: 390, height: 900 },
    });
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => {
        errors.push(error.message);
        console.error(error);
      });
      page.setDefaultNavigationTimeout(20_000);
      page.setDefaultTimeout(10_000);
      const posts: string[] = [];
      let lost = false;
      let pausedList = false;
      let approvedId: string | undefined;
      let approvalBody: string | null = null;
      const origin = 'http://localhost';
      const open = async () => {
        await page.goto(
          origin +
            '/' +
            (entry === 'assistant'
              ? '?conversation=' + encodeURIComponent(fixture.conversationId!)
              : ''),
        );
      };
      await page.routeWebSocket('**/*', (socket) => socket.close());
      await page.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin) return route.abort('blockedbyclient');
        const asset = assets.get(url.pathname);
        if (asset) return route.fulfill(asset);
        if (url.pathname === '/')
          return route.fulfill({
            contentType: 'text/html',
            body: html,
          });
        if (url.pathname === '/fixture/propose') {
          const { content } = request.postDataJSON() as {
            content: string | null;
          };
          if (entry === 'assistant') {
            expect(content).toBe(instruction);
            const answer = await fixture.assistant(
              'crm plan create',
              fixture.payload,
            );
            const first = (
              answer as {
                results?: { ok: boolean; result?: { data?: PlanView } }[];
              } | null
            )?.results?.[0];
            expect(first, JSON.stringify(answer)).toMatchObject({
              ok: true,
              result: {
                data: {
                  status: 'pending',
                  agentId: 'crm-assistant',
                  conversationId: fixture.conversationId,
                },
              },
            });
            return route.fulfill({ json: { data: first?.result?.data } });
          }
          expect(content).toBeNull();
          const response = await fixture.proposeDirect();
          expect(response.status, await response.clone().text()).toBe(201);
          return route.fulfill({
            status: response.status,
            json: await response.json(),
          });
        }
        if (!url.pathname.startsWith('/api/'))
          return route.abort('blockedbyclient');
        const path = url.pathname.slice('/api'.length) + url.search;
        const method = request.method();
        if (method === 'POST') posts.push(path);
        if (pausedList && path.startsWith('/plans?'))
          return route.fulfill({ status: 503, body: 'Synthetic list outage' });
        const response = await fixture.session.fetch(path, {
          method,
          headers: { 'Content-Type': 'application/json', Origin: origin },
          body: request.postData() ?? undefined,
        });
        if (method === 'POST' && path.endsWith('/execute') && !lost) {
          expect(response.status, await response.clone().text()).toBe(200);
          approvedId = ((await response.json()).data as PlanView).id;
          approvalBody = request.postData();
          lost = true;
          pausedList = true;
          return route.abort('failed');
        }
        return route.fulfill({
          status: response.status,
          contentType: response.headers.get('content-type') ?? undefined,
          body: await response.text(),
        });
      });
      try {
        if (entry === 'assistant') {
          expect(
            await fixture.assistant('crm plan create', fixture.payload),
          ).toMatchObject({
            results: [
              {
                ok: false,
                error: {
                  code: 'PLAN_STEP_REFUSED',
                  details: { field: 'steps.2', detail: 'forbidden' },
                },
              },
            ],
          });
        } else {
          const refused = await fixture.proposeDirect();
          expect(refused.status).toBe(400);
          expect(await refused.json()).toMatchObject({
            error: {
              reason: 'PLAN_STEP_REFUSED',
              metadata: { field: 'steps.2', detail: 'forbidden' },
            },
          });
        }
        const deniedList = await fixture.session.fetch('/plans');
        expect(await deniedList.json()).toMatchObject({ data: [] });
        await fixture.verify();
      } catch (error) {
        throw Error(
          entry +
            ' must refuse a CRM-owned recipient without mandate read access',
          { cause: error },
        );
      }
      await fixture.grantMandateRead();
      await open();
      if (entry === 'direct') {
        await page
          .getByRole('button', { name: 'Preview customer reply' })
          .click();
      } else {
        const box = page.getByRole('textbox').first();
        await box.fill(instruction);
        await box.press('Enter');
      }
      const card = page.getByRole('region', { name: fixture.payload.title });
      await expect(card).toBeVisible();
      await expect(card.getByText(task, { exact: true }).first()).toBeVisible();
      await expect(
        card.getByText(customer, { exact: true }).first(),
      ).toBeVisible();
      await expect(card).toContainText(recipient);
      await expect(card).toContainText(subject);
      await expect(card).toContainText(replyBody);
      await expect(card).toContainText('Save draft');
      await expect(card).not.toContainText('Send email');
      const list = await fixture.session.fetch('/plans');
      expect(list.status).toBe(200);
      const plans = (await list.json()).data as PlanView[];
      expect(plans).toHaveLength(1);
      const [plan] = plans;
      expect(plan.proposerUserId).toBe(fixture.session.user.id);
      expect(plan.deciderUserId).toBeNull();
      expect(plan.steps[0].check?.changes).toContainEqual(
        expect.objectContaining({ field: 'companyId', to: fixture.company.id }),
      );
      expect(plan.steps[1].check).toMatchObject({
        id: fixture.buyer.id,
        mail: {
          recipientStamp: expect.any(String),
          senderStamp: expect.any(String),
        },
      });
      previews.push(preview(plan, fixture));
      if (entry === 'assistant') {
        const blocked = await fixture.assistant('crm plan execute ' + plan.id);
        expect(blocked).toMatchObject({ results: [{ ok: false }] });
      }
      await fixture.verify();
      const confirm = card.getByRole('button', { name: /Carry out 2 changes/ });
      await confirm.click();
      await expect(
        card.getByRole('button', { name: 'Check saved status' }),
      ).toBeVisible({ timeout: 15_000 });
      await expect(confirm).toHaveCount(0);
      expect(posts).toEqual(['/plans/' + plan.id + '/execute']);
      expect(approvedId).toBe(plan.id);
      const saved = await fixture.verify(plan.id);
      await card.getByRole('button', { name: 'Check saved status' }).click();
      await expect(card).toContainText('Draft saved');
      await expect(card).toContainText('Carried out');
      expect(posts).toHaveLength(1);
      await expect(card.getByRole('button', { name: /Carry out/ })).toHaveCount(
        0,
      );
      pausedList = false;
      await open();
      await expect(card).toContainText('Draft saved');
      await expect(card.getByRole('button', { name: /Carry out/ })).toHaveCount(
        0,
      );
      expect(await fixture.verify(plan.id)).toEqual(saved);
      expect(posts).toHaveLength(1);
      expect(approvalBody).not.toBeNull();
      const replay = await fixture.session.fetch(
        '/plans/' + plan.id + '/execute',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: origin },
          body: approvalBody,
        },
      );
      expect(replay.status).toBe(400);
      expect(await replay.json()).toMatchObject({
        error: { reason: 'PLAN_DECIDED' },
      });
      expect(await fixture.verify(plan.id)).toEqual(saved);
      expect(errors).toEqual([]);
      console.log(
        entry +
          ': preview, human decision, lost response, native task/draft readback and reopen passed',
      );
    } finally {
      await context.close();
      await fixture.close();
    }
  }
  expect(previews[0]).toEqual(previews[1]);
} finally {
  await browser.close();
}
