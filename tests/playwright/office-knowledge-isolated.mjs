import { writeOfficeFixturePreference } from './helpers/office-preferences.mjs';
import { proofFor } from './helpers/office-review.mjs';
import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  const api = origin + '/main/api';
  const path = api + '/systemSettings/officeFlows';
  const post = (route, data, key) =>
    page.request.post(path + route, {
      headers: { Origin: origin, ...(key ? { 'Idempotency-Key': key } : {}) },
      data,
    });
  const operation = () => Date.now() + '.' + randomUUID();
  const get = async (url) => (await (await page.request.get(url)).json()).data;
  const { user } = await (
    await page.request.get(api + '/auth/get-session')
  ).json();
  expect(user.email).toBe('admin@r14.invalid');
  const { profileId, profileName } = (await get(path)).find((v) =>
    v.definition.profileName.includes('Firma Nord'),
  ).definition;
  const flowId = randomUUID();
  const name = 'Wissensprobe ' + flowId.slice(0, 8);
  const key = 'office.r14.' + profileId + '.';
  const url = api + '/users/me/preferences';
  const savePreference = async (k, value) =>
    expect(
      (
        await writeOfficeFixturePreference(
          page.request,
          api,
          user.id,
          key + k,
          value,
        )
      ).ok(),
    ).toBe(true);
  const step = (type) => ({
    id: randomUUID(),
    type,
    instruction: 'Termin prüfen',
    scope: ['Schlüssel'],
    agent: 'Auftragsprüfung',
    model: 'Lokal',
    action: 'Lesen',
    pdf: type === 'Agent',
    rule: 'Eindeutiger Treffer',
    yes: 'Weiter',
    no: 'Stopp',
    many: 'Rückfrage',
    days: 2,
    stop: 'Fachliche Antwort',
    after: 'Weiter',
  });
  const definition = {
    profileId,
    profileName,
    name,
    kind: 'workflow',
    start: 'manual',
    event: '',
    instructions: 'Termin prüfen',
    goals: ['O1'],
    mapping: [],
    steps: [step('Agent'), step('Zielaktion')],
    knowledgeStamp: '0'.repeat(64),
  };
  const save = async (expectedRevision) => {
    const key = operation();
    const input = { flowId, expectedRevision, definition };
    const res = await post('', input, key);
    expect(res.status()).toBe(200);
    expect(await (await post('', input, key)).json()).toEqual(await res.json());
    expect(res.ok(), String(res.status())).toBe(true);
    return (await res.json()).data;
  };
  let activeSequence = 0;
  const run = async (revision) => {
    const res = await post('/dispatch', {
      flowId,
      profileId,
      revision,
      sequence: activeSequence,
      trigger: 'manual',
      startView: 4,
      source: 'M-82',
      modelReply: 'Lokale Antwort',
      eventId: randomUUID(),
    });
    expect(res.status()).toBe(200);
    return (await res.json()).data;
  };
  const activate = async (revision, sequence) => {
    const input = {
      flowId,
      profileId,
      revision,
      sequence,
      confirm: true,
      state: 'active',
    };
    const key = operation();
    input.proofId = await proofFor(page, path, input);
    const response = await post('/state', input, key);
    expect(response.status()).toBe(200);
    expect((await response.json()).data.sequence).toBe(sequence + 1);
    activeSequence = sequence + 1;
    expect(await (await post('/state', input, key)).json()).toEqual(
      await response.json(),
    );
    expect((await post('/state', input, operation())).status()).toBe(409);
  };
  const usage = async (text) => {
    await page.goto(origin + '/main/settings?area=1&topic=0');
    await page.locator('[data-f7=pdf]:visible').first().click();
    const row = page.locator('[data-knowledge-flow="' + flowId + '"]');
    await expect(row).toContainText(name);
    await expect(row).toContainText(text);
    return row;
  };
  const denied = async (revision) => {
    const result = await post('/dispatch', {
      flowId,
      profileId,
      revision,
      sequence: activeSequence,
      trigger: 'manual',
      startView: 4,
      source: 'M-82',
      modelReply: 'Lokale Antwort',
      eventId: randomUUID(),
    });
    expect(result.status()).toBe(403);
    expect((await result.json()).data).toBeUndefined();
    const history = await page.request.get(
      path +
        '/trial?' +
        new URLSearchParams({ flowId, profileId, revision: String(revision) }),
    );
    expect(history.status()).toBe(403);
    expect((await history.json()).data).toBeUndefined();
  };
  await savePreference('knowledge', { edition: '1', blocked: 'no' });
  // The synthetic agent is configured for Kompakt. A forced local model must fail.
  const mismatch = await post('/preview', definition);
  expect((await mismatch.json()).data).toMatchObject({
    ok: false,
    reason: expect.stringContaining('Modell'),
  });
  definition.steps[0].model = 'Vom Agenten';
  const first = await save(0);
  expect(first.definition.knowledgeStamp).not.toBe(definition.knowledgeStamp);
  const persisted = (await get(path)).find((v) => v.flowId === flowId);
  expect(persisted.definition.knowledgeStamp).toBe(
    first.definition.knowledgeStamp,
  );
  expect(persisted.knowledgeReview).toBe(false);
  await activate(1, 0);
  expect((await run(1)).reason).toContain('Prüfblatt.pdf · V1');
  await usage('Prüfblatt.pdf · V1');
  await savePreference('knowledge', { edition: '2', blocked: 'no' });
  await denied(1);
  const row = await usage('Neu prüfen');
  await row.click();
  await expect(page.locator('#flow-name')).toHaveValue(name);
  await save(1);
  await activate(2, 1);
  expect((await run(2)).reason).toContain('Prüfblatt.pdf · V2');
  await savePreference('knowledge', { edition: '2', blocked: 'yes' });
  await denied(2);
  await savePreference('knowledge', { edition: '2', blocked: 'no' });
  await denied(2);
  await save(2);
  await activate(3, 2);
  expect((await run(3)).status).toBe('completed');
  await page.goto(origin + '/main/settings?area=1&topic=0');
  await page
    .locator('.bar7 [data-f7=agent]')
    .filter({ hasText: 'Auftragsprüfung' })
    .first()
    .click();
  const field = (k) => page.locator('[data-r9-control="F7.field.' + k + '"]');
  const pick = async (k, label) => {
    const el = field(k);
    await el.locator('[data-slot=collapsible-trigger]').click();
    await el.getByRole('button', { name: label, exact: true }).click();
  };
  const store = async () => {
    const wait = page.waitForResponse((response) => {
      const request = response.request();
      if (
        request.method() !== 'POST' ||
        response.url() !== api + '/systemSettings/officeAgents'
      )
        return false;
      const command = request.postDataJSON();
      return command.action === 'save' && command.profileId === profileId;
    });
    const review = page.getByRole('region', { name: 'Betroffene Abläufe' });
    const saved = page.locator('.bottom7').getByText('Entwurf gespeichert');
    await page.locator('[data-r9-control="F7.save"]:visible').click();
    await expect(review.or(saved).first()).toBeVisible();
    if (await review.isVisible()) {
      await review
        .getByRole('button', { name: 'Änderung bestätigen', exact: true })
        .click();
    }
    expect((await wait).ok()).toBe(true);
    await expect(saved).toBeVisible();
    await page.reload();
  };
  await pick('model', 'Analyse');
  await pick('skills', 'Recherche');
  await field('prompt').fill('Eingang prüfen und Fundstelle nennen.');
  await pick('rights', 'vorschlagen');
  await pick('tools', 'PDF');
  await field('pdf').uncheck();
  await store();
  await expect(field('model')).toContainText('Analyse');
  await expect(field('prompt')).toHaveValue(
    'Eingang prüfen und Fundstelle nennen.',
  );
  await expect(field('pdf')).not.toBeChecked();
  for (const [k, label, pressed] of [
    ['skills', 'Recherche', true],
    ['tools', 'PDF', false],
    ['rights', 'vorschlagen', false],
  ]) {
    await field(k).locator('[data-slot=collapsible-trigger]').click();
    await expect(
      field(k).getByRole('button', { name: label, exact: true }),
    ).toHaveAttribute('aria-pressed', String(pressed));
  }
  await denied(3);
  await field('pdf').check();
  await store();
  expect((await save(3)).definition.knowledgeStamp).toBeUndefined();
  await pick('tools', 'PDF');
  await store();
  await save(4);
  await activate(5, 3);
  expect((await run(5)).status).toBe('completed');
  await pick('rights', 'lesen');
  await store();
  await denied(5);
  expect((await save(5)).definition.knowledgeStamp).toBeUndefined();
  await pick('rights', 'lesen');
  await store();
  await save(6);
  await activate(7, 4);
  expect((await run(7)).status).toBe('completed');
  const rights = (await get(url))[key + '5.0'];
  await savePreference('5.0', { ...rights, 'Aktionen je Profil': 'Mailtext' });
  await denied(7);
  console.log(
    'Agent settings persisted, tool and read grants enforced independently',
  );
  const forged = await save(7);
  expect(forged.definition.knowledgeStamp).toBeUndefined();
  expect(
    (
      await post('/state', {
        flowId,
        profileId,
        revision: 8,
        sequence: 5,
        proofId: randomUUID(),
        confirm: true,
        state: 'active',
      })
    ).status(),
  ).toBe(409);
  console.log(
    'Sheet V1 → V2, usage → editor, revoke, regrant, fresh revision, denied profile right and forged stamp',
  );
}
