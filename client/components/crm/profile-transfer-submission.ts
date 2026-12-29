import { SubmissionController } from '@nocobase/app-client';
import {
  planIdentity,
  type TransferPlanClient,
  type TransferPlanInput,
  type TransferPlanView,
} from '../../c-transfer-connections.js';

type Save = Extract<TransferPlanInput, { action: 'transferPlanSave' }>;
type Pending = { controller: SubmissionController; attempt?: Save };
type Send = (
  input: TransferPlanInput,
  key?: string,
  signal?: AbortSignal,
) => Promise<TransferPlanView | null>;

function matches(input: Save, view: TransferPlanView) {
  return (
    view.profileId === input.profileId &&
    view.sourceId === input.sourceId &&
    view.profileRevision === input.profileRevision &&
    view.sourceRevision === input.sourceRevision &&
    view.revision === input.revision + 1 &&
    planIdentity(view.choices) === planIdentity(input.choices)
  );
}

// A replacement plan has its own revision and is independent of the profile
// form and of other copies. Only the framework persists a key and fingerprint.
export function transferSubmission(
  user: string | undefined,
  send: Send,
): TransferPlanClient['transferPlan'] {
  const pending = new Map<string, Pending>();
  const address = (profileId: string, revision: number) =>
    JSON.stringify([user, profileId, revision]);
  return async (input, _operation, signal) => {
    if (input.action === 'transferPlanLoad') {
      signal?.throwIfAborted();
      const view = signal
        ? await send(input, undefined, signal)
        : await send(input);
      signal?.throwIfAborted();
      if (view && view.profileId === input.profileId) {
        const id = address(input.profileId, view.revision - 1);
        const entry = pending.get(id);
        if (
          entry?.attempt &&
          !entry.controller.getSnapshot() &&
          matches(entry.attempt, view)
        ) {
          entry.controller.acknowledgeOutcome('committed');
          pending.delete(id);
        }
      }
      return view;
    }
    const id = address(input.profileId, input.revision);
    let entry = pending.get(id);
    if (!entry) {
      let storage: Storage | undefined;
      try {
        if (user && typeof window !== 'undefined')
          storage = window.sessionStorage;
      } catch {
        /* In-memory retries remain available. */
      }
      entry = {
        controller: new SubmissionController({
          scope: user ? 'office.transferPlan.' + id : undefined,
          storage,
        }),
      };
      pending.set(id, entry);
    }
    const active = entry;
    try {
      const view = await active.controller.run(
        input,
        async (key, signal, snapshot) => {
          active.attempt = snapshot;
          const response = await send(snapshot, key, signal);
          if (!response || !matches(snapshot, response))
            throw Error('Unconfirmed replacement plan');
          return response;
        },
      );
      if (!view) throw Error('Replacement plan already submitting');
      return view;
    } finally {
      if (
        !active.controller.getSnapshot() &&
        !active.controller.getPendingSnapshot() &&
        pending.get(id) === active
      )
        pending.delete(id);
    }
  };
}
