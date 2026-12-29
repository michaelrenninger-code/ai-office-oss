import { submitPrivateChange } from '../providers/crm/next-submission.js';
import {companyIcon} from '../providers/crm/company-icon.js';
import { directory } from '../providers/crm/next-directory.js';
import { historyGroups } from '../providers/crm/next-archive.js';
import {
  editInput,
  editNext,
  workingCopy,
  workingRows,
} from '../providers/crm/next-work.js';
import {
  apiValidator,
  describeRoute,
  dataResponse,
  apiErrorResponses,
} from '@nocobase/app-server/router';
import type { Hono } from 'hono';
import { z } from 'zod';
import { bodyLimit } from 'hono/body-limit';
import type { CrmService } from '../providers/crm/service.js';
import { nextAccess, reconcile } from '../providers/crm/next.js';
import { agentReadOptOut, type CrmEnv } from './context.js';
export function registerNext(router: Hono<CrmEnv>, service: CrmService) {
  router.get(
    '/workspace/next/directory',
    describeRoute({
      tags: ['Workspace'],
      summary: 'Read DEMOMETAL display fields by CRM ID',
      operationId: 'nextDirectory',
      ...agentReadOptOut('Private operator directory'),
      responses: {
        '200': dataResponse(z.unknown(), 'Display fields'),
        ...apiErrorResponses,
      },
    }),
    async (c) => {
      const data = await directory(service, c.get('actor'));
      c.header('Cache-Control', 'private, no-store');
      return c.json({ data });
    },
  );
  router.get('/workspace/next/companyIcon',describeRoute({
    tags:['Workspace'],summary:'Read a cached public icon for a visible company',operationId:'nextCompanyIcon',
    ...agentReadOptOut('Private operator directory'),
    responses:{'200':dataResponse(z.string(),'Raster icon or empty string'),...apiErrorResponses}
  }),apiValidator('query',z.strictObject({id:z.string().min(1).max(128)})),async c=>{
    const actor=c.get('actor');
    await nextAccess(service,actor);
    const company=await service.get(actor,'companies',c.req.valid('query').id);
    c.header('Cache-Control','private, no-store');
    return c.json({data:await companyIcon(company.website)});
  });
  const query = z.strictObject({
    field: z.enum([
      'archiveKey',
      'companyId',
      'contactId',
      'nativeId',
      'sheet',
      'taskKey',
      'caseKey',
      'trackingKey',
      'mailKey',
      'eventKey',
      'sourceKey',
    ]),
    value: z.string().min(1).max(128),
    profile: z.literal('1').optional(),
    offset: z.coerce.number().int().min(0).default(0),
  });
  router.get(
    '/workspace/next',
    describeRoute({
      tags: ['Workspace'],
      summary: 'Read private DEMOMETAL source evidence',
      operationId: 'nextEvidence',
      ...agentReadOptOut('Private operator archive'),
      responses: {
        '200': dataResponse(z.unknown(), 'Source evidence'),
        ...apiErrorResponses,
      },
    }),
    apiValidator('query', query),
    async (c) => {
      const mid = await nextAccess(service, c.get('actor'));
      const { field, value, offset, profile } = c.req.valid('query');
      const groups =
        field === 'archiveKey' ||
        field === 'sourceKey' ||
        (field === 'sheet' &&
          ['ALTQUELLEN', 'KORRESPONDENZ', 'NEXT Verlauf'].includes(value))
          ? await historyGroups(service.database.query(), mid)
          : [];
      const group = groups.find((g) => g.key === value);
      if (field === 'archiveKey' || (field === 'sourceKey' && group)) {
        const records = group?.rows ?? [];
        c.header('Cache-Control', 'private, no-store');
        return c.json({
          data: {
            archive: groups.map(({ key, name, rows }) => ({
              key,
              name,
              count: rows.length,
            })),
            more: records.length > offset + 25,
            rows: await workingRows(
              service.database.query(),
              mid,
              records.slice(offset, offset + 25),
            ),
          },
        });
      }
      let request = service.database
        .query()
        .selectFrom('officeNextEvidence')
        .selectAll()
        .where('mandateId', '=', mid)
        .where((eb) =>
          field === 'companyId' || field === 'contactId'
            ? eb.or([
                eb(field, '=', value),
                eb(
                  field === 'companyId' ? 'otherCompanyId' : 'otherContactId',
                  '=',
                  value,
                ),
              ])
            : eb(field, '=', value),
        );
      if (profile) request = request.where('sheet', '=', 'KONTAKTE');
      const rows = await request
        .orderBy('sheet')
        .orderBy('sourceKey')
        .limit(26)
        .offset(offset)
        .execute();
      c.header('Cache-Control', 'private, no-store');
      return c.json({
        data: {
          more: rows.length > 25,
          rows: await workingRows(
            service.database.query(),
            mid,
            rows.slice(0, 25).map((r) => {
              const g = groups.find((g) => g.rows.some((x) => x.id === r.id));
              return g ? { ...r, archiveKey: g.key, archiveName: g.name } : r;
            }),
          ),
        },
      });
    },
  );
  router.get(
    '/workspace/next/history',
    describeRoute({
      tags: ['Workspace'],
      summary: 'Read DEMOMETAL revision history',
      operationId: 'nextHistory',
      ...agentReadOptOut('Private operator history'),
      responses: {
        '200': dataResponse(z.unknown(), 'Working versions'),
        ...apiErrorResponses,
      },
    }),
    apiValidator('query', z.strictObject({ id: editInput.shape.id })),
    async (c) => {
      const mid = await nextAccess(service, c.get('actor'));
      const rows = await service.database
        .query()
        .selectFrom('officeNextRevisions')
        .selectAll()
        .where('mandateId', '=', mid)
        .where('evidenceId', '=', c.req.valid('query').id)
        .orderBy('revision', 'desc')
        .execute();
      c.header('Cache-Control', 'private, no-store');
      return c.json({ data: rows.map(workingCopy) });
    },
  );
  router.post(
    '/workspace/next/edit',
    describeRoute({
      tags: ['Workspace'],
      summary: 'Save a private working version without external actions',
      operationId: 'nextEdit',
      responses: {
        '200': dataResponse(z.unknown(), 'Saved version'),
        ...apiErrorResponses,
      },
    }),
    bodyLimit({ maxSize: 1024 * 1024 }),
    apiValidator('json', editInput),
    async (c) => {
      const actor = c.get('actor');
      const input = c.req.valid('json');
      const receipt = await submitPrivateChange(
        service, actor, 'next.edit', input, c.req.header('Idempotency-Key'),
        () => c.header('Idempotency-Replayed','true'),
        async (q, mid) => {
          // The receipt contains no private note or field values.
          const saved = await editNext(q, mid, actor.id, input);
          return {mid, revision:saved.revision};
        },
      );
      // Preserve the original wire response even if a newer revision
      // already exists when the client recovers an interrupted request.
      const saved = receipt.revision ? await service.database.query()
        .selectFrom('officeNextRevisions')
        .selectAll()
        .where('mandateId','=',receipt.mid)
        .where('evidenceId','=',input.id)
        .where('revision','=',receipt.revision)
        .executeTakeFirstOrThrow() : undefined;
      c.header('Cache-Control','private, no-store');
      const data = workingCopy(saved);
      return c.json({ data });
    },
  );
  router.post(
    '/workspace/next/import',
    describeRoute({
      tags: ['Workspace'],
      summary: 'Validate or import a pinned private V15 domain',
      operationId: 'nextImport',
      responses: {
        '200': dataResponse(z.unknown(), 'Domain receipt'),
        ...apiErrorResponses,
      },
    }),
    bodyLimit({ maxSize: 6 * 1024 * 1024 }),
    apiValidator(
      'json',
      z.strictObject({
        domain: z.string().max(20),
        raw: z.string().max(4000000),
        confirmation: z.string().length(64).optional(),
      }),
    ),
    async (c) => {
      const a = c.get('actor');
      const input = c.req.valid('json');
      const { domain, raw, confirmation } = input;
      if (confirmation === undefined) {
        const mid = await nextAccess(service, a);
        const data = await service.database.transaction((conn) =>
          reconcile(conn.query, mid, a.id, domain, raw),
        );
        return c.json({data});
      }
      const data = await submitPrivateChange(
        service, a, 'next.import', input, c.req.header('Idempotency-Key'),
        () => c.header('Idempotency-Replayed','true'),
        (q, mid) => reconcile(q, mid, a.id, domain, raw, confirmation),
      );
      return c.json({ data });
    },
  );
}
