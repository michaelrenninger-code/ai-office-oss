import { ApiClientError } from '@nocobase/app-client';
import type { LifecycleIssue } from '../../../server/providers/crm/office-profile-lifecycle.js';
import type { MouseEvent } from 'react';
import type { output } from 'zod';
import {
  fieldVisible,
  readableChain,
} from '../../../server/providers/crm/office-modul-fields.js';
import type { lifecyclePreviewView } from '../../../server/providers/crm/office-profile.js';
import type { Table, Column, useOfficeProfile } from './use-office-profile.js';

export type Profile = ReturnType<typeof useOfficeProfile>;
export type Review = output<typeof lifecyclePreviewView>;
export type LifecycleTarget = {
  tableId: string;
  fieldId?: string;
  mode: 'archive' | 'restore';
};
export type OpenLifecycle = (
  target: LifecycleTarget,
  event: MouseEvent<HTMLElement>,
) => void;

export function scope(profile: Profile) {
  const { data, user } = profile;
  return user && data?.canReadTables && data.canChangeTables
    ? JSON.stringify([user, data.profileId, data.role])
    : undefined;
}

export function allowedField(profile: Profile, field: Column) {
  return (
    !field.protected &&
    !/^(Name|Status|Zuständigkeit)$/iu.test(field.name) &&
    !field.options?.fieldEN.toLowerCase().startsWith('case.') &&
    fieldVisible({ ...field, archived: false }, profile.data?.role)
  );
}

export function allowedTable(profile: Profile, table: Table, archived = false) {
  return (
    !!scope(profile) &&
    table.kind === 'Eigene Tabelle' &&
    readableChain(
      table,
      archived ? [...profile.tables, table] : profile.tables,
      profile.data?.role,
    )
  );
}

export function canArchiveField(profile: Profile, table: Table, field: Column) {
  return (
    allowedTable(profile, table) &&
    !field.archived &&
    allowedField(profile, field)
  );
}
export function canArchiveTable(profile: Profile, table: Table) {
  return allowedTable(profile, table);
}

export function currentOriginal(profile: Profile, target: LifecycleTarget) {
  const archivedTable = target.mode === 'restore' && !target.fieldId;
  const table = (
    archivedTable ? profile.data?.model.archivedTables : profile.tables
  )?.find(({ id }) => id === target.tableId);
  if (!table || !allowedTable(profile, table, archivedTable)) return;
  const field = table.fields.find(({ id }) => id === target.fieldId);
  if (
    target.fieldId &&
    (!field ||
      !allowedField(profile, field) ||
      Boolean(field.archived) !== (target.mode === 'restore'))
  )
    return;
  const name = field
    ? (profile.data?.model.fieldAliases?.[field.id] ?? field.name)
    : table.name;
  return { table, field, name };
}

export function statusKey(target: LifecycleTarget) {
  return target.fieldId
    ? target.mode === 'archive'
      ? 'archiveField'
      : 'restoreField'
    : target.mode === 'archive'
      ? 'archiveTable'
      : 'restoreTable';
}

export function lifecycleChange(target: LifecycleTarget): Review['change'] {
  if (target.fieldId)
    return {
      action: 'fieldLifecycle',
      table: target.tableId,
      field: target.fieldId,
      state: target.mode === 'archive' ? 'archived' : 'active',
      confirm: true,
    };
  return {
    action: target.mode === 'archive' ? 'archiveTable' : 'restoreTable',
    table: target.tableId,
    confirm: true,
  };
}

export type ReviewError =
  LifecycleIssue | 'conflict' | 'changeDenied' | 'unavailable';

export function lifecycleError(error: unknown): ReviewError {
  if (!(error instanceof ApiClientError)) return 'unavailable';
  if (error.status === 401 || error.status === 403) return 'changeDenied';
  if (error.status !== 409) return 'unavailable';
  const payload = error.payload as
    { error?: { metadata?: { detail?: unknown } } } | undefined;
  const detail = payload?.error?.metadata?.detail;
  switch (detail) {
    case 'relationshipTargetArchived':
    case 'fieldNameUnavailable':
    case 'activeTableFields':
    case 'tableDependency':
    case 'mandatoryFieldWrite':
    case 'mandatoryFieldValues':
    case 'invalidRetainedFieldValues':
      return detail;
    default:
      return 'conflict';
  }
}
