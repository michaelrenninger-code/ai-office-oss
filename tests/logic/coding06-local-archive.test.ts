// @vitest-environment node
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  chmod,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { captureMailInventory } from '../../server/providers/crm/mail-archive-audit.js';
import { checksum } from '../../server/providers/crm/mail-eml.js';
import {
  openLocalMailArchive,
  type LocalMailArchiveAccess,
} from '../../server/providers/crm/mail-local-archive.js';

const target = 'synthetic-target';
const scope = {
  accountId: 'synthetic-account',
  profileId: 'synthetic-profile',
};
const filename = 'mail-' + checksum(Buffer.from(target)) + '.sqlite';
type Archive = ReturnType<typeof openLocalMailArchive>;

function item(locator: string) {
  return {
    locator,
    source: 'local' as const,
    direction: 'inbound' as const,
    raw: Buffer.from(
      [
        'From: fresh@example.test',
        'To: archive@example.test',
        'Date: 08 Jun 2026 10:00:00 +0000',
        'Message-ID: <' + locator + '@example.test>',
        'Subject: Synthetische Ablage ' + locator,
        'MIME-Version: 1.0',
        'Content-Type: multipart/mixed; boundary=example',
        '',
        '--example',
        'Content-Type: text/plain',
        '',
        'Synthetic body',
        '--example',
        'Content-Type: application/octet-stream',
        'Content-Disposition: attachment; filename=test.bin',
        '',
        '123',
        '--example--',
        '',
      ].join('\r\n'),
    ),
  };
}

type Item = ReturnType<typeof item>;

async function isolated(
  run: (
    root: string,
    open: (targetId?: string) => Archive,
    rights: ReturnType<typeof permissions>,
  ) => Promise<void>,
) {
  const root = await mkdtemp(
    join(await realpath(tmpdir()), 'office-mail-fixture-'),
  );
  const handles: Archive[] = [];
  const rights = permissions();
  try {
    await run(
      root,
      (targetId = target) => {
        const archive = openLocalMailArchive(
          root,
          targetId,
          scope,
          rights.verify,
        );
        handles.push(archive);
        return archive;
      },
      rights,
    );
  } finally {
    try {
      for (const handle of handles) handle.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
}

function permissions() {
  const grants = new Set<string>();
  const denied = new Set<LocalMailArchiveAccess['action']>();
  return {
    denied,
    approve(runId: string, proof: string, targetId = target) {
      grants.add(JSON.stringify([targetId, runId, proof]));
      return { proof, confirm: true as const };
    },
    async verify(request: LocalMailArchiveAccess) {
      expect(request.scope).toEqual(scope);
      if (denied.has(request.action)) throw Error('revoked');
      if (
        request.action === 'activate' &&
        !grants.has(
          JSON.stringify([request.targetId, request.runId, request.proof]),
        )
      )
        throw Error('missing independent confirmation');
    },
  };
}

async function inventory(items: Item[]) {
  // The source is captured separately from the adapter and its SQLite files.
  return captureMailInventory(scope, items, {
    verify: async (requested) => {
      expect(requested).toEqual(scope);
    },
  });
}

async function proof(archive: Archive, runId: string, entries: Item[]) {
  const result = await archive.audit(runId, await inventory(entries));
  expect(result.assessment.reconciled).toBe(true);
  if (!result.proof) throw Error('Missing audit proof');
  return result.proof;
}

it('V08.03 publishes an independently reconciled snapshot and rolls back to the prior readable bytes', async () => {
  await isolated(async (_root, open, rights) => {
    const a = item('one');
    const b = item('two');
    const writer = open();
    await writer.stage('initial', [a]);
    expect(await writer.active()).toBeUndefined();
    expect(await writer.readActive(checksum(a.raw))).toBeUndefined();
    const wrongSource = await writer.audit('initial', await inventory([b]));
    expect(wrongSource).toMatchObject({
      assessment: {
        reconciled: false,
        missingOrigins: 1,
        unexpectedOrigins: 1,
      },
    });
    expect(wrongSource.proof).toBeUndefined();

    const first = await proof(writer, 'initial', [a]);
    await expect(
      writer.activate('initial', { confirm: true, proof: first }),
    ).rejects.toThrow('missing independent confirmation');
    expect(await writer.active()).toBeUndefined();

    const approved = rights.approve('initial', first);
    expect(await writer.activate('initial', approved)).toEqual({
      runId: 'initial',
      previous: null,
    });
    writer.close();
    const reopened = open();
    expect(await reopened.activate('initial', approved)).toEqual({
      runId: 'initial',
      previous: null,
    });
    expect(await reopened.readActive(checksum(a.raw))).toEqual(
      new Uint8Array(a.raw),
    );

    await reopened.stage('next', [b]);
    expect(await reopened.active()).toMatchObject({ runId: 'initial' });
    expect(await reopened.readActive(checksum(b.raw))).toBeUndefined();

    const next = await proof(reopened, 'next', [b]);
    await expect(
      reopened.activate('next', rights.approve('next', first)),
    ).rejects.toThrow('mail-archive-proof');
    await reopened.activate('next', rights.approve('next', next));
    expect(await reopened.readActive(checksum(b.raw))).toEqual(
      new Uint8Array(b.raw),
    );
    expect(await reopened.readActive(checksum(a.raw))).toBeUndefined();

    rights.denied.add('rollback');
    await expect(reopened.rollback('next', { confirm: true })).rejects.toThrow(
      'revoked',
    );
    expect(await reopened.active()).toMatchObject({ runId: 'next' });
    rights.denied.delete('rollback');
    expect(await reopened.rollback('next', { confirm: true })).toEqual({
      runId: 'initial',
    });
    expect(await reopened.readActive(checksum(a.raw))).toEqual(
      new Uint8Array(a.raw),
    );
    await expect(
      reopened.activate('next', rights.approve('next', next)),
    ).rejects.toThrow('mail-archive-changed');
  });
});

it('V08.04 rechecks every byte before activation and retains the current view if rollback evidence is damaged', async () => {
  await isolated(async (root, open, rights) => {
    const a = item('prior');
    const b = item('pending');
    const writer = open();
    await writer.stage('prior', [a]);
    await writer.activate(
      'prior',
      rights.approve('prior', await proof(writer, 'prior', [a])),
    );
    await writer.stage('pending', [b]);
    const oldProof = await proof(writer, 'pending', [b]);
    const edit = new DatabaseSync(join(root, filename));
    try {
      const damage = edit.prepare(
        'UPDATE originals SET bytes = ? WHERE run_id = ? AND hash = ?',
      );
      damage.run(Buffer.from('wrong bytes'), 'pending', checksum(b.raw));
      await expect(
        writer.activate('pending', rights.approve('pending', oldProof)),
      ).rejects.toThrow('mail-archive-unreconciled');
      expect(await writer.active()).toMatchObject({ runId: 'prior' });
      await writer.stage('pending', [b]);
      await expect(
        writer.activate('pending', rights.approve('pending', oldProof)),
      ).rejects.toThrow('mail-archive-proof');
      const fresh = rights.approve(
        'pending',
        await proof(writer, 'pending', [b]),
      );
      expect(fresh.proof).not.toBe(oldProof);
      await writer.activate('pending', fresh);

      damage.run(Buffer.from('lost prior bytes'), 'prior', checksum(a.raw));
      await expect(
        writer.rollback('pending', { confirm: true }),
      ).rejects.toThrow('mail-archive-unreconciled');
      expect(await writer.readActive(checksum(b.raw))).toEqual(
        new Uint8Array(b.raw),
      );
    } finally {
      edit.close();
    }
  });
});

it('V08.04 allows one writer per target and rejects activation after a different generation was published and rolled back', async () => {
  await isolated(async (_root, open, rights) => {
    const a = item('active');
    const b = item('later');
    const first = open();
    const second = open();
    const isolatedTarget = open('different-target');
    let ready = () => {};
    let release = () => {};
    const entered = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    async function* feed() {
      yield a;
      ready();
      await resume;
    }
    const staging = first.stage('active', feed());
    try {
      await Promise.race([entered, staging]);
      await expect(second.stage('later', [b])).rejects.toThrow(
        'mail-archive-busy',
      );
      expect(await second.active()).toBeUndefined();
      await isolatedTarget.stage('later', [b]);
      await isolatedTarget.audit('later', await inventory([b]));
    } finally {
      release();
      await staging;
    }

    await second.stage('later', [b]);
    const later = rights.approve('later', await proof(second, 'later', [b]));
    await first.activate(
      'active',
      rights.approve('active', await proof(first, 'active', [a])),
    );
    expect(await first.rollback('active', { confirm: true })).toEqual({
      runId: null,
    });
    await expect(second.activate('later', later)).rejects.toThrow(
      'mail-archive-changed',
    );
    expect(await second.active()).toBeUndefined();
  });
});

it('V08.05 reopens a checkpoint after the writer exits and verifies a restored SQLite backup', async () => {
  await isolated(async (root, open, rights) => {
    // The child exits during an open staging operation without closing the writer.
    const a = item('survives');
    const b = item('after-restart');
    const archiveModule = new URL(
      '../../server/providers/crm/mail-local-archive.ts',
      import.meta.url,
    ).href;
    const source = `
      import { openLocalMailArchive } from ${JSON.stringify(archiveModule)};
      const [root, target, scope, raw] = process.argv.slice(1);
      const writer = openLocalMailArchive(root, target, JSON.parse(scope), async () => {});
      async function* input() {
        yield { source: 'local', direction: 'inbound', locator: 'survives', raw: Buffer.from(raw, 'base64') };
        process.exit(23);
      }
      await writer.stage('resumed', input());
    `;
    const child = spawn(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        source,
        root,
        target,
        JSON.stringify(scope),
        a.raw.toString('base64'),
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let errors = '';
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      errors += chunk;
    });
    try {
      const [code, signal] = await once(child, 'close');
      expect({
        code,
        signal,
        errors: errors
          .replace(
            /^.*(?:SQLite is an experimental feature|Use `node --trace-warnings).*$/gmu,
            '',
          )
          .trim(),
      }).toEqual({ code: 23, signal: null, errors: '' });
    } finally {
      if (child.exitCode === null) child.kill();
    }

    const reopened = open();
    expect(await reopened.active()).toBeUndefined();
    expect(
      (await reopened.stage('resumed', [b])).entries.map(
        ({ locator }) => locator,
      ),
    ).toEqual(['survives', 'after-restart']);
    await reopened.activate(
      'resumed',
      rights.approve('resumed', await proof(reopened, 'resumed', [a, b])),
    );

    const restoreRoot = join(root, 'restore');
    await mkdir(restoreRoot, { mode: 0o700 });
    const snapshot = new DatabaseSync(join(root, filename), { readOnly: true });
    try {
      await backup(snapshot, join(restoreRoot, filename));
    } finally {
      snapshot.close();
    }
    const restoredPath = join(restoreRoot, filename);
    await chmod(restoredPath, 0o600);
    const integrity = new DatabaseSync(restoredPath, { readOnly: true });
    try {
      expect(
        integrity.prepare('PRAGMA integrity_check').get()?.integrity_check,
      ).toBe('ok');
    } finally {
      integrity.close();
    }
    const restored = openLocalMailArchive(
      restoreRoot,
      target,
      scope,
      rights.verify,
    );
    try {
      expect(await restored.active()).toMatchObject({ runId: 'resumed' });
      for (const entry of [a, b]) {
        expect(await restored.readActive(checksum(entry.raw))).toEqual(
          new Uint8Array(entry.raw),
        );
      }
    } finally {
      restored.close();
    }
  });
});

it('V08.03 requires a private target and refuses changed binding or symbolic links', async () => {
  await isolated(async (root, open, rights) => {
    open().close();
    expect((await stat(join(root, filename))).mode & 0o777).toBe(0o600);
    expect(() =>
      openLocalMailArchive(
        root,
        target,
        { ...scope, accountId: 'foreign' },
        rights.verify,
      ),
    ).toThrow('mail-scope');
    const shared = join(root, 'shared');
    await mkdir(shared, { mode: 0o755 });
    expect(() =>
      openLocalMailArchive(shared, target, scope, rights.verify),
    ).toThrow('mail-archive-private-directory');

    const linked = join(root, 'link');
    await symlink(root, linked);
    expect(() =>
      openLocalMailArchive(linked, target, scope, rights.verify),
    ).toThrow('mail-archive-directory');

    const aliasRoot = join(root, 'alias');
    await mkdir(aliasRoot, { mode: 0o700 });
    const unrelated = join(root, 'unrelated');
    await writeFile(unrelated, 'private fixture', { mode: 0o600 });
    await symlink(unrelated, join(aliasRoot, filename));
    expect(() =>
      openLocalMailArchive(aliasRoot, target, scope, rights.verify),
    ).toThrow('mail-archive-private-file');
  });
});
