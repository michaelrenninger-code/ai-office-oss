import { guardCapacity } from './office-capacity-store.js';
import {
  profileVisibility,
  requireProfileMandate,
} from './office-profile-mandate.js';
import { executeIdempotentMutation } from '@nocobase/app-server/router';
import type { GrantCheck } from './grant-snapshot.js';
import { profileLogo } from './c-profile-logo.js';
import { randomUUID } from 'node:crypto';
import type { DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import { requireCapability, type Actor } from './authorization.js';
import { CrmError } from './schema.js';
import { readProfile, profileInfo, profileModel } from './office-profile.js';
import { flowDefinition, listOfficeFlows } from './office-flows.js';
import { jsonValue } from './values.js';

export const directoryEntry = profileInfo.extend({
  appearance: z
    .object({
      logo: profileLogo.optional(),
      icon: z.string(),
      color: z.string(),
      subtitle: z.string().optional(),
      motif: z.number().optional(),
    })
    .optional(),
  bound: z.boolean().optional(),
  inactive: z.boolean().optional(),
  profileId: z.uuid(),
  revision: z.number().int().nonnegative(),
});
// Older internal callers are already scoped to a trusted actor. The browser
// pins the owner it displayed, including when a second tab changes session.
const expectedUserId = z.string().min(1).optional();
export const directoryChange = z.discriminatedUnion('action', [
  profileInfo.extend({
    expectedUserId,
    action: z.literal('new'),
    blank: z.boolean(),
  }),
  profileInfo.omit({ kind: true }).extend({
    expectedUserId,
    action: z.literal('edit'),
    profileId: z.uuid(),
    revision: z.number().int().nonnegative(),
  }),
  profileInfo.omit({ kind: true }).extend({
    expectedUserId,
    action: z.literal('copy'),
    profileId: z.uuid(),
    revision: z.number().int().nonnegative(),
  }),
]);
export async function directory(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
) {
  await requireCapability(actor, 'manage', 'settings');
  const rows = await db
    .query()
    .selectFrom('officeProfileData')
    .select(['profileId', 'revision', 'model'])
    .where('ownerId', '=', actor.id)
    .execute();
  const result = new Map<string, z.infer<typeof directoryEntry>>();
  for (const {
    definition: { profileId, profileName },
  } of await listOfficeFlows(db, actor)) {
    if (result.has(profileId)) continue;
    const kind =
      profileName === 'Privat · Kanzlei'
        ? 1
        : profileName === 'Werkstatt'
          ? 2
          : 0;
    result.set(profileId, {
      profileId,
      name: profileName,
      kind,
      private: kind === 1,
      revision: 0,
    });
  }
  const bindings = new Map<string, boolean>();
  const visible = await profileVisibility(
    db.query(),
    actor,
    undefined,
    bindings,
  );
  for (const row of rows) {
    if (!visible(String(row.profileId))) continue;
    const id = String(row.profileId),
      model = profileModel.parse(jsonValue(row.model)),
      info = model.info ?? result.get(id);
    const appearance = model.localDesign
      ? directoryEntry.shape.appearance.parse(JSON.parse(model.localDesign))
      : undefined;
    if (info)
      result.set(id, {
        ...info,
        ...(appearance && { appearance }),
        ...(bindings.has(id) && { bound: true, inactive: bindings.get(id) }),
        profileId: id,
        revision: Number(row.revision),
      });
  }
  return [...result.values()];
}
const templates = [
  [
    'Bestellungen',
    'Bestellpositionen',
    'Bestellung',
    'Position',
    'Wunsch',
    'Bestätigung',
    'Werk',
    'Verpackung',
  ],
  ['Kanzleien', 'Kanzleiverlauf', 'Kanzlei', 'Nachricht', 'Ereignis', 'Beleg'],
  ['Geräte', 'Messungen', 'Gerät', 'Seriennummer', 'Messwert', 'Bericht'],
  ['Objekte', 'Einträge', 'Objekt', 'Nummer', 'Wert', 'Quelle'],
];
const samples = [
  ['Originale ablegen', 'Terminänderung prüfen', 'E-Mail mit Kundenbezug'],
  ['Antworten ordnen', 'Kanzleistatus prüfen', 'Korrespondenz durchsuchen'],
  ['Bericht ablegen', 'Grenzwert prüfen', 'Geräteakte befragen'],
];
type Tables = z.infer<typeof profileModel>['tables'];
function initial(kind: number): Tables {
  const [base, child, ...cols] = templates[kind];
  function table(name: string, fields: string[], type: string) {
    const columns = fields.map((name, i) => ({
      name,
      id: randomUUID(),
      type: name === 'Wunsch' ? 'Datum' : name === 'Messwert' ? 'Zahl' : 'Text',
      read: true,
      write: i > 1 && name !== 'Bestätigung',
      protected: name === 'Bestätigung',
    }));
    return {
      name,
      id: randomUUID(),
      fields: columns,
      kind: type,
      key: columns.slice(0, 2).map((f) => f.id),
    };
  }
  const a = table(base, [cols[0], 'Kennung', 'Name'], 'Vorhanden'),
    b = table(child, cols, kind ? 'Eigene Tabelle' : 'Erweitert');
  return [
    {
      ...b,
      parent: a.id,
      remote: a.fields[0].id,
      join: b.fields[0].id,
      link: '1 : n',
    },
    a,
  ];
}
function structure(tables: Tables): Tables {
  const ids = new Map(
    tables
      .flatMap((t) => [t.id, ...t.fields.map((f) => f.id)])
      .map((id) => [id, randomUUID()]),
  );
  return tables.map((t) => ({
    id: ids.get(t.id)!,
    name: t.name,
    kind: t.kind,
    fields: t.fields.map((f) => ({
      name: f.name,
      type: f.type,
      id: ids.get(f.id)!,
      read: false,
      write: false,
      protected: f.protected,
      archived: f.archived,
    })),
    key: t.key?.map((id) => ids.get(id)!).filter(Boolean),
    link: t.link,
    parent: t.parent && ids.get(t.parent),
    remote: t.remote && ids.get(t.remote),
    join: t.join && ids.get(t.join),
  }));
}
type Flow = z.infer<typeof flowDefinition>;
function stepsFor(
  kind: Flow['kind'],
  agent: string,
  prior?: Flow['steps'],
  copying = false,
): Flow['steps'] {
  const types: NonNullable<Flow['steps']>[number]['type'][] =
    kind === 'automation'
      ? ['Regel', 'Entscheidung', 'Zielaktion']
      : kind === 'workflow'
        ? ['Agent', 'Entscheidung', 'Rückfrage', 'Zielaktion']
        : ['Agent', 'Zielaktion'];
  return (prior?.map((s) => s.type) ?? types).map((type, i) => {
    const previous = prior?.[i];
    return {
      id: randomUUID(),
      type,
      instruction: 'Nur ausgewählte Zeilen',
      scope: ['Schlüssel', 'Wert', 'Beleg'],
      agent: type === 'Agent' ? agent : '',
      model: 'Vom Agenten',
      action: 'Vorschlag',
      pdf: !copying,
      ...(copying && type === 'Agent' ? { skills: [] } : {}),
      rule: previous?.rule ?? 'Eindeutiger Treffer',
      days: previous?.days ?? 2,
      yes: previous?.yes ?? 'Weiter',
      no: previous?.no ?? 'Rückfrage',
      many: previous?.many ?? 'Rückfrage',
      after: 'Weiter',
      stop: 'Fachliche Antwort',
    };
  });
}
export async function changeDirectory(
  db: DatabaseManager,
  actor: Actor,
  x: z.infer<typeof directoryChange>,
  key?: string,
  check?: GrantCheck,
) {
  if (x.expectedUserId !== undefined && x.expectedUserId !== actor.id)
    throw new CrmError('conflict', 409);
  const authorize = async () => {
    if (actor.origin || actor.via) throw new CrmError('forbidden', 403);
    await requireCapability(actor, 'manage', 'settings');
    await check?.(db.query());
  };
  // Avoid a second authorization connection during an SQLite write. Resolve
  // the capability first, then fence the same grant revision inside the receipt.
  const persist = async (query: ReturnType<DatabaseManager['query']>) => {
    await check?.(query);
    const entry = await persistDirectory(
      { query: () => query },
      {
        ...actor,
        capabilities: { ...actor.capabilities, 'settings.manage': true },
      },
      x,
    );
    await check?.(query);
    return entry;
  };
  if (key === undefined) {
    await authorize();
    return db.transaction(({ query }) => persist(query));
  }
  const receipt = await executeIdempotentMutation({
    key,
    principal: actor.id,
    operation: 'officeDirectory.change',
    input: x,
    connection: db.connection(),
    authorize,
    authorizeReplay: authorize,
    execute: async ({ query }) => {
      const { profileId, revision } = await persist(query);
      return { profileId, revision };
    },
  });
  await requireProfileMandate(db.query(), actor, receipt.data.profileId);
  const saved = await db
    .query()
    .selectFrom('officeProfileData')
    .select(['model', 'revision'])
    .where('profileId', '=', receipt.data.profileId)
    .where('ownerId', '=', actor.id)
    .executeTakeFirst();
  await check?.(db.query());
  if (!saved || Number(saved.revision) !== receipt.data.revision)
    throw new CrmError('conflict', 409);
  const { info } = profileModel.parse(jsonValue(saved.model));
  return directoryEntry.parse({ ...info, ...receipt.data });
}

async function persistDirectory(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  x: z.infer<typeof directoryChange>,
) {
  const all = await directory(db, actor);
  const src =
    x.action === 'new'
      ? undefined
      : all.find((p) => p.profileId === x.profileId);
  if (x.action !== 'new' && (!src || src.revision !== x.revision))
    throw new CrmError('conflict', 409);
  const name = x.name.trim();
  if (
    all.some(
      (p) =>
        p.name.toLowerCase() === name.toLowerCase() &&
        (x.action !== 'edit' || p.profileId !== x.profileId),
    )
  )
    throw new CrmError('conflict', 409);
  const kind = x.action === 'new' ? x.kind : src!.kind;
  const profileId = x.action === 'edit' ? x.profileId : randomUUID();
  const current = src ? await readProfile(db, actor, src.profileId) : undefined;
  if (current && current.revision !== src?.revision)
    throw new CrmError('conflict', 409);
  const info = { name, kind, private: x.private };
  const model = profileModel.parse(
    x.action === 'edit'
      ? { ...current!.model, info }
      : {
          info,
          receipts: [],
          tables:
            x.action === 'copy'
              ? structure(current!.model.tables)
              : initial(kind),
        },
  );
  const drafts = new Map<string, Flow>();
  if (x.action === 'copy') {
    for (const v of await listOfficeFlows(db, actor)) {
      const f = v.definition;
      if (f.profileId !== x.profileId || drafts.has(v.flowId)) continue;
      // Target bindings and agent references are specific to the source profile.
      // Keep new drafts blocked by the empty instruction until explicitly reviewed.
      const goals = f.goals.filter((g) => g !== 'O2');
      drafts.set(
        v.flowId,
        flowDefinition.parse({
          profileId,
          profileName: name,
          name: f.name,
          kind: f.kind,
          steps: stepsFor(f.kind, 'Agent neu wählen', f.steps, true),
          goals: goals.length ? goals : ['O1'],
          start: f.kind === 'chat' ? 'dialog' : 'manual',
          event: '',
          mapping: [],
          instructions: '',
        }),
      );
    }
  } else if (x.action === 'new' && !x.blank && kind !== 3) {
    const target = model.tables[0],
      column = target.fields[2];
    samples[kind].forEach((label, i) => {
      const type = (['automation', 'workflow', 'chat'] as const)[i];
      const steps = stepsFor(
        type,
        ['Auftragsprüfung', 'Antwortanalyse', 'Messprüfung'][kind],
      );
      const goals =
        i === 0
          ? ['O3']
          : i === 2
            ? ['O1']
            : kind === 2
              ? ['O1', 'O5']
              : kind === 1
                ? ['O1', 'O2']
                : ['O2', 'O4', 'O5', 'O6'];
      const trigger = i !== 2 && kind !== 2;
      drafts.set(
        label,
        flowDefinition.parse({
          profileId,
          profileName: name,
          name: label,
          kind: type,
          steps,
          goals,
          start: i === 2 ? 'dialog' : trigger ? 'both' : 'manual',
          event: trigger ? 'E-Mail erhalten' : '',
          mapping: goals.includes('O2')
            ? [
                {
                  source: target.name + '.' + column.name,
                  sourceBinding: {
                    table: target.id,
                    field: column.id,
                    type: column.type,
                  },
                  table: target.name,
                  field: column.name,
                  binding: {
                    table: target.id,
                    field: column.id,
                    type: column.type,
                  },
                },
              ]
            : [],
          instructions: steps
            ?.map((t, j) => j + 1 + '. ' + t.type + ' · ' + t.instruction)
            .join('\n'),
        }),
      );
    });
  }
  const revision = x.action === 'edit' ? x.revision + 1 : 1;
  const query = db.query();
  const row = { revision, model: JSON.stringify(model) };
  if (revision === 1) await guardCapacity(query, actor.id, profileId, model);
  if (revision === 1)
    await query
      .insertInto('officeProfileData')
      .values({ ...row, profileId, ownerId: actor.id })
      .execute();
  else {
    const r = await query
      .updateTable('officeProfileData')
      .set(row)
      .where('ownerId', '=', actor.id)
      .where('profileId', '=', profileId)
      .where('revision', '=', revision - 1)
      .execute();
    if (!r.updatedCount) throw new CrmError('conflict', 409);
  }
  for (const definition of drafts.values()) {
    await query
      .insertInto('officeFlowVersions')
      .values({
        id: randomUUID(),
        ownerId: actor.id,
        flowId: randomUUID(),
        revision: 1,
        savedAt: new Date().toISOString(),
        definition: JSON.stringify(definition),
      })
      .execute();
  }
  return { ...info, revision, profileId };
}
