// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { connect, createServer } from 'node:tls';
import { expect, it } from 'vitest';
import { workstationAdmission } from '../../scripts/workstation/admission.js';
import { desktopVerifier } from '../../server/office-device.js';

it('requires a valid and currently enrolled client certificate on a real local TLS connection', async () => {
  const root = mkdtempSync(join('node_modules/.tmp', 'acq-device-'));
  try {
    const run = (...args: string[]) =>
      execFileSync('openssl', args, { cwd: root, stdio: 'ignore' });
    const file = (path: string) => readFileSync(join(root, path));
    run(
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-keyout',
      'ca.key',
      '-out',
      'ca.crt',
    );
    run(
      'req',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-subj',
      '/CN=synthetic-workstation',
      '-keyout',
      'client.key',
      '-out',
      'req',
    );
    run(
      'x509',
      '-req',
      '-in',
      'req',
      '-CA',
      'ca.crt',
      '-CAkey',
      'ca.key',
      '-CAcreateserial',
      '-days',
      '1',
      '-out',
      'client.crt',
    );
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const trusted = new Set([
      new X509Certificate(file('client.crt')).fingerprint256,
    ]);
    const origin = 'https://office.invalid';
    const admit = workstationAdmission(privateKey, origin, (id) =>
      trusted.has(id),
    );
    const verify = desktopVerifier(
      publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    );
    const ca = file('ca.crt');
    const server = createServer(
      {
        key: file('ca.key'),
        cert: ca,
        ca,
        requestCert: true,
        rejectUnauthorized: false,
      },
      (socket) => {
        const request = new Request(origin + '/api/officeSurface', {
          headers: { 'x-office-workstation': 'untrusted' },
        });
        const marked = () =>
          new Request(request, { headers: admit(socket, request) });
        const first = marked();
        const allow = verify(first);
        const replay = verify(first);
        if (allow) trusted.clear();
        const after = verify(marked());
        socket.end(JSON.stringify({ allow, replay, after }));
      },
    );
    await new Promise<void>((ok, fail) =>
      server.once('error', fail).listen(0, '127.0.0.1', ok),
    );
    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string')
        throw Error('Missing local server');
      const probe = (cert: boolean) =>
        new Promise<string>((ok, fail) => {
          const socket = connect({
            host: '127.0.0.1',
            port: addr.port,
            servername: 'localhost',
            ca,
            ...(cert
              ? { cert: file('client.crt'), key: file('client.key') }
              : {}),
          });
          let data = '';
          socket
            .setEncoding('utf8')
            .on('data', (part) => {
              data += part;
            })
            .once('end', () => ok(data))
            .once('error', fail);
        });
      expect(JSON.parse(await probe(false))).toEqual({
        allow: false,
        replay: false,
        after: false,
      });
      expect(JSON.parse(await probe(true))).toEqual({
        allow: true,
        replay: false,
        after: false,
      });
      expect(JSON.parse(await probe(true))).toEqual({
        allow: false,
        replay: false,
        after: false,
      });
    } finally {
      server.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 20000);
