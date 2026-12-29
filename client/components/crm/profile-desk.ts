import type { ModuleClient } from '../../c-modules.js';
import { transferSubmission } from './profile-transfer-submission.js';
import type {
  TransferPlanClient,
  TransferPlanView,
} from '../../c-transfer-connections.js';
import { useQueryClient } from '@tanstack/react-query';
import { useSubmission } from '@nocobase/app-client';
import { useEffect, useMemo, useState, useRef } from 'react';
import {
  useCrmApi,
  useCrmAccessRevision,
  useLiveSessionUserId,
} from './api.js';
import type {
  OfficeClient,
  PersonalContactsClient,
  ContactPhoneClient,
  ProfilePlanResult,
  MailPage,
  ArchiveClient,
} from '../../c-contract.js';

const path = 'workspace/profileDesk';
const changed = 'office:assignment-count';
export function useAssignmentBadge() {
  const user = useLiveSessionUserId();
  const [value, setValue] = useState<{ user: string; count: number }>();
  useEffect(() => {
    const receive = (event: Event) =>
      setValue((event as CustomEvent<{ user: string; count: number }>).detail);
    const expire = () => setValue(undefined);
    window.addEventListener(changed, receive);
    window.addEventListener('blur', expire);
    return () => {
      window.removeEventListener(changed, receive);
      window.removeEventListener('blur', expire);
    };
  }, []);
  return user && value?.user === user ? value.count : 0;
}

export function useProfileDesk() {
  const api = useCrmApi();
  const queries = useQueryClient();
  const { user, stamp, error, refetch } = useCrmAccessRevision();
  const { run } = useSubmission({
    scope: user ? 'office.profileDesk.' + user : undefined,
  });
  const submit = useRef(run);
  useEffect(() => {
    submit.current = run;
  }, [run]);
  const client = useMemo<
    OfficeClient &
      ArchiveClient &
      ModuleClient &
      TransferPlanClient &
      PersonalContactsClient &
      ContactPhoneClient
  >(() => {
    async function read<T>(body: object, signal?: AbortSignal) {
      return (await api<{ data: T }>(path, 'POST', body, undefined, signal))
        .data;
    }
    async function write<T>(body: object) {
      const response = await submit.current(body, (key, signal, input) =>
        api<{ data: T }>(path, 'POST', input, key, signal),
      );
      if (!response) throw Error();
      return response.data;
    }
    return {
      findPhone: (input) => read({ ...input, action: 'findPhone' }),
      reviewPhone: (input) => read({ ...input, action: 'reviewPhone' }),
      savePhone: async (input) => {
        const result = await write<{ id: string }>({
          ...input,
          action: 'savePhone',
          confirm: true,
        });
        await queries.invalidateQueries({ queryKey: ['crm', user] });
        return result;
      },
      previewContacts: (input) => read({ ...input, action: 'previewContacts' }),
      confirmContacts: (input, proof) =>
        write({ ...input, proof, action: 'confirmContacts', confirm: true }),
      modules: (query, signal) =>
        read({ action: 'profileModules', ...query }, signal),
      transferPlan: transferSubmission(
        user,
        async (input, key, signal) =>
          (
            await api<{ data: TransferPlanView | null }>(
              path,
              'POST',
              input,
              key,
              signal,
            )
          ).data,
      ),
      previewPdf: (profileId, id, attachmentId) =>
        read({
          action: 'attachment',
          profileId,
          id,
          attachmentId,
          previewPdf: true,
        }),
      attachment: (profileId, id, attachmentId) =>
        read({ action: 'attachment', profileId, id, attachmentId }),
      sharedCompanies: (p) =>
        read({
          action: 'sharedCompanies',
          profileId: p.id,
          profileRevision: p.revision,
        }),
      changeShare: (p, input) =>
        write({ ...input, profileId: p.id, profileRevision: p.revision }),
      responsibility: (account, delegate, remove) =>
        write({ action: 'responsibility', account, delegate, remove }),
      revokeRule: async (id) => {
        await write({ action: 'revokeRule', id });
      },
      records: (profileId, search, exportData, id) =>
        read({ action: 'records', id, profileId, search, export: exportData }),
      archive: (profileId) =>
        read({ action: 'archive', profileId, summary: true }),
      archiveEntry: (profileId, id, version) =>
        read({ action: 'archive', profileId, entry: { id, version } }),
      inspect: (request) => read({ action: 'inspect', request }),
      transfer: (request, token) =>
        write({ action: 'transfer', request, token }),
      remove: (profileId, id, version) =>
        write({ action: 'remove', profileId, id, version }),
      catalog: () => read({ action: 'catalog' }),
      localProfile: (id) => read({ action: 'localProfile', id }),
      previousProfile: (id, revision, version, isolate, traceLinks) =>
        read({
          action: 'previousProfile',
          id,
          revision,
          version,
          isolate,
          traceLinks,
        }),
      draftPreview: (profile, local, removeLogoId) =>
        read({
          action: 'draftPreview',
          profile,
          local,
          ...(removeLogoId && { removeLogoId }),
        }),
      recheckProfile: (profile, context, columns) =>
        read({ action: 'recheckProfilePlan', profile, context, columns }),
      amendProfile: async (
        { id, revision, scope },
        goal,
        operationId,
        signal,
      ) =>
        (
          await api<{ data: ProfilePlanResult }>(
            path,
            'POST',
            {
              action: 'developProfile',
              scope,
              existing: { id, revision },
              goal,
              operationId,
            },
            undefined,
            signal,
          )
        ).data,
      developProfile: async (scope, goal, operationId, signal) =>
        (
          await api<{ data: ProfilePlanResult }>(
            path,
            'POST',
            { action: 'developProfile', scope, goal, operationId },
            undefined,
            signal,
          )
        ).data,
      save: async (
        profile,
        _operation,
        origin,
        review,
        local,
        removeLogoId,
        restoreTemplate,
        restoreVersion,
        isolate,
        confirmation,
      ) => {
        const saved = await write<typeof profile>({
          action: 'save',
          profile,
          restoreTemplate,
          restoreVersion,
          isolate,
          linkReview: confirmation?.linkReview,
          preserveLogo: confirmation?.preserveLogo,
          local,
          ...(removeLogoId && { removeLogoId }),
          ...(origin ? { origin } : {}),
          ...(review ? { review } : {}),
        });
        await queries.invalidateQueries({
          predicate: ({ queryKey }) =>
            [
              'systemSettings/officeDirectory',
              'systemSettings/officeFlows',
              'systemSettings/officeProfile?profileId=' + saved.id,
            ].includes(String(queryKey.at(-1))),
        });
        return saved;
      },
      list: async (query) => {
        const page = await read<MailPage>({ action: 'list', ...query });
        window.dispatchEvent(
          new CustomEvent(changed, {
            detail: { user, count: page.complete ? page.count : 0 },
          }),
        );
        return page;
      },
      detail: (id, revision, afterAssignment) =>
        read({
          action: 'detail',
          afterAssignment,
          id,
          ...(revision ? { signature: true, revision } : {}),
        }),
      preview: (selection) => read({ action: 'preview', selection }),
      confirm: (decision) => write({ action: 'confirm', ...decision }),
      undo: async (id) => {
        await write({ action: 'undo', id });
      },
      later: async (id, revision, until, zone) => {
        await write({ action: 'later', id, revision, until, zone });
      },
      assignedMail: (source) => read({ action: 'assignedMail', source }),
      assignedAttachment: (source, attachmentId) =>
        read({ action: 'assignedAttachment', source, attachmentId }),
      applySignatureChange: (source, proof) =>
        write({ action: 'applySignatureChange', source, proof, confirm: true }),
      runMailAction: (source, action) =>
        read({
          action: 'runMailAction',
          source,
          actionId: action.id,
          version: action.version,
          sourceRevision: action.sourceRevision,
        }),
      history: (profileId, moves) =>
        read({
          action: 'history',
          profileId,
          ...(moves && {
            moves,
            roleMoves: true,
            linkedMoves: true,
            groupMoves: true,
            ruleMoves: true,
            shareMoves: true,
          }),
        }),
    };
  }, [api, user, queries]);
  return { client, stamp, error, refetch };
}
