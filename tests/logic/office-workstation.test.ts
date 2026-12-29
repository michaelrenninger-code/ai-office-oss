// @vitest-environment node
import { expect, it } from 'vitest';
import { desktopVerifier } from '../../server/office-device.js';
import { testGateway } from '../helpers/office-desktop-server.js';

const path =
  'https://office.example.invalid/api/systemSettings/officeFlows?revision=7';
const call = () =>
  new Request(path, { method: 'POST', headers: { cookie: 'synthetic=A' } });
it('requires a current admission from the configured workstation gateway and consumes it once', () => {
  const gateway = testGateway(),
    other = testGateway();
  const verify = desktopVerifier(gateway.publicKey);
  const issued = gateway.authorize(call());
  for (const wrong of [undefined, '', 'not a key', other.publicKey])
    expect(desktopVerifier(wrong)(issued)).toBe(false);
  expect(verify(call())).toBe(false);
  expect(verify(other.authorize(call()))).toBe(false);
  for (const offset of [16000, -16000]) {
    const now = Date.now();
    expect(verify(gateway.authorize(call(), '', now + offset), now)).toBe(
      false,
    );
  }
  expect(verify(issued)).toBe(true);
  expect(verify(issued)).toBe(false);
});
it('binds method, host, full target and session independently of browser branding or width', () => {
  const gateway = testGateway(),
    verify = desktopVerifier(gateway.publicKey);
  for (const [url, method, cookie] of [
    [path, 'GET', 'synthetic=A'],
    [path.replace('revision=7', 'revision=8'), 'POST', 'synthetic=A'],
    [path.replace('officeFlows', 'officeAgents'), 'POST', 'synthetic=A'],
    [path.replace('office.example', 'next.example'), 'POST', 'synthetic=A'],
    [path, 'POST', 'synthetic=B'],
  ]) {
    const issued = gateway.authorize(call());
    const headers = new Headers(issued.headers);
    headers.set('cookie', cookie);
    expect(verify(new Request(url, { method, headers }))).toBe(false);
    expect(verify(issued)).toBe(true);
  }
  const headers = {
    'User-Agent': 'Desktop',
    'Sec-CH-UA-Mobile': '?0',
    'Viewport-Width': '2560',
    'X-Office-Workstation': 'desktop',
  };
  expect(verify(new Request(path, { headers }))).toBe(false);
});
