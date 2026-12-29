import assert from 'node:assert/strict';
import { test, type Route } from '@playwright/test';
import {
  blockOfficePreferenceWrites,
  interceptOfficePreferenceWrites,
  writeOfficeFixturePreference,
} from './helpers/office-preferences.mjs';

const origin = 'http://127.0.0.1:14914';
const api = origin + '/main/api';
const preferences = api + '/users/me/preferences';
const write = api + '/officePreferences/write';
const key = 'office.r14.personal.preview';

test.use({ serviceWorkers: 'block' });

test('W1.R routes only Office preference writes in the isolated browser', async ({
  page,
}) => {
  const forwarded: Array<[string, string]> = [];
  await page.route('**/*', (route) => {
    const request = route.request();
    forwarded.push([request.method(), request.url()]);
    return route.fulfill({ contentType: 'text/html', body: '' });
  });
  await page.goto(origin);
  forwarded.length = 0;
  const send = (url: string, method: string, data?: object) =>
    page.evaluate(
      async ({ url, method, data }) => {
        try {
          const response = await fetch(url, {
            method,
            body: JSON.stringify(data),
          });
          return { status: response.status, text: await response.text() };
        } catch {
          return { aborted: true };
        }
      },
      { url, method, data },
    );

  const attempts: string[] = [];
  const stopBlocking = await blockOfficePreferenceWrites(page, api, attempts);
  assert.deepEqual(await send(preferences + '/' + key, 'PUT', {}), {
    aborted: true,
  });
  assert.deepEqual(await send(write, 'POST', { key }), { aborted: true });
  assert.deepEqual(attempts, [preferences + '/' + key, write]);
  assert.equal((await send(preferences + '?refresh=1', 'GET')).status, 200);
  assert.equal(
    (await send(preferences + '/native.theme', 'PUT', {})).status,
    200,
  );
  assert.equal(
    (await send(api + '/systemSettings/officeAgents', 'POST', {})).status,
    200,
  );
  assert.deepEqual(forwarded, [
    ['GET', preferences + '?refresh=1'],
    ['PUT', preferences + '/native.theme'],
    ['POST', api + '/systemSettings/officeAgents'],
  ]);
  await stopBlocking();

  const stopMock = await interceptOfficePreferenceWrites(
    page,
    api,
    (route: Route, input?: { key: string }) =>
      input?.key === key
        ? route.fulfill({ json: { data: { key, saved: true } } })
        : route.abort(),
  );
  const response = await send(write, 'POST', { key });
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(response.text ?? ''), {
    data: { key, saved: true },
  });
  assert.deepEqual(await send(write, 'POST', { key: 'other' }), {
    aborted: true,
  });
  await stopMock();
  assert.equal((await send(write, 'POST', { key })).status, 200);
});

test('W1.R direct fixture writes carry the read base, owner and operation key', async () => {
  const calls: string[] = [];
  const writes: Array<{ headers: Record<string, string>; data: unknown }> = [];
  const expected = { allowVoice: '1' };
  const request = {
    async get(url: string) {
      calls.push(url);
      return {
        ok: () => true,
        json: async () => ({ data: { [key]: expected } }),
      };
    },
    async post(
      url: string,
      options: { headers: Record<string, string>; data: unknown },
    ) {
      calls.push(url);
      writes.push(options);
      return { ok: () => true };
    },
  };
  const value = { allowVoice: '0' };
  assert.equal(
    (
      await writeOfficeFixturePreference(
        request,
        api,
        'owner-fixture',
        key,
        value,
      )
    ).ok(),
    true,
  );
  assert.deepEqual(calls, [preferences, write]);
  assert.deepEqual(writes[0].data, {
    key,
    expected,
    expectedUserId: 'owner-fixture',
    value,
  });
  assert.equal(writes[0].headers.Origin, origin);
  assert.match(writes[0].headers['Idempotency-Key'], /^\d+\.[0-9a-f-]{36}$/);
  await assert.rejects(
    writeOfficeFixturePreference(
      request,
      'https://other.invalid/main/api',
      'owner-fixture',
      key,
      value,
    ),
    /Local Office fixture/,
  );
  assert.equal(calls.length, 2);
});
