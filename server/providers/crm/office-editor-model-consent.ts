import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { bindGrants } from './grant-snapshot.js';
import {
  editorChangeModelInput,
  editorCountrySuggestionResult,
} from './office-editor-change.js';
import { companyCountrySelection } from './office-editor-country.js';
import {
  editorTransaction,
  recordEditorRevision,
} from './office-editor-ledger.js';
import {
  editorCountryConfirmationKind,
  editorCountryConfirmationStream,
  editorCountryModel,
} from './office-editor-model-country.js';
import { ledgerHead } from './office-editor-store.js';
import { OfficeCostError } from './office-cost-reservation.js';
import { CrmError } from './schema.js';

const digestSchema = z.string().regex(/^[a-f0-9]{64}$/u);
const target = z.strictObject({
  owner: z.string().min(1),
  mandateId: digestSchema,
  subject: editorChangeModelInput,
  countries: companyCountrySelection,
});
export const editorModelRequest = z.discriminatedUnion('action', [
  target.extend({ action: z.literal('preview') }),
  target.extend({
    action: z.literal('confirm'),
    reviewId: digestSchema,
    confirm: z.literal(true),
  }),
]);
const displayQuote = z.strictObject({
  status: z.literal('quote'),
  reviewId: digestSchema,
  modelId: z.string().min(1),
  priceVersion: z.string().min(1),
  ceiling: z.string().regex(/^(0|[1-9][0-9]{0,59})$/u),
  expiresAt: z.number().int().nonnegative(),
  countries: companyCountrySelection,
});
export const editorModelResult = z.union([
  displayQuote,
  editorCountrySuggestionResult,
]);

const storedQuote = displayQuote.extend({
  issuedAt: z.number().int().nonnegative(),
  runId: digestSchema,
});
type Quote = z.infer<typeof storedQuote>;
const consentState = z.strictObject({
  intent: digestSchema,
  quote: storedQuote,
});
const quoteKind = 'editor-model-quote';
const confirmedKind = 'editor-model-consent';
const unavailable = { status: 'blocked' } as const;

const digest = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');

function publish({ issuedAt: _time, runId: _run, ...visible }: Quote) {
  return visible;
}

type Adapter = NonNullable<ReturnType<typeof editorCountryModel>>;
async function quote(
  adapter: Adapter,
  issuedAt?: number,
): Promise<Quote | undefined> {
  const result = await adapter.preview(issuedAt);
  if (!result) return;
  const {
    reviewId,
    modelId,
    priceVersion,
    ceiling,
    expiresAt,
    issuedAt: time,
    runId,
    countries,
  } = result;
  return {
    status: 'quote',
    reviewId,
    modelId,
    priceVersion,
    ceiling,
    expiresAt,
    issuedAt: time,
    runId,
    countries,
  };
}

// resolveActor must verify the live personal session, including revocation.
// This boundary writes only the model preview and cost consent. The existing
// editor owns the separate decisions that confirm and save a proposed change.
export async function requestEditorModel(
  db: DatabaseManager,
  agents: Agents,
  resolveActor: () => Promise<Actor | null | undefined>,
  input: unknown,
  signal: AbortSignal,
): Promise<z.infer<typeof editorModelResult>> {
  const request = editorModelRequest.safeParse(input).data;
  if (!request || signal.aborted) return unavailable;
  const { owner, mandateId, subject, countries } = request;
  const currentActor = async () => {
    if (signal.aborted) return;
    const actor = await resolveActor();
    const identity = actor?.scope?.identity;
    if (
      actor?.id === owner &&
      !actor.origin &&
      !actor.via &&
      identity?.principal.type === 'user' &&
      identity.principal.id === owner &&
      !identity.keyScope
    )
      return actor;
  };
  const actor = await currentActor();
  const adapter = editorCountryModel(db, agents, currentActor, {
    mandateId,
    subject,
    countries,
  });
  if (!actor || !adapter) return unavailable;

  // A reused operation cannot substitute another mandate, profile, revision
  // or country selection. The approved cost run also binds the domain intent.
  const stream = digest(
    'office-editor-model-consent-v1',
    owner,
    subject.operationId,
  );
  const intent = digest(
    'office-editor-model-target-v1',
    owner,
    mandateId,
    subject,
    countries,
  );
  async function read(q: QueryAdapter) {
    const head = await ledgerHead(q, stream);
    if (!head) return;
    const state = consentState.safeParse(head.entry).data;
    if (
      !state ||
      state.intent !== intent ||
      (head.kind !== quoteKind && head.kind !== confirmedKind)
    )
      throw new CrmError('conflict', 409);
    return {
      revision: head.revision,
      confirmed: head.kind === confirmedKind,
      quote: state.quote,
    };
  }

  // Session authorization runs outside the SQLite connection; the write
  // transaction also fences current grants and the exact stored quote.
  try {
    const verifyGrants = await bindGrants(db.query(), owner);
    const observed = await read(db.query());
    if (request.action === 'preview') {
      if (observed?.confirmed) return unavailable;
      const retained =
        observed && (await quote(adapter, observed.quote.issuedAt));
      if (retained && isDeepStrictEqual(retained, observed?.quote))
        return publish(retained);
      const next = await quote(adapter);
      if (!next || !(await currentActor())) return unavailable;
      return await editorTransaction(db, actor, mandateId, async (q) => {
        await verifyGrants(q);
        const live = await read(q);
        if (signal.aborted || live?.confirmed || next.expiresAt <= Date.now())
          return unavailable;
        if (live && live.revision !== observed?.revision)
          return publish(live.quote);
        await recordEditorRevision(
          q,
          stream,
          (live?.revision ?? 0) + 1,
          quoteKind,
          { intent, quote: next },
        );
        return publish(next);
      });
    }

    if (!observed || observed.quote.reviewId !== request.reviewId)
      return unavailable;
    if (!observed.confirmed) {
      const reviewed = await quote(adapter, observed.quote.issuedAt);
      if (!isDeepStrictEqual(reviewed, observed.quote)) {
        // A simultaneous confirmation may already have reserved the turn,
        // making a second budget preview deliberately unavailable.
        const live = await read(db.query());
        if (!live?.confirmed || live.quote.reviewId !== request.reviewId)
          return unavailable;
      } else {
        if (!(await currentActor())) return unavailable;
        const confirmed = await editorTransaction(
          db,
          actor,
          mandateId,
          async (q) => {
            await verifyGrants(q);
            const live = await read(q);
            if (
              !live ||
              live.quote.reviewId !== request.reviewId ||
              signal.aborted
            )
              return false;
            if (live.confirmed) return true;
            const stamp = Date.now();
            if (
              stamp < live.quote.issuedAt ||
              stamp >= live.quote.expiresAt ||
              new Date(stamp).toISOString().slice(0, 10) !==
                new Date(live.quote.issuedAt).toISOString().slice(0, 10)
            )
              return false;
            await recordEditorRevision(
              q,
              stream,
              live.revision + 1,
              confirmedKind,
              { intent, quote: live.quote },
            );
            const scope = {
              personId: owner,
              mandateId,
              profileId: subject.profileId,
              operationId: subject.operationId,
              runId: live.quote.runId,
            };
            await recordEditorRevision(
              q,
              editorCountryConfirmationStream(scope),
              1,
              editorCountryConfirmationKind,
              {
                personId: owner,
                reviewId: live.quote.reviewId,
                issuedAt: live.quote.issuedAt,
                confirmedAt: stamp,
                ceiling: live.quote.ceiling,
              },
            );
            return true;
          },
        );
        if (!confirmed) return unavailable;
      }
    }

    const result = await adapter.suggest(signal, request.reviewId);
    return result.status === 'review'
      ? { ...result, source: 'configured' }
      : { status: result.status };
  } catch (error) {
    if (error instanceof OfficeCostError && error.code === 'limit')
      return { status: 'budget' };
    if (error instanceof CrmError && [403, 409].includes(error.status))
      return unavailable;
    if (error instanceof OfficeCostError && error.code === 'conflict')
      return unavailable;
    throw error;
  }
}
