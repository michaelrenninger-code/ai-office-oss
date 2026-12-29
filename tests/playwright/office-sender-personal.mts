// NODE_ENV=test pnpm exec tsx tests/playwright/office-sender-personal.mts
import { registerOfficePreferenceWriteRoutes } from '../../server/routes/office-preference-write.js';
import { senderAuthority } from '../../server/providers/crm/mail-sender-workflow.js';
import { senderFlow } from '../setup/office-sender-flow.js';
import { runTrial } from '../../server/providers/crm/office-trials.js';
import { chromium, expect } from '@playwright/test';
import { Hono } from 'hono';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { registerMailReviewRoutes } from '../../server/routes/office-mail-review.js';
import { crmErrorHandler, type CrmEnv } from '../../server/routes/context.js';
import {
  data,
  flows,
  editorSession,
  startEditorTestApp,
  origin,
} from './office-editor-lifecycle-api.js';
import { buildMailReview } from './mail-review-assets.js';

process.env.NODE_ENV ??= 'test';
const app = await startEditorTestApp();
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 390, height: 844 },
  reducedMotion: 'reduce',
});
const network = globalThis.fetch;
let attempts = 0;
globalThis.fetch = async () => {
  attempts++;
  throw Error('offline');
};
try {
  const session = await editorSession(app);
  const owner = session.user.id;
  const account = {
    id: 'synthetic',
    userId: owner,
    address: 'local@example.test',
    provider: { type: 'fixture', name: 'test' },
    status: 'active',
    scopes: [],
  };
  const service = app.application.container.resolve(mailServiceToken);
  let revoked = false;
  const items = [
    'offers',
    'mixed',
    'safe',
    'text',
    'late',
    'withdraw',
    'reply',
    'attachment',
  ].flatMap((sender) =>
    (sender === 'safe'
      ? ['Rechnung 42']
      : [
          'Newsletter Rabatt 10',
          'Newsletter Rabatt 20',
          ...(sender === 'mixed' ? ['Rechnung 88'] : []),
        ]
    ).map((subject, index) => ({
      id: sender + index,
      accountId: account.id,
      subject,
      from: { address: sender + '@example.test' },
      to: [{ address: account.address }],
      cc: [],
      bcc: [],
      receivedAt: '2026-04-11T12:00:00Z',
      folderIds: ['inbox'],
      draft: false,
      hasAttachments: sender === 'attachment',
    })),
  );
  items.push({
    ...items[0],
    id: 'outbound',
    from: { address: account.address },
    to: [{ address: 'reply@example.test' }],
    subject: 'Re: Newsletter',
    folderIds: ['sent'],
  });
  let reads = 0;
  Object.assign(service, {
    listAccounts: async () => (revoked ? [] : [account]),
    listIdentities: async () => [],
    listFolders: async () => [
      { id: 'inbox', accountId: account.id, type: 'inbox' },
      { id: 'sent', accountId: account.id, type: 'sent' },
    ],
    listMessages: async () => {
      reads++;
      return { items };
    },
  });
  const { db, actor, flowId, profileId, saved, skills } = await senderFlow(
    app,
    session,
  );
  const revisionOfFlow = saved.revision;
  const query = new URLSearchParams({
    flowId,
    profileId,
    revision: String(revisionOfFlow),
  });
  const completed = new Set<string>();
  const blocked = new Set<string>();
  const grant = {
    actorId: owner,
    accountId: account.id,
    profileId,
    revision: '1',
    flowId,
    flowRevision: revisionOfFlow,
    expiresAt: Date.now() + 600000,
    incoming: true,
    sent: true,
    attachmentIndicators: true,
    derivedEvidence: true,
  };
  let mode:
    | 'unrecorded'
    | 'structured'
    | 'text'
    | 'forbidden'
    | 'foreign'
    | 'upgrade'
    | 'missing'
    | 'change'
    | 'revoke'
    | 'switch'
    | 'account'
    | 'rights' = 'structured';
  let calls = 0;
  let receivedVote = false;
  const normal = new Hono<CrmEnv>().onError(crmErrorHandler);
  registerMailReviewRoutes(app.application, normal);
  registerOfficePreferenceWriteRoutes(app.application, normal);
  const router = new Hono<CrmEnv>().onError(crmErrorHandler);
  // The isolated authority is provisioned for the first synthetic session.
  let authority: ReturnType<typeof senderAuthority> | undefined;
  let pinnedSession = '';
  registerMailReviewRoutes(app.application, router, {
    access: async (id, sessionId) => {
      pinnedSession ||= sessionId;
      authority ??= senderAuthority(pinnedSession, grant);
      const issued = await authority.access(id, sessionId);
      return (
        issued && {
          ...issued,
          ...grant,
          revision: issued.revision + grant.revision,
        }
      );
    },
    execute: async (input, { source, reference, evidence }, check) => {
      calls++;
      if (source.includes('Spam (keine Freigabe)')) receivedVote = true;
      expect(source).not.toMatch(/@|Rechnung|Newsletter|synthetic/u);
      const answer = {
        category:
          mode === 'forbidden'
            ? 'SPERREN'
            : mode === 'upgrade'
              ? 'SCHÜTZEN'
              : 'ADRESSVORSCHLAG',
        evidence,
        values: [
          {
            field: 'Absenderkennung',
            quote:
              mode === 'foreign'
                ? 'Fremdbeleg'
                : 'Absenderkennung ' + reference,
            value: reference,
          },
          { field: 'Beleglage', value: evidence, quote: evidence },
        ],
      };

      if (mode === 'unrecorded') return JSON.stringify(answer);
      if (mode === 'missing') answer.values.pop();
      const { eventId } = input;
      let step = 0;
      let comparison: string | undefined;
      const report = await runTrial(
        db,
        actor,
        input,
        undefined,
        check,
        async (brief) => {
          const index = step++;
          expect(brief).toMatchObject({
            action: 'Lesen',
            slot: 'abcdef00000' + index,
            skills: [skills[index]],
            source: { kind: index === 0 ? 'Beleg' : 'Wert' },
          });
          if (index < 2) expect(brief.source.content).toBe(source);
          if (index === 0)
            return { stepId: brief.stepId, text: brief.source.content };
          if (index === 1)
            return { stepId: brief.stepId, text: JSON.stringify(answer) };
          // Only a validated comparison reaches the formulation step.
          comparison = brief.source.content;
          const text =
            mode === 'text'
              ? 'ADRESSVORSCHLAG'
              : mode === 'upgrade'
                ? JSON.stringify({ ...answer, category: 'ADRESSVORSCHLAG' })
                : comparison;
          return { stepId: brief.stepId, text };
        },
      );
      if (report.status === 'blocked') {
        expect(['forbidden', 'foreign', 'missing']).toContain(mode);
        expect(step).toBe(2);
        expect(report.outputs).toEqual([]);
        blocked.add(mode);
        return;
      }
      expect(report.status).toBe('completed');
      expect(step).toBe(3);
      expect(report.outputs).toMatchObject([
        { goal: 'O1', channel: 'Bericht' },
      ]);
      const history = await data<
        { eventId: string; outputs: typeof report.outputs }[]
      >(await session.fetch(flows + '/trial?' + query));
      const entry = history.find((row) => row.eventId === eventId);
      expect(entry?.outputs).toEqual(report.outputs);
      completed.add(eventId);

      if (mode === 'change')
        items.push({
          ...items[0],
          id: 'late3',
          from: { address: 'late@example.test' },
          subject: 'Rechnung 9',
        });
      if (mode === 'revoke') revoked = true;
      if (mode === 'rights') grant.derivedEvidence = false;
      if (mode === 'switch') grant.profileId = 'other';
      if (mode === 'account') grant.accountId = 'another';
      return comparison;
    },
  });
  const path = '/officeMail/review';
  const request = (input: unknown, cookie = session.cookie) =>
    router.request(origin + path, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', cookie },
      body: JSON.stringify(input),
    });
  const base = { accountId: account.id, expectedUserId: owner, profileId };
  for (const key of [
    'incoming',
    'sent',
    'attachmentIndicators',
    'derivedEvidence',
  ] as const) {
    grant[key] = false;
    expect((await request(base)).status).toBe(403);
    grant[key] = true;
  }
  expect((await request({ ...base, profileId: 'other' })).status).toBe(403);
  const otherSession = await editorSession(app);
  expect((await request(base, otherSession.cookie)).status).toBe(403);
  expect((await request({ ...base, profileId: undefined })).status).toBe(403);
  grant.flowRevision++;
  expect((await request(base)).status).toBe(403);
  grant.flowRevision--;
  const expiry = grant.expiresAt;
  grant.expiresAt = Date.now() - 1;
  expect((await request(base)).status).toBe(403);
  grant.expiresAt = expiry;
  authority!.revoke();
  expect((await request(base)).status).toBe(403);
  authority = senderAuthority(pinnedSession, grant);
  expect(reads).toBe(0);
  expect((await request(base, '')).status).toBe(401);
  expect((await request({ ...base, expectedUserId: 'other' })).status).toBe(
    403,
  );
  expect((await request({ ...base, accountId: 'other' })).status).toBe(403);
  expect(
    (await request({ ...base, comparison: 'ADRESSVORSCHLAG' })).status,
  ).toBe(400);
  const response = await request(base);
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toContain('no-store');
  const preview = (await response.json()).data;
  const revision = preview.specialist.revision;
  const senderId = (name: string) =>
    preview.rows.find(
      (row: { address: string }) => row.address === name + '@example.test',
    ).id;
  const individual = (name: string) => ({ senderId: senderId(name), revision });
  expect(
    (
      await request({
        ...base,
        individual: { ...individual('offers'), revision: '0'.repeat(64) },
      })
    ).status,
  ).toBe(409);
  expect(calls).toBe(0);
  for (const name of ['mixed', 'safe', 'reply', 'attachment']) {
    const result = await request({ ...base, individual: individual(name) });
    expect((await result.json()).data.specialist.checked).toEqual({
      senderId: senderId(name),
      eligible: false,
    });
  }
  mode = 'unrecorded';
  const absent = await request({ ...base, individual: individual('offers') });
  expect((await absent.json()).data.specialist.checked.eligible).toBe(false);
  for (const invalid of ['foreign', 'forbidden', 'missing'] as const) {
    mode = invalid;
    const rejected = await request({
      ...base,
      individual: individual('offers'),
    });
    expect(rejected.status).toBe(200);
    expect((await rejected.json()).data.specialist.checked.eligible).toBe(
      false,
    );
  }
  expect(blocked.size).toBe(3);
  mode = 'account';
  expect(
    (await request({ ...base, individual: individual('offers') })).status,
  ).toBe(403);
  grant.accountId = account.id;
  mode = 'switch';
  expect(
    (await request({ ...base, individual: individual('offers') })).status,
  ).toBe(403);
  grant.profileId = profileId;
  grant.revision = '2';
  expect(
    (await request({ ...base, individual: individual('offers') })).status,
  ).toBe(409);
  mode = 'structured';
  const files = await buildMailReview(
    `
 export const useAuthorizationRevision=()=>1,useCan=()=>({can:true}),useLiveSessionUserId=()=>${JSON.stringify(owner)},useMailboxSessionKey=()=>'local',mailClientToken=Symbol();
 export const useTranslation=()=>({i18n:{language:'de'},t:(_,opts)=>opts?.defaultValue});
 const mail={listAccounts:async()=>[${JSON.stringify(account)}]};
 export const useMailClient=()=>mail;

 export const useCrmApi=()=>async(path,method,body,operation,signal)=>{
  const response=await fetch('/'+path,{method,signal,headers:{'Content-Type':'application/json',...(operation?{'Idempotency-Key':operation}:{})},body:JSON.stringify(body)});
  if(!response.ok)throw Error('Review refused');
  return response.json();
 };
`,
    profileId,
  );
  const unexpected: string[] = [];
  const statuses: number[] = [];
  page.on('pageerror', (err) => {
    console.error(err.message);
    unexpected.push(err.message);
  });
  let drafting = true;
  const writes: number[] = [];
  await page.route('**/*', async (route) => {
    const req = route.request();
    if (req.url() === origin + '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html lang="de"><script type="application/json" id="nocobase-runtime-config">{"version":1,"config":{"app":{"basePath":"/"}}}</script><div id="root"></div></html>',
      });
    if (
      drafting &&
      req.method() === 'POST' &&
      [origin + path, origin + '/officePreferences/write'].includes(req.url())
    ) {
      const reply = await normal.request(req.url(), {
        method: 'POST',
        headers: {
          Origin: origin,
          cookie: session.cookie,
          'Content-Type': 'application/json',
          'Idempotency-Key': req.headers()['idempotency-key'] ?? '',
        },
        body: req.postData(),
      });
      if (req.url().endsWith('/write')) writes.push(reply.status);
      return route.fulfill({
        status: reply.status,
        contentType: 'application/json',
        body: await reply.text(),
      });
    }
    if (req.url() !== origin + path || req.method() !== 'POST') {
      unexpected.push(req.url());
      return route.abort();
    }
    const result = await request(req.postDataJSON());
    statuses.push(result.status);
    return route.fulfill({
      status: result.status,
      contentType: 'application/json',
      body: await result.text(),
    });
  });
  await page.goto(origin + '/');
  for (const asset of files) {
    if (asset.type === 'asset' && asset.fileName.endsWith('.css'))
      await page.addStyleTag({ content: String(asset.source) });
    if (asset.type === 'chunk')
      await page.addScriptTag({ content: asset.code, type: 'module' });
  }
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const article = (sender: string) =>
    page.getByRole('article', { name: sender + '@example.test' });
  const check = (sender: string) =>
    article(sender).getByRole('button', { name: 'Absender einzeln prüfen' });
  const mark = (sender: string) =>
    article(sender).getByRole('button', {
      name: 'Zur persönlichen Prüfung vormerken',
    });
  const start = async () => {
    await button('Absender prüfen').click({ timeout: 8000 });
    await button('Verlauf prüfen').click();
    await expect(article('offers')).toBeVisible();
  };
  const vote = (sender: string, name: string) =>
    article(sender).getByRole('button', { name, exact: true });
  for (const pass of [0, 1, 2]) {
    await start();
    await expect(vote('reply', 'Spam')).toBeDisabled();
    if (pass === 0) {
      await vote('offers', 'Kein Spam').click();
      await vote('mixed', 'Kein Spam').click();
    } else {
      await expect(vote('mixed', 'Kein Spam')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(
        vote('offers', pass === 1 ? 'Kein Spam' : 'Spam'),
      ).toHaveAttribute('aria-pressed', 'true');
      if (pass === 1) await vote('offers', 'Spam').press('Enter');
    }
    if (pass !== 2) {
      await button('Jetzt übermitteln').click();
      await expect(page.getByText(/Entwurf gespeichert/)).toBeVisible();
    }
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  expect(writes).toEqual([200, 200]);
  expect(receivedVote).toBe(false);
  // The account-only draft precedes the independently authorized workflow.
  drafting = false;
  await page.evaluate(() =>
    (
      window as Window & typeof globalThis & { openSenderWorkflow(): void }
    ).openSenderWorkflow(),
  );
  const savedPreview = (await (await request(base)).json()).data;
  expect(savedPreview.selection).toEqual({
    [senderId('offers')]: 'spam',
    [senderId('mixed')]: 'keep',
  });
  const old = items[0].subject;
  items[0].subject = 'Newsletter Rabatt 77';
  expect(
    (
      await request({
        ...base,
        individual: {
          senderId: senderId('offers'),
          revision: savedPreview.specialist.revision,
        },
      })
    ).status,
  ).toBe(409);
  items[0].subject = old;
  await button('Absender prüfen').click({ timeout: 8000 });
  await button('Verlauf prüfen').click();
  await expect(check('offers')).toBeVisible();
  await expect(check('mixed')).toHaveCount(0);
  await expect(check('safe')).toHaveCount(0);
  await expect(article('reply')).toBeVisible();
  await expect(check('reply')).toHaveCount(0);
  await expect(article('attachment')).toBeVisible();
  await expect(check('attachment')).toHaveCount(0);
  await expect(button('Entwurf speichern')).toHaveCount(0);
  await expect(mark('offers')).toHaveCount(0);
  await check('offers').click();
  await expect(mark('offers')).toHaveAttribute('aria-pressed', 'false');
  expect(receivedVote).toBe(true);
  await mark('offers').click();
  await expect(
    article('offers').getByRole('button', { name: 'Von Liste entfernen' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await article('offers')
    .getByRole('button', { name: 'Von Liste entfernen' })
    .click();
  mode = 'upgrade';
  await mark('offers').click();
  await expect(
    article('offers').getByText(/Kein Adressvorschlag/),
  ).toBeVisible();
  await expect(
    article('offers').getByRole('button', { name: 'Von Liste entfernen' }),
  ).toHaveCount(0);
  mode = 'text';
  await check('text').click();
  await expect(article('text').getByText(/Kein Adressvorschlag/)).toBeVisible();
  await expect(mark('text')).toHaveCount(0);
  mode = 'change';
  await check('late').click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(article('offers')).toHaveCount(0);
  await button('Verlauf prüfen').click();
  await expect(article('late')).toBeVisible();
  await expect(check('late')).toHaveCount(0);
  await expect(mark('offers')).toHaveCount(0);
  await check('withdraw').click();
  await expect(mark('withdraw')).toBeVisible();
  mode = 'rights';
  await mark('withdraw').click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
  grant.derivedEvidence = true;
  grant.revision = '3';
  await button('Verlauf prüfen').click();
  await expect(check('withdraw')).toBeVisible();
  mode = 'revoke';
  await check('withdraw').click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
  expect(completed.size + blocked.size + 1).toBe(calls);
  expect(await data(await session.fetch(flows))).toMatchObject([
    { flowId, active: false, revision: revisionOfFlow },
  ]);
  expect(statuses).toEqual([
    200, 200, 200, 200, 200, 409, 200, 200, 403, 200, 403,
  ]);
  expect(attempts).toBe(0);
  expect(unexpected).toEqual([]);
  console.log(
    'P02 authenticated workflow to MailReview passed',
    completed.size,
    'readbacks',
    blocked.size,
    'blocked',
  );
} catch (error) {
  console.error((await page.locator('body').ariaSnapshot()).slice(-1800));
  throw error;
} finally {
  globalThis.fetch = network;
  await browser.close();
  await app.close();
}
