import { expect } from '@playwright/test';
import {
  chooseTransferOption,
  chooseTransferValue,
} from './transfer-select.ts';
import { randomUUID } from 'node:crypto';

// Local integration harness. The UI creates a task and draft. The test verifies both and exercises contacts and mail flags. No sender is called.
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Requires the isolated local fixture');
  const base = origin + '/main/api';
  const request = async (path, data) => {
    const r = await page.request.fetch(base + path, {
      method: data ? 'POST' : 'GET',
      headers: { Origin: origin },
      data,
    });
    if (!r.ok())
      throw Error(
        path.split('?')[0] +
          ' ' +
          r.status() +
          ' ' +
          JSON.stringify((await r.json()).error?.code),
      );
    return r.json();
  };
  expect((await request('/auth/get-session')).user.email).toBe(
    'admin@r14.invalid',
  );
  const ownerId = (await request('/auth/get-session')).user.id;
  const accounts = (await request('/mail/accounts')).data;
  const account = accounts.find(
    (a) =>
      a.address.endsWith('@demo.example') &&
      JSON.stringify(a.provider).includes('crm-demo'),
  );
  expect(account).toBeDefined();
  const messages = (await request('/mail/messages?accountId=' + account.id))
    .data;
  const message = messages.find(
    (m) => !m.draft && m.from?.address?.endsWith('.example') && m.subject,
  );
  expect(message).toBeDefined();
  const records = {};
  for (const name of [
    'companies',
    'leads',
    'opportunities',
    'contacts',
    'tasks',
    'approvals',
  ]) {
    records[name] = (await request('/' + name)).data;
    expect(records[name].length).toBeGreaterThan(0);
  }
  const marker = 'R14-Probe ' + randomUUID().slice(0, 8);
  const companyId = records.companies[0].id;
  const cases = [
    [
      'automation',
      'Automatisierung: Bei neuer E-Mail eine Aufgabe mit Termin im Kalender anlegen.',
      'Kalenderaufgabe',
      '',
    ],
    [
      'workflow',
      'Workflow mit Agent Auftragsprüfung: Bei neuer E-Mail die PDF prüfen und eine Antwort als Entwurf vorbereiten.',
      'E-Mail-Entwurf',
      'Bitte senden Sie den fehlenden PDF-Beleg zur Prüfung.',
    ],
    [
      'chat',
      'Fachchat: Welche Kontakte und offenen Aufgaben gibt es zum Kunden?',
      'Fachchat',
      'Geladener Ausschnitt · Kontakte ' +
        records.contacts.filter((r) => r.companyId === companyId).length +
        ' · offene Aufgaben ' +
        records.tasks.filter(
          (r) => r.companyId === companyId && r.status === 'open',
        ).length +
        '.',
    ],
  ];
  page.setDefaultTimeout(10000);
  for (const [kind, text, channel, reply] of cases) {
    await page.goto(origin + '/main/settings');
    await expect(
      page.locator('[aria-label="Fachprofil wechseln"]'),
    ).toContainText('Firma Nord');
    await page.locator('[data-r9-control="Dev12.open"]').click();
    await page.getByLabel('Dein Wunsch').fill(text);
    await page.getByText('Ablauf entwerfen', { exact: true }).click();
    await page.getByText('Im Editor öffnen', { exact: true }).click();
    if (kind !== 'chat')
      await expect(page.locator('#flow-trigger')).toHaveValue(
        'E-Mail eingegangen',
      );
    if (kind === 'workflow')
      await expect(
        page.getByRole('combobox', { name: 'Fachagent', exact: true }),
      ).toContainText('Auftragsprüfung');
    await page.locator('#flow-name').fill(marker + ' · ' + channel);
    await page.screenshot({ path: 'storage/editor-' + kind + '.png' });
    const saved = page.waitForResponse(
      (r) =>
        r.url().endsWith('/systemSettings/officeFlows') &&
        r.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Entwurf speichern' }).click();
    const savedResponse = await saved;
    expect(savedResponse.status()).toBe(200);
    const version = (await savedResponse.json()).data;
    expect(version.definition.kind).toBe(kind);
    const trial = page.locator('[data-trial="' + version.flowId + '"]').first();
    await trial.locator(':scope > [data-slot=collapsible-trigger]').click();
    const dueAt = new Date(Date.now() + 7 * 86400000).toISOString();
    if (kind === 'chat') await trial.locator('textarea').first().fill(text);
    else {
      await trial.getByText('Musterpostfach öffnen').click();
      await chooseTransferValue(
        trial.getByRole('combobox', { name: 'Beispielnachricht' }),
        message.id,
      );
    }
    if (reply) await trial.locator('textarea').last().fill(reply);
    const trigger = trial.getByRole('combobox', {
      name: 'Auslöser',
      exact: true,
    });
    await chooseTransferOption(trigger, 'Anderes Ereignis');
    await trial.getByText('Test auslösen').click();
    await expect(trial.locator('[data-result="ignored"]')).toBeVisible();
    await chooseTransferOption(
      trigger,
      kind === 'chat' ? 'Dialog' : 'E-Mail eingegangen',
    );
    if (kind !== 'chat') {
      if (kind === 'automation')
        await trial
          .getByLabel('Termin im Aufgabenkalender')
          .fill(dueAt.slice(0, 16));
      await trial.getByRole('checkbox').check();
    }
    const done = page.waitForResponse((r) =>
      r.url().endsWith('/officeFlows/trial'),
    );
    await trial.getByText('Test auslösen').click();
    const response = await done;
    expect(response.status()).toBe(200);
    const report = (await response.json()).data;
    await expect(trial.locator('[data-result="completed"]')).toContainText(
      channel,
    );
    const output = report.outputs.find((o) => o.channel === channel);
    expect(output.text).toBe(reply || message.subject);
    const replay = await page.request.post(
      base + '/systemSettings/officeFlows/trial',
      { headers: { Origin: origin }, data: response.request().postDataJSON() },
    );
    expect(replay.status()).toBe(409);
    const receipt = trial.locator('[data-receipt]');
    if (kind !== 'chat') await expect(receipt).toBeVisible();
    if (kind !== 'chat')
      expect(response.request().postDataJSON().eventId).toBe(message.id);
    await trial.getByText('Testprotokoll öffnen').click();
    await expect(trial.locator('[data-history="2"]')).toContainText(
      'Auslöser passt nicht',
    );
    const badQuery = new URLSearchParams({
      profileId: randomUUID(),
      revision: String(version.revision),
      flowId: version.flowId,
    });
    const denied = await page.request.get(
      base + '/systemSettings/officeFlows/trial?' + badQuery.toString(),
    );
    expect(denied.status()).toBe(409);
    await trial.scrollIntoViewIfNeeded();
    await page.screenshot({ path: 'storage/trial-' + kind + '.png' });
    console.log(
      kind,
      'created · wrong trigger ignored · event accepted · replay rejected',
      channel,
    );
    if (kind === 'automation') {
      const created = { id: await receipt.getAttribute('data-receipt') };
      expect(
        (await request('/tasks/' + created.id)).data.record.description,
      ).toBe(output.text);
      const range = new URLSearchParams({
        dueFrom: new Date(Date.parse(dueAt) - 86400000).toISOString(),
        dueTo: new Date(Date.parse(dueAt) + 86400000).toISOString(),
        pageSize: '100',
      });
      expect(
        (await request('/tasks?' + range)).data.some(
          (r) => r.id === created.id,
        ),
      ).toBe(true);
      console.log('UI · native task and calendar range verified');
    }
    if (kind === 'workflow') {
      const url =
        '/mail/accounts/' +
        account.id +
        '/messages/' +
        (await receipt.getAttribute('data-receipt'));
      const found = (await request(url)).data;
      expect(found.subject).toBe(version.definition.name);
      expect(found.draft).toBe(true);
      expect(found.text).toBe(output.text);
      expect(found.to).toHaveLength(0);
      console.log('UI · demo mail draft persisted without recipients');
      const todo = async (value) => {
        const result = await page.request.patch(base + url, {
          headers: { Origin: origin },
          data: { todo: value },
        });
        expect(result.ok()).toBe(true);
        expect((await request(url)).data.todo).toBe(value);
      };
      try {
        await todo(true);
      } finally {
        await todo(false);
      }
      console.log('adapter · mail to-do set, reloaded and reset');
    }
    if (kind === 'chat') {
      const contact = (
        await request('/contacts', {
          name: marker,
          companyId,
          ownerId,
          gender: 'unknown',
          email: randomUUID() + '@demo.example',
        })
      ).data;
      expect(
        (await request('/contacts/' + contact.id)).data.record.companyId,
      ).toBe(companyId);
      console.log(
        'adapter · synthetic contact attached to company and reloaded',
      );
    }
  }
}
