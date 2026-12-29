// @vitest-environment node
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { Hono } from 'hono';
import { it, expect } from 'vitest';
import { browserAdmission } from '../../server/browser-admission.js';

it('requires explicit desktop enrolment, a fresh proof and current approval', async () => {
  const origin = 'https://office.test';
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = pair.publicKey.export({ format: 'der', type: 'spki' });
  const fingerprint = createHash('sha256').update(pub).digest('hex');
  let pin = '',
    time = 100;
  const admission = browserAdmission(
    origin,
    () => pin,
    () => time,
  );
  const app = new Hono()
    .get('/', (c) => {
      admission.challenge(c);
      return c.json(admission.verified(c.req.raw));
    })
    .post('/', (c) => c.json(admission.confirm(c)));
  const issue = async () =>
    (
      await app.request('/', { headers: { 'X-Office-Device-Id': fingerprint } })
    ).headers.get('X-Office-Challenge');
  expect(await issue()).toBeNull();
  pin = fingerprint;
  const check = (id: string, site = origin) =>
    app.request('/', {
      method: 'POST',
      headers: {
        origin: site,
        'X-Office-Device-Key': pub.toString('base64url'),
        'X-Office-Challenge': id,
        'X-Office-Proof': sign(
          'sha256',
          Buffer.from(JSON.stringify(['office-browser-v1', origin, id])),
          { key: pair.privateKey, dsaEncoding: 'ieee-p1363' },
        ).toString('base64url'),
      },
    });
  const expired = await issue();
  time += 30001;
  expect(await (await check(expired!)).json()).toBe(false);
  const id = await issue();
  expect(await (await check(id!, 'https://different.test')).json()).toBe(false);
  const approved = await check(id!);
  expect(await approved.json()).toBe(true);
  expect(await (await check(id!)).json()).toBe(false);
  const cookie = approved.headers.get('set-cookie')!.split(';')[0];
  const current = async () =>
    (await app.request('/', { headers: { cookie } })).json();
  expect(await current()).toBe(true);
  time += 120001;
  expect(await current()).toBe(false);
  const renewed = await check((await issue())!);
  pin = '';
  expect(
    await (
      await app.request('/', {
        headers: { cookie: renewed.headers.get('set-cookie')!.split(';')[0] },
      })
    ).json(),
  ).toBe(false);
});
