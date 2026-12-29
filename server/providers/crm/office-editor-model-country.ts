import { scopedNativeEditorBinding } from './office-editor-provider-native.js';
import { createHash } from 'node:crypto';
import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import type { DatabaseManager } from '@nocobase/db';
import { generateText, wrapLanguageModel } from 'ai';
import { z } from 'zod';
import {
  modelServiceDisablePending,
  serviceRevoked,
} from '../crm-agents/model-services.js';
import {
  modelKeyOf,
  officeModelPolicy,
  officeModelPolicyId,
  resolveOfficeModels,
} from '../crm-agents/office-model-policy.js';
import { mandateAccess } from './acquisition-access.js';
import type { Actor } from './authorization.js';
import { bindGrants, grantSnapshot } from './grant-snapshot.js';
import { officeTables } from './office-audit.js';
import {
  type OfficeCostIdentity,
  previewOfficeCost,
  readOfficeCost,
} from './office-cost-reservation.js';
import {
  countrySelectionIntent,
  editorChangeModelInput,
  editorChangeModelRunId,
  prepareOfficeEditorChange,
} from './office-editor-change.js';
import {
  companyCountrySelection,
  narrowsCompanyCountries,
} from './office-editor-country.js';
import { ledgerHead } from './office-editor-store.js';
import { flowDefinition } from './office-flows.js';
import { profilePermits, profileRightsKey } from './office-grants.js';
import { policyStamp } from './office-modul-activation.js';
import {
  fitsModelInput,
  officeModelAuthorization,
  officeModelEnvelope,
} from './office-model-turn.js';
import { jsonValue } from './values.js';

const digest = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/u);
const targetSchema = z.strictObject({
  subject: editorChangeModelInput,
  mandateId: digestSchema,
  countries: companyCountrySelection,
});
const editorCountryContext = 'editor-country';
const lifetime = 15 * 60 * 1000;
const day = (time: number) => new Date(time).toISOString().slice(0, 10);
const blocked = { status: 'blocked' } as const;

export const editorCountryModelAuthorization = z.strictObject({
  version: z.literal(1),
  destination: z.strictObject({
    provider: z.string().min(1).max(32),
    region: z.string().min(1).max(64),
  }),
  grant: officeModelAuthorization,
});

type Identity = Pick<
  OfficeCostIdentity,
  'mandateId' | 'personId' | 'profileId'
>;
export function editorCountryModelAuthorizationId(id: Identity) {
  return digest(
    'office-editor-country-authorization-v1',
    id.mandateId,
    id.personId,
    id.profileId,
  );
}

// The consent service appends this receipt only with a matching stored quote.
export const editorCountryConfirmationKind = 'editor-model-confirmed';
export const editorCountryConfirmation = z.strictObject({
  reviewId: digestSchema,
  personId: z.string().min(1),
  ceiling: z.string().regex(/^(0|[1-9][0-9]{0,59})$/u),
  issuedAt: z.number().int().nonnegative(),
  confirmedAt: z.number().int().nonnegative(),
});
export function editorCountryConfirmationStream(id: OfficeCostIdentity) {
  return digest(
    'office-editor-country-confirmation-v1',
    id.mandateId,
    id.personId,
    id.profileId,
    id.runId,
    id.operationId,
  );
}
const countryResult = z.strictObject({
  companyCountries: companyCountrySelection,
});
function countryPatch(text: string) {
  try {
    return countryResult.safeParse(JSON.parse(text)).data;
  } catch {
    return;
  }
}

// This adapter only connects the existing editor review and cost ledger.
// The actor resolver must verify the live personal session on every call.
export function editorCountryModel(
  db: DatabaseManager,
  agents: Agents,
  resolveActor: () => Promise<Actor | null | undefined>,
  input: unknown,
) {
  const target = targetSchema.safeParse(input).data;
  if (!target) return;
  const { subject, mandateId, countries } = target;
  const context = {
    instruction:
      'Return only a JSON object with the key companyCountries and exactly the supplied ISO codes.',
    input: JSON.stringify({ companyCountries: countries }),
  };

  async function snapshot() {
    try {
      const actor = await resolveActor();
      const session = actor?.scope?.identity;
      if (
        !actor?.id ||
        actor.origin ||
        actor.via ||
        session?.principal.type !== 'user' ||
        session.principal.id !== actor.id ||
        session.keyScope
      )
        return;

      const q = db.query();
      const grants = await grantSnapshot(q, actor.id);
      const access = await mandateAccess(q, actor);
      // This purpose is limited to the exact native mandate owned by the
      // person. Personal namespaces and delegated mandates grant no budget.
      const mandate = access.read.find(
        ({ id, ownerId }) => id === mandateId && ownerId === actor.id,
      );
      const tables = await officeTables(actor);
      if (
        !mandate ||
        !tables.some(
          ({ entity, read }) =>
            entity === 'companies' && read.includes('country'),
        )
      )
        return;

      const identity = {
        mandateId,
        personId: actor.id,
        profileId: subject.profileId,
        runId: editorChangeModelRunId(
          subject,
          countrySelectionIntent,
          countries,
        ),
        operationId: subject.operationId,
      };
      const profile = await q
        .selectFrom('officeProfileData')
        .select('revision')
        .where('ownerId', '=', actor.id)
        .where('profileId', '=', subject.profileId)
        .executeTakeFirst();
      const flow = await q
        .selectFrom('officeFlowVersions')
        .select(['id', 'revision', 'definition', 'savedAt'])
        .where('ownerId', '=', actor.id)
        .where('flowId', '=', subject.flowId)
        .orderBy('revision', 'desc')
        .executeTakeFirst();
      const state = await q
        .selectFrom('officeFlowStates')
        .select(['revision', 'sequence', 'state'])
        .where('ownerId', '=', actor.id)
        .where('flowId', '=', subject.flowId)
        .orderBy('sequence', 'desc')
        .executeTakeFirst();
      const definition = flowDefinition.safeParse(
        jsonValue(flow?.definition),
      ).data;
      if (
        !profile ||
        !flow ||
        Number(flow.revision) !== subject.baseRevision ||
        state?.state === 'archived' ||
        Number(state?.sequence ?? 0) !== subject.sequence ||
        definition?.profileId !== subject.profileId ||
        !definition.sourceSettings ||
        !narrowsCompanyCountries(
          definition.sourceSettings.companyCountries,
          countries,
        ) ||
        !flowDefinition.safeParse({
          ...definition,
          sourceSettings: {
            ...definition.sourceSettings,
            companyCountries: countries,
          },
        }).success ||
        (definition.start !== subject.start &&
          !(definition.start === 'both' && subject.start === 'manual'))
      )
        return;

      const rights = await q
        .selectFrom('userPreferences')
        .select('id')
        .where('userId', '=', actor.id)
        .where('key', '=', profileRightsKey(subject.profileId))
        .executeTakeFirst();
      if (
        !rights ||
        !(await profilePermits(
          { query: () => q },
          actor,
          definition,
          undefined,
          true,
        ))
      )
        return;
      const profileSettings = await policyStamp(q, actor.id, subject.profileId);

      const setting = (id: string) =>
        q
          .selectFrom('crmSettings')
          .select(['value', 'updatedAt'])
          .where('id', '=', id)
          .executeTakeFirst();
      const authorization = await setting(
        editorCountryModelAuthorizationId(identity),
      );
      const configured = editorCountryModelAuthorization.safeParse(
        jsonValue(authorization?.value),
      ).data;
      const grant = configured?.grant;
      if (
        !configured ||
        !grant ||
        grant.mandateId !== mandateId ||
        grant.personId !== actor.id ||
        grant.profileId !== subject.profileId ||
        grant.price.tools !== '0' ||
        !fitsModelInput(context, [], grant.maximum.input)
      )
        return;

      const policyRow = await setting(officeModelPolicyId('editor'));
      const policy = officeModelPolicy.safeParse(
        jsonValue(policyRow?.value),
      ).data;
      const allowed = policy?.grants.filter(
        (rule) =>
          rule.key === grant.price.modelId &&
          rule.contexts.includes(editorCountryContext) &&
          rule.dataTypes.includes('text') &&
          policy.regions.includes(rule.region),
      );
      if (
        allowed?.length !== 1 ||
        allowed[0].region !== configured.destination.region ||
        allowed[0].provider !== configured.destination.provider
      )
        return;

      const selection = await resolveOfficeModels(agents, db, {
        task: 'editor',
        context: editorCountryContext,
        tools: [],
        dataTypes: ['text'],
        allowed: [grant.price.modelId],
      });
      if (selection.status !== 'allowed' || selection.models.length !== 1)
        return;
      const [model] = selection.models;
      if (
        modelKeyOf(model) !== grant.price.modelId ||
        serviceRevoked(agents, model.modelService) ||
        (await modelServiceDisablePending(q, model.modelService))
      )
        return;
      const native = await q
        .selectFrom('agModelServices')
        .select(['provider', 'enabled', 'createdAt', 'updatedAt'])
        .where('name', '=', model.modelService)
        .executeTakeFirst();
      if (
        !native?.enabled ||
        native.provider !== configured.destination.provider
      )
        return;

      const binding = await scopedNativeEditorBinding(
        q,
        actor.id,
        subject.profileId,
        grant.price.modelId,
        'Vertrieb',
      );
      if (binding === undefined) return;

      // Native connection resolution is local and keeps credentials out of the quote.
      const connection = await agents.models.services.connectionFor(
        model,
        'chat',
      );
      if (connection.provider !== native.provider) return;

      const cost = {
        ...identity,
        price: grant.price,
        limits: grant.limits,
        maximum: { ...grant.maximum, tools: 0, retries: 0 },
      };
      return {
        actor,
        cost,
        model,
        timeoutMs: grant.timeoutMs,
        stamp: digest(
          'office-editor-country-snapshot-v1',
          target,
          context,
          grants,
          profile,
          profileSettings,
          flow,
          state,
          tables,
          authorization,
          policyRow,
          native,
          model,
          ...(binding ? [binding] : []),
        ),
      };
    } catch {
      return;
    }
  }

  type Snapshot = NonNullable<Awaited<ReturnType<typeof snapshot>>>;
  // This purpose only admits one attempt and zero tools.
  const ceilingOf = ({ cost }: Snapshot) =>
    (
      BigInt(cost.price.input) * BigInt(cost.maximum.input) +
      BigInt(cost.price.output) * BigInt(cost.maximum.output)
    ).toString();
  const reviewId = (s: Snapshot, issuedAt: number, ceiling: string) =>
    digest('office-editor-country-quote-v1', s.stamp, issuedAt, ceiling);

  // Revalidation uses the original time from a server-retained preview.
  // A new preview gets a new identity and cannot substitute for consent.
  async function preview(issuedAt = Date.now()) {
    const now = Date.now();
    if (
      !Number.isSafeInteger(issuedAt) ||
      issuedAt > now ||
      issuedAt <= now - lifetime ||
      day(now) !== day(issuedAt)
    )
      return;
    const s = await snapshot();
    if (!s) return;
    const ceiling = await previewOfficeCost(db, s.cost).catch(() => null);
    if (
      !ceiling ||
      ceiling !== ceilingOf(s) ||
      s.stamp !== (await snapshot())?.stamp ||
      day(Date.now()) !== day(issuedAt) ||
      Date.now() >= issuedAt + lifetime
    )
      return;
    const { personId, runId } = s.cost;
    return {
      subject,
      mandateId,
      countries,
      personId,
      runId,
      ceiling,
      issuedAt,
      expiresAt: issuedAt + lifetime,
      modelId: s.cost.price.modelId,
      priceVersion: s.cost.price.version,
      reviewId: reviewId(s, issuedAt, ceiling),
    };
  }

  const active = (issuedAt: number, time = Date.now()) =>
    time < issuedAt + lifetime && day(time) === day(issuedAt);

  async function approved(expectedReviewId?: string, lookup = false) {
    const s = await snapshot();
    if (!s) return;
    const head = await ledgerHead(
      db.query(),
      editorCountryConfirmationStream(s.cost),
    );
    const approval = editorCountryConfirmation.safeParse(head?.entry).data;
    const time = Date.now();
    if (
      head?.kind !== editorCountryConfirmationKind ||
      head.revision !== 1 ||
      !approval ||
      approval.personId !== s.actor.id ||
      (expectedReviewId !== undefined &&
        approval.reviewId !== expectedReviewId) ||
      approval.confirmedAt < approval.issuedAt ||
      approval.confirmedAt > time ||
      !active(approval.issuedAt, approval.confirmedAt) ||
      (!lookup && !active(approval.issuedAt, time)) ||
      approval.ceiling !== ceilingOf(s) ||
      approval.reviewId !== reviewId(s, approval.issuedAt, approval.ceiling)
    )
      return;
    return { ...s, approval };
  }

  async function suggest(signal: AbortSignal, expectedReviewId?: string) {
    if (signal.aborted) return blocked;
    const initial = await approved(expectedReviewId, true);
    if (!initial) return blocked;
    const current = () => approved(initial.approval.reviewId);
    const editor = await prepareOfficeEditorChange(
      db,
      initial.actor,
      mandateId,
      await bindGrants(db.query(), initial.actor.id),
    );
    const notDispatched = {
      text: undefined,
      usage: { input: 0, output: 0, tools: 0 },
    };
    const dispatchDenied = new Error(
      'Editor model consent changed before dispatch.',
    );
    const result = await editor.suggest(
      subject,
      {
        resolve: async () => {
          const fresh = await current();
          return fresh && { cost: fresh.cost, stamp: fresh.approval.reviewId };
        },
        acceptInput: (documents) => documents.length === 0,
        ask: async ({ modelId, maximum, signal: outer }) => {
          const fresh = await current();
          if (!fresh || outer.aborted || modelId !== fresh.cost.price.modelId)
            return notDispatched;
          const handle = await agents.models.gateway.languageModel(fresh.model);
          if (typeof handle === 'string') return notDispatched;
          try {
            const result = await generateText({
              model: wrapLanguageModel({
                model: handle,
                middleware: {
                  wrapGenerate: async ({ doGenerate, params }) => {
                    if (params.abortSignal?.aborted || !(await current()))
                      throw dispatchDenied;
                    return doGenerate();
                  },
                },
              }),
              ...officeModelEnvelope(context, []),
              maxRetries: 0,
              maxOutputTokens: maximum.output,
              abortSignal: AbortSignal.any([
                outer,
                AbortSignal.timeout(fresh.timeoutMs),
              ]),
            });
            const patch =
              result.finishReason === 'stop' && !result.toolCalls.length
                ? countryPatch(result.text)
                : undefined;
            return {
              text: patch ? JSON.stringify(patch) : undefined,
              usage: {
                input: result.totalUsage.inputTokens,
                output: result.totalUsage.outputTokens,
                tools: 0,
              },
            };
          } catch (error) {
            if (error === dispatchDenied) return notDispatched;
            throw error;
          }
        },
      },
      signal,
      'configured',
      countries,
    );
    // An expired confirmation can recover already recorded evidence. It
    // cannot reserve again; the port resolver requires current consent.
    if (!(await approved(initial.approval.reviewId, true)) || signal.aborted)
      return blocked;
    if (result.status === 'blocked' && !active(initial.approval.issuedAt)) {
      const receipt = await readOfficeCost(db, initial.cost);
      return receipt ? { status: 'replay' as const, receipt } : blocked;
    }
    return result;
  }
  return { preview, suggest };
}
