import '../../client/styles.css';
import History from '../../client/pages/profile-preview/History.js';
import { editorText } from '../../client/locales/c-editor.js';
import type { ArchiveClient } from '../../client/c-contract.js';
import { TransferConnections } from '../../client/pages/profile-preview/TransferConnections.js';
import type {
  TransferPlanView,
  TransferPlanClient,
} from '../../client/c-transfer-connections.js';
import { MemoryRouter } from 'react-router';
import { FlowProfileChoice } from '../../client/pages/settings/flow-profile-choice.js';
import { createRoot } from 'react-dom/client';
import { ProfileEditor } from '../../client/pages/profile-preview/index.js';
import Transfer from '../../client/pages/profile-preview/Transfer.js';
import Editor from '../../client/pages/profile-preview/Editor.js';
import Inbox from '../../client/pages/assignment-preview/Inbox.js';
import type {
  OfficeClient,
  Profile,
  MailRow,
} from '../../client/c-contract.js';
const profiles: Profile[] = Array.from({ length: 3 }, (_, i) => ({
  id: 'target-' + i,
  name: 'Planung ' + i + ' mit einer sehr langen Bezeichnung im Kundenbereich',
  scope: 'north',
  icon: 'sales',
  color: 'copper',
  revision: 1,
  labels: [
    ...(['Vertrieb', 'Kunde', 'Lieferant'] as const).map((name, index) => ({
      id: 'extra' + index + '-' + i,
      kind: index === 0 ? ('contact' as const) : ('company' as const),
      name,
      color: 'sand',
      icon: 'studio',
      active: true,
      related: [],
    })),
    {
      id: 'type' + i,
      kind: 'contact',
      name: 'Einkauf',
      color: 'slate',
      icon: 'studio',
      active: true,
      related: [],
    },
  ],
  companies: [],
  contacts: [],
  accounts: ['a'],
  excluded: [],
  domains: [],
  draft: false,
}));
const row: MailRow = {
  id: 'mail',
  account: 'a',
  address: 'lea@example.test',
  alias: 'info@example.test',
  sender: 'Lea',
  subject: 'Muster im Dezember',
  received: '2026-12-01T10:00:00Z',
  revision: 'r',
  ambiguous: false,
};
export const api: OfficeClient = {
  catalog: async () => ({
    profiles,
    writeScopes: ['north'],
    companies: [],
    contacts: [],
    accounts: [{ id: 'a', name: row.alias }],
    scopes: [{ id: 'north', name: 'Nord' }],
  }),
  list: async () => ({
    rows: [row],
    count: 1,
    complete: true,
    asOf: row.received,
  }),
  detail: async (_id, revision) => ({
    ...(revision
      ? {
          signature: [
            { field: 'company', value: 'Studio Test', line: 1 },
            { field: 'phone', value: '+49 12345', line: 2 },
          ],
        }
      : {}),
    ...row,
    profiles,
    body: 'Muster',
    replyTo: '',
    matches: [{ profileId: 'target-0', reason: 'domain' }],
  }),
  preview: async (selection) => ({ selection, token: 'preview' }),
  history: async () => [],
  save: async (draft) => {
    const saved: Profile = {
      ...draft,
      id: draft.id || 'created-' + profiles.length,
      revision: draft.revision + 1,
      ...(draft.logo
        ? { logo: { ...draft.logo, id: draft.logo.id || 'a'.repeat(64) } }
        : {}),
    };
    const index = profiles.findIndex(({ id }) => id === saved.id);
    if (index >= 0) profiles[index] = saved;
    else profiles.push(saved);
    return saved;
  },
  confirm: async () => {
    throw Error();
  },
  undo: async () => {
    throw Error();
  },
  later: async () => {
    throw Error();
  },
};
const view = location.hash;
if (view === '#empty-inbox' || view === '#partial-inbox') {
  api.list = async () => ({
    rows: [],
    count: 0,
    complete: view === '#empty-inbox',
    asOf: row.received,
  });
}
if (
  [
    '#edited-copy',
    '#in-use',
    '#logo-history',
    '#links',
    '#receipt',
    '#relations',
    '#isolated',
    '#overlap',
    '#jump',
    '#recover',
    '#refused',
    '#withdraw',
    '#lost-history',
  ].includes(view)
) {
  const copy = ['#withdraw', '#edited-copy', '#in-use'].includes(view);
  const base = profiles[0];
  if (view === '#relations') {
    base.labels.push(
      ...Array.from({ length: 80 }, (_, i) => ({
        ...base.labels[1],
        name: 'Betrieb ' + (i + 1) + ' mit sehr langem synthetischem Zusatz',
        id: 'firm-' + i,
      })),
    );
    base.labels[0].related = [base.labels[1].id];
  }
  base.revision =
    view === '#withdraw'
      ? 1
      : view === '#links'
        ? 33
        : view === '#jump'
          ? 190
          : 4;
  const catalog = api.catalog;
  api.catalog = async () => ({
    ...(await catalog()),
    recovery: {
      [base.id]: {
        revision: base.revision,
        copy,
        previous: base.revision > 1,
        ...(view === '#in-use' ? { inUse: true as const } : {}),
      },
    },
  });
  let selected: number | undefined;
  let receipt: { key: string; result: Profile } | undefined;
  api.previousProfile = async (id, revision, version, isolate, traceLinks) => {
    if (id !== base.id || revision !== base.revision || version === undefined)
      throw Error('wrong profile history');
    if (view === '#lost-history' && version === 2) throw Error('revoked');
    if (view === '#overlap' && isolate)
      throw Object.assign(Error(), { status: 409 });
    selected = version;
    if (view === '#logo-history')
      return {
        version,
        profile: version === 3 ? base : { ...base, name: 'Bisheriger Name' },
        template: false,
        preserveLogo: true,
        older: version > 1,
        unchanged: version === 3 ? true : undefined,
      };
    if (view === '#links') {
      if (isolate || (version < 32 && !traceLinks))
        throw Error('unreviewed crossing');
      return {
        version,
        profile: { ...base, name: 'Version ' + version },
        older: version > 1,
        template: true,
        link: {
          name: 'Beispielvorlage',
          revision: 4,
          subscribed: version % 2 === 0,
        },
        ...(version < 32 && {
          linkReview: 'c'.repeat(64),
          transitions: Array.from({ length: 33 - version }, (_, i) => ({
            version: 32 - i,
            revision: 4,
            subscribed: i % 2 === 0,
          })),
        }),
      };
    }
    return {
      version,
      isolated: isolate,
      template: false,
      older: version > 1,
      retained: version === 1 ? 2 : 0,
      profile:
        copy && version === 0
          ? { ...base, draft: true }
          : {
              ...base,
              name: 'Planung aus Fassung ' + version,
              labels:
                view === '#relations' && isolate
                  ? base.labels.map((label, i) =>
                      i === 0
                        ? {
                            ...label,
                            color: 'navy',
                            related: base.labels.slice(4).map((l) => l.id),
                          }
                        : label,
                    )
                  : base.labels,
              subtitle: isolate ? 'Später ergänzt' : 'Stand ' + version,
            },
    };
  };
  const save = api.save;
  api.save = async (...args) => {
    if (
      (view === '#isolated' && !args[8]) ||
      args[7] !== selected ||
      (view !== '#links' && args[6]) ||
      (copy && !args[0].draft)
    )
      throw Error('unexpected restoration');
    if (
      view === '#links' &&
      (args[9]?.linkReview !== 'c'.repeat(64) || !args[6] || args[7] !== 2)
    )
      throw Error('wrong link review');
    if (view === '#logo-history' && !args[9]?.preserveLogo)
      throw Error('wrong logo confirmation');
    if (view === '#refused')
      throw Object.assign(Error(), { response: { status: 403 } });
    if (view === '#receipt') {
      if (!args[8]) throw Error('missing mode');
      if (!receipt) {
        receipt = { key: args[1], result: await save(...args) };
        document.body.dataset.writes = '1';
        return {
          ...receipt.result,
          labels: receipt.result.labels.map((item) => ({
            ...item,
            name: 'Unexpected',
          })),
        };
      }
      if (args[1] !== receipt.key) throw Error('changed key');
      document.body.dataset.saved = JSON.stringify(receipt.result);
      return receipt.result;
    }
    const result = await save(...args);
    document.body.dataset.saved = JSON.stringify(result);
    return result;
  };
}
if (view === '#previous') {
  profiles[0].revision = 4;
  const entries = Array.from({ length: 43 }, (_, i) => ({
    id: 'c' + i,
    name: 'Synthetische Firma ' + i,
    scope: 'north',
  }));
  const catalog = api.catalog;
  api.catalog = async () => ({ ...(await catalog()), companies: entries });
  api.previousProfile = async () => ({
    profile: {
      ...profiles[0],
      name: 'Vorherige Planung',
      companies: entries.map((x) => x.id),
    },
    template: true,
    link: {
      name: 'Beispielvorlage für langfristige Kundenbeziehungen und Geschäftsabläufe',
      subscribed: false,
      revision: 17,
    },
  });
  api.draftPreview = async (p) => structuredClone(p);
  const save = api.save;
  api.save = async (...args) => {
    if (!args[6]) throw Error('Missing template restoration');
    if (view === '#refused')
      throw Object.assign(Error(), { response: { status: 403 } });
    const result = await save(...args);
    document.body.dataset.saved = JSON.stringify(result);
    return result;
  };
}
if (view === '#private-lifecycle') {
  api.draftPreview = async (p) => structuredClone(p);
  const original = api.save;
  api.save = async (...args) => {
    const result = await original(...args);
    document.body.dataset.saved = JSON.stringify(result);
    document.body.dataset.writes = String(
      Number(document.body.dataset.writes ?? 0) + 1,
    );
    return result;
  };
}
if (
  view === '#reassign' ||
  view === '#role-reassign' ||
  view === '#linked-reassign'
) {
  const linked = view === '#linked-reassign';
  const records = { companyId: 'firm', contactId: 'contact' };
  const types = (i: number) => ({
    companyType: 'extra1-' + i,
    contactType: 'extra0-' + i,
  });
  const withRole = view === '#role-reassign' || view === '#linked-reassign';
  if (withRole)
    profiles.forEach((p, i) => {
      if (linked) {
        p.companies = [records.companyId];
        p.contacts = [records.contactId];
        p.labels[0].related = [types(i).companyType];
      }
      for (let n = 0; n < 65; n++)
        p.labels.push({
          id: 'role-' + i + '-' + n,
          kind: 'role',
          active: true,
          name:
            'Vertragsprüfung ' + n + ' im Kundenservice mit langer Bezeichnung',
          icon: 'user',
          color: 'sand',
          related: linked ? [types(i).contactType] : [],
        });
    });
  // The transaction and permission checks run separately in c-desk.test.ts.
  let owner = 0;
  let reviews = 0;
  let checked = '';
  const stats = document.body.dataset;
  stats.moves = '0';
  api.list = async () => ({
    rows: [],
    count: 0,
    complete: true,
    asOf: row.received,
  });
  api.history = async (id, moves) => {
    if (id !== profiles[owner].id) return [];
    const { id: target, name, revision } = profiles[1 - owner];
    return [
      {
        ...row,
        revision: owner ? 'r2' : 'r',
        ...(moves && {
          move: {
            from: {
              profileId: id,
              profileRevision: 1,
              account: row.account,
              operationId: 'op-' + owner,
              ...(withRole && { roleId: 'role-' + owner + '-64' }),
              ...(linked && {
                ...records,
                ...types(owner),
                linkVersion: 'firm-contact',
              }),
            },
            ...(linked && {
              originals: {
                company: 'Beispielwerk Nord',
                contact: 'Kim Beispiel',
              },
            }),
            ...(withRole &&
              owner === 1 && {
                previous: {
                  profileId: target,
                  roleId: 'role-0-64',
                  ...(linked && types(0)),
                },
              }),
            targets: [{ id: target, name, revision, suggested: true }],
          },
        }),
      },
    ];
  };
  api.preview = async (selection) => {
    if (
      selection.id !== row.id ||
      selection.moveFrom?.account !== row.account ||
      selection.moveFrom.profileId !== profiles[owner].id ||
      selection.moveFrom.operationId !== 'op-' + owner ||
      (withRole &&
        (selection.moveFrom.roleId !== 'role-' + owner + '-64' ||
          selection.roleId !== 'role-' + (1 - owner) + '-64')) ||
      (linked &&
        (selection.contactId !== records.contactId ||
          selection.companyId !== records.companyId ||
          selection.contactType !== types(1 - owner).contactType ||
          selection.companyType !== types(1 - owner).companyType ||
          selection.moveFrom.linkVersion !== 'firm-contact')) ||
      selection.profileId !== profiles[1 - owner].id ||
      selection.revision !== (owner ? 'r2' : 'r')
    )
      throw Error('wrong source');
    stats.reviews = String(++reviews);
    checked = JSON.stringify(selection);
    return { selection, token: 'review-' + reviews };
  };
  api.confirm = async ({ selection, token }, operation) => {
    if (
      !operation ||
      token !== 'review-' + reviews ||
      JSON.stringify(selection) !== checked
    )
      throw Error('unchecked move');
    // Simulate access loss between the return preview and confirmation.
    if (owner === 1) throw Object.assign(Error(), { status: 403 });
    owner = 1;
    stats.moves = String(Number(stats.moves) + 1);
    return {
      id: 'op-1',
      messageId: row.id,
      profileId: profiles[owner].id,
      ...(linked && records),
    };
  };
  api.assignedMail = async (source) => {
    stats.original = [
      source.account,
      source.id,
      source.revision,
      source.profileId,
    ].join('/');
    return {
      ...row,
      revision: source.revision,
      profile: profiles[owner],
      body: 'Originaltext Dezember',
      actions: [],
    };
  };
}
if (
  view === '#group-reassign' ||
  view === '#rule-reassign' ||
  view === '#share-reassign'
) {
  const shared = view === '#share-reassign';
  if (shared)
    for (let i = 1; i <= 38; i++)
      profiles.push({
        ...profiles[2],
        id: 'shared-' + i,
        name:
          'Servicebereich ' +
          i +
          ' mit einer langen Beschreibung der zuständigen Stelle',
      });
  const shareVersion = shared ? 'immutable-shares' : undefined;

  const ruleSince =
    shared || view === '#rule-reassign'
      ? '2026-10-12T13:00:00.000Z'
      : undefined;
  let owner = 0;
  const stats = document.body.dataset;
  stats.moves = '0';
  const ids = Array.from(
    { length: 31 },
    (_, i) => 'message-' + String(i + 1).padStart(2, '0'),
  );
  const items = (): MailRow[] => [
    ...ids.map((id, i) => ({
      ...row,
      id,
      subject:
        'Auftrag ' +
        (i + 1) +
        ' · Sonderanfertigung im Dezember mit sehr langem Betreff für die gemeinsame Zuordnung',
      revision: id + '-r' + owner,
      groupSize: ids.length,
      hasRule: !!ruleSince && i === 25,
      operationId: 'op-' + owner,
      move: {
        from: {
          profileId: profiles[owner].id,
          profileRevision: 1,
          account: row.account,
          operationId: 'op-' + owner,
          groupVersion: 'all-' + owner,
          shareVersion,
          ruleSince,
        },
        shares: shared
          ? profiles.slice(3).map((p, i) => ({
              profileId: p.id,
              revision: p.revision,
              messageIds: [ids[i % 31]],
              files: 2,
            }))
          : undefined,
        targets: [{ ...profiles[1 - owner], suggested: false }],
        ...(owner === 1 && { previous: { profileId: profiles[0].id } }),
      },
    })),
    ...Array.from({ length: ruleSince ? 65 : 0 }, (_, i) => ({
      ...row,
      id: 'auto-' + i,
      revision: 'auto-' + owner + '-' + i,
      subject: 'Folgeauftrag Nummer ' + (i + 1),
      viaRule: 'op-' + owner,
    })),
  ];
  api.list = async () => ({
    rows: [],
    count: 0,
    complete: true,
    asOf: row.received,
  });
  api.history = async (id) => (id === profiles[owner].id ? items() : []);
  api.assignedMail = async (source) => {
    const found = items().find(
      (m) => m.id === source.id && m.revision === source.revision,
    );
    if (!found || source.profileId !== profiles[owner].id)
      throw Error('wrong original');
    return {
      ...found,
      body: 'Einzelansicht ' + source.id,
      profile: profiles[owner],
      actions: [],
    };
  };
  api.preview = async (selection) => {
    if (
      selection.moveFrom?.groupVersion !== 'all-' + owner ||
      selection.moveFrom.ruleSince !== ruleSince ||
      selection.moveFrom.shareVersion !== shareVersion ||
      !!selection.retainShares !== shared ||
      !!selection.transferRule !== !!ruleSince ||
      selection.profileId !== profiles[1 - owner].id ||
      JSON.stringify([selection.id, ...(selection.more ?? [])].sort()) !==
        JSON.stringify(ids)
    )
      throw Error('partial group');
    return { selection, token: JSON.stringify(selection) };
  };
  api.confirm = async ({ selection, token }, operation) => {
    if (!operation || token !== JSON.stringify(selection))
      throw Error('no review');
    owner = 1 - owner;
    stats.moves = String(Number(stats.moves) + 1);
    return {
      profileId: profiles[owner].id,
      messageId: selection.id,
      id: 'op-' + owner,
      ruleSince,
      shareVersion,
      movedIds: [selection.id, ...(selection.more ?? [])],
    };
  };
}
if (view === '#choice') {
  // A recognizable signature followed by a truncated file must use the icon.
  profiles[0].logo = { id: 'b'.repeat(64), png: 'iVBORw0KGgoAAAAA' };
  profiles[1].draft = true;
}
const plan: TransferPlanView = {
  profileId: 'target',
  profileRevision: 1,
  sourceId: 'source',
  sourceRevision: 1,
  revision: view === '#deep' ? 45 : 10,
  sources: Array.from({ length: 160 }, (_, i) => ({
    id: String(i),
    name: 'Bereich ' + i + ' – Beispiel mit sehr langer Bezeichnung',
  })),
  accounts: [],
  fields: [],
  requiresField: false,
  states: { inbox: 'open', filing: 'open', drafts: 'open' },
  choices: {
    inbox: { mode: 'later' },
    filing: { mode: 'later' },
    drafts: { mode: 'later' },
  },
};
plan.history = Array.from({ length: 10 }, (_, i) => ({
  revision: 9 - i,
  choices: {
    ...plan.choices,
    filing: { mode: 'off' },
    inbox: { mode: i % 2 ? 'off' : 'later' },
  },
}));
plan.previous = plan.history[0].choices;
const connectionApi: TransferPlanClient = {
  transferPlan: async (input) => {
    if (input.action === 'transferPlanSave') {
      if (
        input.restoreConsumers?.join() !== 'inbox' ||
        input.choices.filing.mode !== 'later' ||
        input.restoreRevision !== (view === '#deep' ? 1 : 2) ||
        input.choices.inbox.mode !== 'off'
      )
        throw Error();
      document.body.dataset.writes = String(
        Number(document.body.dataset.writes ?? 0) + 1,
      );
      plan.revision++;
      plan.choices = input.choices;
      plan.states.inbox = 'off';
      delete plan.history;
      delete plan.previous;
      throw Error('lost response');
    }
    if (view === '#deep' && plan.history) {
      const offset = Math.floor((44 - (input.historyAt ?? 44)) / 10) * 10;
      const rows = Array.from(
        { length: Math.min(10, 45 - offset) },
        (_, i) => ({ ...plan.history![i], revision: 44 - offset - i }),
      );
      if (offset) rows.unshift({ ...plan.history[0], revision: 44 });
      return { ...plan, history: rows, earlier: offset < 40 };
    }
    return { ...plan };
  },
};
if (view === '#guard')
  Object.assign(api, {
    transferPlan: async () => ({
      ...plan,
      profileId: profiles[0].id,
      profileRevision: profiles[0].revision,
    }),
  });
if (view === '#source-pages') {
  const seed = profiles[0];
  profiles.splice(
    0,
    profiles.length,
    ...Array.from({ length: 43 }, (_, i) => ({
      ...seed,
      id: 'source-' + String(i + 1).padStart(8, '0'),
      name:
        'Muster ' +
        (i + 1) +
        ' · Projektübersicht mit ausführlicher Bezeichnung',
    })),
    { ...seed, id: 'hidden', name: 'Privat ausgeblendet', personalOnly: true },
  );
}
const references = Array.from({ length: 64 }, (_, i) => ({
  id: 'share-' + i,
  version: 'v' + i,
  subject:
    'Beleg ' +
    i +
    ' · Überarbeitete Rahmenbedingungen mit einer sehr langen Bestellnummer',
  body: '',
  mode: 'share' as const,
  address: row.address,
  received: row.received,
}));
const unexpectedArchive = async (): Promise<never> => {
  throw Error('unexpected archive action');
};
const archiveApi: OfficeClient & ArchiveClient = {
  ...api,
  history: async () => [],
  records: async () => [],
  archive: async () => references,
  archiveEntry: async (profileId, id, version) => {
    const item = references.find((e) => e.id === id && e.version === version);
    if (!item || profileId !== profiles[0].id)
      throw Error('unexpected original');
    return [
      { ...item, sourceId: profiles[1].id, body: 'Geprüftes Original ' + id },
    ];
  },
  revokeRule: unexpectedArchive,
  inspect: unexpectedArchive,
  transfer: unexpectedArchive,
  remove: unexpectedArchive,
};
createRoot(document.getElementById('root')!).render(
  view === '#archive-references' ? (
    <History profiles={profiles} t={editorText()} api={archiveApi} />
  ) : view === '#source-pages' ? (
    <Transfer api={api} initialMode='existing' onDone={() => {}} />
  ) : view === '#connections' || view === '#deep' ? (
    <TransferConnections profileId='target' api={connectionApi} />
  ) : view === '#private-lifecycle' ? (
    <ProfileEditor api={api} />
  ) : view === '#choice' ? (
    <MemoryRouter>
      <FlowProfileChoice
        entries={profiles.map((p, i) => ({
          profileId: p.id,
          revision: i === 2 ? 2 : 1,
          kind: 0,
          name: p.name,
          private: false,
          bound: true,
        }))}
        choose={(id) => {
          document.body.dataset.choice = id;
        }}
      />
    </MemoryRouter>
  ) : view.endsWith('-inbox') ||
    view === '#inbox' ||
    view === '#drag' ||
    view === '#reassign' ||
    view === '#role-reassign' ||
    view === '#linked-reassign' ||
    view === '#group-reassign' ||
    view === '#rule-reassign' ||
    view === '#share-reassign' ? (
    <Inbox api={api} />
  ) : (
    <Editor api={api} />
  ),
);
