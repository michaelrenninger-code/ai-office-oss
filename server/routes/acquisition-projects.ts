import {
  followRequest,
  followProject,
} from '../providers/crm/acquisition-follow.js';
import { projectRun, runRequest } from '../providers/crm/acquisition-runs.js';
import {
  apiErrorResponses,
  apiValidator,
  dataResponse,
  describeRoute,
} from '@nocobase/app-server/router';
import { bodyLimit } from 'hono/body-limit';
import type { Hono } from 'hono';
import { z } from 'zod';
import { agentReadOptOut, type CrmEnv } from './context.js';
import {
  editProject,
  listProjects,
  projectCommand,
  projectQuery,
} from '../providers/crm/acquisition-projects.js';
import type { CrmService } from '../providers/crm/service.js';
export function registerProjects(router: Hono<CrmEnv>, service: CrmService) {
  const path = '/workspace/acquisition/projects';
  router.post(
    path + '/follow',
    describeRoute({
      tags: ['Workspace'],
      operationId: 'acquisitionProjectFollow',
      summary: 'Create a CRM task or opportunity from a saved project review',
      ...agentReadOptOut('Requires an authorized interactive project session'),
      responses: {
        '200': dataResponse(z.unknown(), 'Linked CRM record'),
        ...apiErrorResponses,
      },
    }),
    bodyLimit({ maxSize: 8192 }),
    apiValidator('json', followRequest),
    async (c) =>
      c.json({
        data: await followProject(
          service,
          c.get('actor'),
          c.req.valid('json'),
          c.req.header('Idempotency-Key'),
          () => c.header('Idempotency-Replayed', 'true'),
        ),
      }),
  );
  router.post(
    path + '/run',
    describeRoute({
      tags: ['Workspace'],
      operationId: 'acquisitionProjectRun',
      summary: 'Check and record a scoped project decision',
      ...agentReadOptOut('Requires an authorized interactive project session'),
      responses: {
        '200': dataResponse(
          z.unknown(),
          'Current authorized records or reviewed outcome',
        ),
        ...apiErrorResponses,
      },
    }),
    bodyLimit({ maxSize: 8192 }),
    apiValidator('json', runRequest),
    async (c) =>
      c.json({
        data: await projectRun(
          service,
          c.get('actor'),
          c.req.valid('json'),
          c.req.header('Idempotency-Key'),
          () => c.header('Idempotency-Replayed', 'true'),
        ),
      }),
  );
  router.get(
    path,
    describeRoute({
      tags: ['Workspace'],
      operationId: 'acquisitionProjectDirectory',
      summary: 'List authorized projects in the current profile directory',
      ...agentReadOptOut('Private project settings'),
      responses: {
        '200': dataResponse(
          z.unknown(),
          'Available projects and permitted choices',
        ),
        ...apiErrorResponses,
      },
    }),
    apiValidator('query', projectQuery),
    async (c) =>
      c.json({
        data: await listProjects(service, c.get('actor'), c.req.valid('query')),
      }),
  );
  router.post(
    path,
    describeRoute({
      tags: ['Workspace'],
      operationId: 'acquisitionProjectRevision',
      summary: 'Review or confirm a versioned acquisition project',
      responses: {
        '200': dataResponse(z.unknown(), 'Review or saved revision'),
        ...apiErrorResponses,
      },
    }),
    bodyLimit({ maxSize: 1024 * 1024 }),
    apiValidator('json', projectCommand),
    async (c) =>
      c.json({
        data: await editProject(
          service,
          c.get('actor'),
          c.req.valid('json'),
          c.req.header('Idempotency-Key'),
          () => c.header('Idempotency-Replayed', 'true'),
        ),
      }),
  );
}
