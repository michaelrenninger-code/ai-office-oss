import { crmDirectory } from '../providers/crm/office-crm-read.js';
import { nativeKey, nativeQuery, nativePage, allowedNativeOperands } from '../providers/crm/office-native-records.js';
import {
  readRecentEdits,
  recentEdits,
  recentEditsQuery,
} from '../providers/crm/today-recent.js';
import { offerEvidence, offerQuery, readOfferTask } from '../providers/crm/office-offer-target.js';
import {readCapacity,capacityView} from '../providers/crm/office-capacity-store.js';
import { bindManualFlow } from '../providers/crm/office-manual-flow.js';
import { describeAudit } from '@nocobase/audit';
import {
  officeAgentProposalInput,
  officeAgentProposalResult,
  reviewOfficeAgentProposal,
} from '../providers/crm/office-editor-store-agent-proposal.js';
import { executeIdempotentMutation } from '@nocobase/app-server/router';
import {auditorInput,auditorReport,prepareOfficeAuditor} from '../providers/crm/office-auditor-proof.js';
import { visiblePrivateMandate } from '../providers/crm/next.js';
import { accessRevision, bindGrants } from '../providers/crm/grant-snapshot.js';
import {labelInput,labelResult,readFieldLabels,writeFieldLabel} from '../providers/crm/field-labels.js';
import {mandateAccess} from '../providers/crm/acquisition-access.js';
import {
  inspectSecurity,
  securityStatus,
} from '../providers/crm/office-security.js';
import {
  manageProvider,
  providerInput,
  providerResult,
} from '../providers/crm/office-editor-provider.js';
import {
  agentCatalog,
  changeOfficeAgent,
  confirmedOfficeAgentChange,
  listOfficeAgents,
  officeAgentCommand,
  officeAgentOperationQuery,
  officeAgentQuery,
  officeAgentReceipt,
  officeAgentSnapshot,
} from '../providers/crm/office-editor-store-agents.js';
import { nativeAgentCatalog } from '../providers/crm/office-editor-provider-native.js';
import { editorRevision } from '../providers/crm/office-editor-check.js';
import {
  archiveAccess,
  orderConfirmationGrant,
  profilePermits,
} from '../providers/crm/office-grants.js';
import {
  directoryEntry,
  directoryChange,
  directory,
  changeDirectory,
} from '../providers/crm/office-directory.js';
import {
  archiveQuery,
  archiveRead,
  listArchive,
  linkedDocuments,
  documentInput,
  documentResult,
  processDocument,
} from '../providers/crm/office-documents.js';
import {
  trialInput,
  trialEntry,
  trialQuery,
  listTrials,
  trialReport,
  runTrial,
} from '../providers/crm/office-trials.js';
import { readCases } from '../providers/crm/office-fall-profile.js';
import {
  businessRecordChange,
  businessRecordQuery,
  businessRecordReceipt,
  businessRecordView,
  readBusinessRecords,
  readNativeRecords,
  nativeLinks,
  writeBusinessRecord,
} from '../providers/crm/office-business-records.js';
import {
  relationOptionsQuery,
  relationOptions,
  readRelationOptions,
  businessSchemaInput,
  businessSchemaResult,
  reviseBusinessSchema,
} from '../providers/crm/office-business-schema.js';
import {
  formulaAccessState,
  formulaReport,
  formulaReportQuery,
  readFormulaReport,
} from '../providers/crm/office-formula-report.js';
import {
  profileView,
  schemaProbe,
  probeTables,
  profileQuery,
  profileChange,
  readProfile,
  submitProfile,
  profileTables,
  orderProof,
  profileModelForReader,
  previousFormulaQuery,
  previousFormulaView,
  readPreviousFormula,
  lifecyclePreviewInput,
  lifecyclePreviewView,
  previewProfileLifecycle,
} from '../providers/crm/office-profile.js';
import {
  changeOfficeState,
  calculateBusinessEvidence,
  listBusinessOriginals,
  originalsInput,
  originalsResult,
  calculationInput,
  calculationResult,
  dispatchOfficeTest,
  dispatchInput,
  stateRequest,
  stateResult,
} from '../providers/crm/office-state.js';
import {
  previewDraft,
  previewReport,
} from '../providers/crm/office-preview.js';
import {
  officeTables,
  officeTable,
  auditDefinition,
  finding,
} from '../providers/crm/office-audit.js';
import {
  flowVersion,
  flowDefinition,
  saveFlow,
  listOfficeFlows,
  saveOfficeFlow,
} from '../providers/crm/office-flows.js';
import { Readable } from 'node:stream';
import { whatsappToken } from '../providers/crm/whatsapp/service.js';
import {
  attachmentUploadAccess,
  uploadCrmAttachments,
} from '../providers/crm/attachment-upload.js';
import type { Application } from '@nocobase/app-server/application';
import { driveManagerToken } from '@nocobase/app-server/drive';
import {
  ApiError,
  apiErrorHandler,
  apiErrorResponse,
  apiErrorResponses,
  apiValidator,
  dataResponse,
  describeRoute,
  emptyResponse,
  listResponse,
} from '@nocobase/app-server/router';
import type { Row } from '@nocobase/db';
import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import {
  officeArchiveToken,
  officeRequestAction,
  officeRequest,
} from '../providers/crm/office-modul-chat.js';
import {
  agentOverview,
  agentSwitches,
  assistantSwitchedOn,
  chatEnabled,
  runningAgents,
  saveAgentSwitch,
  saveAssistantSwitch,
} from '../providers/crm/agents.js';
import {
  capability,
  conditions,
  outputFields,
  requireCapability,
} from '../providers/crm/authorization.js';
import { agenda, dashboard } from '../providers/crm/dashboard.js';
import { searchPlaces, subdivisions } from '../providers/crm/geography.js';
import { companySignalsToken } from '../providers/crm/company-signals.js';
import { crmToken } from '../providers/crm/index.js';
import { jsonValue } from '../providers/crm/values.js';
import {
  chatModels,
  saveWorkAgent,
  workAgentNames,
  workAgentRun,
  workAgentSettings,
  workSkills,
  workInstructions,
  type Work,
} from '../providers/crm-agents/work-agents.js';
import { SKILLS_MARKER } from '../providers/crm-agents/library.js';
import {
  assistantModelOptions,
  assistantModelSetting,
  saveAssistantModels,
} from '../providers/crm-agents/assistant-models.js';
import { pendingDecisions } from '../providers/crm/lead-evaluation.js';
import { mailTimelineToken } from '../providers/crm/mail-timeline.js';
import { isDemoMode } from '@nocobase/app-plugin-demo-mode/server';
import { noticesOf } from '../providers/crm/notices.js';
import {
  CrmError,
  definitions,
  entities,
  object,
  probabilities,
  toText,
  type Entity,
} from '../providers/crm/schema.js';
import { searchAll } from '../providers/crm/search.js';
import {
  discardSearchAnswer,
  keepSearchAnswer,
} from '../providers/crm-agents/search-answers.js';
import { array } from '../providers/crm/service.js';
import { resolveTitles } from '../providers/crm/titles.js';
import {
  personalSession,
  verifyPersonalSession,
  runCommand,
  runConversationOf,
  type CrmEnv,
  agentReadOptOut,
} from './context.js';
import {
  AI_WORK_ACTION,
  COLLEAGUES_ACTION,
  SEARCH_ACTION,
} from '../providers/crm-agents/actions.js';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { showSuggestion } from '../providers/crm-agents/ai-work-news.js';
import { checkDuplicates } from '../providers/crm/duplicate-check.js';
import { CRM_ERROR_DOMAIN } from './errors.js';
import { JsonObject, ListMeta } from './schemas/common.js';
import {
  AgendaParams,
  AgendaQuery,
  AgentOverview,
  AgentParams,
  WorkAgentParams,
  AgentQuery,
  AgentSwitchesSchema,
  AgentSwitchInput,
  AssistantModelSetting,
  AssistantModelSettingInput,
  AssistantSwitch,
  WorkAgentSetup,
  WorkAgentSetupInput,
  Attachment,
  AttachmentParams,
  AttachmentsQuery,
  Colleague,
  ColleaguesQuery,
  ContentQuery,
  Dashboard,
  Decision,
  DecisionsMeta,
  DecisionsQuery,
  Notice,
  NoticesQuery,
  Place,
  PlaceQuery,
  ScopeQuery,
  SearchGroup,
  SearchQuery,
  Subdivision,
  SubdivisionQuery,
  SystemSettings,
  ApprovalLifecycleView,
  ApproverRuleView,
  UpdateApproverRuleInput,
  UpdateSystemSettingsInput,
  UploadedAttachment,
  UploadQuery,
  Workspace,
} from './schemas/workspace.js';
import type { DatabaseAuthorizationConditions } from '@nocobase/app-plugin-authorization/server';
import { APPROVAL_LIFECYCLE } from '../lifecycles/approvals.js';

const MAX_FILE = 20 * 1024 * 1024;
const total = z.object({ total: z.number().int() });
const settingsOnly =
  'Requires the CRM settings capability (`settings/crm manage`).';

// The stored type of a file, when it is one the browser may render on its
// own (images, PDF, plain text, Markdown as text). The preview dialog is
// the file plugin's, which decides what it can show from the stored type
// and the extension and fetches the bytes itself for Office documents, so
// the list carries the stored type.
function previewType(file: { mimeType?: unknown }): string | null {
  const type = toText(file.mimeType ?? '').toLowerCase();
  return /^image\/(png|jpeg|gif|webp|svg\+xml|bmp|avif)$/.test(type) ||
    type === 'application/pdf' ||
    type === 'text/plain' ||
    type === 'text/markdown' ||
    type === 'text/x-markdown'
    ? type
    : null;
}

export function registerWorkspaceRoutes(
  app: Application,
  router: Hono<CrmEnv>,
): void {
  const service = app.container.resolve(crmToken);
  const contentUrl = (id: string) =>
    `${toText(app.publicBasePath)}/api/attachments/${encodeURIComponent(id)}/content`;

  router.get(
    '/workspace/recentEdits',
    describeRoute({
      ...agentReadOptOut('Personal home activity.'),
      tags: ['Workspace'],
      operationId: 'readRecentEdits',
      summary: 'Open recently edited CRM records that remain readable',
      responses: { '200': dataResponse(recentEdits), ...apiErrorResponses },
    }),
    personalSession(app),
    apiValidator('query', recentEditsQuery),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const data = await readRecentEdits(
        service,
        c.get('actor'),
        c.req.valid('query'),
      );
      await verifyPersonalSession(app, c);
      return c.json({ data });
    },
  );
  router.get(
    '/workspace/accessRevision',
    describeRoute({
      ...agentReadOptOut('Private browser cache validation.'),
      tags: ['Workspace'],
      operationId: 'readPersonalAccessRevision',
      summary: 'Check the signed-in user’s access revision for open evidence views',
      responses: { '200': dataResponse(z.string()), ...apiErrorResponses },
    }),
    apiValidator('query', z.object({ formulaProfileId: z.uuid().optional() })),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const actor = c.get('actor');
      const { formulaProfileId } = c.req.valid('query');
      const scope = formulaProfileId
        ? [formulaProfileId, await formulaAccessState(service.database, actor, formulaProfileId)]
        : undefined;
      const data = await accessRevision(
        service.database.query(),
        actor,
        await visiblePrivateMandate(service, actor),
        [scope, await crmDirectory(service.database.query(),actor)],
      );
      if (formulaProfileId) await verifyPersonalSession(app, c);
      return c.json({ data });
    },
  );
  router.get('/workspace/fieldLabels',describeRoute({
    ...agentReadOptOut('Private display preferences.'),tags:['Workspace'],operationId:'readPersonalFieldLabels',
    summary:'Read personal labels for visible CRM fields',responses:{'200':dataResponse(z.record(z.string(),labelResult)),...apiErrorResponses}
  }),async c=>{
    c.header('Cache-Control','private, no-store');
    return c.json({data:await readFieldLabels(service,c.get('actor'))});
  });
  router.post('/workspace/fieldLabels',describeRoute({
    tags:['Workspace'],operationId:'writePersonalFieldLabel',summary:'Change one personal CRM field label',
    responses:{'200':dataResponse(labelResult),...apiErrorResponses,'409':apiErrorResponse(409)}
  }),apiValidator('json',labelInput),async c=>{
    if(isDemoMode(app.container))throw new CrmError('forbidden',403);
    const key=c.req.header('Idempotency-Key');
    if(!key)throw new ApiError({status:'INVALID_ARGUMENT',domain:CRM_ERROR_DOMAIN,reason:'OPERATION_KEY_REQUIRED',message:'An operation key is required.'});
    return c.json({data:await writeFieldLabel(service,c.get('actor'),c.req.valid('json'),key)});
  });
  // What every page starts from: the objects' definitions, what the reader
  // may do with each, the settings, the users, and the switches.
  router.get(
    '/workspace',
    describeRoute({
      ...agentReadOptOut(
        "The signed-in pages' menu, grants and preferences; an agent reads records through the crm commands.",
      ),
      tags: ['Workspace'],
      summary: 'Get the workspace',
      operationId: 'getWorkspace',
      description:
        "The objects' definitions, what the reader may do with each, the settings, the users they may pick and the AI switches.",
      responses: { '200': dataResponse(Workspace), ...apiErrorResponses },
    }),
    async (c) => {
      const actor = c.get('actor');
      const grantRevision = service.beginReadSnapshot();
      // Reading the workspace must not persist preferences in a read-only demo.
      if (!isDemoMode(app.container)) await service.rememberLocale(actor);
      const permissions: Record<string, unknown> = {};
      // What the person may read, kept for the page-context resolvers of
      // the Agents plugin (CrmService.rememberReads).
      const reads: Record<string, DatabaseAuthorizationConditions | null> = {};
      for (const entity of entities) {
        const actions: Record<string, unknown> = {};
        for (const action of ['read', 'create', 'update', 'delete']) {
          try {
            const access = await conditions(actor, entity, action);
            if (action === 'read') reads[`${entity}.read`] = access;
            actions[action] = {
              fields:
                action === 'read'
                  ? outputFields(entity, access)
                  : access.fields,
              // Whether the action reaches every record or only a scope
              // (one's own): the pages use it to offer a change on a
              // record the user does not own only to someone who may make
              // it, without a parallel notion of "manager".
              all: access.scope === true,
            };
          } catch {
            actions[action] = false;
            if (action === 'read') reads[`${entity}.read`] = null;
          }
        }
        permissions[entity] = actions;
      }
      service.rememberReads(actor.id, reads, grantRevision);
      await conditions(actor, 'leads', 'read');
      const settingsAccess = await capability(actor, 'manage', 'settings');
      const directory = await crmDirectory(service.database.query(), actor);
      const demometalMandate = settingsAccess && await visiblePrivateMandate(service, actor);
      return c.json({
        data: {
          definitions,
          // Stage → win probability, shown beside each stage.
          probabilities,
          permissions,
          settings: await service.settings(),
          userId: actor.id,
          users: await service.users(actor),
          export: await capability(actor, 'export'),
          assign: await capability(actor, 'assign'),
          approve: await capability(actor, 'approve'),
          // Whether the WhatsApp pages offer the reply box.
          sendWhatsApp: await capability(actor, 'sendWhatsApp'),
          settingsAccess,
          acquisitionAccess: settingsAccess || (await mandateAccess(service.database.query(),actor)).read.length>0,
          recordProfiles: directory?.profiles.map(({id,name}) => ({id, name, ...(directory.single && { selected: true })})),
          demometalDirectory: Boolean(demometalMandate && (!directory || (directory.single && directory.profiles[0]?.mandate === demometalMandate))),
          sampleRound:
            settingsAccess &&
            !actor.via &&
            !actor.origin &&
            process.env.OFFICE_SAMPLE_ROUND === '1' &&
            process.env.APP_SAMPLE_DATA === 'true',
          // Whether the CRM's AI can run at all, and whether the pages
          // offer the assistant: that, and its switch on.
          assistant: await service.assistantEnabled(),
          chat: await chatEnabled(service),
          // The assistant's own switch, whatever the models: the Agents page
          // shows it switched on while no model is set up yet.
          assistantSwitch: await assistantSwitchedOn(service),
          // The models its conversations may answer with (an
          // administrator's choice on its page); none when the models
          // cannot be read or the selection has been revoked.
          assistantModels: app.container.has(agentsToken)
            ? await assistantModelOptions(
                app.container.resolve(agentsToken),
                service.database,
              ).catch(() => [])
            : [],
          // Whether the company's WhatsApp number is connected, or the demo
          // dataset's number holds conversations, so records show their
          // WhatsApp tab (whatsapp/service.ts).
          whatsapp: {
            configured: await app.container.resolve(whatsappToken).available(),
          },
          // Which of the agents' triggers are on, so a form offers "AI
          // follows up at once" only while that would happen (agents.ts).
          agents: await agentSwitches(service),
          // The work agents' names, which the dialogs doing their work
          // show, and the model each asks (work-agents.ts).
          workAgentNames: await workAgentNames(
            app.container.has(agentsToken)
              ? app.container.resolve(agentsToken)
              : null,
            service.database,
          ),
          // The library ids of the CRM's method skills, by name (library.ts),
          // so the agents' pages link to each on the Skills page.
          methodSkills: Object.fromEntries(
            Object.entries(
              (
                jsonValue(
                  (
                    await service.database
                      .query()
                      .selectFrom('crmSettings')
                      .select('value')
                      .where('id', '=', SKILLS_MARKER)
                      .executeTakeFirst()
                  )?.value,
                ) as { skillIds?: Record<string, unknown> } | null
              )?.skillIds ?? {},
            ).filter(
              (entry): entry is [string, string] =>
                typeof entry[1] === 'string' && entry[1] !== '',
            ),
          ),
        },
      });
    },
  );

  // The CRM's settings, for whoever may manage them.
  router.get(
    '/systemSettings',
    describeRoute({
      ...agentReadOptOut(
        "The CRM's settings pages read it; an agent is not given the CRM's settings.",
      ),
      tags: ['Settings'],
      summary: 'Get the CRM settings',
      operationId: 'getSystemSettings',
      description: settingsOnly,
      responses: { '200': dataResponse(SystemSettings), ...apiErrorResponses },
    }),
    async (c) => {
      if (!(await capability(c.get('actor'), 'manage', 'settings')))
        throw new CrmError('forbidden', 403);
      return c.json({ data: await service.settings() });
    },
  );
  router.put(
    '/systemSettings',
    describeRoute({
      tags: ['Settings'],
      summary: 'Update the CRM settings',
      operationId: 'updateSystemSettings',
      description: `${settingsOnly} A setting left out keeps its value.`,
      responses: {
        '200': dataResponse(SystemSettings, 'The settings as saved.'),
        ...apiErrorResponses,
      },
    }),
    apiValidator('json', UpdateSystemSettingsInput),
    async (c) =>
      c.json({
        data: await service.saveSettings(c.get('actor'), c.req.valid('json')),
      }),
  );

  router.get(
    '/systemSettings/officeSecurity',
    describeRoute({
      ...agentReadOptOut('Private operator security configuration.'),
      tags: ['Settings'],
      summary:
        'Read effective authentication and audit settings without configuration values',
      description: settingsOnly,
      operationId: 'officeSecurityStatus',
      responses: { '200': dataResponse(securityStatus), ...apiErrorResponses },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json({
        data: await inspectSecurity(c.get('actor'), (key) =>
          app.config?.get(key),
        ),
      });
    },
  );
  router.post(
    '/systemSettings/officeAgents/proposal',
    describeRoute({
      tags: ['Settings'],
      security: [{ cookieAuth: [] }],
      summary: 'Review a private agent proposal without saving or activating it',
      operationId: 'reviewOfficeAgentProposal',
      responses: {
        '200': dataResponse(officeAgentProposalResult),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    describeAudit(false),
    personalSession(app),
    apiValidator('json', officeAgentProposalInput),
    async (c) => {
      const actor = c.get('actor');
      const db = service.database;
      const check = await bindGrants(db.query(), actor.id);
      const verify = async () => {
        if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
        await verifyPersonalSession(app, c);
        await check(db.query());
      };
      const data = await reviewOfficeAgentProposal(
        db, actor, c.req.valid('json'), verify,
        {
          agents: app.container.has(agentsToken) ? app.container.resolve(agentsToken) : undefined,
          signal: c.req.raw.signal,
        },
      );
      return c.json({ data });
    },
  );
  router.use('/systemSettings/officeAgents', personalSession(app));
  router.use('/systemSettings/officeAgents/receipt', personalSession(app));
  router.get(
    '/systemSettings/officeAgents',
    describeRoute({
      ...agentReadOptOut('Private versioned agent drafts for manual editing.'),
      tags: ['Settings'],
      security: [{ cookieAuth: [] }],
      summary: 'Read the current revisions of personal Office agents',
      operationId: 'listOfficeAgents',
      description: settingsOnly,
      responses: {
        '200': dataResponse(z.union([z.array(officeAgentSnapshot), agentCatalog])),
        ...apiErrorResponses,
      },
    }),
    apiValidator('query', officeAgentQuery.extend({ catalog: z.literal('1').optional() })),
    async (c) => {
      const {profileId, catalog} = c.req.valid('query');
      const actor = c.get('actor');
      const agents = await listOfficeAgents(service.database, actor, profileId);
      if (!catalog) return c.json({data: agents});
      const models = await nativeAgentCatalog(service.database.query(), actor.id, profileId);
      await verifyPersonalSession(app, c);
      return c.json({data: {agents, models}});
    },
  );
  router.get(
    '/systemSettings/officeAgents/receipt',
    describeRoute({
      ...agentReadOptOut('Private confirmation of a manual Office agent save.'),
      tags: ['Settings'],
      security: [{ cookieAuth: [] }],
      summary: 'Check the outcome of an interrupted agent save or archive',
      operationId: 'readOfficeAgentChangeReceipt',
      description: settingsOnly,
      responses: {
        '200': dataResponse(officeAgentReceipt.nullable()),
        ...apiErrorResponses,
      },
    }),
    apiValidator('query', officeAgentOperationQuery),
    async (c) => {
      const key = c.req.header('Idempotency-Key');
      if (!key || !/^\d{13}\.[a-f0-9-]{36}$/u.test(key))
        throw new ApiError({
          status: 'INVALID_ARGUMENT',
          domain: CRM_ERROR_DOMAIN,
          reason: 'OPERATION_KEY_REQUIRED',
          message: 'A valid operation key is required.',
        });
      return c.json({
        data: await confirmedOfficeAgentChange(
          service.database,
          c.get('actor'),
          c.req.valid('query'),
          key,
        ),
      });
    },
  );
  router.post(
    '/systemSettings/officeAgents',
    describeRoute({
      tags: ['Settings'],
      security: [{ cookieAuth: [] }],
      summary:
        'Save or archive a personal Office agent against its observed revision',
      operationId: 'changeOfficeAgent',
      description: settingsOnly,
      responses: {
        '200': dataResponse(officeAgentReceipt),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('json', officeAgentCommand),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      const key = c.req.header('Idempotency-Key');
      if (!key)
        throw new ApiError({
          status: 'INVALID_ARGUMENT',
          domain: CRM_ERROR_DOMAIN,
          reason: 'OPERATION_KEY_REQUIRED',
          message: 'An operation key is required.',
        });
      const actor = c.get('actor');
      const db = service.database;
      return c.json({
        data: await changeOfficeAgent(
          app,
          db,
          actor,
          c.req.valid('json'),
          key,
          await bindGrants(db.query(), actor.id),
        ),
      });
    },
  );

  router.get(
    '/systemSettings/officeFlows',
    describeRoute({
      ...agentReadOptOut('Private settings drafts for the signed-in operator.'),
      tags: ['Settings'],
      summary: 'List private flow versions',
      description: settingsOnly,
      operationId: 'listOfficeFlowVersions',
      responses: {
        '200': dataResponse(z.array(flowVersion)),
        ...apiErrorResponses,
      },
    }),
    async (c) =>
      c.json({ data: await listOfficeFlows(service.database, c.get('actor')) }),
  );
  router.post(
    '/systemSettings/officeFlows',
    describeRoute({
      tags: ['Settings'],
      summary: 'Save a private flow draft without activating it',
      operationId: 'saveOfficeFlowDraft',
      description: settingsOnly,
      responses: {
        '200': dataResponse(flowVersion),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('json', saveFlow),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      return c.json({
        data: await saveOfficeFlow(
          service.database,
          c.get('actor'),
          c.req.valid('json'),
          c.req.header('Idempotency-Key'),
          await bindManualFlow(service.database.query(), c.get('actor'), c.req.valid('json')),
        ),
      });
    },
  );

  router.post(
    '/systemSettings/officeEvidence',
    describeRoute({
      tags: ['Settings'],
      summary: 'Inspect isolated evidence and submit a personal review command',
      operationId: 'reviewOfficeEvidence',
      description: settingsOnly,
      responses: {
        '200': dataResponse(z.unknown()),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('json', officeRequest),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      c.header('Cache-Control', 'private, no-store');
      const mail = app.container.has(mailServiceToken)
        ? app.container.resolve(mailServiceToken)
        : undefined;
      return c.json({
        data: await officeRequestAction(
          service,
          c.get('actor'),
          mail,
          c.req.valid('json'),
          app.container.has(officeArchiveToken)
            ? app.container.resolve(officeArchiveToken)
            : undefined,
        ),
      });
    },
  );

  router.get(
    '/systemSettings/officeFlows/document',
    describeRoute({
      tags: ['Settings'],
      summary: 'List or search private test documents for a readable company',
      operationId: 'listOfficeArchive',
      ...agentReadOptOut(
        'Private local test archive for the signed-in operator.',
      ),
      description:
        settingsOnly +
        ' Supply a one-based page number for ten results and the matching total. Without page, returns up to twenty results as an array.',
      responses: {
        '200': dataResponse(archiveRead),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('query', archiveQuery),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      const data = await listArchive(service, c.get('actor'), c.req.valid('query'));
      await verifyPersonalSession(app, c);
      c.header('Cache-Control', 'private, no-store');
      return c.json({ data });
    },
  );

  router.post(
    '/systemSettings/officeFlows/document',
    describeRoute({
      tags: ['Settings'],
      summary: 'Validate or archive a synthetic PDF in a local test profile',
      operationId: 'processOfficeDocument',
      description: settingsOnly,
      responses: {
        '200': dataResponse(documentResult),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('json', documentInput),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      return c.json({
        data: await processDocument(
          service,
          c.get('actor'),
          c.req.valid('json'),
        ),
      });
    },
  );

  router.post(
    '/systemSettings/officeFlows/originals',
    describeRoute({
      tags: ['Settings'],
      summary: 'Read permitted original evidence for the approved workflow',
      operationId: 'listBusinessOriginals',
      description: settingsOnly,
      responses: {
        '200': dataResponse(originalsResult),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('json', originalsInput),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      return c.json({
        data: await listBusinessOriginals(
          service.database,
          c.get('actor'),
          c.req.valid('json'),
          await bindGrants(service.database.query(), c.get('actor').id),
          service,
        ),
      });
    },
  );

  router.post(
    '/systemSettings/officeFlows/calculate',
    describeRoute({
      tags: ['Settings'],
      summary: 'Evaluate supplied evidence without saving inputs or creating a test run',
      operationId: 'calculateBusinessEvidence',
      description: settingsOnly,
      responses: {
        '200': dataResponse(calculationResult),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('json', calculationInput),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      return c.json({
        data: await calculateBusinessEvidence(
          service.database,
          c.get('actor'),
          c.req.valid('json'),
          await bindGrants(service.database.query(), c.get('actor').id),
          service,
        ),
      });
    },
  );

  router.post(
    '/systemSettings/officeFlows/dispatch',
    describeRoute({
      tags: ['Settings'],
      summary:
        'Submit an explicit synthetic event to an active private test revision',
      operationId: 'dispatchOfficeTest',
      description: settingsOnly,
      responses: {
        '200': dataResponse(trialReport),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('json', dispatchInput),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      return c.json({
        data: await dispatchOfficeTest(
          service.database,
          c.get('actor'),
          c.req.valid('json'),
          await bindGrants(service.database.query(), c.get('actor').id),
          c.req.header('Idempotency-Key'),
        ),
      });
    },
  );
  router.post(
    '/systemSettings/officeFlows/provider',
    describeRoute({
      tags: ['Settings'],
      summary: 'Check and manage a personal simulated or native model reference',
      operationId: 'officeProviderReference',
      description: settingsOnly,
      responses: {
        '200': dataResponse(providerResult),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('json', providerInput),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      return c.json({
        data: await manageProvider(
          service.database,
          c.get('actor'),
          c.req.valid('json'),
          app.container.has(agentsToken) ? app.container.resolve(agentsToken) : undefined,
        ),
      });
    },
  );
  router.post(
    '/systemSettings/officeFlows/checkRevision',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags:['Settings'],
      summary:'Check an immutable private revision before personal confirmation',
      operationId:'checkOfficeRevision',
      description:settingsOnly,
      responses:{'200':dataResponse(auditorReport),...apiErrorResponses,'409':apiErrorResponse(409)},
    }),
    apiValidator('json',auditorInput),
    async(c)=>{
      if(isDemoMode(app.container)) throw new CrmError('forbidden',403);
      c.header('Cache-Control','private, no-store');
      const actor=c.get('actor');
      const db=service.database;
      const check=await bindGrants(db.query(),actor.id);
      const auditor=await prepareOfficeAuditor(actor,check);
      const input=c.req.valid('json');
      const authorize=()=>check(db.query());
      const key=c.req.header('Idempotency-Key');
      if(!key)throw new ApiError({status:'INVALID_ARGUMENT',domain:CRM_ERROR_DOMAIN,reason:'OPERATION_KEY_REQUIRED',message:'An operation key is required.'});
      const result=await executeIdempotentMutation({
        key,
        principal:actor.id,
        operation:'officeFlows.checkRevision',
        input,
        connection:db.connection(),
        authorize,
        authorizeReplay: async (report) => {
          // A repeated operation key cannot revive a superseded review.
          await authorize();
          const saved = auditorReport.safeParse(report);
          if (!saved.success) throw new CrmError('conflict', 409);
          await auditor.revalidate(db.query(), { ...input, proofId: saved.data.proofId });
        },
        execute:({query})=>auditor.review(query,input),
      });
      return c.json({data:result.data});
    },
  );
  router.post(
    '/systemSettings/officeFlows/state',
    describeRoute({
      security: [{ cookieAuth: [] }],
      tags: ['Settings'],
      summary: 'Confirm or pause the latest verified private test revision',
      operationId: 'changeOfficeState',
      description: settingsOnly,
      responses: {
        '200': dataResponse(stateResult),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('json', stateRequest),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      return c.json({
        data: await changeOfficeState(
          service.database,
          c.get('actor'),
          c.req.valid('json'),
          c.req.header('Idempotency-Key'),
          await bindGrants(service.database.query(), c.get('actor').id),
        ),
      });
    },
  );
  router.post(
    '/systemSettings/officeFlows/preview',
    describeRoute({
      tags: ['Settings'],
      summary:
        'Test a private settings draft using synthetic events without dispatch',
      operationId: 'previewOfficeDraft',
      description: settingsOnly,
      responses: { '200': dataResponse(previewReport), ...apiErrorResponses },
    }),
    apiValidator('json', flowDefinition),
    async (c) =>
      c.json({
        data: await previewDraft(
          service.database,
          c.get('actor'),
          c.req.valid('json'),
        ),
      }),
  );

  router.post(
    '/systemSettings/officeFlows/trial',
    describeRoute({
      tags: ['Settings'],
      summary: 'Replay one synthetic event against a private saved version',
      operationId: 'runOfficeTrial',
      description: settingsOnly,
      responses: {
        '200': dataResponse(trialReport),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('json', trialInput),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      return c.json({
        data: await runTrial(
          service.database,
          c.get('actor'),
          c.req.valid('json'),
          undefined,
          await bindGrants(service.database.query(), c.get('actor').id),
        ),
      });
    },
  );

  router.get(
    '/systemSettings/officeFlows/offerEvidence',
    describeRoute({
      ...agentReadOptOut('Private operator offer and task evidence'),
      tags: ['Settings'],
      summary: 'Read an owned offer task and its original rule version',
      operationId: 'readOfferTask',
      description: settingsOnly,
      responses: {
        '200': dataResponse(offerEvidence),
        ...apiErrorResponses,
      },
    }),
    apiValidator('query', offerQuery),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json({
        data: await readOfferTask(service, c.get('actor'), c.req.valid('query').taskId),
      });
    },
  );

  router.get(
    '/systemSettings/officeFlows/trial',
    describeRoute({
      ...agentReadOptOut('Private operator test results'),
      tags: ['Settings'],
      summary: 'Read a page of private test results for one version',
      operationId: 'listOfficeTrials',
      description: settingsOnly,
      responses: {
        '200': dataResponse(z.array(trialEntry)),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('query', trialQuery),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const actor = c.get('actor');
      const check = await bindGrants(service.database.query(), actor.id);
      const data = await listTrials(service.database, actor, c.req.valid('query'));
      await check(service.database.query());
      return c.json({ data });
    },
  );

  router.use('/systemSettings/officeDirectory', personalSession(app));
  router.get(
    '/systemSettings/officeDirectory',
    describeRoute({
      ...agentReadOptOut('Private settings profiles.'),
      tags: ['Settings'],
      summary: 'List private settings profiles',
      operationId: 'listOfficeProfiles',
      description: settingsOnly,
      responses: {
        '200': dataResponse(z.array(directoryEntry)),
        ...apiErrorResponses,
      },
    }),
    async (c) =>
      c.json({ data: await directory(service.database, c.get('actor')) }),
  );
  router.post(
    '/systemSettings/officeDirectory',
    describeRoute({
      tags: ['Settings'],
      summary: 'Create, rename or copy a private settings profile',
      operationId: 'changeOfficeProfile',
      description: settingsOnly,
      responses: {
        '200': dataResponse(directoryEntry),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('json', directoryChange),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      const key = c.req.header('Idempotency-Key');
      if (!key) throw new ApiError({
        status: 'INVALID_ARGUMENT', domain: CRM_ERROR_DOMAIN,
        reason: 'OPERATION_KEY_REQUIRED', message: 'An operation key is required.',
      });
      const actor = c.get('actor');
      const check = await bindGrants(service.database.query(), actor.id);
      return c.json({
        data: await changeDirectory(service.database, actor, c.req.valid('json'), key, check),
      });
    },
  );
  router.get(
    '/systemSettings/officeProfile',
    describeRoute({
      ...agentReadOptOut('Private operator profile'),
      tags: ['Settings'],
      summary: 'Read profile table definitions and local evidence',
      operationId: 'readOfficeProfile',
      description: settingsOnly,
      responses: {
        '200': dataResponse(
          profileView.extend({
            proof: z.unknown().optional(),
            canConfirmSample: z.boolean(),
            capacity: capacityView.optional(),
            cases: z.array(z.unknown()),
          }),
        ),
        ...apiErrorResponses,
      },
    }),
    apiValidator('query', profileQuery),
    async (c) => {
      const actor = c.get('actor');
      const profile = await readProfile(
        service.database,
        actor,
        c.req.valid('query').profileId,
      );
      const prices = (await archiveAccess(service.database, actor, profile.profileId))?.prices === true;
      const proof = orderProof(profile.profileId, profile.model, profile.role);
      const canConfirmSample =
        proof?.kind === 'proposal' &&
        !isDemoMode(app.container) &&
        !actor.origin &&
        !actor.via &&
        !profile.model.receipts.some(
          (receipt) => receipt.message === proof.original.messageId,
        ) &&
        Boolean(
          await orderConfirmationGrant(
            service.database,
            actor,
            profile.profileId,
            profile.role,
          ),
        );
      c.header('Cache-Control', 'private, no-store');
      return c.json({
        data: {
          ...profile,
          ...(prices && profile.canReadTables && profile.canChangeTables && {
            formulaNativeOperands: await allowedNativeOperands(actor),
          }),
          model: profileModelForReader(profile.model, prices, profile),
          capacity: !actor.origin && !actor.via && !actor.scope.identity.keyScope && profile.canReadTables && profile.role === 'Eigentümer'
            ? await readCapacity(service.database.query(),actor.id,profile.profileId) : undefined,
          cases: await readCases(service.database, actor, profile),
          proof,
          canConfirmSample,
        },
      });
    },
  );
  router.get(
    '/systemSettings/officeProfile/nativeRecords',
    describeRoute({
      ...agentReadOptOut('Private operator data in profile-owned tables.'),
      tags: ['Settings'],
      operationId: 'readOfficeNativeRecords',
      summary: 'Find native CRM originals in the current authorized profile',
      description: settingsOnly,
      responses: {
        '200': dataResponse(nativePage),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('query', nativeQuery),
    async (c) => {
      const data = await readNativeRecords(
        service.database,
        c.get('actor'),
        c.req.valid('query'),
      );
      await verifyPersonalSession(app, c);
      c.header('Cache-Control', 'private, no-store');
      return c.json({ data });
    },
  );
  router.get(
    '/systemSettings/officeProfile/nativeLinks',
    describeRoute({
      ...agentReadOptOut('Private operator data in profile-owned tables.'),
      tags: ['Settings'],
      operationId: 'readOfficeNativeLinks',
      summary: 'Find readable business records linked to a CRM original',
      description: settingsOnly,
      responses: {
        '200': dataResponse(nativeLinks),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('query', nativeKey.extend({ profileId: z.uuid().optional() })),
    async (c) => {
      const data = await linkedDocuments(
        service,
        c.get('actor'),
        c.req.valid('query'),
        isDemoMode(app.container),
      );
      await verifyPersonalSession(app, c);
      c.header('Cache-Control', 'private, no-store');
      return c.json({ data });
    },
  );
  router.get(
    '/systemSettings/officeProfile/businessRelationOptions',
    describeRoute({
      ...agentReadOptOut('Private operator data in profile-owned tables.'),
      tags: ['Settings'],
      operationId: 'readOfficeBusinessRelationOptions',
      summary: 'List used relation sources and readable replacement records',
      description: settingsOnly,
      responses: {
        '200': dataResponse(relationOptions),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('query', relationOptionsQuery),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      await verifyPersonalSession(app, c);
      const data = await readRelationOptions(service, c.get('actor'), c.req.valid('query'));
      await verifyPersonalSession(app, c);
      c.header('Cache-Control', 'private, no-store');
      return c.json({ data });
    },
  );
  router.get(
    '/systemSettings/officeProfile/businessRecords',
    describeRoute({
      ...agentReadOptOut('Private operator data in profile-owned tables.'),
      tags: ['Settings'],
      operationId: 'readOfficeBusinessRecords',
      summary: 'Read business records in the current authorized profile',
      description: settingsOnly,
      responses: {
        '200': dataResponse(businessRecordView),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('query', businessRecordQuery),
    async (c) => {
      const data = await readBusinessRecords(
        service.database,
        c.get('actor'),
        c.req.valid('query'),
      );
      await verifyPersonalSession(app, c);
      c.header('Cache-Control', 'private, no-store');
      return c.json({ data });
    },
  );
  router.post(
    '/systemSettings/officeProfile/businessRecords',
    describeRoute({
      tags: ['Settings'],
      operationId: 'writeOfficeBusinessRecord',
      summary: 'Create or revise an authorized business record',
      description: settingsOnly,
      responses: {
        '200': dataResponse(businessRecordReceipt),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('json', businessRecordChange),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      await verifyPersonalSession(app, c);
      const key = c.req.header('Idempotency-Key');
      if (!key)
        throw new ApiError({
          status: 'INVALID_ARGUMENT',
          domain: CRM_ERROR_DOMAIN,
          reason: 'OPERATION_KEY_REQUIRED',
          message: 'An operation key is required.',
        });
      const data = await writeBusinessRecord(
        service,
        c.get('actor'),
        c.req.valid('json'),
        key,
        () => c.header('Idempotency-Replayed', 'true'),
      );
      c.header('Cache-Control', 'private, no-store');
      return c.json({ data });
    },
  );
  router.post(
    '/systemSettings/officeProfile/businessRecordSchema',
    describeRoute({
      tags: ['Settings'],
      operationId: 'reviseOfficeBusinessRecordSchema',
      summary: 'Preview, apply or reverse a business record schema change',
      description: settingsOnly,
      responses: {
        '200': dataResponse(businessSchemaResult),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('json', businessSchemaInput),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      await verifyPersonalSession(app, c);
      const input = c.req.valid('json');
      const key = c.req.header('Idempotency-Key');
      if ((input.action === 'apply' || input.action === 'undo') && !key)
        throw new ApiError({
          status: 'INVALID_ARGUMENT',
          domain: CRM_ERROR_DOMAIN,
          reason: 'OPERATION_KEY_REQUIRED',
          message: 'An operation key is required.',
        });
      const data = await reviseBusinessSchema(
        service,
        c.get('actor'),
        input,
        key,
        () => c.header('Idempotency-Replayed', 'true'),
      );
      c.header('Cache-Control', 'private, no-store');
      return c.json({ data });
    },
  );
  router.get(
    '/systemSettings/officeProfile/formulaResults',
    describeRoute({
      ...agentReadOptOut(
        'Private operator report. Agent inputs require a separate source binding.',
      ),
      tags: ['Settings'],
      operationId: 'readOfficeFormulaReport',
      summary: 'Search, filter, report or export current readable formula results',
      description: settingsOnly,
      responses: {
        '200': dataResponse(formulaReport),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('query', formulaReportQuery),
    async (c) => {
      const report = await readFormulaReport(
        service.database,
        c.get('actor'),
        c.req.valid('query'),
      );
      await verifyPersonalSession(app, c);
      c.header('Cache-Control', 'private, no-store');
      return c.json({ data: report });
    },
  );
  router.get(
    '/systemSettings/officeProfile/previousFormula',
    describeRoute({
      ...agentReadOptOut('Private operator schema revision for manual editing.'),
      tags: ['Settings'],
      operationId: 'readPreviousOfficeFormula',
      summary: 'Load the preceding formula definition for a draft',
      description: settingsOnly,
      responses: {
        '200': dataResponse(previousFormulaView),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('query', previousFormulaQuery),
    async (c) => {
      const previous = await readPreviousFormula(
        service.database,
        c.get('actor'),
        c.req.valid('query'),
      );
      await verifyPersonalSession(app, c);
      return c.json({ data: previous });
    },
  );
  router.post(
    '/systemSettings/officeProfile/probe',
    describeRoute({
      tags: ['Settings'],
      summary:
        'Validate private field grants, keys and relations without saving',
      operationId: 'probeOfficeProfileTables',
      description: settingsOnly,
      responses: {
        '200': dataResponse(
          z.object({ revision: z.number().int(), fields: z.number().int() }),
        ),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('json', schemaProbe),
    async (c) =>
      c.json({
        data: await probeTables(
          service.database,
          c.get('actor'),
          c.req.valid('json'),
        ),
      }),
  );
  router.post(
    '/systemSettings/officeProfile/lifecyclePreview',
    describeRoute({
      ...agentReadOptOut('Private operator archive and reactivation review.'),
      tags: ['Settings'],
      summary: 'Preview archiving or reactivating a private table or field',
      operationId: 'previewOfficeProfileLifecycle',
      description: settingsOnly,
      responses: {
        '200': dataResponse(lifecyclePreviewView),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('json', lifecyclePreviewInput),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      await verifyPersonalSession(app, c);
      const review = await previewProfileLifecycle(
        service.database,
        c.get('actor'),
        c.req.valid('json'),
      );
      await verifyPersonalSession(app, c);
      c.header('Cache-Control', 'private, no-store');
      return c.json({ data: review });
    },
  );
  router.post(
    '/systemSettings/officeProfile',
    describeRoute({
      tags: ['Settings'],
      summary: 'Revise a private table definition or confirm a sample proposal',
      operationId: 'updateOfficeProfile',
      description: settingsOnly,
      responses: {
        '200': dataResponse(profileView),
        ...apiErrorResponses,
        '409': apiErrorResponse(409),
      },
    }),
    apiValidator('json', profileChange),
    async (c) => {
      if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
      const input = c.req.valid('json');
      if (
        input.change.action === 'fieldLifecycle' ||
        input.change.action === 'archiveTable' ||
        input.change.action === 'restoreTable'
      )
        await verifyPersonalSession(app, c);
      const actor = c.get('actor');
      const key = c.req.header('Idempotency-Key');
      if (!key)
        throw new ApiError({
          status: 'INVALID_ARGUMENT',
          domain: CRM_ERROR_DOMAIN,
          reason: 'OPERATION_KEY_REQUIRED',
          message: 'An operation key is required.',
        });
      const profile = await submitProfile(service, actor, input, key, () =>
        c.header('Idempotency-Replayed', 'true'),
      );
      c.header('Cache-Control', 'private, no-store');
      return c.json({ data: profile });
    },
  );
  router.get(
    '/systemSettings/officeTables',
    describeRoute({
      ...agentReadOptOut('Private field grants for the settings editor.'),
      tags: ['Settings'],
      summary: 'List allowed CRM fields by operation',
      operationId: 'listOfficeTables',
      description: settingsOnly,
      responses: {
        '200': dataResponse(z.array(officeTable)),
        ...apiErrorResponses,
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json({ data: await officeTables(c.get('actor')) });
    },
  );
  router.post(
    '/systemSettings/officeFlows/audit',
    describeRoute({
      tags: ['Settings'],
      summary: 'Check draft field references with current grants',
      operationId: 'auditOfficeDraft',
      description: settingsOnly,
      responses: {
        '200': dataResponse(z.array(finding)),
        ...apiErrorResponses,
      },
    }),
    apiValidator('json', flowDefinition),
    async (c) => {
      const tables = await officeTables(c.get('actor'));
      const definition = c.req.valid('json');
      const profile = await readProfile(
        service.database,
        c.get('actor'),
        definition.profileId,
      );
      const actor = c.get('actor');
      const agent = await editorRevision(
        service.database,
        actor,
        definition,
        false,
      );
      const permitted = await profilePermits(
        service.database,
        actor,
        definition,
        profile.model.sample,
        false,
        false,
        true, // Resolve an initial selection without relaxing action grants.
      );
      const issues = auditDefinition(
        definition,
        [
          ...tables,
          ...profileTables(profile.model, profile.profileId, profile.role),
        ],
        !!agent.stamp && !agent.issue && permitted,
      );
      if (!permitted)
        issues.push({ code: 'missingGrant', field: 'flow-steps' });
      else if (agent.issue)
        issues.push({
          code: 'invalidAgent',
          field: 'flow-steps',
          detail: agent.issue,
        });
      return c.json({ data: issues });
    },
  );

  // The approval process (Settings → Approval process): how an approval
  // moves, and who may approve, for whoever may manage the settings.
  router.get(
    '/approvalLifecycle',
    describeRoute({
      ...agentReadOptOut(
        "The CRM's settings pages read it; an agent is not given the CRM's settings.",
      ),
      tags: ['Approvals'],
      summary: 'Describe the approval process',
      operationId: 'getApprovalLifecycle',
      description: `The approvals' lifecycle: their states, which of them end a request, and the transitions between them, as the settings' approval process page draws it. ${settingsOnly}`,
      responses: {
        '200': dataResponse(ApprovalLifecycleView),
        ...apiErrorResponses,
      },
    }),
    async (c) => {
      if (!(await capability(c.get('actor'), 'manage', 'settings')))
        throw new CrmError('forbidden', 403);
      return c.json({
        data: service.lifecycles.describe(APPROVAL_LIFECYCLE),
      });
    },
  );
  router.get(
    '/approverRule',
    describeRoute({
      ...agentReadOptOut(
        "The CRM's settings pages read it; an agent is not given the CRM's settings.",
      ),
      tags: ['Approvals'],
      summary: 'Get who may approve',
      operationId: 'getApproverRule',
      description: `The approver rule: the roles and the people an applicant may choose as approver, any one of them enough, and the users it names now. ${settingsOnly}`,
      responses: {
        '200': dataResponse(ApproverRuleView),
        ...apiErrorResponses,
      },
    }),
    async (c) =>
      c.json({ data: await service.approverRuleView(c.get('actor')) }),
  );
  router.put(
    '/approverRule',
    describeRoute({
      tags: ['Approvals'],
      summary: 'Set who may approve',
      operationId: 'updateApproverRule',
      description: `Saves a new version of the approver rule. Requests already submitted keep their approver. A rule naming nobody active who holds the approve capability is refused (400 noApprovers); a version saved since \`revision\` is a conflict (409). ${settingsOnly}`,
      responses: {
        '200': dataResponse(ApproverRuleView, 'The rule as saved.'),
        ...apiErrorResponses,
      },
    }),
    apiValidator('json', UpdateApproverRuleInput),
    async (c) =>
      c.json({
        data: await service.saveApproverRule(
          c.get('actor'),
          c.req.valid('json'),
        ),
      }),
  );
  // A record's region, searched by a province's or a country's name, and
  // a country's provinces.
  router.get(
    '/geography/places',
    describeRoute({
      ...agentReadOptOut(
        'Address suggestions for the record forms; an agent writes an address as text.',
      ),
      tags: ['Workspace'],
      summary: 'Search places',
      operationId: 'searchPlaces',
      description:
        'Countries and provinces whose English or Chinese name matches, at most ten.',
      responses: { '200': listResponse(Place, total), ...apiErrorResponses },
    }),
    apiValidator('query', PlaceQuery),
    (c) => {
      const data = searchPlaces(
        c.req.valid('query').q,
        c.get('actor').locale.startsWith('zh'),
      );
      return c.json({ data, meta: { total: data.length } });
    },
  );
  router.get(
    '/geography/subdivisions',
    describeRoute({
      ...agentReadOptOut(
        'Address suggestions for the record forms; an agent writes an address as text.',
      ),
      tags: ['Workspace'],
      summary: "List a country's subdivisions",
      operationId: 'listSubdivisions',
      description: "Named in the reader's language.",
      responses: {
        '200': listResponse(Subdivision, total),
        ...apiErrorResponses,
      },
    }),
    apiValidator('query', SubdivisionQuery),
    (c) => {
      const chinese = c.get('actor').locale.startsWith('zh');
      const data = subdivisions(c.req.valid('query').country).map((s) => ({
        value: s.code,
        label: chinese ? (s.chineseName ?? s.name) : s.name,
      }));
      return c.json({ data, meta: { total: data.length } });
    },
  );

  // The global search: the typed text in every kind of record the reader
  // may read, grouped by kind (server/providers/crm/search.ts).
  router.get(
    '/search',
    describeRoute({
      tags: ['Workspace'],
      summary: 'Search the records',
      operationId: 'searchRecords',
      ...runCommand(SEARCH_ACTION, { command: 'search' }),
      description:
        'The first five matches of each kind the reader may read, with the total of each.',
      responses: {
        '200': listResponse(SearchGroup, total),
        ...apiErrorResponses,
      },
    }),
    apiValidator('query', SearchQuery),
    async (c) => {
      const data = await searchAll(
        service,
        c.get('actor'),
        c.req.valid('query').q,
      );
      return c.json({ data, meta: { total: data.length } });
    },
  );

  // The colleagues a record may be given to or an approval sent to: the
  // active users with their CRM roles, for an agent to turn a name into the
  // id ownerId, approverId and internalParticipants take.
  router.get(
    '/colleagues',
    describeRoute({
      tags: ['Workspace'],
      summary: 'List colleagues',
      operationId: 'listColleagues',
      description:
        'The active users, their CRM roles and whether each may decide approvals; `current` marks the caller.',
      ...runCommand(COLLEAGUES_ACTION, {
        command: 'colleagues list',
        columns: ['id', 'name', 'roles', 'canApprove'],
      }),
      responses: {
        '200': listResponse(Colleague, total),
        ...apiErrorResponses,
      },
    }),
    apiValidator('query', ColleaguesQuery),
    async (c) => {
      const actor = c.get('actor');
      const q = (c.req.valid('query').q ?? '').trim().toLowerCase();
      const data = (await service.users(actor))
        .filter((user) => !user.disabled)
        .filter(
          (user) =>
            !q ||
            toText(user.name).toLowerCase().includes(q) ||
            toText(user.username ?? '')
              .toLowerCase()
              .includes(q),
        )
        .map((user) => ({
          id: toText(user.id),
          name: toText(user.name),
          roles: array(user.roles).map(toText),
          canApprove: user.canApprove === true,
          ...(toText(user.id) === actor.id ? { current: true } : {}),
        }));
      return c.json({ data, meta: { total: data.length } });
    },
  );

  // The overview and the reports, and the next page of one of the
  // overview's lists.
  router.get(
    '/dashboard',
    describeRoute({
      tags: ['Dashboard'],
      summary: 'Get the dashboard',
      operationId: 'getDashboard',
      // An agent's one call for what to do today and how the business goes,
      // instead of a dozen lists: it reads only what the reader may read,
      // as the search does, so it asks what the search asks.
      ...runCommand(SEARCH_ACTION, { command: 'dashboard' }),
      description:
        "Today's work, what needs attention, this month's business and the reports, of the reader's own records or the team's.",
      responses: { '200': dataResponse(Dashboard), ...apiErrorResponses },
    }),
    apiValidator('query', ScopeQuery),
    async (c) => {
      const data = await dashboard(
        service,
        c.get('actor'),
        c.req.valid('query'),
      );
      const rows = (list: unknown): Row[] =>
        array(object(list).data).map(object);
      return c.json({
        data: {
          ...data,
          ...(await resolveTitles(service, c.get('actor'), {
            tasks: [...rows(data.today), ...rows(data.overdue)],
            approvals: rows(data.approvals),
          })),
        },
      });
    },
  );
  router.get(
    '/dashboard/:list',
    describeRoute({
      ...agentReadOptOut(
        "The overview's own lists; an agent reads the same records through the crm commands.",
      ),
      tags: ['Dashboard'],
      summary: "List one of the overview's lists",
      operationId: 'listDashboardItems',
      description:
        "Today's tasks, the overdue ones, or the approvals waiting, a page at a time.",
      responses: {
        '200': listResponse(JsonObject, ListMeta),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', AgendaParams),
    apiValidator('query', AgendaQuery),
    async (c) => {
      const { list } = c.req.valid('param');
      const result = await agenda(
        service,
        c.get('actor'),
        list,
        c.req.valid('query'),
      );
      const entity: Entity = list === 'approvals' ? 'approvals' : 'tasks';
      return c.json({
        data: result.data,
        meta: {
          page: result.page,
          pageSize: result.pageSize,
          total: result.total,
          ...(await resolveTitles(service, c.get('actor'), {
            [entity]: result.data,
          })),
        },
      });
    },
  );

  // What the CRM knows about the notifications it sent the reader, for the
  // inbox's detail (notices.ts).
  router.get(
    '/notices',
    describeRoute({
      ...agentReadOptOut(
        "The reader's notices in the header; an agent is told its own news in its conversation.",
      ),
      tags: ['Notifications'],
      summary: 'Describe the notifications the CRM sent the reader',
      operationId: 'listCrmNotices',
      description:
        'Each by its notification id: what happened, on which record, who did it and when, and the comment a mention or a reply is about.',
      responses: {
        '200': dataResponse(z.array(Notice)),
        ...apiErrorResponses,
      },
    }),
    apiValidator('query', NoticesQuery),
    async (c) =>
      c.json({
        data: await noticesOf(
          service,
          c.get('actor'),
          c.req.valid('query').ids.split(','),
        ),
      }),
  );

  // The inbox's AI suggestions: how many wait on the reader (and how many
  // are still being worked on, so the badge looks again soon), and the
  // list.
  router.get(
    '/decisions/count',
    describeRoute({
      ...agentReadOptOut(
        "The menu's count of waiting cards; an agent lists them with crm suggestions list.",
      ),
      tags: ['Ai'],
      summary: 'Count the AI suggestions waiting',
      operationId: 'countDecisions',
      responses: {
        '200': dataResponse(
          z.object({
            count: z.number().int(),
            running: z
              .number()
              .int()
              .meta({ description: 'How many are still being worked on.' }),
          }),
        ),
        ...apiErrorResponses,
      },
    }),
    async (c) => {
      const decisions = await pendingDecisions(service, c.get('actor'), {
        pageSize: 100,
      });
      return c.json({
        data: {
          count: decisions.pending,
          running: decisions.data.filter((entry) => entry.status === 'running')
            .length,
        },
      });
    },
  );
  router.get(
    '/decisions',
    describeRoute({
      tags: ['Ai'],
      summary: 'List the AI suggestions',
      operationId: 'listDecisions',
      description:
        'The suggestions waiting on the reader: on the records they own, the approvals they decide and the tasks they own.',
      // An agent reads them to propose deciding them in a plan
      // (`suggestion.decide`, `approval.decide`).
      ...runCommand(SEARCH_ACTION, {
        command: 'suggestions list',
        columns: ['id', 'entity', 'recordId', 'status', 'createdAt'],
      }),
      responses: {
        '200': listResponse(Decision, DecisionsMeta),
        ...apiErrorResponses,
      },
    }),
    apiValidator('query', DecisionsQuery),
    async (c) => {
      const { data, ...meta } = await pendingDecisions(
        service,
        c.get('actor'),
        c.req.valid('query'),
      );
      return c.json({ data, meta });
    },
  );

  // What a record about to be created may repeat (duplicate-check.ts): an
  // agent checks before its plan creates a lead, contact, company or deal.
  router.get(
    '/duplicateCheck',
    describeRoute({
      tags: ['Workspace'],
      summary: 'Check a new record for duplicates',
      operationId: 'checkDuplicates',
      description:
        "The records the reader may see that a lead, contact, company or opportunity about to be created would repeat, as New lead, New opportunity and New company with the AI find them: for a lead, open leads by its person (email, phone, LinkedIn, or name with company) or company, and contacts and companies; for a contact, contacts by email, phone or LinkedIn; for a company, companies by name and their leads; for an opportunity, companies by name and the company's open deals. At most a few of each.",
      ...runCommand(SEARCH_ACTION, { command: 'duplicates check' }),
      responses: {
        '200': dataResponse(
          z.array(
            z.object({
              entity: z.enum([
                'leads',
                'contacts',
                'companies',
                'opportunities',
              ]),
              id: z.string(),
              name: z.string(),
              matched: z.array(z.string()).meta({
                description:
                  'What matched: email, phone, linkedin, person or company.',
              }),
              mergeable: z.boolean().optional(),
              stage: z.string().optional(),
            }),
          ),
        ),
        ...apiErrorResponses,
      },
    }),
    apiValidator(
      'query',
      z.object({
        entity: z.enum(['leads', 'contacts', 'companies', 'opportunities']),
        name: z.string().max(255).optional(),
        company: z.string().max(255).optional(),
        companyId: z.string().max(64).optional(),
        email: z.string().max(320).optional(),
        phone: z.string().max(64).optional(),
        linkedin: z.string().max(500).optional(),
      }),
    ),
    async (c) =>
      c.json({
        data: await checkDuplicates(
          service,
          c.get('actor'),
          c.req.valid('query'),
        ),
      }),
  );

  // A suggestion put into the conversation of the agent that asks, as its
  // card, for the person to decide there (crm-agents/ai-work-news.ts).
  router.post(
    '/decisions/:entryId/show',
    describeRoute({
      tags: ['Ai'],
      summary: 'Show an AI suggestion in the conversation',
      operationId: 'showDecision',
      description:
        "Puts the suggestion's card into the conversation of the agent that calls it, where the person decides it as in the inbox. Only the record's latest suggestion, and only one the reader may see; nothing without a conversation.",
      ...runCommand(AI_WORK_ACTION, { command: 'suggestions show' }),
      responses: {
        '200': dataResponse(
          z.object({ shown: z.boolean() }),
          'Whether a conversation shows it now.',
        ),
        ...apiErrorResponses,
        '404': apiErrorResponse(404),
      },
    }),
    apiValidator('param', z.object({ entryId: z.string().min(1).max(64) })),
    async (c) => {
      const conversationId = await runConversationOf(app, c.get('auth'));
      if (!conversationId || !app.container.has(agentsToken))
        return c.json({ data: { shown: false } });
      await showSuggestion(
        app.container.resolve(agentsToken),
        service,
        c.get('actor'),
        c.req.valid('param').entryId,
        conversationId,
      );
      return c.json({ data: { shown: true } });
    },
  );

  // The Agents section: how many runs each agent has under way, for the
  // menu's badges; one agent's switches, figures and runs; and an
  // administrator's change to its switches.
  router.get(
    '/aiAgents/running',
    describeRoute({
      ...agentReadOptOut(
        "The Agents page's own state; an agent is not given the agents' settings.",
      ),
      tags: ['Ai'],
      summary: "Count the AI agents' runs under way",
      operationId: 'countRunningAiAgents',
      responses: {
        '200': dataResponse(
          z.object({
            leads: z.number().int(),
            opportunities: z.number().int(),
            approvals: z.number().int(),
            tasks: z.number().int(),
          }),
        ),
        ...apiErrorResponses,
      },
    }),
    async (c) => c.json({ data: await runningAgents(service, c.get('actor')) }),
  );
  router.get(
    '/aiAgents/:agent',
    describeRoute({
      ...agentReadOptOut(
        "The Agents page's own state; an agent is not given the agents' settings.",
      ),
      tags: ['Ai'],
      summary: 'Get an AI agent',
      operationId: 'getAiAgent',
      description:
        'Its switches, how its runs fared over the last 7 and 30 days and over all of them, and all its runs on the records the reader may read, newest first, a page at a time.',
      responses: { '200': dataResponse(AgentOverview), ...apiErrorResponses },
    }),
    apiValidator('param', AgentParams),
    apiValidator('query', AgentQuery),
    async (c) => {
      const { agent } = c.req.valid('param');
      // The company signals' check keeps its runs in a table of its own
      // (company-signals.ts), answered in the same shape.
      return c.json({
        data:
          agent === 'signals'
            ? await app.container
                .resolve(companySignalsToken)
                .overview(c.get('actor'), c.req.valid('query'))
            : await agentOverview(
                service,
                c.get('actor'),
                agent,
                c.req.valid('query'),
              ),
      });
    },
  );
  router.put(
    '/aiAgents/:agent/switches',
    describeRoute({
      tags: ['Ai'],
      summary: "Update an AI agent's switches",
      operationId: 'updateAiAgentSwitches',
      description: `${settingsOnly} What is left out keeps its value.`,
      responses: {
        '200': dataResponse(AgentSwitchesSchema, "Every agent's switches."),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', WorkAgentParams),
    apiValidator('json', AgentSwitchInput),
    async (c) =>
      c.json({
        data: await saveAgentSwitch(
          service,
          c.get('actor'),
          c.req.valid('param').agent,
          c.req.valid('json'),
        ),
      }),
  );

  // The assistant's switch on the Agents page: off, nobody talks to it
  // (agents.ts, assistantSwitchedOn).
  router.put(
    '/aiAgents/assistant/switch',
    describeRoute({
      tags: ['Ai'],
      summary: 'Switch the assistant on or off',
      operationId: 'updateAssistantSwitch',
      description: `${settingsOnly} Off, the pages offer the assistant nowhere, a new conversation with it is refused, and it runs no CRM command in one begun before; the work agents are not affected.`,
      responses: {
        '200': dataResponse(AssistantSwitch, "The assistant's switch."),
        ...apiErrorResponses,
      },
    }),
    apiValidator('json', AssistantSwitch),
    async (c) =>
      c.json({
        data: await saveAssistantSwitch(
          service,
          c.get('actor'),
          c.req.valid('json').enabled,
        ),
      }),
  );

  // The models the assistant's conversations may answer with, on its page
  // (/agents/assistant), for whoever manages the settings
  // (crm-agents/assistant-models.ts).
  const assistantModelsOf = async () => {
    const setting = await assistantModelSetting(service.database);
    return {
      ...setting,
      offered: app.container.has(agentsToken)
        ? await assistantModelOptions(
            app.container.resolve(agentsToken),
            service.database,
          )
        : [],
    };
  };
  router.get(
    '/aiAgents/assistant/models',
    describeRoute({
      ...agentReadOptOut(
        "The Agents page's own state; an agent is not given the agents' settings.",
      ),
      tags: ['Ai'],
      summary: "Get the assistant's models",
      operationId: 'getAssistantModels',
      description: settingsOnly,
      responses: {
        '200': dataResponse(AssistantModelSetting),
        ...apiErrorResponses,
      },
    }),
    async (c) => {
      await requireCapability(c.get('actor'), 'manage', 'settings');
      return c.json({ data: await assistantModelsOf() });
    },
  );
  router.put(
    '/aiAgents/assistant/models',
    describeRoute({
      tags: ['Ai'],
      summary: "Choose the assistant's models",
      operationId: 'updateAssistantModels',
      description: `${settingsOnly} Conversations offer the models picked, or every chat model of the enabled services while none is; a new one starts on the default. A model no enabled service offers is refused (\`invalidInput\`, field \`models\`), and a default outside those picked (field \`defaultModel\`).`,
      responses: {
        '200': dataResponse(AssistantModelSetting),
        ...apiErrorResponses,
      },
    }),
    apiValidator('json', AssistantModelSettingInput),
    async (c) => {
      await requireCapability(c.get('actor'), 'manage', 'settings');
      if (!app.container.has(agentsToken))
        throw new CrmError('invalidInput', 400, 'models');
      const refused = await saveAssistantModels(
        app.container.resolve(agentsToken),
        service.database,
        c.req.valid('json'),
      );
      if (refused) throw new CrmError('invalidInput', 400, refused.invalid);
      return c.json({ data: await assistantModelsOf() });
    },
  );

  // A work agent's setup on the Agent work page: the model it asks and the
  // instructions its runs open with (work-agents.ts), for whoever manages
  // the settings.
  const skillsOf = async (agent: Work) =>
    app.container.has(agentsToken)
      ? await workSkills(
          app.container.resolve(agentsToken),
          service.database,
          agent,
        ).catch(() => null)
      : null;
  const setupOf = async (agent: Work) => {
    const settings = (await workAgentSettings(service.database))[agent];
    const run = app.container.has(agentsToken)
      ? await workAgentRun(
          app.container.resolve(agentsToken),
          service.database,
          agent,
        ).catch(() => null)
      : null;
    const skills = await skillsOf(agent);
    const defaultInstructions = workInstructions(agent);
    return {
      model: settings?.model ?? null,
      effectiveModel: run?.model ?? null,
      instructions: settings?.instructions ?? defaultInstructions,
      defaultInstructions,
      custom: Boolean(settings?.instructions),
      skills: skills?.chosen.map((skill) => skill.id) ?? [],
      defaultSkills: skills?.defaults ?? [],
      library: (skills?.library ?? []).map((skill) => ({
        id: skill.id,
        name: skill.name,
        description: skill.description,
      })),
    };
  };
  router.get(
    '/aiAgents/:agent/setup',
    describeRoute({
      ...agentReadOptOut(
        "The Agents page's own state; an agent is not given the agents' settings.",
      ),
      tags: ['Ai'],
      summary: "Get an AI agent's setup",
      operationId: 'getAiAgentSetup',
      description: settingsOnly,
      responses: {
        '200': dataResponse(WorkAgentSetup),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', WorkAgentParams),
    async (c) => {
      await requireCapability(c.get('actor'), 'manage', 'settings');
      return c.json({ data: await setupOf(c.req.valid('param').agent) });
    },
  );
  router.put(
    '/aiAgents/:agent/setup',
    describeRoute({
      tags: ['Ai'],
      summary: "Set up an AI agent's model, skills and instructions",
      operationId: 'updateAiAgentSetup',
      description: `${settingsOnly} A model no enabled service offers is refused (\`invalidInput\`, field \`model\`), and a skill the library lacks (\`invalidInput\`, field \`skills\`). Skills that are its method skill alone are kept as the default.`,
      responses: {
        '200': dataResponse(WorkAgentSetup),
        ...apiErrorResponses,
      },
    }),
    apiValidator('param', WorkAgentParams),
    apiValidator('json', WorkAgentSetupInput),
    async (c) => {
      await requireCapability(c.get('actor'), 'manage', 'settings');
      const { agent } = c.req.valid('param');
      const input = c.req.valid('json');
      if (input.model) {
        const chosen = input.model;
        const offered = app.container.has(agentsToken)
          ? await chatModels(app.container.resolve(agentsToken))
          : [];
        if (
          !offered.some(
            (model) =>
              model.modelService === chosen.modelService &&
              model.model === chosen.model,
          )
        )
          throw new CrmError('invalidInput', 400, 'model');
      }
      // The skills as chosen, unless they are its method skill alone, kept
      // as the default.
      let skills = input.skills;
      if (skills) {
        const known = await skillsOf(agent);
        const ids = new Set(known?.library.map((skill) => skill.id));
        if (skills.some((id) => !ids.has(id)))
          throw new CrmError('invalidInput', 400, 'skills');
        skills = [...new Set(skills)];
        if (
          known &&
          skills.length === known.defaults.length &&
          skills.every((id, index) => id === known.defaults[index])
        )
          skills = null;
      }
      await saveWorkAgent(service.database, agent, { ...input, skills });
      return c.json({ data: await setupOf(agent) });
    },
  );

  // Attachments: uploading them, their names, and their content.
  router.post(
    '/attachments/upload',
    bodyLimit({
      // A file of 20 MiB and the form around it.
      maxSize: 21 * 1024 * 1024,
      onError: (c) =>
        apiErrorHandler(
          new ApiError({
            status: 'INVALID_ARGUMENT',
            reason: 'FILE_TOO_LARGE',
            domain: CRM_ERROR_DOMAIN,
            message: 'The request body exceeds 21 MiB.',
            httpStatus: 413,
          }),
          c,
        ),
    }),
    describeRoute({
      tags: ['Attachments'],
      summary: 'Upload attachments',
      operationId: 'uploadAttachments',
      description:
        "One or more files of at most 20 MiB each, as `file` parts. For a record's own attachments the reader must be able to create such records; for a comment's, read the record.",
      requestBody: {
        required: true,
        content: {
          'multipart/form-data': {
            schema: {
              type: 'object',
              required: ['file'],
              properties: {
                file: {
                  type: 'array',
                  items: { type: 'string', format: 'binary' },
                },
              },
            },
          },
        },
      },
      responses: {
        '201': dataResponse(z.array(UploadedAttachment)),
        ...apiErrorResponses,
        '404': apiErrorResponse(
          404,
          'The record or uploaded attachment is unavailable.',
        ),
        '409': apiErrorResponse(
          409,
          'The operation conflicts or its outcome is unconfirmed.',
        ),
        '413': apiErrorResponse(413, 'A file is too large.'),
      },
    }),
    apiValidator('query', UploadQuery),
    async (c) => {
      const actor = c.get('actor');
      const { entity = 'leads', recordId } = c.req.valid('query');
      const target = { entity, recordId };
      const authorize = await attachmentUploadAccess(service, actor, target);
      const body = await c.req.parseBody({ all: true });
      if (body.expectedUserId !== undefined && body.expectedUserId !== actor.id)
        throw new CrmError('conflict', 409);
      const files = Array.isArray(body.file) ? body.file : [body.file];
      if (
        !files.length ||
        files.some((file) => !(file instanceof File) || file.size > MAX_FILE)
      )
        throw new CrmError('invalidInput', 400, 'file');
      const uploaded = await uploadCrmAttachments(
        app,
        service,
        actor,
        target,
        files as File[],
        authorize,
        c.req.header('Idempotency-Key'),
      );
      return c.json(
        {
          data: uploaded.map((file) => ({
            ...file,
            contentUrl: contentUrl(file.id),
          })),
        },
        201,
      );
    },
  );
  // Attachments are kept on records as bare ids; a list needs their names
  // in one call rather than a request per file.
  router.get(
    '/attachments',
    describeRoute({
      ...agentReadOptOut(
        'File downloads for the signed-in reader; an agent reads comments through the crm commands.',
      ),
      tags: ['Attachments'],
      summary: 'List attachments',
      operationId: 'listAttachments',
      description: 'The ones named that the reader may open, at most 100.',
      responses: {
        '200': listResponse(Attachment, total),
        ...apiErrorResponses,
      },
    }),
    apiValidator('query', AttachmentsQuery),
    async (c) => {
      const actor = c.get('actor');
      const ids = c.req
        .valid('query')
        .ids.split(',')
        .map((id) => id.trim())
        .filter(Boolean)
        .slice(0, 100);
      const files = ids.length
        ? await service.database
            .query()
            .selectFrom('crmFiles')
            .select(['id', 'filename', 'createdAt', 'mimeType', 'size'])
            .where('id', 'in', ids)
            .execute()
        : [];
      const data = [];
      for (const file of files)
        if (await service.canReadFile(actor, toText(file.id)))
          data.push({
            id: toText(file.id),
            filename: toText(file.filename),
            createdAt: toText(file.createdAt),
            mimeType: file.mimeType == null ? null : toText(file.mimeType),
            size: file.size == null ? null : Number(file.size),
            url: contentUrl(toText(file.id)),
          });
      return c.json({ data, meta: { total: data.length } });
    },
  );
  router.get(
    '/attachments/:attachmentId/content',
    describeRoute({
      ...agentReadOptOut(
        'File downloads for the signed-in reader; an agent reads comments through the crm commands.',
      ),
      tags: ['Attachments'],
      summary: "Get an attachment's content",
      operationId: 'getAttachmentContent',
      description:
        'A download, or with `inline=1` shown in the browser for the types it renders safely itself (images, PDF, plain text).',
      responses: {
        '200': {
          description: 'The file.',
          content: {
            'application/octet-stream': {
              schema: { type: 'string', format: 'binary' },
            },
          },
        },
        ...apiErrorResponses,
        '404': apiErrorResponse(
          404,
          'The attachment does not exist or the reader may not open it.',
        ),
      },
    }),
    apiValidator('param', AttachmentParams),
    apiValidator('query', ContentQuery),
    async (c) => {
      const id = c.req.valid('param').attachmentId;
      if (!(await service.canReadFile(c.get('actor'), id)))
        throw new CrmError('notFound', 404);
      const file = await service.database
        .query()
        .selectFrom('crmFiles')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();
      if (!file) throw new CrmError('notFound', 404);
      const stream = await app.container
        .resolve(driveManagerToken)
        .use(toText(file.disk))
        .getStream(toText(file.key));
      // Inline only for types a browser renders safely on its own;
      // everything else stays a download whatever the stored type says.
      const inline = c.req.valid('query').inline ? previewType(file) : null;
      const name = encodeURIComponent(toText(file.filename));
      return new Response(Readable.toWeb(stream) as ReadableStream, {
        headers: {
          'Content-Type': inline ?? 'application/octet-stream',
          'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, no-store',
        },
      });
    },
  );

  // The signed-in user's mail brought into the timeline now rather than at
  // the next minute's pass: the browser asks after sending, and on the Mail
  // plugin's `mail.changed` for its user (mail-timeline.ts). Only the
  // user's own mailboxes are read.
  router.post(
    '/mailTimeline/sync',
    describeRoute({
      tags: ['Workspace'],
      summary: "Bring the reader's mail into the timeline",
      operationId: 'syncMailTimeline',
      responses: {
        '200': dataResponse(
          z.object({
            written: z
              .number()
              .int()
              .meta({ description: 'Timeline entries written or updated.' }),
          }),
        ),
        ...apiErrorResponses,
      },
    }),
    async (c) => {
      const timeline = app.container.resolve(mailTimelineToken);
      const written = await timeline.syncUser(c.get('actor').id);
      return c.json({ data: { written } });
    },
  );
  // The global search's AI answers (search-answers.ts): kept when the person
  // goes on asking, deleted when they leave the answer.
  const SearchAnswerParams = z.object({
    conversationId: z.string().min(1).max(64),
  });
  router.post(
    '/searchAnswers/:conversationId/keep',
    describeRoute({
      tags: ['Workspace'],
      summary: "Keep a search's AI answer as a conversation",
      operationId: 'keepSearchAnswer',
      description:
        "The reader's own conversation asked from the global search stays, as one of the CRM's conversations, once they go on asking in it.",
      responses: {
        '204': emptyResponse(),
        '401': apiErrorResponse(401),
        '404': apiErrorResponse(404, 'No such answer of the reader.'),
        '500': apiErrorResponse(500),
      },
    }),
    apiValidator('param', SearchAnswerParams),
    async (c) => {
      const kept = await keepSearchAnswer(
        service,
        c.get('actor').id,
        c.req.valid('param').conversationId,
      );
      if (!kept) throw new CrmError('notFound', 404);
      return c.body(null, 204);
    },
  );
  router.delete(
    '/searchAnswers/:conversationId',
    describeRoute({
      tags: ['Workspace'],
      summary: "Discard a search's AI answer",
      operationId: 'discardSearchAnswer',
      description:
        "Deletes the reader's conversation asked from the global search that they did not go on with.",
      responses: {
        '204': emptyResponse(),
        '401': apiErrorResponse(401),
        '500': apiErrorResponse(500),
      },
    }),
    apiValidator('param', SearchAnswerParams),
    async (c) => {
      await discardSearchAnswer(
        service,
        c.get('actor').id,
        c.req.valid('param').conversationId,
      );
      return c.body(null, 204);
    },
  );
}
