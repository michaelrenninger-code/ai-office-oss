import { auditSettingsScope } from './office-flow-proposal.js';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { isUniqueConstraintViolation, type QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { type Actor, conditions, requireCapability } from './authorization.js';
import { grantSnapshot, type GrantCheck } from './grant-snapshot.js';
import { officeTables } from './office-audit.js';
import {
  evaluateOfficeAuditCases,
  auditorSuite,
} from './office-auditor-cases.js';
import { auditFlowBindings } from './office-audit-rules.js';
import { auditDependencies } from './office-dependency-catalog.js';
import { fenceFlow } from './office-editor-ledger.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { flowDefinition } from './office-flows.js';
import { profilePermits, profileRightsKey } from './office-grants.js';
import { sheet, usesKnowledge } from './office-knowledge.js';
import { policyStamp } from './office-modul-activation.js';
import { previewDraft } from './office-preview.js';
import { CrmError, entities } from './schema.js';
import { jsonValue } from './values.js';

import {
  auditorInput,
  auditorReport,
  auditorConfirmation,
} from './office-auditor-contract.js';
export {
  auditorInput,
  auditorReport,
  auditorConfirmation,
} from './office-auditor-contract.js';
type Subject = z.infer<typeof auditorInput>;
const proofReference = auditorInput.extend({ proofId: z.uuid() });
const mandateBinding = z.strictObject({
  id: z.string().min(1),
  revision: z.string().min(1),
});
// Trusted server resolver: returns the current authorized mandate ID and an
// opaque revision for its effective access. Never take it from an HTTP body.
export type AuditorMandate = (
  query: QueryAdapter,
) => Promise<z.infer<typeof mandateBinding> | undefined>;
const hash = (...values: unknown[]) =>
  createHash('sha256').update(JSON.stringify(values)).digest('hex');
function conflict(): never {
  throw new CrmError('conflict', 409);
}
function deny(): never {
  throw new CrmError('forbidden', 403);
}

async function withAuditConflict<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const code =
      error instanceof Error && 'code' in error ? String(error.code) : '';
    if (
      isUniqueConstraintViolation(error) ||
      (error instanceof Error && isUniqueConstraintViolation(error.cause)) ||
      [
        '40001',
        '40P01',
        'ER_LOCK_DEADLOCK',
        'SQLITE_BUSY',
        'SQLITE_BUSY_SNAPSHOT',
      ].includes(code)
    )
      conflict();
    throw error;
  }
}

// Prepare once per authenticated human request before opening the SQLite
// write transaction. checkGrants comes from bindGrants before actor resolution.
// Run review and consume in the same transaction as their calling receipt.
export async function prepareOfficeAuditor(
  actor: Actor,
  checkGrants: GrantCheck,
  resolveMandate?: AuditorMandate,
) {
  const identity = actor.scope?.identity;
  if (
    !actor.id ||
    actor.origin ||
    actor.via ||
    (identity &&
      (identity.principal.type !== 'user' ||
        identity.principal.id !== actor.id ||
        identity.keyScope))
  )
    deny();
  await requireCapability(actor, 'manage', 'settings');
  const decisions: NonNullable<Actor['decisions']> = {};
  for (const entity of entities) {
    for (const action of ['read', 'update']) {
      try {
        decisions[entity + '.' + action] = await conditions(
          actor,
          entity,
          action,
        );
      } catch (error) {
        if (!(error instanceof CrmError && error.status === 403)) throw error;
      }
    }
  }
  const human = {
    ...actor,
    decisions,
    capabilities: { ...actor.capabilities, 'settings.manage': true },
  };
  const tables = await officeTables(human);
  const owner = human.id;
  async function currentMandate(q: QueryAdapter) {
    if (!resolveMandate) return;
    const binding = mandateBinding.safeParse(await resolveMandate(q));
    if (!binding.success) deny();
    return binding.data;
  }

  async function inspect(
    q: QueryAdapter,
    subject: Subject,
    proofId: string,
    fence: boolean,
  ) {
    const { flowId, profileId, revision, sequence } = subject;
    await checkGrants(q);
    if (fence) {
      await fenceFlow(q, owner, 'profile:' + profileId);
      await fenceFlow(q, owner, flowId);
    }
    const mandate = await currentMandate(q);
    const version = await q
      .selectFrom('officeFlowVersions')
      .select(['id', 'revision', 'definition', 'savedAt'])
      .where('ownerId', '=', owner)
      .where('flowId', '=', flowId)
      .orderBy('revision', 'desc')
      .executeTakeFirst();
    if (!version || Number(version.revision) !== revision) conflict();
    const raw = jsonValue(version.definition);
    const parsed = flowDefinition.safeParse(raw);
    if (
      !parsed.success ||
      !isDeepStrictEqual(raw, parsed.data) ||
      parsed.data.profileId !== profileId
    )
      conflict();
    const d = parsed.data;
    const state = await q
      .selectFrom('officeFlowStates')
      .select(['sequence', 'state', 'revision'])
      .where('ownerId', '=', owner)
      .where('flowId', '=', flowId)
      .orderBy('sequence', 'desc')
      .executeTakeFirst();
    if (
      Number(state?.sequence ?? 0) !== sequence ||
      state?.state === 'archived'
    )
      conflict();
    const reader = { query: () => q };
    const rights = await q
      .selectFrom('userPreferences')
      .select(['id', 'updatedAt', 'value'])
      .where('userId', '=', owner)
      .where('key', '=', profileRightsKey(profileId))
      .executeTakeFirst();
    if (!rights || !(await profilePermits(reader, human, d, undefined, true)))
      deny();
    // Saved preview revalidates editorRevision (including service bindings),
    // knowledge and field access. Never substitute a normalized draft.
    const preview = await previewDraft(reader, human, d, true, tables);
    const knowledge = await sheet(reader, human, d);
    const dependencies = await auditDependencies(q, human, flowId, d, tables);
    const bindings = await auditFlowBindings(q, human, d, tables);
    const { cases, transcript, probes } = evaluateOfficeAuditCases(
      d,
      flowId,
      revision,
      preview.ok && dependencies.current,
      !usesKnowledge(d) || !!knowledge,
    );
    const report = auditorReport.parse({
      ...subject,
      proofId,
      suite: auditorSuite.version,
      ...(dependencies.references.length && {
        references: dependencies.references,
      }),
      passed: cases.every((c) => c.passed !== false),
      coverage: {
        modelBinding: bindings.model,
        liveModel: 'notChecked',
        scope: mandate ? 'mandate' : 'personalProfile',
        namedAgent: bindings.agent,
        automationIsolation: probes.automationIsolation,
        toolReplyRejected: probes.toolReply,
      },
      cases,
    });
    const stamp = hash(
      owner,
      mandate,
      subject,
      version.id,
      version.savedAt,
      raw,
      state,
      rights,
      await policyStamp(q, owner, profileId),
      await grantSnapshot(q, owner),
      decisions,
      tables,
      knowledge,
      await auditSettingsScope(q, human, flowId, revision, d, tables),
      dependencies.snapshot,
      bindings.snapshot,
      auditorSuite,
      transcript,
      report,
    );
    await checkGrants(q);
    if (!isDeepStrictEqual(mandate, await currentMandate(q))) conflict();
    return { report, stamp };
  }
  const stream = (flowId: string) => hash('office-auditor', owner, flowId);
  async function currentProof(
    q: QueryAdapter,
    input: z.infer<typeof proofReference>,
    fence: boolean,
  ) {
    const { proofId, ...subject } = proofReference.parse(input);
    const entry = await inspect(q, subject, proofId, fence);
    const key = stream(subject.flowId);
    const head = await ledgerHead(q, key);
    if (head?.kind !== 'audit' || !isDeepStrictEqual(head.entry, entry))
      conflict();
    return { entry, key, revision: head.revision };
  }

  return {
    // The control surface may show the result of a stored review without
    // fencing the flow, creating another proof or exposing a proof token.
    async readLatest(q: QueryAdapter, input: Subject) {
      const subject = auditorInput.parse(input);
      await checkGrants(q);
      const key = stream(subject.flowId);
      const head = await ledgerHead(q, key);
      const audit =
        head?.kind === 'audit'
          ? head.entry
          : head?.kind === 'auditConsumed'
            ? jsonValue(
                (
                  await q
                    .selectFrom('officeEditorLedger')
                    .select('entry')
                    .where('stream', '=', key)
                    .where('kind', '=', 'audit')
                    .where('revision', '=', head.revision - 1)
                    .executeTakeFirst()
                )?.entry,
              )
            : undefined;
      const saved = z.object({ report: auditorReport }).safeParse(audit)
        .data?.report;
      if (
        !saved ||
        saved.flowId !== subject.flowId ||
        saved.profileId !== subject.profileId ||
        saved.revision !== subject.revision
      )
        return;
      const result = {
        passed: saved.passed,
        cases: saved.cases,
        liveModel: saved.coverage.liveModel,
      };
      if (head?.kind !== 'audit' || saved.sequence !== subject.sequence)
        return { ...result, current: false };
      try {
        await currentProof(q, { ...subject, proofId: saved.proofId }, false);
        return { ...result, current: true };
      } catch (error) {
        if (!(error instanceof CrmError && [403, 409].includes(error.status)))
          throw error;
        // A missing profile permission can invalidate the saved review.
        // An authorization revision change still fails the whole read.
        await checkGrants(q);
        return { ...result, current: false };
      }
    },
    review(q: QueryAdapter, input: Subject) {
      return withAuditConflict(async () => {
        const subject = auditorInput.parse(input);
        const entry = await inspect(q, subject, randomUUID(), true);
        const key = stream(subject.flowId);
        const head = await ledgerHead(q, key);
        await appendLedger(q, key, (head?.revision ?? 0) + 1, 'audit', entry);
        return entry.report;
      });
    },
    // The idempotency replay handler can read the original proof only while
    // it is the current one and all evidence remains the same.
    revalidate(q: QueryAdapter, input: z.infer<typeof proofReference>) {
      return withAuditConflict(async () => {
        const current = await currentProof(q, input, false);
        return current.entry.report;
      });
    },
    // Join the same transaction as the human state change. A rollback must
    // restore the unconsumed receipt. No capability to activate or run here.
    consume(q: QueryAdapter, input: z.infer<typeof auditorConfirmation>) {
      return withAuditConflict(async () => {
        const { confirm: _, ...reference } = auditorConfirmation.parse(input);
        const { entry, key, revision } = await currentProof(q, reference, true);
        if (!entry.report.passed) conflict();
        await appendLedger(q, key, revision + 1, 'auditConsumed', {
          proofId: reference.proofId,
          confirmedBy: owner,
        });
      });
    },
  };
}
