import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { MailService } from '@nocobase/app-plugin-mail/server';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { bindGrants } from './grant-snapshot.js';
import type {
  CompletedOfficeResponse,
  isolatedOfficeResponse,
} from './office-b-response.js';
import { recordEditorRevision } from './office-editor-ledger.js';
import { ledgerHead } from './office-editor-store.js';
import type { CrmPlans } from './plans/engine.js';
import {
  matchesPlanDraft,
  planDraftCandidate,
} from './plans/mail-draft-receipt.js';
import {
  assertReplyRecipients,
  readDraftSource,
} from './plans/mail-draft-source.js';
import { recipientStamp } from './plans/mail-recipients.js';
import { CrmError } from './schema.js';
import type { CrmService } from './service.js';

type Response = Pick<
  ReturnType<typeof isolatedOfficeResponse>,
  'withCompletedResponse'
>;
type Mail = Pick<
  MailService,
  'listAccounts' | 'listIdentities' | 'getMessage' | 'saveDraft'
>;

const challengeTime = 5 * 60 * 1000;
const nativeStream = 'office-b-native-response';
const ref = z.string().min(1).max(256);
const kind = z.enum(['task', 'draft']);
type Target = z.infer<typeof kind>;
const confirmation = z.strictObject({
  target: kind,
  token: z.uuid(),
  confirmed: z.literal(true),
});
const base = {
  basis: ref,
  token: ref,
  expiresAt: z.number().int().positive(),
};
const record = z.discriminatedUnion('status', [
  z.strictObject({ ...base, status: z.literal('reviewed') }),
  z.strictObject({ ...base, status: z.literal('attempted') }),
  z.strictObject({ ...base, status: z.literal('saved'), id: ref }),
]);
type NativeRecord = z.infer<typeof record>;

function hash(...data: unknown[]) {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}
function deny(): never {
  throw new CrmError('forbidden', 403);
}
function conflict(): never {
  throw new CrmError('conflict', 409);
}
function testAddress(value: string) {
  return /\.(test|example|invalid)$/i.test(value);
}
async function load(q: QueryAdapter, stream: string) {
  const head = await ledgerHead(q, stream);
  if (!head) return;
  const entry = record.safeParse(head.entry);
  if (head.kind !== nativeStream || !entry.success) conflict();
  return { ...head, entry: entry.data };
}
function write(
  q: QueryAdapter,
  stream: string,
  revision: number,
  entry: NativeRecord,
) {
  return recordEditorRevision(q, stream, revision, nativeStream, entry);
}

// Resolve from a person-bound B2 response in a trusted, isolated test host.
// This bridge has no route, event consumer, send method, or provider transport.
export function isolatedNativeOfficeResponse(
  db: DatabaseManager,
  actor: Actor,
  response: Response,
  native: {
    plans?: Pick<CrmPlans, 'prepareOfficeTaskProposal'>;
    mail?: Mail;
    crm?: CrmService;
  },
) {
  if (
    !actor.id ||
    actor.origin ||
    actor.via ||
    actor.transaction ||
    actor.quiet ||
    actor.decisions ||
    actor.scope.identity.keyScope
  )
    deny();

  async function prepareTask(result: CompletedOfficeResponse) {
    if (!native.plans) deny();
    const proposal = result.taskProposal;
    const evidence = result.classification.evidence;
    const service = await native.plans.prepareOfficeTaskProposal(
      actor,
      {
        title: proposal.title,
        dueAt: proposal.dueAt,
        companyId: evidence.companyId,
        contactId: evidence.contactId,
        address: result.draft.recipient,
      },
      {
        agentId: result.classification.agentId,
        agentName: null,
        runId: null,
        conversationId: null,
      },
    );
    return {
      target: 'task' as const,
      basis: service.basis,
      proposal,
      persist: service.persist,
    };
  }

  async function prepareDraft(result: CompletedOfficeResponse) {
    const mail = native.mail;
    if (!mail || !native.crm || !(await actor.scope.can(MAIL_ACCESS.workspace)))
      deny();
    const draft = result.draft;
    const recipient = await recipientStamp(
      native.crm,
      actor,
      db.query(),
      { to: [draft.recipient], cc: [] },
      { entity: 'contacts', id: result.classification.evidence.contactId },
    );
    const context = { actorId: actor.id, locale: actor.locale };
    const account = (await mail.listAccounts(context)).find(
      (candidate) => candidate.id === draft.accountId,
    );
    if (
      account?.userId !== actor.id ||
      account.status !== 'active' ||
      account.provider.type !== 'synthetic' ||
      account.provider.name !== 'synthetic' ||
      !testAddress(account.address)
    )
      deny();
    const identities = (await mail.listIdentities(context, account.id)).filter(
      (identity) =>
        identity.accountId === account.id &&
        identity.canSend &&
        identity.address === account.address &&
        identity.isPrimary,
    );
    const identity = identities[0];
    if (identities.length !== 1 || !identity || !testAddress(draft.recipient))
      deny();
    const message = await mail.getMessage(context, account.id, draft.inReplyTo);
    if (
      !message?.receivedAt ||
      message.sentAt ||
      message.draft ||
      message.conversationId !== draft.threadId ||
      message.updatedAt !== result.classification.evidence.messageVersion
    )
      conflict();
    const source = await readDraftSource(
      { getMessage: async () => message },
      context,
      account.id,
      { kind: 'reply', messageId: draft.inReplyTo },
    );
    assertReplyRecipients(source, [draft.recipient]);
    const key =
      'office-b:' + hash(result.receipt, actor.id, account.id, draft.id);
    const approved = {
      from: identity.address,
      to: [draft.recipient],
      cc: [],
      subject: draft.subject,
      text: draft.text,
    };

    return {
      target: 'draft' as const,
      basis: {
        accountId: account.id,
        identityId: identity.id,
        from: identity.address,
        displayName: identity.displayName,
        source: source.check,
        recipient,
      },
      draft,
      key,
      candidate: (q: QueryAdapter) => planDraftCandidate(q, account.id, key),
      save: () =>
        mail.saveDraft(context, {
          accountId: account.id,
          identityId: identity.id,
          signatureId: null,
          to: [{ address: draft.recipient }],
          cc: [],
          bcc: [],
          subject: draft.subject,
          text: draft.text,
          draftKey: key,
          idempotencyKey: key,
          draftRevision: 1,
          inReplyToMessageId: draft.inReplyTo,
        }),
      read: async (id: string) => {
        const saved = await mail.getMessage(context, account.id, id);
        return (
          matchesPlanDraft(
            saved,
            {
              id,
              accountId: account.id,
              displayName: identity.displayName,
              key,
            },
            approved,
            source,
          ) && saved.conversationId === draft.threadId
        );
      },
    };
  }

  async function responseScope(
    target: Target,
    expected?: CompletedOfficeResponse,
  ) {
    const guard = await bindGrants(db.query(), actor.id);
    const result = await response.withCompletedResponse(async (_q, state) => {
      if (
        state.draft.ownerId !== actor.id ||
        state.taskProposal.ownerId !== actor.id ||
        (expected && !isDeepStrictEqual(state, expected))
      )
        deny();
      return state;
    });
    const stream = hash(nativeStream, actor.id, result.receipt, target);
    const transaction = <T>(run: (q: QueryAdapter) => Promise<T>) =>
      response.withCompletedResponse(async (q, current) => {
        if (!isDeepStrictEqual(result, current)) conflict();
        await guard(q);
        return run(q);
      });
    return { result, stream, transaction };
  }

  async function prepare(target: Target, expected?: CompletedOfficeResponse) {
    const scope = await responseScope(target, expected);
    const nativeTarget =
      target === 'task'
        ? await prepareTask(scope.result)
        : await prepareDraft(scope.result);
    return {
      ...scope,
      nativeTarget,
      basis: hash(scope.result, nativeTarget.basis),
    };
  }

  return {
    async inspect(target: Target) {
      const { result, stream, transaction } = await responseScope(
        kind.parse(target),
      );
      const prior = await transaction((q) => load(q, stream));
      if (!prior) return { target, status: 'unstarted' as const };
      if (prior.entry.status === 'reviewed')
        return { target, status: 'reviewed' as const };
      if (target === 'task') {
        if (prior.entry.status !== 'saved') conflict();
        const id = prior.entry.id;
        const plan = await transaction((q) =>
          q
            .selectFrom('crmPlans')
            .select('id')
            .where('id', '=', id)
            .where('proposerUserId', '=', actor.id)
            .executeTakeFirst(),
        );
        return plan
          ? { target, status: 'proposed' as const, id }
          : { target, status: 'uncertain' as const };
      }
      try {
        const draft = await prepareDraft(result);
        if (hash(result, draft.basis) !== prior.entry.basis)
          return { target, status: 'uncertain' as const };
        const id = await transaction((q) => draft.candidate(q));
        if (
          !id ||
          (prior.entry.status === 'saved' && prior.entry.id !== id) ||
          !(await draft.read(id))
        )
          return { target, status: 'uncertain' as const };
        await transaction(async () => undefined);
        return { target, status: 'saved' as const, id };
      } catch (error) {
        if (error instanceof CrmError && error.status === 403) throw error;
        return { target, status: 'uncertain' as const };
      }
    },
    async review(target: Target) {
      const prepared = await prepare(kind.parse(target));
      const { nativeTarget, stream, basis, transaction } = prepared;
      const token = randomUUID();
      const expiresAt = Date.now() + challengeTime;
      await transaction(async (q) => {
        const previous = await load(q, stream);
        if (previous && previous.entry.status !== 'reviewed') conflict();
        await write(q, stream, (previous?.revision ?? 0) + 1, {
          status: 'reviewed',
          basis,
          token: hash(token),
          expiresAt,
        });
      });
      return nativeTarget.target === 'task'
        ? {
            target: 'task' as const,
            token,
            expiresAt,
            proposal: nativeTarget.proposal,
          }
        : {
            target: 'draft' as const,
            token,
            expiresAt,
            from: nativeTarget.basis.from,
            draft: nativeTarget.draft,
          };
    },

    async confirm(raw: unknown) {
      const command = confirmation.safeParse(raw).data;
      if (!command) deny();
      const prepared = await prepare(command.target);
      const { nativeTarget, stream, basis, transaction } = prepared;
      const claim = await transaction(async (q) => {
        const prior = await load(q, stream);
        if (
          !prior ||
          prior.entry.token !== hash(command.token) ||
          prior.entry.basis !== basis
        )
          conflict();
        const current = prior.entry;
        if (current.status !== 'reviewed')
          return { fresh: false, state: current };
        if (Date.now() >= current.expiresAt) conflict();

        if (nativeTarget.target === 'task') {
          const id = await nativeTarget.persist(q);
          const stored = { ...current, status: 'saved' as const, id };
          await write(q, stream, prior.revision + 1, stored);
          return { fresh: false, state: stored };
        }

        // A pre-existing native record is not a receipt for our own attempt.
        if (await nativeTarget.candidate(q)) conflict();
        const pending = { ...current, status: 'attempted' as const };
        await write(q, stream, prior.revision + 1, pending);
        return { fresh: true, state: pending };
      });

      if (nativeTarget.target === 'task') {
        if (claim.state.status !== 'saved') conflict();
        return {
          target: 'task' as const,
          status: 'proposed' as const,
          id: claim.state.id,
        };
      }

      if (claim.fresh) {
        try {
          // Recheck the authorized source and identity after the claim and
          // immediately before calling the native, separately committing API.
          const latest = await prepare('draft', prepared.result);
          if (latest.basis !== basis || latest.nativeTarget.target !== 'draft')
            conflict();
          await latest.transaction(async (q) => {
            const active = await load(q, stream);
            if (
              active?.entry.status !== 'attempted' ||
              active.entry.token !== hash(command.token) ||
              Date.now() >= active.entry.expiresAt
            )
              conflict();
          });
          await latest.nativeTarget.save();
        } catch {
          // A lost return may have committed; never call save again.
        }
      }

      // Readback needs current grants as well. A changed or unreadable draft
      // remains uncertain and is never repaired or recreated automatically.
      const current = await prepare('draft', prepared.result);
      if (current.basis !== basis || current.nativeTarget.target !== 'draft')
        return { target: 'draft' as const, status: 'uncertain' as const };
      const id = await current.transaction((q) => nativeTarget.candidate(q));
      if (!id || !(await nativeTarget.read(id).catch(() => false)))
        return { target: 'draft' as const, status: 'uncertain' as const };
      await current.transaction(async (q) => {
        const prior = await load(q, stream);
        if (
          !prior ||
          prior.entry.basis !== basis ||
          prior.entry.status === 'reviewed'
        )
          conflict();
        if (prior.entry.status === 'saved') {
          if (prior.entry.id !== id) conflict();
          return;
        }
        await write(q, stream, prior.revision + 1, {
          ...prior.entry,
          status: 'saved',
          id,
        });
      });
      return { target: 'draft' as const, status: 'saved' as const, id };
    },
  };
}
