import type { Catalog } from '../../c-contract.js';
import { blueprintLocations } from '../settings/office-blueprints.js';
import {
  fresh,
  sourceDefaults,
  outputDefaults,
  type Version,
} from '../settings/office-draft.js';

export type MailStudioVersion = Version & {
  active?: boolean;
  archived?: boolean;
  launchBlocked?: boolean;
};
export function mailProfiles(catalog: Catalog, account: string) {
  const accounts = catalog.accounts.filter(({ id }) => id === account);
  if (accounts.length !== 1 || accounts[0].team) return [];
  const counts = new Map<string, number>();
  for (const { id } of catalog.profiles)
    counts.set(id, (counts.get(id) ?? 0) + 1);
  return catalog.profiles
    .filter(
      (profile) =>
        counts.get(profile.id) === 1 &&
        !profile.draft &&
        catalog.writeScopes?.includes(profile.scope) &&
        catalog.scopes.some((scope) => scope.id === profile.scope) &&
        profile.accounts.includes(account),
    )
    .map(({ id, name, revision, scope }) => ({ id, name, revision, scope }));
}
export type MailProfile = ReturnType<typeof mailProfiles>[number];
export function mailDraft(
  profile: MailProfile,
  title: string,
  instructions: string,
) {
  const { flowId, definition } = fresh('workflow');
  const { akView, origin } = blueprintLocations.mail;
  return {
    flowId,
    expectedRevision: 0,
    definition: {
      ...definition,
      profileId: profile.id,
      profileName: profile.name,
      name: title,
      instructions,
      sourceSettings: {
        ...sourceDefaults,
        akView,
        origin,
        akLabel: title,
        secondary: false,
        akChat: false,
        parts: [],
        readTables: [],
      },
      outputSettings: { ...outputDefaults, review: 'Einzeln' },
    },
  };
}
export function exactStudioVersions(versions: MailStudioVersion[]) {
  const versionsByKey = new Set(
    versions.map(({ flowId, revision }) => JSON.stringify([flowId, revision])),
  );
  if (versions.length !== versionsByKey.size)
    throw Error('Ambiguous Studio versions');
  return versions;
}
export function matchingSupport(
  versions: MailStudioVersion[],
  profileId: string,
  titles: readonly string[],
) {
  const latest = new Map<string, MailStudioVersion>();
  for (const version of versions) {
    if ((latest.get(version.flowId)?.revision ?? 0) < version.revision)
      latest.set(version.flowId, version);
  }
  return [...latest.values()].filter(
    ({ definition: d, archived }) =>
      !archived &&
      d.profileId === profileId &&
      d.kind === 'workflow' &&
      d.start === 'manual' &&
      d.sourceSettings?.akView === blueprintLocations.mail.akView &&
      d.sourceSettings.origin === blueprintLocations.mail.origin &&
      titles.includes(d.sourceSettings.akLabel),
  );
}

function definitionKey(definition: MailStudioVersion['definition']) {
  const {
    agentStamp: _agentStamp,
    knowledgeStamp: _knowledgeStamp,
    ruleStamp: _ruleStamp,
    ...fields
  } = definition;
  return JSON.stringify(fields, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
        )
      : value,
  );
}

export function identifiedSupportDraft(
  versions: MailStudioVersion[],
  input: ReturnType<typeof mailDraft>,
) {
  const matches = versions.filter(({ flowId }) => flowId === input.flowId);
  const version = matches[0];
  return matches.length === 1 &&
    version.revision === 1 &&
    !version.active &&
    !version.archived &&
    definitionKey(version.definition) === definitionKey(input.definition)
    ? version
    : undefined;
}
