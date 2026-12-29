// @vitest-environment node
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ServiceContainer,
  ServiceProviderRegistry,
} from '@nocobase/service-provider';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import OfficeArchiveRegistration from '../../server/providers/crm/office-archive-registration.js';
import { openLocalReviewedArchive } from '../../server/providers/crm/office-archive-provider.js';
import { officeArchiveToken } from '../../server/providers/crm/office-modul-chat.js';

const scope = {
  tenantId: 'tenant',
  profileId: 'profile',
  relationshipId: 'supplier',
  userId: 'reviewer',
};
const root = 'reviewed-root';
const otherRoot = 'other-root';
const folder = 'orders';
const otherFolder = 'other-orders';
const name = 'Order.pdf';
const bytes = Buffer.from('synthetic original');
const digest = createHash('sha256').update(bytes).digest('hex');
const keyFor = (folderId: string) =>
  JSON.stringify([
    scope.tenantId,
    scope.profileId,
    scope.relationshipId,
    folderId,
    'order-1',
    digest,
  ]);

let directory: string;
const registries: ServiceProviderRegistry[] = [];
beforeEach(() => {
  directory = mkdtempSync(
    join(realpathSync(tmpdir()), 'office-archive-registration-'),
  );
  vi.stubEnv('OFFICE_LOCAL_PROBES', '1');
  vi.stubEnv('APP_SERVER_HOST', '127.0.0.1');
  vi.stubEnv('APP_SERVER_PORT', '14914');
  vi.stubEnv('OFFICE_LOCAL_ARCHIVE_DIRECTORY', undefined);
  vi.stubEnv('OFFICE_LOCAL_ARCHIVE_ROOT_ID', undefined);
});
afterEach(async () => {
  try {
    for (const registry of registries.splice(0)) await registry.shutdown();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(directory, { recursive: true, force: true });
  }
});
function assemble() {
  const container = new ServiceContainer();
  const registry = new ServiceProviderRegistry();
  registry.add(new OfficeArchiveRegistration({ container }));
  registries.push(registry);
  registry.registerAll();
  return { container, registry };
}
async function start(registry: ServiceProviderRegistry) {
  await registry.bootAll();
  await registry.startAll();
  await registry.readyAll();
}
function configureArchive() {
  vi.stubEnv('OFFICE_LOCAL_ARCHIVE_DIRECTORY', directory);
  vi.stubEnv('OFFICE_LOCAL_ARCHIVE_ROOT_ID', root);
}

it('leaves the archive unregistered and untouched without explicit local authorization', async () => {
  const { container, registry } = assemble();
  await start(registry);
  expect(container.has(officeArchiveToken)).toBe(false);

  configureArchive();
  vi.stubEnv('OFFICE_LOCAL_PROBES', undefined);
  const outsideProbe = assemble();
  await start(outsideProbe.registry);
  expect(outsideProbe.container.has(officeArchiveToken)).toBe(false);
  expect(existsSync(join(directory, 'archive.sqlite'))).toBe(false);
});

it('rejects an incomplete configuration or a redirected directory', async () => {
  vi.stubEnv('OFFICE_LOCAL_ARCHIVE_ROOT_ID', root);
  expect(() => assemble()).toThrow('Incomplete local archive configuration');
  const alias = join(directory, 'alias');
  symlinkSync(directory, alias, 'dir');
  vi.stubEnv('OFFICE_LOCAL_ARCHIVE_DIRECTORY', alias);
  const { registry } = assemble();
  await expect(start(registry)).rejects.toThrow(
    'Archive directory must be an absolute local path',
  );
  expect(existsSync(join(directory, 'archive.sqlite'))).toBe(false);
});

it('binds the configured root, honors revocation and preserves one receipt on restart', async () => {
  configureArchive();
  const { container, registry } = assemble();
  await start(registry);
  const archive = container.resolve(officeArchiveToken);
  const key = keyFor(folder);
  expect(await archive.lookup(scope, root, folder, key)).toEqual({
    status: 'unknown',
  });
  const control = openLocalReviewedArchive(directory);
  try {
    const expiresAt = Date.now() + 60_000;
    control.grantFolder(scope, root, folder, expiresAt);
    control.grantFolder(scope, otherRoot, otherFolder, expiresAt);
    expect(await archive.resolveWithinRoot(scope, otherRoot, otherFolder)).toBe(
      false,
    );
    expect(
      await archive.lookup(scope, otherRoot, otherFolder, keyFor(otherFolder)),
    ).toEqual({ status: 'unknown' });
    await expect(
      archive.createIfAbsent(
        scope,
        otherRoot,
        otherFolder,
        keyFor(otherFolder),
        name,
        bytes,
      ),
    ).rejects.toThrow('Archive target is unavailable');
    expect(
      await control.provider.lookup(
        scope,
        otherRoot,
        otherFolder,
        keyFor(otherFolder),
      ),
    ).toEqual({ status: 'missing' });

    const receipt = await archive.createIfAbsent(
      scope,
      root,
      folder,
      key,
      name,
      bytes,
    );
    control.revokeFolder(scope, root, folder);
    expect(await archive.lookup(scope, root, folder, key)).toEqual({
      status: 'unknown',
    });
    await expect(
      archive.createIfAbsent(scope, root, folder, key, name, bytes),
    ).rejects.toThrow('Archive target is unavailable');

    const close = vi.spyOn(DatabaseSync.prototype, 'close');
    await registry.shutdown();
    expect(close).toHaveBeenCalledTimes(1);
    const restarted = assemble();
    await start(restarted.registry);
    const reopened = restarted.container.resolve(officeArchiveToken);
    expect(reopened.id).toBe(archive.id);
    expect(await reopened.lookup(scope, root, folder, key)).toEqual({
      status: 'unknown',
    });
    control.grantFolder(scope, root, folder, expiresAt);
    expect(await archive.resolveWithinRoot(scope, root, folder)).toBe(false);
    expect(await archive.lookup(scope, root, folder, key)).toEqual({
      status: 'unknown',
    });
    expect(await reopened.lookup(scope, root, folder, key)).toEqual({
      status: 'found',
      child: receipt,
    });
    expect(
      await reopened.createIfAbsent(scope, root, folder, key, name, bytes),
    ).toEqual(receipt);
  } finally {
    control.close();
  }
});
