import { ApiClientError, useSubmission } from '@nocobase/app-client';
import { useQuery } from '@tanstack/react-query';
import {
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { z } from 'zod';
import type {
  agentCatalog,
  officeAgentCommand,
  officeAgentReceipt,
  officeAgentSnapshot,
} from '../../../server/providers/crm/office-editor-store-agents.js';
import {
  CrmReadAccess,
  errorCode,
  useCrmApi,
  useCrmText,
} from '../../components/crm/api.js';
import { officeAgentEditorText } from '../../locales/office-agent-editor.js';
import { entryDraft } from './office-copy.js';
import { useTrialAccess } from './office-trial-access.js';

import type {
  OfficeAgentProposalInput,
  OfficeAgentProposalResult,
} from '../../../server/providers/crm/office-editor-store-agent-proposal.js';

const endpoint = 'systemSettings/officeAgents';

export const officeAgentProposalPath = 'systemSettings/officeAgents/proposal';

export function useOfficeAgentProposalRequest() {
  const api = useCrmApi();
  return async (input: OfficeAgentProposalInput, signal: AbortSignal) =>
    (
      await api<{ data: OfficeAgentProposalResult }>(
        officeAgentProposalPath,
        'POST',
        input,
        undefined,
        signal,
      )
    ).data;
}
export type AgentSnapshot = z.infer<typeof officeAgentSnapshot>;
type Command = z.infer<typeof officeAgentCommand>;
type Receipt = z.infer<typeof officeAgentReceipt>;
type Fields = Record<string, string>;
export type AgentImpact = AgentSnapshot['impact'];
export type AgentVersion = AgentSnapshot['history'][number];
export type AgentRestoration = {
  slot: string;
  headStamp: string;
  version: AgentVersion;
};
export function agentVersions(agent: AgentSnapshot): AgentVersion[] {
  if (!agent.archived) return agent.history;
  const {
    revision,
    stamp,
    value: { Name, Aufgabe, Anweisung },
  } = agent;
  return [
    { revision, stamp, value: { Name, Aufgabe, Anweisung } },
    ...agent.history,
  ];
}
export type AgentBase = {
  target?: Omit<AgentSnapshot, 'impact' | 'history'>;
  source?: Omit<AgentSnapshot, 'impact' | 'history'>;
  restoration?: AgentRestoration;
};
export type AgentAttempt = { command: Command; base: AgentBase };
export type AgentConflict = {
  attempt: AgentAttempt;
  current?: AgentSnapshot;
  copying: boolean;
};

export function agentConflict(
  attempt: AgentAttempt,
  latest: AgentSnapshot[],
): AgentConflict {
  const { command, base } = attempt;
  if (base.restoration) {
    return {
      attempt,
      current: latest.find((entry) => entry.slot === base.restoration?.slot),
      copying: false,
    };
  }
  const target = latest.find((entry) => entry.slot === command.slot);
  const source =
    base.source && latest.find((entry) => entry.slot === base.source?.slot);
  const copying = !!base.source && !target;
  return { attempt, current: copying ? source : target, copying };
}

function copyValues(value: Fields) {
  return entryDraft(value, 1, 0, true);
}

export function agentComparison(conflict: AgentConflict) {
  const {
    attempt: { command, base },
    current,
    copying,
  } = conflict;
  return {
    baseline: copying
      ? copyValues(base.source?.value ?? {})
      : (base.target?.value ?? {}),
    latest:
      copying && current ? copyValues(current.value) : (current?.value ?? {}),
    mine:
      command.action === 'save' ? command.value : (base.target?.value ?? {}),
  };
}

export function rebaseAgent(conflict: AgentConflict, draft: Fields): Fields {
  const { baseline, latest } = agentComparison(conflict);
  const result = { ...latest };
  for (const field of new Set([
    ...Object.keys(baseline),
    ...Object.keys(draft),
  ])) {
    if (draft[field] === baseline[field]) continue;
    if (draft[field] === undefined) delete result[field];
    else result[field] = draft[field];
  }
  return result;
}

function operationKey(scope: string, value?: string) {
  const name = 'office.agents.receipt:' + scope;
  try {
    if (value) sessionStorage.setItem(name, value);
    else return sessionStorage.getItem(name);
  } catch {
    // The form can retry while mounted without browser storage.
  }
}

function clearOperationKey(scope: string) {
  try {
    sessionStorage.removeItem('office.agents.receipt:' + scope);
  } catch {
    // The submission controller also tolerates unavailable browser storage.
  }
}

export function useOfficeAgentEditor(
  profileId: string,
  userId: string | undefined,
  enabled: boolean,
  slot: string,
) {
  const api = useCrmApi();
  const { language } = useCrmText();
  const text = officeAgentEditorText(language);
  const access = useContext(CrmReadAccess);
  const grant = access?.stamp?.scope;
  const permitted = Boolean(
    enabled && userId && (!access || (access.user === userId && grant)),
  );
  const [epoch, setEpoch] = useState(0);
  const [unconfirmed, setUnconfirmed] = useState<Record<string, AgentAttempt>>(
    {},
  );
  const current = useRef(0);
  const currentEntry = useRef(0);
  // Opening the archive review selects a slot while refreshing the profile catalog.
  useLayoutEffect(
    () => () => {
      currentEntry.current++;
    },
    [slot],
  );
  const retire = useCallback(() => {
    current.current++;
    setUnconfirmed({});
    setEpoch((value) => value + 1);
  }, []);
  useTrialAccess(profileId, retire);
  useLayoutEffect(
    () => () => {
      current.current++;
    },
    [grant, profileId, userId, permitted],
  );

  const path =
    endpoint +
    '?' +
    new URLSearchParams({ profileId, catalog: '1' }).toString();
  const result = useQuery({
    queryKey: ['crm', userId, language, path, grant, epoch],
    enabled: permitted,
    gcTime: 0,
    placeholderData: undefined,
    retry: false,
    refetchOnWindowFocus: 'always',
    queryFn: ({ signal }) =>
      api<{ data: z.infer<typeof agentCatalog> }>(
        path,
        'GET',
        undefined,
        undefined,
        signal,
      ).then(({ data }) => data),
  });
  const ready = permitted && result.isSuccess;
  async function refetch() {
    if (!permitted) return { isSuccess: false as const };
    const generation = current.current;
    const refreshed = await result.refetch();
    return generation === current.current &&
      refreshed.isSuccess &&
      refreshed.data
      ? { isSuccess: true as const, data: refreshed.data }
      : { isSuccess: false as const };
  }
  const read = {
    isSuccess: ready,
    isError: Boolean(access?.error) || (permitted && result.isError),
    isPending: !access?.error && (!permitted || result.isPending),
    data: ready ? result.data : undefined,
    refetch,
  };
  const scope =
    permitted && userId && slot
      ? JSON.stringify([userId, endpoint, profileId, slot])
      : undefined;
  const submission = useSubmission({ scope });
  const pending = submission.pending && !submission.submitting;
  const retry = scope && ready ? unconfirmed[scope] : undefined;

  function forgetAttempt(attemptScope: string) {
    clearOperationKey(attemptScope);
    setUnconfirmed((previous) => {
      const next = { ...previous };
      delete next[attemptScope];
      return next;
    });
  }

  function bindEntry() {
    const generation = current.current;
    const entry = currentEntry.current;
    return () =>
      generation === current.current && entry === currentEntry.current;
  }

  async function send(attempt: AgentAttempt) {
    if (
      !scope ||
      !ready ||
      attempt.command.profileId !== profileId ||
      attempt.command.expectedUserId !== userId ||
      attempt.command.slot !== slot
    )
      return;
    const valid = bindEntry();
    try {
      const result = await submission.run(
        attempt.command,
        async (key, signal, command) => {
          setUnconfirmed((previous) => ({ ...previous, [scope]: attempt }));
          operationKey(scope, key);
          const response = await api<{ data: Receipt }>(
            endpoint,
            'POST',
            command,
            key,
            signal,
          );
          if (signal.aborted) return;
          if (response.data?.slot !== command.slot)
            throw new Error('Unexpected agent receipt');
          return response.data;
        },
      );
      if (!result) return;
      forgetAttempt(scope);
      return valid() ? ({ result } as const) : undefined;
    } catch (error) {
      if (!valid()) return;
      const code = errorCode(error).code;
      if (
        error instanceof ApiClientError &&
        error.status === 409 &&
        error.domain === 'crm' &&
        [
          'conflict',
          'officeAgentImpactChanged',
          'officeAgentRestoreChanged',
        ].includes(code)
      ) {
        // A replay checks its receipt before evaluating these business guards.
        // An operation-key conflict uses the distinct OPERATION_CONFLICT reason.
        submission.acknowledgeOutcome('not-committed');
        forgetAttempt(scope);
        const updated = await read.refetch();
        if (!valid()) return;
        if (updated.isSuccess) {
          if (code === 'officeAgentImpactChanged') {
            const impact = updated.data.agents.find(
              (entry) => entry.slot === attempt.command.slot,
            )?.impact;
            if (impact) return { impactChanged: impact } as const;
          }
          return {
            conflict: agentConflict(attempt, updated.data.agents),
          } as const;
        }
      }
      return { error } as const;
    }
  }

  async function checkOutcome() {
    if (!scope || !ready) return false;
    const valid = bindEntry();
    const key = operationKey(scope);
    if (!key) return false;
    const query = new URLSearchParams({ profileId, slot }).toString();
    const response = await api<{ data: Receipt | null }>(
      endpoint + '/receipt?' + query,
      'GET',
      undefined,
      key,
    );
    if (response.data?.slot !== slot || !valid()) return false;
    const refreshed = await read.refetch();
    if (!refreshed.isSuccess || !valid()) return false;
    submission.acknowledgeOutcome('committed');
    forgetAttempt(scope);
    return refreshed.data.agents.find((agent) => agent.slot === slot) ?? true;
  }

  return {
    text,
    read,
    send,
    pending,
    retry,
    checkOutcome,
    submitting: submission.submitting,
  };
}
