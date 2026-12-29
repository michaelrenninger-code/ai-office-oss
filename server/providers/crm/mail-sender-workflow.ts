import { randomUUID } from 'node:crypto';
import type { DatabaseManager } from '@nocobase/db';
import type { Actor } from './authorization.js';
import { bindGrants, type GrantCheck } from './grant-snapshot.js';
import {
  senderReadScope,
  type SenderComparison,
  type SenderReviewPort,
} from './mail-sender-specialist.js';
import { listOfficeFlows } from './office-flows.js';
import { policyStamp } from './office-modul-activation.js';
import { readProfile } from './office-profile.js';
import { listTrials } from './office-trials.js';
import { CrmError } from './schema.js';

type Grant = NonNullable<Awaited<ReturnType<SenderReviewPort['access']>>> & {
  flowId: string;
  flowRevision: number;
  expiresAt: number;
};

// Only a previously authorized server decision may supply these fields.
// No HTTP setter, preference fallback, implicit renewal or shared default.
export function senderAuthority(
  sessionId: string,
  decision: Omit<Grant, 'revision'>,
) {
  const grant = Object.freeze({ ...decision, revision: randomUUID() });
  let revoked = false;
  return {
    revoke() {
      revoked = true;
    },
    async access(actorId: string, session: string) {
      if (
        !revoked &&
        sessionId &&
        session === sessionId &&
        grant.actorId === actorId &&
        Number.isSafeInteger(grant.expiresAt) &&
        grant.expiresAt > Date.now()
      )
        return grant;
    },
  };
}

// Installed by the server only. The runner receives a fresh event and opaque
// evidence. It must return the validated comparison, never a final decision.
export type SenderWorkflow = {
  access: (actorId: string, sessionId: string) => Promise<Grant | undefined>;
  execute: (
    input: {
      eventId: string;
      flowId: string;
      revision: number;
      profileId: string;
      trigger: 'manual';
      source: string;
    },
    brief: Parameters<SenderComparison>[0],
    check: GrantCheck,
    signal: AbortSignal,
  ) => Promise<string | undefined>;
};

export async function bindSenderWorkflow(
  db: DatabaseManager,
  actor: Actor,
  sessionId: string,
  profileId: string | undefined,
  accountId: string,
  workflow: SenderWorkflow,
  verifySession: () => Promise<void>,
) {
  const grantCheck = await bindGrants(db.query(), actor.id);
  async function current() {
    const value = await workflow.access(actor.id, sessionId);
    if (
      !value ||
      !Number.isSafeInteger(value.expiresAt) ||
      value.expiresAt <= Date.now()
    )
      throw new CrmError('forbidden', 403);
    const grant = { ...value };
    const scope = await senderReadScope(
      { access: async () => grant },
      actor.id,
      sessionId,
      profileId,
      accountId,
    );
    return {
      grant,
      key: JSON.stringify([
        scope,
        grant.flowId,
        grant.flowRevision,
        grant.expiresAt,
      ]),
    };
  }
  const { grant, key } = await current();
  const target = {
    profileId: grant.profileId,
    flowId: grant.flowId,
    revision: grant.flowRevision,
  };
  const check: GrantCheck = async (query) => {
    await grantCheck(query);
    if ((await current()).key !== key) throw new CrmError('forbidden', 403);
  };
  async function scope() {
    await verifySession();
    await check(db.query());
    const versions = (await listOfficeFlows(db, actor)).filter(
      (v) => v.flowId === target.flowId,
    );
    const saved = versions.find((v) => v.revision === target.revision);
    if (
      !saved ||
      saved.archived ||
      versions.some((v) => v.active || v.revision > target.revision) ||
      saved.definition.profileId !== target.profileId ||
      saved.definition.start !== 'manual' ||
      saved.definition.kind !== 'workflow' ||
      saved.definition.goals.length !== 1 ||
      saved.definition.goals[0] !== 'O1' ||
      saved.definition.outputSettings?.review !== 'Einzeln' ||
      saved.definition.sourceSettings?.parts.length
    )
      throw new CrmError('forbidden', 403);
    const profile = await readProfile(db, actor, target.profileId);
    const policy = await policyStamp(db.query(), actor.id, target.profileId);
    return JSON.stringify([key, saved.sequence, profile.revision, policy]);
  }
  const binding = await scope();
  const compare: SenderComparison = async (brief, signal) => {
    if (signal.aborted || (await scope()) !== binding)
      throw new CrmError('conflict', 409);
    const eventId = randomUUID();
    const comparison = await workflow.execute(
      { ...target, trigger: 'manual', eventId, source: brief.source },
      brief,
      check,
      signal,
    );
    if (!comparison || signal.aborted) return;
    if ((await scope()) !== binding) throw new CrmError('conflict', 409);
    const reports = await listTrials(db, actor, target, eventId);
    const report = reports[0];
    if (
      reports.length !== 1 ||
      report.eventId !== eventId ||
      report.status !== 'completed' ||
      report.outputs.length !== 1
    )
      return;
    const output = report.outputs[0];
    if (
      output.goal !== 'O1' ||
      output.channel !== 'Bericht' ||
      output.text !== comparison
    )
      return;
    try {
      return JSON.parse(output.text) as unknown;
    } catch {
      return;
    }
  };
  return { binding, scope, compare };
}
