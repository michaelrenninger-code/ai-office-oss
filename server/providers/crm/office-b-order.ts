import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import type { Actor } from './authorization.js';
import { officeRun, type OfficeRun } from './office-b-contract.js';
import {
  officeOrderAnswer,
  officeOrderCancellation,
  officeOrderConfirmation,
  officeOrderDocumentRequest,
  type OfficeOrderAnswer,
  type OfficeOrderCancellation,
  type OfficeOrderConfirmation,
  type OfficeOrderDocumentOutcome,
  type OfficeOrderDocumentRequest,
  type OfficeOrderOutcome,
  type OfficeOrderPreview,
} from './office-b-order-contract.js';
import {
  archiveReviewedOriginal,
  planFiles,
  type ArchiveProvider,
  type ReviewedArchiveProvider,
} from './office-beleg-adapter.js';
import {
  editorTransaction,
  fenceFlow,
  recordEditorRevision,
} from './office-editor-ledger.js';
import { ledgerHead } from './office-editor-store.js';
import { chooseName, safePart } from './office-file-rule.js';
import { readOrderDocumentText } from './office-b-order-document.js';

type Scope = Parameters<typeof planFiles>[0];
type Folder = Parameters<typeof planFiles>[3][number];
type Customer = {
  scope: Scope;
  customerNumber: string;
  label: string;
  rootId: string;
  folders: Folder[];
};
export type OfficeOrderSnapshot = {
  // The trusted loader binds the original to the current session, mandate,
  // profile grants, run event and document revision on every invocation.
  version: string;
  original: {
    tenantId: string;
    accountId: string;
    eventId: string;
    id: string;
    version: string;
    orderId: string;
    customerNumber?: string;
    name: string;
    digest: string;
    bytes: Buffer;
  };
  // Only current, authorized relationships for this original; no inferred
  // candidates derived from an email address, name, or domain.
  customers: Customer[];
};
export type OfficeOrderArchive = ReviewedArchiveProvider &
  Pick<ArchiveProvider, 'listChildren'> & {
    scope: 'synthetic';
  };
type CopyPlan = {
  scope: Scope;
  rootId: string;
  folderId: string;
  key: string;
  digest: string;
  providerId: string;
};
type State =
  | { status: 'question'; questionId: string; version: string }
  | {
      status: 'preview' | 'archived';
      preview: OfficeOrderPreview;
      plan: CopyPlan;
      version: string;
      attempted?: true;
    }
  | { status: 'cancelled' }
  | { status: 'deferred' };
const kind = 'order-archive-review';
const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const blocked = (reason: string): OfficeOrderOutcome => ({
  status: 'blocked',
  reason,
});
const conflict = (reason: string): OfficeOrderOutcome => ({
  status: 'conflict',
  reason,
});
const uncertainty: OfficeOrderOutcome = {
  status: 'uncertain',
  reason: 'readback',
};
const nameKey = (name: string) => name.normalize('NFKC').toLowerCase();

export function officeOrderReview(
  db: DatabaseManager,
  actor: Actor,
  input: OfficeRun,
  loadCurrent: (
    q: QueryAdapter,
    run: OfficeRun,
  ) => Promise<OfficeOrderSnapshot | undefined>,
  archive?: OfficeOrderArchive,
) {
  const run = officeRun.parse(input);
  const { binding, event } = run;
  const stream = hash([
    kind,
    binding.actorId,
    binding.mandateId,
    binding.profileId,
    run.runId,
  ]);

  const hasAccess = () =>
    !!archive &&
    archive.scope === 'synthetic' &&
    !!archive.id &&
    actor.id === binding.actorId &&
    run.effect.actionId === 'archive';
  const fingerprint = (row: OfficeOrderSnapshot) =>
    hash([
      run,
      row.version,
      { ...row.original, bytes: undefined },
      row.customers,
      archive?.id,
    ]);
  async function loadSource(q: QueryAdapter) {
    const snapshot = await loadCurrent(q, structuredClone(run));
    const original = snapshot?.original;
    if (
      !snapshot?.version ||
      !original ||
      original.accountId !== event.accountId ||
      original.eventId !== event.eventId ||
      !original.tenantId ||
      !original.id ||
      !original.orderId ||
      !original.version ||
      !safePart(original.name) ||
      !original.bytes.length ||
      original.bytes.length > 16 * 1024 * 1024 ||
      createHash('sha256').update(original.bytes).digest('hex') !==
        original.digest
    )
      return undefined;
    return snapshot;
  }

  function boundDocument(input: OfficeOrderDocumentRequest) {
    if (!hasAccess()) return Promise.resolve(undefined);
    return editorTransaction(db, actor, binding.mandateId, async (q) => {
      const head = await ledgerHead(q, stream);
      const state = head?.entry as State | undefined;
      if (
        head?.kind !== kind ||
        state?.status !== 'preview' ||
        state.attempted ||
        state.preview.token !== input.token ||
        state.preview.fileId !== input.fileId ||
        state.preview.fileVersion !== input.fileVersion
      )
        return undefined;
      const snapshot = await loadSource(q);
      if (!snapshot || fingerprint(snapshot) !== state.version)
        return undefined;
      return { original: snapshot.original, version: state.version };
    });
  }

  function dispatch(
    next: (context: {
      snapshot: OfficeOrderSnapshot;
      version: string;
      state: State | undefined;
      save: (state: State) => Promise<void>;
      isCurrent: () => Promise<boolean>;
    }) => Promise<OfficeOrderOutcome>,
  ) {
    if (!hasAccess()) return Promise.resolve(blocked('access'));
    return editorTransaction(db, actor, binding.mandateId, async (q) => {
      await fenceFlow(q, actor.id, stream);
      const head = await ledgerHead(q, stream);
      if (head && head.kind !== kind) return blocked('stale');
      const snapshot = await loadSource(q);
      if (!snapshot) return blocked('source');
      const version = fingerprint(snapshot);
      return next({
        snapshot,
        state: head?.entry as State | undefined,
        version,
        save: (state) =>
          recordEditorRevision(
            q,
            stream,
            (head?.revision ?? 0) + 1,
            kind,
            state,
          ),
        isCurrent: async () => {
          const latest = await loadSource(q);
          return !!latest && fingerprint(latest) === version;
        },
      });
    });
  }

  function candidates({ original, customers }: OfficeOrderSnapshot) {
    return customers.filter(
      ({ scope, customerNumber, label, rootId }) =>
        scope.tenantId === original.tenantId &&
        scope.profileId === binding.profileId &&
        scope.userId === actor.id &&
        !!scope.relationshipId &&
        !!customerNumber.trim() &&
        !!label.trim() &&
        !!rootId &&
        (!original.customerNumber?.trim() ||
          customerNumber === original.customerNumber.trim()),
    );
  }

  const choiceId = (questionId: string, customer: Customer) =>
    hash([questionId, customer.scope, customer.customerNumber]);
  const question = (
    snapshot: OfficeOrderSnapshot,
    questionId: string,
  ): OfficeOrderOutcome => ({
    status: 'question',
    questionId,
    choices: candidates(snapshot).map((customer) => ({
      id: choiceId(questionId, customer),
      label: customer.label,
    })),
    actions: ['chooseCustomer', 'enterNumber', 'later'],
  });

  async function lookup(
    plan: CopyPlan,
    name?: string,
  ): Promise<
    | { status: 'missing' }
    | { status: 'unknown' }
    | { status: 'found'; resultId: string; name: string }
  > {
    try {
      if (
        !archive ||
        archive.id !== plan.providerId ||
        !(await archive.resolveWithinRoot(
          plan.scope,
          plan.rootId,
          plan.folderId,
        ))
      )
        return { status: 'unknown' };
      const observation = await archive.lookup(
        plan.scope,
        plan.rootId,
        plan.folderId,
        plan.key,
      );
      if (observation.status !== 'found') return { status: observation.status };
      const child = observation.child;
      return child.id.trim() &&
        child.digest === plan.digest &&
        safePart(child.name) &&
        (name === undefined || child.name === name)
        ? { status: 'found', resultId: child.id, name: child.name }
        : { status: 'unknown' };
    } catch {
      return { status: 'unknown' };
    }
  }

  async function preview(
    snapshot: OfficeOrderSnapshot,
    customer: Customer,
    version: string,
    save: (state: State) => Promise<void>,
  ): Promise<OfficeOrderOutcome> {
    if (!archive) return blocked('access');
    const { original } = snapshot;
    const [target] = planFiles(
      customer.scope,
      customer.rootId,
      [{ ...customer.scope, ...original, kind: 'order', readable: true }],
      customer.folders,
    );
    if (target?.status !== 'ready' || target.archiveProviderId !== archive.id)
      return blocked('target');
    const plan = {
      scope: customer.scope,
      rootId: customer.rootId,
      folderId: target.folderId,
      key: target.key,
      digest: original.digest,
      providerId: archive.id,
    };
    if (
      !(await archive.resolveWithinRoot(plan.scope, plan.rootId, plan.folderId))
    )
      return blocked('target');
    const stored = await lookup(plan);
    if (stored.status === 'unknown') return uncertainty;
    let fileName: string;
    if (stored.status === 'found') fileName = stored.name;
    else {
      const siblings = await archive
        .listChildren(plan.scope, plan.rootId, plan.folderId)
        .catch(() => undefined);
      if (!siblings) return uncertainty;
      const picked = chooseName(
        original.name,
        siblings.map(({ name }) => name),
        'Freie Nummer anhängen',
      );
      if (picked.status !== 'ready') return conflict('nameChanged');
      fileName = picked.name;
    }
    const review: OfficeOrderPreview = {
      token: randomUUID(),
      folderId: plan.folderId,
      fileId: original.id,
      fileVersion: original.version,
      originalName: original.name,
      fileName,
      conflict:
        stored.status === 'found'
          ? 'duplicate'
          : fileName !== original.name
            ? 'renamed'
            : 'none',
    };
    await save({ status: 'preview', preview: review, plan, version });
    return { status: 'preview', ...review };
  }

  function receipt(
    review: OfficeOrderPreview,
    resultId: string,
  ): OfficeOrderOutcome {
    return {
      status: 'archived',
      receipt: {
        folderId: review.folderId,
        fileId: review.fileId,
        fileVersion: review.fileVersion,
        name: review.fileName,
        resultId,
      },
    };
  }

  return {
    async document(
      raw: OfficeOrderDocumentRequest,
    ): Promise<OfficeOrderDocumentOutcome> {
      const input = officeOrderDocumentRequest.safeParse(raw).data;
      if (!input) return { status: 'blocked' };
      const bound = await boundDocument(input);
      if (!bound) return { status: 'blocked' };
      const result = await readOrderDocumentText(
        bound.original.name,
        Buffer.from(bound.original.bytes),
      );
      // Extraction can take time. Recheck both the live authorization and
      // the exact selected preview before returning the original's text.
      const current = await boundDocument(input);
      if (!current || current.version !== bound.version)
        return { status: 'blocked' };
      return result;
    },
    inspect(options: { chooseTarget?: boolean } = {}) {
      return dispatch(async ({ snapshot, state, version, save }) => {
        if (state?.status === 'cancelled' || state?.status === 'deferred')
          return { status: state.status };
        if (state?.status === 'archived') {
          if (state.version !== version) return conflict('bindingChanged');
          const observed = await lookup(state.plan, state.preview.fileName);
          return observed.status === 'found'
            ? receipt(state.preview, observed.resultId)
            : uncertainty;
        }
        if (state?.status === 'preview') {
          if (state.version !== version) {
            if (state.attempted || !options.chooseTarget)
              return conflict('bindingChanged');
          } else {
            if (!state.attempted && !options.chooseTarget)
              return { status: 'preview', ...state.preview };
            const observed = await lookup(state.plan, state.preview.fileName);
            if (observed.status === 'found') {
              await save({ ...state, status: 'archived' });
              return receipt(state.preview, observed.resultId);
            }
            if (observed.status !== 'missing') return uncertainty;
            if (!options.chooseTarget)
              return { status: 'preview', ...state.preview };
          }
        }
        if (state?.status === 'question' && state.version === version)
          return question(snapshot, state.questionId);
        const authorized = candidates(snapshot);
        if (
          !state &&
          !options.chooseTarget &&
          snapshot.original.customerNumber?.trim() &&
          authorized.length === 1
        )
          return preview(snapshot, authorized[0], version, save);
        const questionId = randomUUID();
        await save({ status: 'question', questionId, version });
        return question(snapshot, questionId);
      });
    },
    answer(input: OfficeOrderAnswer) {
      const answer = officeOrderAnswer.parse(input);
      return dispatch(async ({ snapshot, state, version, save }) => {
        if (
          state?.status !== 'question' ||
          state.questionId !== answer.questionId ||
          state.version !== version
        )
          return blocked('stale');
        if (answer.action === 'later') {
          await save({ status: 'deferred' });
          return { status: 'deferred' };
        }
        const hits = candidates(snapshot).filter((customer) =>
          answer.action === 'chooseCustomer'
            ? choiceId(state.questionId, customer) === answer.choiceId
            : customer.customerNumber === answer.customerNumber,
        );
        return hits.length === 1
          ? preview(snapshot, hits[0], version, save)
          : blocked('customer');
      });
    },
    confirm(input: OfficeOrderConfirmation) {
      const { token } = officeOrderConfirmation.parse(input);
      return dispatch(async ({ snapshot, state, version, save, isCurrent }) => {
        if (
          !archive ||
          (state?.status !== 'preview' && state?.status !== 'archived') ||
          token !== state.preview.token
        )
          return blocked('stale');
        if (state.version !== version || !(await isCurrent()))
          return conflict('bindingChanged');
        const { plan, preview: approved } = state;
        const observed = await lookup(plan, approved.fileName);
        if (observed.status === 'found') {
          if (state.status !== 'archived')
            await save({ ...state, status: 'archived' });
          return receipt(approved, observed.resultId);
        }
        if (
          observed.status !== 'missing' ||
          state.status === 'archived' ||
          approved.conflict === 'duplicate'
        )
          return uncertainty;
        try {
          const children = await archive.listChildren(
            plan.scope,
            plan.rootId,
            plan.folderId,
          );
          if (
            children.some(
              ({ name }) => nameKey(name) === nameKey(approved.fileName),
            )
          )
            return conflict('nameChanged');
          if (!(await isCurrent())) return conflict('bindingChanged');
          const authorizedArchive: ReviewedArchiveProvider = {
            id: archive.id,
            resolveWithinRoot: (...args) => archive.resolveWithinRoot(...args),
            lookup: (...args) => archive.lookup(...args),
            async createIfAbsent(...args) {
              if (!(await isCurrent()))
                throw new Error('Archive authorization changed');
              return archive.createIfAbsent(...args);
            },
          };
          await archiveReviewedOriginal(
            authorizedArchive,
            plan.scope,
            plan.rootId,
            plan.folderId,
            plan.key,
            approved.fileName,
            plan.digest,
            snapshot.original.bytes,
            () => true,
          );
        } catch {
          // Transport failure may follow a committed copy. Read back the target.
        }
        if (!(await isCurrent())) {
          await save({ ...state, attempted: true });
          return conflict('bindingChanged');
        }
        const actual = await lookup(plan, approved.fileName);
        if (actual.status !== 'found') {
          if (actual.status === 'missing') {
            const children = await archive
              .listChildren(plan.scope, plan.rootId, plan.folderId)
              .catch(() => undefined);
            if (
              children?.some(
                ({ name }) => nameKey(name) === nameKey(approved.fileName),
              )
            )
              return conflict('nameChanged');
          }
          await save({ ...state, attempted: true });
          return uncertainty;
        }
        await save({ ...state, status: 'archived' });
        return receipt(approved, actual.resultId);
      });
    },
    cancel(input: OfficeOrderCancellation) {
      const cancellation = officeOrderCancellation.parse(input);
      return dispatch(async ({ state, version, save }) => {
        if (state?.status === 'cancelled' || state?.status === 'deferred')
          return { status: state.status };
        if (!state || state.version !== version)
          return conflict('bindingChanged');
        if (state.status === 'question') {
          if (
            !('questionId' in cancellation) ||
            state.questionId !== cancellation.questionId
          )
            return blocked('stale');
        } else {
          if (
            !('token' in cancellation) ||
            state.preview.token !== cancellation.token
          )
            return blocked('stale');
          const actual = await lookup(state.plan, state.preview.fileName);
          if (actual.status === 'found') {
            if (state.status !== 'archived')
              await save({ ...state, status: 'archived' });
            return receipt(state.preview, actual.resultId);
          }
          if (actual.status !== 'missing' || state.status === 'archived')
            return uncertainty;
        }
        await save({ status: 'cancelled' });
        return { status: 'cancelled' };
      });
    },
  };
}
