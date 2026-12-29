// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openLocalReviewedArchive } from '../../server/providers/crm/office-archive-provider.js';

const scope = {
  tenantId: 'tenant',
  profileId: 'profile',
  relationshipId: 'supplier',
  userId: 'reviewer',
};
const root = 'approved-root';
const folder = 'orders';
const bytes = Buffer.from('synthetic original');
const digest = createHash('sha256').update(bytes).digest('hex');
const keyFor = (order: string) =>
  JSON.stringify([
    scope.tenantId,
    scope.profileId,
    scope.relationshipId,
    folder,
    order,
    digest,
  ]);
const key = keyFor('order-1');
const name = 'Order.pdf';
let directory: string;
const handles: ReturnType<typeof openLocalReviewedArchive>[] = [];
beforeEach(() => {
  directory = mkdtempSync(join(realpathSync(tmpdir()), 'office-archive-'));
});
afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
  rmSync(directory, { recursive: true, force: true });
});
function open() {
  const handle = openLocalReviewedArchive(directory);
  handles.push(handle);
  return handle;
}
const expires = () => Date.now() + 60_000;

it('fails closed outside the granted target and after a second connection revokes it', async () => {
  const { provider, grantFolder } = open();
  expect(await provider.lookup(scope, root, folder, key)).toEqual({
    status: 'unknown',
  });
  grantFolder(scope, root, folder, expires());
  expect(await provider.resolveWithinRoot(scope, root, folder)).toBe(true);
  for (const [actor, targetRoot, targetFolder] of [
    [{ ...scope, tenantId: 'other' }, root, folder],
    [{ ...scope, profileId: 'other' }, root, folder],
    [{ ...scope, relationshipId: 'other' }, root, folder],
    [{ ...scope, userId: 'other' }, root, folder],
    [scope, 'foreign-root', folder],
    [scope, root, '../orders'],
  ] as const) {
    expect(
      await provider.resolveWithinRoot(actor, targetRoot, targetFolder),
    ).toBe(false);
    expect(await provider.lookup(actor, targetRoot, targetFolder, key)).toEqual(
      { status: 'unknown' },
    );
    await expect(
      provider.createIfAbsent(
        actor,
        targetRoot,
        targetFolder,
        key,
        name,
        bytes,
      ),
    ).rejects.toThrow();
  }
  expect(() => grantFolder(scope, 'foreign-root', folder, expires())).toThrow();
  expect(await provider.lookup(scope, root, folder, key)).toEqual({
    status: 'missing',
  });
  open().revokeFolder(scope, root, folder);
  await expect(
    provider.createIfAbsent(scope, root, folder, key, name, bytes),
  ).rejects.toThrow();
  expect(await provider.lookup(scope, root, folder, key)).toEqual({
    status: 'unknown',
  });
  grantFolder(scope, root, folder, expires());
  expect(await provider.lookup(scope, root, folder, key)).toEqual({
    status: 'missing',
  });
  grantFolder(scope, root, folder, Date.now() - 1);
  expect(await provider.resolveWithinRoot(scope, root, folder)).toBe(false);
  await expect(
    provider.createIfAbsent(scope, root, folder, key, name, bytes),
  ).rejects.toThrow();
});

it('serializes competing writes and binds the idempotency key to the original and canonical name', async () => {
  const { provider, grantFolder } = open();
  const second = open().provider;
  grantFolder(scope, root, folder, expires());
  await expect(
    provider.createIfAbsent(
      scope,
      root,
      folder,
      key,
      name,
      Buffer.from('replacement'),
    ),
  ).rejects.toThrow();
  await expect(
    provider.createIfAbsent(scope, root, folder, key, '../order.pdf', bytes),
  ).rejects.toThrow();
  expect(await provider.lookup(scope, root, folder, key)).toEqual({
    status: 'missing',
  });
  const put = (port: typeof provider) =>
    port.createIfAbsent(scope, root, folder, key, name, bytes);
  const [first, repeated] = await Promise.all([put(provider), put(second)]);
  expect(repeated).toEqual(first);
  expect(second.id).toBe(provider.id);
  expect(await second.lookup(scope, root, folder, key)).toEqual({
    status: 'found',
    child: first,
  });
  await expect(
    second.createIfAbsent(scope, root, folder, key, 'renamed.pdf', bytes),
  ).rejects.toThrow();
  const different = Buffer.from('another original');
  const otherKey = JSON.stringify([
    scope.tenantId,
    scope.profileId,
    scope.relationshipId,
    folder,
    'order-2',
    createHash('sha256').update(different).digest('hex'),
  ]);
  await expect(
    second.createIfAbsent(
      scope,
      root,
      folder,
      otherKey,
      'Ｏrder.PDF',
      different,
    ),
  ).rejects.toThrow();
  await expect(
    second.createIfAbsent(
      scope,
      root,
      folder,
      keyFor('order-2'),
      'another.pdf',
      bytes,
    ),
  ).rejects.toThrow();
  expect(await second.lookup(scope, root, folder, otherKey)).toEqual({
    status: 'missing',
  });
});

it('rejects a symlinked database instead of opening a foreign file', () => {
  symlinkSync(
    '/nonexistent/foreign-archive.sqlite',
    join(directory, 'archive.sqlite'),
  );
  expect(() => open()).toThrow();
});
