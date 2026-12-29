import {
  fieldVisible,
  readableChain,
} from '../../../server/providers/crm/office-modul-fields.js';
import { useState } from 'react';
import { ApiClientError, useSubmission } from '@nocobase/app-client';
import type { output } from 'zod';
import type { capacityView } from '../../../server/providers/crm/office-capacity-store.js';
import type { nativeOperands } from '../../../server/providers/crm/office-formula.js';
import {
  useCrmApi,
  useCrmQuery,
  useSessionUserId,
  useCrmText,
} from '../../components/crm/api.js';

export interface FieldOptions {
  formula?: import('../../../server/providers/crm/office-formula.js').Formula;
  measure?: import('../../../server/providers/crm/office-measure.js').Measure;
  selection?: {
    version: 1;
    items: { id: string; label: string }[];
    initialIds: string[];
    recordIds: string[];
    retiredIds?: string[];
  };
  relationTableId?: string;
  fieldEN: string;
  choices: string;
  currency: string;
  relation: string;
  mandatory: boolean;
  initial: string;
  recordValue: string;
  visible: string[];
  legacy: boolean;
}
export interface Column {
  options?: FieldOptions;
  id: string;
  name: string;
  type: string;
  read: boolean;
  write: boolean;
  protected?: boolean;
  archived?: boolean;
}
export interface Table {
  restricted?: string;
  id: string;
  name: string;
  kind: string;
  fields: Column[];
  parent?: string;
  remote?: string;
  join?: string;
  link?: '1 : n' | '1 : 1' | 'n : m';
  key?: string[];
  conflict?: 'Rückfrage' | 'Anhalten' | 'Nur anzeigen';
}
export type NativeFormulaOperand = (typeof nativeOperands)[number];
export type ReadableTable = Table & {
  formulaNativeOperands?: readonly NativeFormulaOperand[];
};
export type Capacity = output<typeof capacityView>;
interface Profile {
  canReadTables?: boolean;
  canChangeTables?: boolean;
  formulaNativeOperands?: readonly NativeFormulaOperand[];
  role?: string;
  profileId: string;
  revision: number;
  model: {
    formulaResults?: Record<
      string,
      import('../../../server/providers/crm/office-formula.js').FormulaResult
    >;
    fieldAliases?: Record<string, string>;
    rules?: import('../../../server/providers/crm/office-profile-rules.js').ProfileRule[];
    fieldRevisions?: Record<
      string,
      { display: number; type: number; value: number }
    >;
    preview?: import('./office-journal.js').Journal;
    tables: Table[];
    archivedTables?: Table[];
    receipts: {
      id: string;
      at: string;
      row: string;
      value: string;
      message: string;
    }[];
  };
  canConfirmSample?: boolean;
  capacity?: Capacity;
  proof?: {
    kind: 'proposal';
    target: { tableId: string; fieldId: string; rowId: string; value: string };
    original: {
      sender: string;
      messageId: string;
      plantId?: string;
      tenantId: string;
      receivedAt: number;
      numberRangeId: string;
      accountId: string;
      documentId: string;
      location: string;
      customerNumber: string;
    };
    relationshipId: string;
    companyId: string;
    contactId: string;
    orderId: string;
    confirmedDate: string;
  };
}
const path = 'systemSettings/officeProfile';
export function useOfficeProfile(id: string) {
  const api = useCrmApi();
  const user = useSessionUserId();
  const { text } = useCrmText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflictedScope, setConflictedScope] = useState<string>();
  const conflictScope = user ? JSON.stringify([user, id]) : undefined;
  const query = useCrmQuery<Profile>(
    path + '?profileId=' + encodeURIComponent(id),
    Boolean(id && id !== 'personal'),
  );
  const data =
    !query.isError && query.data?.profileId === id ? query.data : undefined;
  const submission = useSubmission({
    scope:
      user && data
        ? JSON.stringify([user, 'officeProfile.update', id, data.revision])
        : undefined,
  });
  const uncertain = submission.pending && !submission.submitting;
  async function save(
    change: Record<string, unknown>,
    expected = data?.revision,
    lifecycleReview?: string,
  ) {
    if (
      !data ||
      !user ||
      busy ||
      submission.submitting ||
      expected !== data.revision
    )
      return false;
    setBusy(true);
    setError('');
    setConflictedScope(undefined);
    try {
      const result = await submission.run(
        { profileId: id, revision: expected, change, lifecycleReview },
        (key, signal, snapshot) =>
          api<{ data: Profile }>(path, 'POST', snapshot, key, signal),
      );
      if (!result) return false;
      await query.refetch();
      return true;
    } catch (reason) {
      // Preserve the reviewed revision and the same operation on a lost
      // response. A definite refusal instead needs fresh server data.
      if (
        reason instanceof ApiClientError &&
        reason.status >= 400 &&
        reason.status < 500
      ) {
        if (reason.status === 409 && change.action === 'schema')
          setConflictedScope(conflictScope);
        setError(
          text(
            [401, 403].includes(reason.status)
              ? 'errors.forbidden'
              : 'errors.conflict',
          ),
        );
        await query.refetch();
      }
      return false;
    } finally {
      setBusy(false);
    }
  }
  return {
    data,
    capacity: data?.canReadTables === false ? undefined : data?.capacity,
    schemaConflict: !!conflictScope && conflictedScope === conflictScope,
    user,
    uncertain,
    reload: () => (id && id !== 'personal' ? query.refetch() : undefined),
    save,
    busy: busy || submission.submitting,
    error: query.isError
      ? text('errors.serverError')
      : error || (uncertain ? text('profileSaveUnknown') : ''),
    tables: data?.model.tables ?? [],
    permitted:
      data && data.canReadTables !== false
        ? data.model.tables
            .filter((t) => readableChain(t, data.model.tables, data.role))
            .map((table): ReadableTable => ({
              ...table,
              ...(table.kind === 'Eigene Tabelle' && {
                formulaNativeOperands: data.formulaNativeOperands,
              }),
              fields: table.fields.filter((field) =>
                fieldVisible(field, data.role),
              ),
            }))
        : [],
  };
}
