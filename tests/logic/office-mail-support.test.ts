import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import { expect, it } from 'vitest';
import { blankProfile } from '../../client/c-transfer.js';
import {
  mailDraft,
  exactStudioVersions,
  identifiedSupportDraft,
  mailProfiles,
  matchingSupport,
  type MailStudioVersion,
} from '../../client/pages/crm-mail/mail-support.js';
import type { Catalog } from '../../client/c-contract.js';
const profile = {
  ...blankProfile,
  name: 'Synthetic',
  id: 'p',
  revision: 4,
  draft: false,
  scope: 'permitted',
  accounts: ['box'],
};
const snapshot: Catalog = {
  profiles: [
    profile,
    { ...profile, id: 'other', accounts: ['box2'] },
    { ...profile, id: 'draft', draft: true },
    { ...profile, id: 'readOnly', scope: 'restricted' },
  ],
  accounts: [{ id: 'box', name: 'Synthetic' }],
  writeScopes: ['permitted'],
  scopes: [{ id: 'permitted', name: 'Test' }],
  contacts: [],
  companies: [],
  templateLinks: {},
};
it('Q1.6.178 restricts mail design to a currently visible non-draft linked profile and personal account', () => {
  expect(mailProfiles(snapshot, 'box')).toEqual([
    { id: 'p', name: 'Synthetic', revision: 4 },
  ]);
  expect(mailProfiles(snapshot, 'box2')).toEqual([]);
  expect(mailProfiles({ ...snapshot, scopes: [] }, 'box')).toEqual([]);
  expect(mailProfiles({ ...snapshot, writeScopes: [] }, 'box')).toEqual([]);
  expect(
    mailProfiles(
      { ...snapshot, accounts: [{ id: 'box', name: 'Shared', team: true }] },
      'box',
    ),
  ).toEqual([]);
});
it('Q1.6.178 requires an exact manual mail action and respects the last revision and archive', () => {
  const title = 'Prepare reply';
  const input = mailDraft(profile, title, 'Draft only');
  const base: MailStudioVersion = { ...input, revision: 1 };
  const match = (...entries: MailStudioVersion[]) =>
    matchingSupport(entries, 'p', [title]);
  expect(input.definition).toMatchObject({
    kind: 'workflow',
    start: 'manual',
    goals: ['O1'],
    mapping: [],
    sourceSettings: {
      origin: 'E-Mail',
      akView: '5',
      parts: [],
      readTables: [],
      secondary: false,
    },
  });
  expect(match(base)).toEqual([base]);
  expect(match({ ...base, revision: 2, archived: true }, base)).toEqual([]);
  for (const patch of [
    { profileId: 'other' },
    { kind: 'chat' as const },
    { start: 'event' },
    { sourceSettings: { ...base.definition.sourceSettings!, akView: '9' } },
    {
      sourceSettings: {
        ...base.definition.sourceSettings!,
        akLabel: title + ' other',
      },
    },
  ]) {
    expect(
      match(base, {
        ...base,
        revision: 2,
        definition: { ...base.definition, ...patch },
      }),
    ).toEqual([]);
  }
});

it('recognizes the schema-normalized inactive receipt and rejects another or ambiguous version', () => {
  const idea = mailDraft(
    { ...profile, id: crypto.randomUUID() },
    'Synthetic Studio',
    'Review only',
  );
  const definition = flowDefinition.parse(
    idea.definition,
  ) as MailStudioVersion['definition'];
  const version = {
    flowId: idea.flowId,
    revision: 1,
    active: false,
    definition: { ...definition, agentStamp: 'a'.repeat(64) },
  };
  expect(identifiedSupportDraft([version], idea)).toBe(version);
  expect(identifiedSupportDraft([version, version], idea)).toBeUndefined();
  expect(
    identifiedSupportDraft([{ ...version, revision: 2 }], idea),
  ).toBeUndefined();
  expect(
    identifiedSupportDraft(
      [{ ...version, definition: { ...definition, event: 'Another event' } }],
      idea,
    ),
  ).toBeUndefined();
});

it('withholds ambiguous account, profile and version identities', () => {
  expect(
    mailProfiles(
      {
        ...snapshot,
        accounts: [
          ...snapshot.accounts,
          { id: 'box', name: 'Native management copy', team: true },
        ],
      },
      'box',
    ),
  ).toEqual([]);
  expect(
    mailProfiles(
      {
        ...snapshot,
        profiles: [profile, { ...profile, name: 'Conflicting visible name' }],
      },
      'box',
    ),
  ).toEqual([]);
  const draft = { ...mailDraft(profile, 'Task', 'Read only'), revision: 1 };
  expect(() =>
    exactStudioVersions([draft, { ...draft, active: true }]),
  ).toThrow('Ambiguous Studio versions');
});
