import type { Application } from '@nocobase/app-server/application';
import { ServiceProvider } from '@nocobase/service-provider';
import { isAbsolute } from 'node:path';
import { openLocalReviewedArchive } from './office-archive-provider.js';
import type { ReviewedArchiveProvider } from './office-beleg-adapter.js';
import { safePart } from './office-file-rule.js';
import { officeArchiveToken } from './office-modul-chat.js';

export default class OfficeArchiveRegistration extends ServiceProvider<
  Pick<Application, 'container'>
> {
  readonly name = 'crm/office-archive';
  private config?: { directory: string; rootId: string };
  private archive?: ReturnType<typeof openLocalReviewedArchive>;

  override register(): void {
    // Match the request service's local deployment gate before opening storage.
    if (
      process.env.OFFICE_LOCAL_PROBES !== '1' ||
      process.env.APP_SERVER_HOST !== '127.0.0.1' ||
      process.env.APP_SERVER_PORT !== '14914'
    )
      return;

    const directory = process.env.OFFICE_LOCAL_ARCHIVE_DIRECTORY;
    const rootId = process.env.OFFICE_LOCAL_ARCHIVE_ROOT_ID;
    if (directory === undefined && rootId === undefined) return;
    if (!directory || !rootId)
      throw new Error('Incomplete local archive configuration');
    if (!isAbsolute(directory) || !safePart(rootId))
      throw new Error('Invalid local archive configuration');
    this.config = { directory, rootId };
    this.app.container.singleton(
      officeArchiveToken,
      (): ReviewedArchiveProvider => {
        const archive = this.archive;
        if (!archive) throw new Error('Local archive is unavailable');
        const { provider } = archive;
        const available = (requestedRoot: string) =>
          this.archive === archive && rootId === requestedRoot;
        return {
          id: provider.id,
          async resolveWithinRoot(scope, requestedRoot, folder) {
            return (
              available(requestedRoot) &&
              provider.resolveWithinRoot(scope, rootId, folder)
            );
          },
          async lookup(scope, requestedRoot, folder, key) {
            if (!available(requestedRoot)) return { status: 'unknown' };
            return provider.lookup(scope, rootId, folder, key);
          },
          async createIfAbsent(scope, requestedRoot, folder, key, name, bytes) {
            if (!available(requestedRoot))
              throw new Error('Archive target is unavailable');
            return provider.createIfAbsent(
              scope,
              rootId,
              folder,
              key,
              name,
              bytes,
            );
          },
        };
      },
    );
  }

  override async start(): Promise<void> {
    if (this.config)
      this.archive = openLocalReviewedArchive(this.config.directory);
  }

  override async shutdown(): Promise<void> {
    const archive = this.archive;
    this.archive = undefined;
    archive?.close();
  }
}
