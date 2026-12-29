import { describeAudit } from '@nocobase/audit';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { knowledgeToken } from '@nocobase/app-plugin-knowledge/server/tokens';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { isDemoMode } from '@nocobase/app-plugin-demo-mode/server';
import type { Application } from '@nocobase/app-server/application';
import {
  apiErrorResponse,
  apiErrorResponses,
  apiValidator,
  dataResponse,
  describeRoute,
} from '@nocobase/app-server/router';
import type { Hono } from 'hono';
import { z } from 'zod';
import { crmActor, requireCapability } from '../providers/crm/authorization.js';
import { crmToken } from '../providers/crm/index.js';
import {
  manualCommand,
  manualReceipt,
  officeManualContext,
} from '../providers/crm/office-manual-context.js';
import {
  manualProposalRequest,
  readManualCharge,
  manualCharge,
  previewCompanyProposal,
  reviewCompanyProposal,
  reviewBlock,
  proposalPreview,
  officeManualProposal,
} from '../providers/crm/office-manual-proposal.js';
import { bindGrants } from '../providers/crm/grant-snapshot.js';
import { OfficeCostError } from '../providers/crm/office-cost-reservation.js';
import {
  editorChangeCommand,
  editorChangeModelRunId,
  editorChangeResult,
  editorCountrySuggestionInput,
  editorCountrySuggestionResult,
  prepareOfficeEditorChange,
  type EditorCountryModelResolver,
} from '../providers/crm/office-editor-change.js';
import { countryCodes } from '../providers/crm/geography.js';
import { mandateAccess } from '../providers/crm/acquisition-access.js';
import {
  editorModelRequest,
  editorModelResult,
  requestEditorModel,
} from '../providers/crm/office-editor-model-consent.js';
import { CrmError, toText } from '../providers/crm/schema.js';
import { sourceSettings } from '../providers/crm/office-source.js';
import {
  type CrmEnv,
  agentReadOptOut,
  personalSession,
  verifyPersonalSession,
} from './context.js';

const outcome = z.union([
  z.strictObject({
    status: z.literal('ready'),
    text: z.string().min(1).max(32000),
  }),
  z.strictObject({ status: z.enum(['pending', 'blocked', 'replay']) }),
]);
const result = z.strictObject({ receipt: manualReceipt, replay: z.boolean() });
const errors = { ...apiErrorResponses, '409': apiErrorResponse(409) };
const base = '/systemSettings/officeFlows/manual';

export function proposalServices(
  container: Application['container'],
  includeKnowledge?: boolean,
) {
  if (!includeKnowledge) return;
  return {
    service: container.resolve(crmToken),
    reader: container.has(knowledgeToken)
      ? container.resolve(knowledgeToken).docs
      : undefined,
  };
}

// Both ledgers own replay protection (operationId and expectedRevision).
// Never send the selected record, internal grants or prompt to the audit log,
// the generic submission receipt store, or a status caller.
export function registerManualRoutes(
  app: Application,
  router: Hono<CrmEnv>,
  resolveCountryModel?: EditorCountryModelResolver,
) {
  const db = app.container.resolve(crmToken).database;
  const session = personalSession(app);
  const mandateKey = z.string().regex(/^[a-f0-9]{64}$/u);
  router.get(
    base + '/filterMandates',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Settings'],
      ...agentReadOptOut(
        'Private mandate selection for a personal cost review.',
      ),
      operationId: 'listOwnedFilterMandates',
      summary: 'List owned mandates for an explicit cost preview',
      responses: {
        '200': dataResponse(
          z.array(z.strictObject({ id: mandateKey, label: z.string() })),
        ),
        ...errors,
      },
    }),
    describeAudit(false),
    session,
    async (c) => {
      const actor = c.get('actor');
      if (isDemoMode(app.container) || actor.via || actor.origin)
        throw new CrmError('forbidden', 403);
      await requireCapability(actor, 'manage', 'settings');
      const q = db.query();
      const grants = await bindGrants(q, actor.id);
      const data = (await mandateAccess(q, actor)).read
        .filter(
          (row) =>
            row.ownerId === actor.id && mandateKey.safeParse(row.id).success,
        )
        .map((row) => ({
          id: toText(row.id),
          label:
            (toText(row.label) || toText(row.slug)) +
            ' · ' +
            toText(row.id).slice(0, 8),
        }));
      await grants(q);
      await verifyPersonalSession(app, c);
      return c.json({ data });
    },
  );
  router.post(
    base + '/filterModel',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Settings'],
      ...agentReadOptOut('Only a person may approve the quoted cost.'),
      operationId: 'reviewFilterModelCost',
      summary: 'Preview or explicitly approve a single model request',
      responses: { '200': dataResponse(editorModelResult), ...errors },
    }),
    describeAudit(false),
    session,
    apiValidator('json', editorModelRequest),
    async (c) => {
      const input = c.req.valid('json');
      const actor = c.get('actor');
      if (
        isDemoMode(app.container) ||
        actor.id !== input.owner ||
        actor.via ||
        actor.origin
      )
        throw new CrmError('forbidden', 403);
      await requireCapability(actor, 'manage', 'settings');
      if (!app.container.has(agentsToken))
        return c.json({ data: { status: 'unavailable' } });
      const resolve = async () =>
        crmActor(
          app.container.resolve(authorizationToken),
          await verifyPersonalSession(app, c),
        );
      const data = await requestEditorModel(
        db,
        app.container.resolve(agentsToken),
        resolve,
        input,
        c.req.raw.signal,
      );
      await verifyPersonalSession(app, c);
      return c.json({ data: editorModelResult.parse(data) });
    },
  );
  // A business namespace can only continue an existing cost-reviewed proposal.
  router.post(
    base + '/filterChange',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Settings'],
      operationId: 'reviewPersonalSourceFilter',
      summary:
        'Check, confirm or save a narrower source filter, a new exclusion or a company country limit',
      responses: { '200': dataResponse(editorChangeResult), ...errors },
    }),
    describeAudit(false),
    session,
    apiValidator(
      'json',
      z.strictObject({
        owner: z.string().min(1),
        command: editorChangeCommand,
        mandateId: mandateKey.optional(),
      }),
    ),
    async (c) => {
      const { owner, command, mandateId } = c.req.valid('json');
      if (mandateId && command.action === 'check')
        throw new CrmError('forbidden', 403);
      const actor = c.get('actor');
      if (isDemoMode(app.container) || actor.id !== owner)
        throw new CrmError('forbidden', 403);
      const grants = await bindGrants(db.query(), actor.id);
      await requireCapability(actor, 'manage', 'settings');
      const editor = await prepareOfficeEditorChange(
        db,
        actor,
        mandateId ?? 'personal-settings/' + actor.id,
        async (q) => {
          await grants(q);
          if (
            mandateId &&
            (actor.origin ||
              actor.via ||
              !(await mandateAccess(q, actor)).read.some(
                (row) => row.ownerId === actor.id && row.id === mandateId,
              ))
          )
            throw new CrmError('forbidden', 403);
        },
      );
      await verifyPersonalSession(app, c);
      const data = await editor.command(command);
      await verifyPersonalSession(app, c);
      return c.json({ data });
    },
  );
  router.get(
    base + '/filterCountryOptions',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Settings'],
      ...agentReadOptOut(
        'Country choices are exposed in the personal flow editor.',
      ),
      operationId: 'readPersonalFlowCountryOptions',
      summary: 'List supported country choices for the personal flow editor',
      responses: { '200': dataResponse(z.array(z.string())), ...errors },
    }),
    describeAudit(false),
    session,
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      await requireCapability(c.get('actor'), 'manage', 'settings');
      return c.json({
        data: sourceSettings.shape.companyCountries.safeParse(['DE']).success
          ? countryCodes
          : [],
      });
    },
  );
  router.post(
    base + '/filterSuggestion',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Settings'],
      operationId: 'suggestPersonalCompanyCountryLimit',
      summary: 'Request a company country proposal for one saved revision',
      responses: {
        '200': dataResponse(editorCountrySuggestionResult),
        ...errors,
      },
    }),
    describeAudit(false),
    session,
    apiValidator('json', editorCountrySuggestionInput),
    async (c) => {
      const { owner, request } = c.req.valid('json');
      const actor = c.get('actor');
      if (isDemoMode(app.container) || actor.id !== owner)
        throw new CrmError('forbidden', 403);
      const grants = await bindGrants(db.query(), actor.id);
      await requireCapability(actor, 'manage', 'settings');
      if (!resolveCountryModel)
        return c.json({ data: { status: 'unavailable' } });
      const { intent, countries, ...target } = {
        countries: undefined,
        ...request,
      };
      const mandateId = 'personal-settings/' + actor.id;
      const editor = await prepareOfficeEditorChange(
        db,
        actor,
        mandateId,
        grants,
      );
      await verifyPersonalSession(app, c);
      const adapter = await resolveCountryModel({
        personId: actor.id,
        mandateId,
        request,
        runId: editorChangeModelRunId(target, intent, countries),
      });
      if (!adapter) return c.json({ data: { status: 'unavailable' } });
      try {
        const suggestion = await editor.suggest(
          target,
          {
            ...adapter.port,
            resolve: async () => {
              await verifyPersonalSession(app, c);
              return adapter.port.resolve();
            },
          },
          c.req.raw.signal,
          adapter.source,
          countries,
        );
        await verifyPersonalSession(app, c);
        return c.json({
          data:
            suggestion.status === 'review'
              ? { ...suggestion, source: adapter.source }
              : { status: suggestion.status },
        });
      } catch (error) {
        if (error instanceof OfficeCostError) {
          if (error.code === 'limit')
            return c.json({ data: { status: 'budget' } });
          if (error.code === 'conflict') throw new CrmError('conflict', 409);
        }
        throw error;
      }
    },
  );
  router.post(
    base,
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Settings'],
      operationId: 'controlPersonalOfficeRun',
      summary:
        'Open, verify, resume or cancel one manual run without contacting a model',
      responses: { '200': dataResponse(result), ...errors },
    }),
    describeAudit(false),
    session,
    apiValidator('json', manualCommand),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      const { receipt, replay } = await officeManualContext(
        db,
        c.get('actor'),
        c.req.valid('json'),
      );
      return c.json({ data: { receipt, replay } });
    },
  );
  router.post(
    base + '/preview',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Settings'],
      operationId: 'previewCompanyProposal',
      summary:
        'Check one company, the saved instruction and the authorized cost limit without model access',
      responses: {
        '200': dataResponse(z.union([proposalPreview, reviewBlock]).nullable()),
        ...errors,
      },
    }),
    describeAudit(false),
    session,
    apiValidator(
      'json',
      manualProposalRequest.extend({ explain: z.literal(true).optional() }),
    ),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      await requireCapability(c.get('actor'), 'manage', 'settings');
      const resolve = async () =>
        crmActor(
          app.container.resolve(authorizationToken),
          await verifyPersonalSession(app, c),
        );
      const { explain, ...input } = c.req.valid('json');
      const review = explain ? reviewCompanyProposal : previewCompanyProposal;
      const data = await review(
        db,
        resolve,
        input,
        c.req.raw.signal,
        proposalServices(app.container, input.includeKnowledge),
      );
      return c.json({ data });
    },
  );
  router.post(
    base + '/charge',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Settings'],
      operationId: 'readManualCharge',
      summary:
        'Read the existing cost receipt for a verified personal run without contacting the model',
      responses: { '200': dataResponse(manualCharge.nullable()), ...errors },
    }),
    describeAudit(false),
    session,
    apiValidator('json', manualProposalRequest),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      await requireCapability(c.get('actor'), 'manage', 'settings');
      const resolve = async () =>
        crmActor(
          app.container.resolve(authorizationToken),
          await verifyPersonalSession(app, c),
        );
      const data = await readManualCharge(
        db,
        resolve,
        c.req.valid('json'),
        c.req.raw.signal,
      );
      return c.json({ data });
    },
  );
  router.post(
    base + '/proposal',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Settings'],
      operationId: 'requestPersonalOfficeProposal',
      summary:
        'Request one explicitly authorized text suggestion for a pinned manual run',
      responses: { '200': dataResponse(outcome), ...errors },
    }),
    describeAudit(false),
    session,
    apiValidator(
      'json',
      manualProposalRequest.extend({
        confirm: z.literal(true),
        reviewId: proposalPreview.shape.reviewId,
      }),
    ),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      await requireCapability(c.get('actor'), 'manage', 'settings');
      if (!app.container.has(agentsToken))
        return c.json({ data: { status: 'blocked' } });
      const { confirm: _, reviewId, ...command } = c.req.valid('json');
      const resolve = async () => {
        if (isDemoMode(app.container)) return;
        const actor = await verifyPersonalSession(app, c);
        return crmActor(app.container.resolve(authorizationToken), actor);
      };
      const answer = await officeManualProposal(
        db,
        app.container.resolve(agentsToken),
        resolve,
        command,
        c.req.raw.signal,
        reviewId,
        proposalServices(app.container, command.includeKnowledge),
      );
      return c.json({
        data: outcome.parse(
          answer.status === 'ready'
            ? { status: answer.status, text: answer.text }
            : { status: answer.status },
        ),
      });
    },
  );
}
