import { auditOfficeCandidate } from './office-b-auditor.js';
import { officeAnswer, officeBinding } from './office-b-contract.js';
import { proposeOfficeCountryChange } from './office-b-developer.js';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  isUniqueConstraintViolation,
  type DatabaseManager,
  type QueryAdapter,
} from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { grantSnapshot, type GrantCheck } from './grant-snapshot.js';
import { officeTables } from './office-audit.js';
import { auditorCases, auditorSuite } from './office-auditor-cases.js';
import { auditDependencies } from './office-dependency-catalog.js';
import {
  companyCountries,
  companyCountrySelection,
  narrowsCompanyCountries,
  sameCompanyCountrySelection,
  type CompanyCountries,
  companyCountryProbes,
  countryProbe,
} from './office-editor-country.js';
import {
  editorTransaction,
  fenceFlow,
  recordEditorRevision,
} from './office-editor-ledger.js';
import { ledgerHead } from './office-editor-store.js';
import { flowDefinition } from './office-flows.js';
import { profilePermits, profileRightsKey } from './office-grants.js';
import { sheet, usesKnowledge } from './office-knowledge.js';
import { manualModelTurn } from './office-manual-model.js';
import { policyStamp } from './office-modul-activation.js';
import { previewDraft } from './office-preview.js';
import { CrmError } from './schema.js';
import { excluded } from './office-source.js';
import { jsonValue } from './values.js';

export const countryDialogInput = z.strictObject({
  flowId: z.uuid(),
  profileId: z.uuid(),
  revision: z.number().int().positive(),
  answer: officeAnswer.optional(),
});
const question = z.object({
  id: z.string(),
  revision: z.number(),
  prompt: z.string(),
  options: z.array(z.object({ id: z.string(), label: z.string() })),
});
export const countryDialogResult = z.union([
  z.object({ status: z.enum(['question', 'conflict']), question }),
  z.object({ status: z.literal('invalid') }),
  z.object({
    status: z.literal('proposal'),
    proposal: z.object({
      binding: officeBinding,
      scope: z.array(z.string()),
      changes: z.array(
        z.object({
          fieldId: z.string(),
          values: z.array(z.string()),
          missing: z.literal('exclude'),
        }),
      ),
    }),
  }),
]);

const subject = z.strictObject({
  operationId: z.uuid(),
  flowId: z.uuid(),
  profileId: z.uuid(),
  baseRevision: z.number().int().min(1).max(2147483646),
  sequence: z.number().int().min(0).max(2147483647),
  start: z.enum(['manual', 'dialog']),
});
const originalPatch = z.union([
  z.strictObject({ sourceFilter: z.string().trim().min(1).max(140) }),
  z.strictObject({ sourceExclusion: z.string().trim().min(1).max(140) }),
  z.strictObject({ companyCountries }),
]);
const selectionPatch = z.strictObject({
  countrySelection: companyCountrySelection,
});
const patch = z.union([originalPatch, selectionPatch]);
type Patch = z.infer<typeof patch>;
const probe = z.object({
  source: z.string(),
  before: z.boolean(),
  after: z.boolean(),
});
const reach = z.object({ retained: probe, newlyExcluded: probe });
const keyInput = z.strictObject({ operationId: z.uuid() });
const decision = keyInput.extend({
  revision: z.number().int().min(1).max(3),
});
export const editorChangeModelInput = subject;
export const countryEditorIntent = 'restrictCompanyCountriesDEAT';
export const countrySelectionIntent = 'restrictCompanyCountrySelection';
export const editorCountrySuggestionInput = z.strictObject({
  owner: z.string().min(1),
  request: z.discriminatedUnion('intent', [
    subject.extend({ intent: z.literal(countryEditorIntent) }),
    subject.extend({
      intent: z.literal(countrySelectionIntent),
      countries: companyCountrySelection,
    }),
  ]),
});
export const editorChangeCommand = z.discriminatedUnion('action', [
  subject.extend({ action: z.literal('check'), patch }),
  keyInput.extend({ action: z.literal('status') }),
  decision.extend({ action: z.literal('confirm'), confirm: z.literal(true) }),
  decision.extend({ action: z.literal('execute') }),
  decision.extend({ action: z.literal('cancel') }),
]);
const checkReport = z.object({
  suite: z.number().int().positive(),
  passed: z.boolean(),
  cases: z.array(
    z.object({
      id: z.enum(auditorSuite.cases),
      passed: z.boolean().nullable(),
    }),
  ),
});
export const editorChangeResult = z.object({
  ...subject.shape,
  revision: z.number().int().positive(),
  status: z.enum([
    'checked',
    'rejected',
    'confirmed',
    'completed',
    'cancelled',
  ]),
  before: z.string(),
  after: z.string(),
  audit: checkReport,
  changeType: z.enum(['sourceExclusion', 'companyCountries']).optional(),
  reach: reach.optional(),
  countryReach: z.array(countryProbe).min(2).max(5).optional(),
  countrySelection: companyCountrySelection.optional(),
  previousCountries: companyCountrySelection.optional(),
  modelCost: z
    .object({
      maximum: z.string().regex(/^\d+$/),
      charged: z.string().regex(/^\d+$/),
    })
    .optional(),
  expiresAt: z.number().int(),
  receipt: z
    .object({
      flowId: z.uuid(),
      revision: z.number().int().positive(),
      savedAt: z.iso.datetime(),
    })
    .optional(),
});
const countryProposalSource = z.enum(['simulation', 'configured']);
type CountryProposalSource = z.infer<typeof countryProposalSource>;
const entrySchema = editorChangeResult
  .extend({
    stamp: z.string(),
    countryProposal: countryProposalSource.optional(),
  })
  .strict();
export const editorCountrySuggestionResult = z.union([
  z.strictObject({
    status: z.literal('review'),
    source: countryProposalSource,
    result: editorChangeResult,
  }),
  z.strictObject({
    status: z.enum([
      'unavailable',
      'blocked',
      'invalid',
      'pending',
      'replay',
      'budget',
    ]),
  }),
]);
type Entry = z.infer<typeof entrySchema>;
type Subject = z.infer<typeof subject>;
type Command = z.infer<typeof editorChangeCommand>;
type ModelPort = Parameters<typeof manualModelTurn>[1];
// Supply this resolver only from trusted server configuration. The port
// must revalidate provider authorization and limits in every resolve() call.
// The input contains no CRM data, saved instructions or caller-supplied prompt.
export type EditorCountryModelResolver = (request: {
  personId: string;
  mandateId: string;
  runId: string;
  request: z.infer<typeof editorCountrySuggestionInput>['request'];
}) => Promise<
  | {
      source: CountryProposalSource;
      port: ModelPort;
    }
  | undefined
>;
const confirmationLifetime = 15 * 60 * 1000;

const digest = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const normalize = (value: string) => value.toLocaleLowerCase('de');
type Settings = NonNullable<z.infer<typeof flowDefinition>['sourceSettings']>;

function exclusionReach(previous: Settings, candidate: Settings) {
  // Probe the same predicate as the native trial. Event conditions and facts
  // are omitted here so each result isolates the effect of this field.
  const applies = (settings: Settings, source: string) =>
    !excluded({ ...settings, conditions: [] }, 'manual', { source });
  const retained = previous.filter || (candidate.except === '0' ? '1' : '0');
  const compare = (source: string) => ({
    source,
    before: applies(previous, source),
    after: applies(candidate, source),
  });
  return {
    retained: compare(retained),
    newlyExcluded: compare(retained + ' · ' + candidate.except),
  };
}
function conflict(): never {
  throw new CrmError('conflict', 409);
}
function deny(): never {
  throw new CrmError('forbidden', 403);
}

// Prepare per authenticated request. Scope and grant check come from the
// server context. Only an explicit execute command can write a flow version.
export async function prepareOfficeEditorChange(
  db: DatabaseManager,
  actor: Actor,
  mandateId: string,
  checkGrants: GrantCheck,
) {
  if (!actor.id || actor.origin || actor.via || !mandateId) deny();
  await checkGrants(db.query());
  const tables = await officeTables(actor);
  const owner = actor.id;
  // officeTables has already authorized settings access. Nested readers can
  // reuse that decision inside SQLite while the transaction rechecks grants.
  const readerActor = {
    ...actor,
    capabilities: { ...actor.capabilities, 'settings.manage': true },
  };
  const stream = (id: string) =>
    digest('office-editor-change', mandateId, owner, id);
  const reader = (q: QueryAdapter) => ({ query: () => q });
  const transaction = <T>(work: (q: QueryAdapter) => Promise<T>) =>
    editorTransaction(db, actor, mandateId, async (q) => {
      await checkGrants(q);
      const result = await work(q);
      await checkGrants(q);
      return result;
    });

  const authorizeProfile = async (
    q: QueryAdapter,
    definition: z.infer<typeof flowDefinition>,
  ) => {
    const rights = await q
      .selectFrom('userPreferences')
      .select(['id', 'value', 'updatedAt'])
      .where('userId', '=', owner)
      .where('key', '=', profileRightsKey(definition.profileId))
      .executeTakeFirst();
    if (
      !rights ||
      !(await profilePermits(
        reader(q),
        readerActor,
        definition,
        undefined,
        true,
      ))
    )
      deny();
    if (
      usesKnowledge(definition) &&
      !(await sheet(reader(q), readerActor, definition))
    )
      deny();
    return rights;
  };

  async function version(q: QueryAdapter, flowId: string, revision?: number) {
    const query = q
      .selectFrom('officeFlowVersions')
      .select(['id', 'revision', 'definition', 'savedAt'])
      .where('ownerId', '=', owner)
      .where('flowId', '=', flowId);
    return (
      revision === undefined
        ? query.orderBy('revision', 'desc')
        : query.where('revision', '=', revision)
    ).executeTakeFirst();
  }

  async function base(q: QueryAdapter, input: Subject) {
    const row = await version(q, input.flowId);
    if (!row || Number(row.revision) !== input.baseRevision) conflict();
    const d = flowDefinition.parse(jsonValue(row.definition));
    const settings = d.sourceSettings;
    if (
      d.profileId !== input.profileId ||
      !settings ||
      !(
        d.start === input.start ||
        (d.start === 'both' && input.start === 'manual')
      )
    )
      deny();
    const state = await q
      .selectFrom('officeFlowStates')
      .select(['state', 'sequence', 'revision'])
      .where('ownerId', '=', owner)
      .where('flowId', '=', input.flowId)
      .orderBy('sequence', 'desc')
      .executeTakeFirst();
    if (
      Number(state?.sequence ?? 0) !== input.sequence ||
      state?.state === 'archived'
    )
      conflict();
    const rights = await authorizeProfile(q, d);
    const stamp = digest(
      input,
      row,
      state,
      rights,
      tables,
      await grantSnapshot(q, owner),
      await policyStamp(q, owner, input.profileId),
    );
    return { d, settings, stamp };
  }

  function canReadCompanyCountry() {
    return tables.some(
      (table) => table.entity === 'companies' && table.read.includes('country'),
    );
  }

  async function inspect(q: QueryAdapter, input: Subject, change: Patch) {
    const { d, settings, stamp } = await base(q, input);
    const selection =
      'countrySelection' in change ? change.countrySelection : undefined;
    const countries =
      'companyCountries' in change ? change.companyCountries : selection;
    const addition = 'sourceExclusion' in change;
    const before = countries
      ? (settings.companyCountries?.join(', ') ?? '')
      : addition
        ? settings.except
        : settings.filter;
    const after = countries
      ? countries.join(', ')
      : addition
        ? change.sourceExclusion
        : 'sourceFilter' in change
          ? change.sourceFilter
          : '';
    // An existing list can only be narrowed through explicit selection.
    if (countries) {
      if (
        selection
          ? !narrowsCompanyCountries(settings.companyCountries, selection)
          : !!settings.companyCountries
      )
        conflict();
      if (!canReadCompanyCountry()) deny();
    } else if (
      addition
        ? before !== ''
        : normalize(before) === normalize(after) ||
          !normalize(after).includes(normalize(before))
    )
      conflict();
    const updated = applyPatch(settings, change);
    const parsed = flowDefinition.safeParse({ ...d, sourceSettings: updated });
    if (!parsed.success) conflict();
    const candidate = parsed.data;
    // A positive audit cannot authorize a different target, step or trigger.
    if (!isDeepStrictEqual(candidate, { ...d, sourceSettings: updated }))
      conflict();
    const reach = addition ? exclusionReach(settings, updated) : undefined;
    const countryReach = countries
      ? companyCountryProbes(countries, settings.companyCountries)
      : undefined;
    const narrows =
      (!reach ||
        (reach.retained.before &&
          reach.retained.after &&
          reach.newlyExcluded.before &&
          !reach.newlyExcluded.after)) &&
      (!countryReach ||
        (countryReach.some(({ before, after }) => before && !after) &&
          countryReach.some(({ before, after }) => before && after) &&
          countryReach.every(
            ({ country, before, after }) =>
              (!after || before) &&
              after === (country !== null && countries?.includes(country)),
          )));
    const preview = await previewDraft(
      reader(q),
      readerActor,
      candidate,
      true,
      tables,
    );
    const knowledge = await sheet(reader(q), readerActor, candidate);
    const dependencies = await auditDependencies(
      q,
      readerActor,
      input.flowId,
      candidate,
      tables,
    );
    const cases = auditorCases(
      candidate,
      input.flowId,
      input.baseRevision + 1,
      preview.ok && dependencies.current,
      !usesKnowledge(candidate) || !!knowledge,
    );
    const audit = {
      suite: auditorSuite.version,
      passed: narrows && cases.every((c) => c.passed !== false),
      cases,
    };
    return {
      before,
      after,
      candidate,
      audit,
      evidence: countryReach
        ? {
            changeType: 'companyCountries' as const,
            countryReach,
            ...(selection
              ? {
                  countrySelection: selection,
                  previousCountries: settings.companyCountries,
                }
              : {}),
          }
        : reach
          ? { changeType: 'sourceExclusion' as const, reach }
          : {},
      baseStamp: stamp,
      stamp: digest(
        stamp,
        candidate,
        dependencies.snapshot,
        knowledge,
        audit,
        ...(countryReach ? [countryReach] : reach ? [reach] : []),
      ),
    };
  }

  async function load(q: QueryAdapter, operationId: string) {
    const row = await ledgerHead(q, stream(operationId));
    if (!row) return;
    const state = entrySchema.parse(row.entry);
    if (
      state.revision !== row.revision ||
      state.status !== row.kind ||
      state.operationId !== operationId
    )
      conflict();
    const original = await version(q, state.flowId, state.baseRevision);
    if (!original) conflict();
    const definition = flowDefinition.parse(jsonValue(original.definition));
    if (definition.profileId !== state.profileId) deny();
    await authorizeProfile(q, definition);
    if (state.changeType === 'companyCountries' && !canReadCompanyCountry())
      deny();
    if (state.status === 'completed') {
      const receipt = state.receipt;
      if (
        !receipt ||
        receipt.flowId !== state.flowId ||
        receipt.revision !== state.baseRevision + 1 ||
        !definition.sourceSettings
      )
        conflict();
      const saved = await version(q, state.flowId, receipt.revision);
      const expected = {
        ...definition,
        sourceSettings: applyPatch(
          definition.sourceSettings,
          restorePatch(state),
        ),
      };
      if (
        !saved ||
        saved.savedAt !== receipt.savedAt ||
        !isDeepStrictEqual(jsonValue(saved.definition), expected)
      )
        conflict();
    }
    return state;
  }

  async function write(q: QueryAdapter, state: Entry) {
    await recordEditorRevision(
      q,
      stream(state.operationId),
      state.revision,
      state.status,
      state,
    );
    return editorChangeResult.parse(state);
  }

  async function fence(q: QueryAdapter, input: Subject) {
    await fenceFlow(q, owner, 'profile:' + input.profileId);
    await fenceFlow(q, owner, input.flowId);
  }

  async function check(
    input: Subject,
    change: Patch,
    model?: {
      stamp: string;
      signal: AbortSignal;
      countryProposal?: CountryProposalSource;
      cost?: z.infer<typeof editorChangeResult>['modelCost'];
    },
  ) {
    return transaction(async (q) => {
      await fence(q, input);
      const previous = await load(q, input.operationId);
      if (previous) {
        if (
          !isDeepStrictEqual(pickSubject(previous), input) ||
          !isDeepStrictEqual(restorePatch(previous), change) ||
          previous.countryProposal !== model?.countryProposal
        )
          conflict();
        return editorChangeResult.parse(previous);
      }
      const reviewed = await inspect(q, input, change);
      if (model && (model.signal.aborted || reviewed.baseStamp !== model.stamp))
        conflict();
      return write(q, {
        ...input,
        revision: 1,
        status: reviewed.audit.passed ? 'checked' : 'rejected',
        before: reviewed.before,
        after: reviewed.after,
        ...reviewed.evidence,
        countryProposal: model?.countryProposal,
        modelCost: model?.cost,
        audit: reviewed.audit,
        stamp: reviewed.stamp,
        expiresAt: Date.now() + confirmationLifetime,
      });
    });
  }

  async function command(raw: Command) {
    const input = editorChangeCommand.parse(raw);
    if (input.action === 'check') {
      const { action: _, patch: change, ...target } = input;
      return check(target, change);
    }
    return transaction(async (q) => {
      const state = await load(q, input.operationId);
      if (!state) deny();
      if (input.action === 'status') return editorChangeResult.parse(state);
      if (
        input.revision === state.revision - 1 &&
        ((input.action === 'confirm' && state.status === 'confirmed') ||
          (input.action === 'execute' && state.status === 'completed') ||
          (input.action === 'cancel' && state.status === 'cancelled'))
      )
        return editorChangeResult.parse(state);
      if (
        input.revision !== state.revision ||
        state.status === 'completed' ||
        state.status === 'cancelled'
      )
        conflict();
      if (input.action === 'cancel')
        return write(q, {
          ...state,
          revision: state.revision + 1,
          status: 'cancelled',
        });
      if (
        Date.now() >= state.expiresAt ||
        state.status !== (input.action === 'confirm' ? 'checked' : 'confirmed')
      )
        conflict();
      const target = pickSubject(state);
      await fence(q, target);
      const reviewed = await inspect(q, target, restorePatch(state));
      if (!reviewed.audit.passed || reviewed.stamp !== state.stamp) conflict();
      if (input.action === 'confirm')
        return write(q, {
          ...state,
          revision: state.revision + 1,
          status: 'confirmed',
        });

      const receipt = {
        flowId: state.flowId,
        revision: state.baseRevision + 1,
        savedAt: new Date().toISOString(),
      };
      // The audited patch changes one source predicate. All existing
      // dependency stamps were verified against the candidate by saved preview.
      try {
        await q
          .insertInto('officeFlowVersions')
          .values({
            ...receipt,
            id: randomUUID(),
            ownerId: owner,
            definition: JSON.stringify(reviewed.candidate),
          })
          .execute();
      } catch (error) {
        if (isUniqueConstraintViolation(error)) conflict();
        throw error;
      }
      return write(q, {
        ...state,
        revision: state.revision + 1,
        status: 'completed',
        receipt,
      });
    });
  }

  // Trusted model adapter. No tools, no retries and only the checked patch
  // schema can enter the ledger. A missing provider leaves manual checks usable.
  async function suggest(
    raw: Subject,
    port: ModelPort | undefined,
    signal: AbortSignal,
    countryProposal?: CountryProposalSource,
    selectedCountries?: CompanyCountries,
  ) {
    const input = editorChangeModelInput.parse(raw);
    if (!port || signal.aborted || (countryProposal && port.knowledge))
      return { status: 'blocked' } as const;
    const selection =
      selectedCountries === undefined
        ? undefined
        : companyCountrySelection.parse(selectedCountries);
    if (selection && !countryProposal) deny();
    const runId = editorChangeModelRunId(
      input,
      selection
        ? countrySelectionIntent
        : countryProposal
          ? countryEditorIntent
          : undefined,
      selection,
    );
    const current = await transaction(async (q) => {
      const saved = await load(q, input.operationId);
      if (saved) {
        if (
          !isDeepStrictEqual(pickSubject(saved), input) ||
          saved.countryProposal !== countryProposal ||
          (countryProposal && saved.changeType !== 'companyCountries') ||
          !sameCompanyCountrySelection(saved.countrySelection, selection)
        )
          conflict();
        return { status: 'saved' as const, saved };
      }
      const live = await base(q, input);
      if (countryProposal) {
        if (!canReadCompanyCountry()) deny();
        if (
          (selection
            ? !narrowsCompanyCountries(
                live.settings.companyCountries,
                selection,
              )
            : !!live.settings.companyCountries) ||
          !flowDefinition.safeParse({
            ...live.d,
            sourceSettings: {
              ...live.settings,
              companyCountries: selection ?? ['DE', 'AT'],
            },
          }).success
        )
          conflict();
      }
      return { status: 'new' as const, stamp: live.stamp };
    });
    if (current.status === 'saved')
      return {
        status: 'review',
        result: editorChangeResult.parse(current.saved),
      } as const;
    const turn = await manualModelTurn(
      db,
      {
        ...port,
        resolve: async () => {
          const binding = await port.resolve();
          if (!binding?.stamp) return;
          const { cost } = binding;
          if (
            cost.mandateId !== mandateId ||
            cost.personId !== owner ||
            cost.profileId !== input.profileId ||
            cost.runId !== runId ||
            cost.operationId !== input.operationId ||
            cost.maximum.tools !== 0 ||
            cost.maximum.retries !== 0 ||
            (countryProposal && binding.knowledgeVersion !== undefined)
          )
            return;
          const live = await transaction((q) => base(q, input));
          if (live.stamp !== current.stamp) return;
          return { ...binding, stamp: digest(binding.stamp, live.stamp) };
        },
      },
      signal,
    );
    if (turn.status !== 'ready') return turn;
    let value: unknown;
    try {
      value = JSON.parse(turn.text);
    } catch {
      return { status: 'invalid' } as const;
    }
    let change: Patch;
    if (selection) {
      const proposed = z
        .strictObject({ companyCountries: companyCountrySelection })
        .safeParse(value);
      if (
        !proposed.success ||
        !sameCompanyCountrySelection(proposed.data.companyCountries, selection)
      )
        return { status: 'invalid' } as const;
      change = { countrySelection: selection };
    } else {
      const proposed = originalPatch.safeParse(value);
      if (
        !proposed.success ||
        (countryProposal && !('companyCountries' in proposed.data))
      )
        return { status: 'invalid' } as const;
      change = proposed.data;
    }
    if (signal.aborted) return { status: 'blocked' } as const;
    return {
      status: 'review',
      result: await check(input, change, {
        stamp: current.stamp,
        signal,
        countryProposal,
        cost:
          selection && turn.receipt.charged !== null
            ? { maximum: turn.receipt.maximum, charged: turn.receipt.charged }
            : undefined,
      }),
    } as const;
  }
  // Read-only. Only the reviewed change command can write to the saved definition.
  function countryDialog(input: z.infer<typeof countryDialogInput>) {
    return transaction(async (q) => {
      const row = await version(q, input.flowId);
      if (!row || Number(row.revision) !== input.revision) conflict();
      const d = flowDefinition.parse(jsonValue(row.definition));
      if (d.profileId !== input.profileId || !canReadCompanyCountry()) deny();
      if (d.start !== 'manual' && d.start !== 'dialog') conflict();
      const state = await q
        .selectFrom('officeFlowStates')
        .select('sequence')
        .where('flowId', '=', input.flowId)
        .where('ownerId', '=', owner)
        .orderBy('sequence', 'desc')
        .executeTakeFirst();
      const subject = {
        operationId: input.flowId,
        flowId: input.flowId,
        profileId: input.profileId,
        baseRevision: input.revision,
        sequence: Number(state?.sequence ?? 0),
        start: d.start,
      };
      const review = await inspect(q, subject, {
        countrySelection: ['DE', 'AT'],
      });
      if (!review.audit.passed) conflict();
      const binding = officeBinding.parse({
        version: 1,
        actorId: owner,
        mandateId,
        profileId: d.profileId,
        kind: d.kind,
        definitionId: input.flowId,
        revision: input.revision,
        rightsId: review.baseStamp,
        dependencyId: review.stamp,
      });
      const result = countryDialogResult.parse(
        proposeOfficeCountryChange(
          {
            binding,
            countryFields: [{ id: 'company.country', label: 'Firmenland' }],
          },
          input.answer,
        ),
      );
      if (result.status === 'proposal') {
        const expected = {
          binding,
          scope: ['company.country'],
          changes: [
            {
              fieldId: 'company.country',
              values: ['DE', 'AT'],
              missing: 'exclude',
            },
          ],
        };
        const { report } = auditOfficeCandidate({
          binding,
          current: result.proposal.binding,
          expected,
          candidate: result.proposal,
          scope: expected.scope,
          auditorId: 'office.country.review.v1',
          developerId: 'office.country.proposal.v1',
          unanswered: [],
          authorized: true,
        });
        if (!report.approved || !isDeepStrictEqual(result.proposal, expected))
          conflict();
      }
      return result;
    });
  }
  return { command, suggest, countryDialog };
}

function applyPatch(settings: Settings, change: Patch): Settings {
  if ('countrySelection' in change)
    return { ...settings, companyCountries: change.countrySelection };
  if ('companyCountries' in change)
    return { ...settings, companyCountries: change.companyCountries };
  if ('sourceExclusion' in change)
    return { ...settings, except: change.sourceExclusion };
  return { ...settings, filter: change.sourceFilter };
}

function restorePatch(state: Entry): Patch {
  if (state.countrySelection)
    return { countrySelection: state.countrySelection };
  if (state.changeType === 'companyCountries')
    return { companyCountries: ['DE', 'AT'] };
  return state.changeType === 'sourceExclusion'
    ? { sourceExclusion: state.after }
    : { sourceFilter: state.after };
}

function pickSubject(state: Entry): Subject {
  const { operationId, flowId, profileId, baseRevision, sequence, start } =
    state;
  return { operationId, flowId, profileId, baseRevision, sequence, start };
}

export function editorChangeModelRunId(
  input: Subject,
  intent?: typeof countryEditorIntent | typeof countrySelectionIntent,
  selection?: CompanyCountries,
) {
  return digest(
    'office-editor-model',
    editorChangeModelInput.parse(input),
    ...(intent ? [intent] : []),
    ...(selection ? [companyCountrySelection.parse(selection)] : []),
  );
}
