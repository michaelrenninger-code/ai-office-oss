import { createHash } from 'node:crypto';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { inspect } from './acquisition-runs.js';
import { conditions, type Actor } from './authorization.js';
import { bindGrants } from './grant-snapshot.js';
import { CrmError, toText } from './schema.js';
import type { CrmService } from './service.js';
import { zoneOffsetMinutes } from './zone-time.js';
import { dayInZone } from './acquisition-follow-links.js';

const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const title = z.string().trim().min(1).max(100);
const common = z.strictObject({
  projectId: z.uuid(),
  profileId: z.string().min(1).max(128),
  revision: z.int().positive(),
  step: title,
  record: digest,
  confirmation: digest,
  runId: digest,
  name: title,
  date: z.iso.date(),
});
export const followRequest = z.discriminatedUnion('target', [
  common.extend({
    target: z.literal('taskProposal'),
    appointment: z
      .strictObject({
        time: z.iso.time({ precision: -1 }),
        zone: z.string().min(1).max(100),
      })
      .optional(),
  }),
  common.extend({
    target: z.literal('opportunityProposal'),
    evidence: z.string().trim().min(5).max(500),
  }),
]);
type Input = z.infer<typeof followRequest>;
const hash = (v: unknown) =>
  createHash('sha256').update(JSON.stringify(v)).digest('hex');
function conflict(): never {
  throw new CrmError('conflict', 409);
}
function deny(): never {
  throw new CrmError('forbidden', 403);
}
export function dueOn(
  day: string,
  zone: string,
  appointment?: { time: string; zone: string },
) {
  if (appointment) {
    if (appointment.zone !== zone) conflict();
    const local = Date.parse(day + 'T' + appointment.time + ':00Z');
    // A wall-clock time must identify one instant, including on DST change days.
    const offsets = new Set(
      [-1, 0, 1].map((delta) =>
        zoneOffsetMinutes(zone, new Date(local + delta * 86400000)),
      ),
    );
    const matches = [...offsets]
      .map((offset) => new Date(local - offset * 60000))
      .filter(
        (at) => at.getTime() + zoneOffsetMinutes(zone, at) * 60000 === local,
      );
    if (matches.length !== 1) conflict();
    return matches[0].toISOString();
  }
  const wall = Date.parse(day + 'T23:59:59.999Z');
  const guess = wall - zoneOffsetMinutes(zone, new Date(wall)) * 60000;
  const at = new Date(wall - zoneOffsetMinutes(zone, new Date(guess)) * 60000);
  if (dayInZone(zone, at) !== day) conflict();
  return at.toISOString();
}

export async function followProject(
  s: CrmService,
  a: Actor,
  input: Input,
  key?: string,
  onReplay?: () => void,
) {
  if (!key) throw new CrmError('invalidInput', 400);
  const {
    target,
    name,
    date,
    runId,
    confirmation,
    projectId,
    profileId,
    revision,
    record,
    step,
  } = input;
  const entity = target === 'taskProposal' ? 'tasks' : 'opportunities';
  const verify = await bindGrants(s.database.query(), a.id);
  const id = hash([a.id, profileId, projectId, runId, target]);
  const requestHash = hash([
    name,
    date,
    input.target === 'opportunityProposal'
      ? input.evidence
      : (input.appointment ?? null),
  ]);
  async function valid(actor: Actor, q: QueryAdapter) {
    await verify(q);
    const review = await inspect(
      s,
      actor,
      { projectId, profileId, revision, record, step, action: 'preview' },
      q,
    );
    if (!review.canSave) deny();
    if (
      !review.saved ||
      review.id !== runId ||
      review.confirmation !== confirmation ||
      !review.companyId ||
      !review.mandateId
    )
      conflict();
    const proposals = review.result?.filter((r) => r.target === target);
    if (!proposals?.length || proposals.some((r) => r.blocked)) deny();
    const companyId = review.companyId;
    const { timeZone } = await s.settings(q);
    const fields =
      input.target === 'taskProposal'
        ? {
            companyId,
            name,
            dueAt: dueOn(date, timeZone, input.appointment),
            followUp: 'revisit',
          }
        : {
            companyId,
            name,
            expectedCloseAt: date,
            description: input.evidence,
            stage: 'contact',
            ...(review.contactId
              ? { contacts: [{ contactId: review.contactId, role: 'other' }] }
              : {}),
          };
    await conditions(actor, entity, 'create', fields);
    const prior = await q
      .selectFrom('officeAcqFollow')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    if (prior) {
      if (
        prior.requestHash !== requestHash ||
        prior.companyId !== companyId ||
        prior.mandateId !== review.mandateId
      )
        conflict();
      const current = await s.get(actor, entity, toText(prior.entityId), q);
      if (
        current.companyId !== companyId ||
        current.ownerId !== a.id ||
        current.name !== name ||
        (input.target === 'taskProposal'
          ? new Date(toText(current.dueAt)).valueOf() !==
            Date.parse(dueOn(date, timeZone, input.appointment))
          : toText(current.expectedCloseAt).slice(0, 10) !== date ||
            current.description !== input.evidence)
      )
        conflict();
    }
    return { companyId, mandateId: review.mandateId, fields, prior };
  }
  type Result = {
    id: string;
    name: string;
    date: string;
    target: Input['target'];
  };
  return s.mutate<Result>(
    { ...a, quiet: true },
    async (actor, q) => {
      const { companyId, mandateId, fields, prior } = await valid(actor, q);
      if (prior) return { id: toText(prior.entityId), target, name, date };
      const created = await s.save(actor, entity, fields, undefined, q);
      const readable = await s.get(actor, entity, created.id, q);
      if (
        readable.companyId !== companyId ||
        readable.ownerId !== a.id ||
        readable.name !== name
      )
        deny();
      await q
        .insertInto('officeAcqFollow')
        .values({
          id,
          ownerId: a.id,
          profileId,
          projectId,
          mandateId,
          runId,
          companyId,
          target,
          requestHash,
          entityId: created.id,
        })
        .execute();
      return { id: created.id, target, name, date };
    },
    {
      key,
      operation: 'officeAcquisition.follow',
      input,
      onReplay,
      authorize: () => verify(s.database.query()),
      authorizeReplay: async (saved) => {
        const { prior } = await valid(a, s.database.query());
        if (prior?.entityId !== saved.id) conflict();
      },
    },
  );
}
