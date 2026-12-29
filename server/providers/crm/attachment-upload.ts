import { createHash } from 'node:crypto';
import { serverFileRepositoryManagerToken } from '@nocobase/app-plugin-file/server';
import type { Application } from '@nocobase/app-server/application';
import {
  ApiError,
  executeIdempotentMutation,
  mutationDigest,
  mutationReceiptCollection,
} from '@nocobase/app-server/router';
import type { QueryAdapter } from '@nocobase/db';
import { conditions, type Actor } from './authorization.js';
import { bindGrants } from './grant-snapshot.js';
import { CrmError, toText, type Entity } from './schema.js';
import type { CrmService } from './service.js';

type UploadTarget = { entity: Entity; recordId?: string };
type UploadAccess = (query?: QueryAdapter) => Promise<void>;
const operation = 'crmAttachments.upload';

export async function attachmentUploadAccess(
  service: CrmService,
  actor: Actor,
  { entity, recordId }: UploadTarget,
): Promise<UploadAccess> {
  const { database } = service;
  const checkGrants = await bindGrants(database.query(), actor.id);
  // A record's comment requires read access. An unattached upload needs
  // create access for the entity, as on the existing attachment route.
  const action = recordId ? 'read' : 'create';
  const decision = await conditions(actor, entity, action);
  const authorized = {
    ...actor,
    decisions: { [entity + '.' + action]: decision },
  };
  const check = async (query = database.query()) => {
    await checkGrants(query);
    if (recordId) await service.get(authorized, entity, recordId, query);
  };
  await check();
  return check;
}

function uncertainUpload() {
  return new ApiError({
    status: 'ABORTED',
    domain: 'crm',
    reason: 'ATTACHMENT_UPLOAD_OUTCOME_UNKNOWN',
    message:
      'The attachment upload outcome is unconfirmed. Keep the original operation key.',
  });
}

export async function uploadCrmAttachments(
  app: Application,
  service: CrmService,
  actor: Actor,
  target: UploadTarget,
  files: File[],
  authorize: UploadAccess,
  key?: string,
) {
  const { database } = service;
  let receiptId: string | undefined;
  let ids: string[] | null = null;
  let replayed = false;
  if (key !== undefined) {
    const fileInputs = [];
    for (const file of files) {
      fileInputs.push({
        name: file.name,
        type: file.type,
        digest: createHash('sha256')
          .update(Buffer.from(await file.arrayBuffer()))
          .digest('hex'),
      });
    }
    receiptId = mutationDigest([actor.id, operation, key]);
    const claim = await executeIdempotentMutation<string[] | null>({
      connection: database.connection(),
      principal: actor.id,
      operation,
      key,
      input: { ...target, files: fileInputs },
      authorize,
      authorizeReplay: () => authorize(),
      // Persist the dispatch fence before touching Drive. A process or disk
      // failure may leave bytes behind even if the file transaction rolls back.
      execute: async () => null,
    });
    replayed = claim.replayed;
    ids = claim.data;
    if (replayed && !ids) throw uncertainUpload();
  }
  if (!replayed) {
    let dispatchStarted = false;
    try {
      ids = await database.transaction(async (transaction) => {
        const { query } = transaction;
        if (receiptId) {
          // Enter the write transaction before rechecking grants and touching
          // Drive. A missing or expired reservation cannot dispatch a write.
          const pinned = await query
            .updateTable(mutationReceiptCollection)
            .set({ id: receiptId })
            .where('id', '=', receiptId)
            .where('expiresAt', '>', new Date())
            .execute();
          if (pinned.updatedCount !== 1) throw uncertainUpload();
        }
        await authorize(query);
        const repository = app.container
          .resolve(serverFileRepositoryManagerToken)
          .repository('crmFiles', {
            connection: 'main',
            transaction,
            disk: 'local',
            accessPath: '/crm/files',
            policy: { read: true, create: true, update: false, delete: false },
          });
        dispatchStarted = true;
        const { records } = await repository.uploadMany({ files });
        const uploaded = records.map((file) => toText(file.id));
        await query
          .insertInto('crmFileUploads')
          .values(uploaded.map((id) => ({ id, ownerId: actor.id })))
          .execute();
        await authorize(query);
        if (receiptId) {
          const updated = await query
            .updateTable(mutationReceiptCollection)
            .set({ result: JSON.stringify(uploaded) })
            .where('id', '=', receiptId)
            .execute();
          if (updated.updatedCount !== 1) throw uncertainUpload();
        }
        return uploaded;
      });
    } catch (error) {
      if (receiptId && dispatchStarted) throw uncertainUpload();
      throw error;
    }
  }
  if (!ids?.length) throw uncertainUpload();
  // Check that every result is still an attachment owned by this principal.
  // Read current metadata and keep the original multipart order.
  const records = await database
    .query()
    .selectFrom('crmFiles')
    .innerJoin('crmFileUploads', 'crmFileUploads.id', 'crmFiles.id')
    .select(['crmFiles.id', 'crmFiles.filename'])
    .where('crmFileUploads.ownerId', '=', actor.id)
    .where('crmFiles.id', 'in', ids)
    .execute();
  await authorize();
  const byId = new Map(
    records.map((row) => [toText(row.id), toText(row.filename)]),
  );
  return ids.map((id) => {
    const filename = byId.get(id);
    if (filename === undefined) throw new CrmError('notFound', 404);
    return { id, filename };
  });
}
