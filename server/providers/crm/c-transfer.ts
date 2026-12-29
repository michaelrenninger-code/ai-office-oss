import { randomUUID } from 'node:crypto';
import { isUniqueConstraintViolation } from '@nocobase/db';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import { z } from 'zod';
import {
  connectionConsumers,
  type AccountOption,
  type Consumer,
  type ConsumerChoice,
  type Resource,
  type ResourceRef,
  type TransferPlanView,
} from '../../../client/c-transfer-connections.js';
import {
  catalog,
  conflict,
  deny,
  digest,
  profile,
  ref,
  type Context,
  type Scope,
} from './c-profile.js';
import { mandateAccess } from './acquisition-access.js';
import { bindGrants } from './grant-snapshot.js';
import { jsonValue } from './values.js';

const resource = z.strictObject({
  id: ref,
  revision: z.string().regex(/^[a-f0-9]{64}$/u),
});
const idle = z.strictObject({ mode: z.enum(['later', 'off']) });
const replace = { mode: z.literal('replace'), account: resource.optional() };
const choicesSchema = z.strictObject({
  inbox: z.union([
    idle,
    z.strictObject({
      ...replace,
      folder: resource.optional(),
      field: resource.optional(),
      omitHistory: z.literal(true).optional(),
    }),
  ]),
  drafts: z.union([
    idle,
    z.strictObject({ ...replace, alias: resource.optional() }),
  ]),
  filing: z.union([
    idle,
    z.strictObject({ ...replace, folder: resource.optional() }),
  ]),
});
export const transferCommands = [
  z.strictObject({
    action: z.literal('transferPlanLoad'),
    historyAt: z.int().nonnegative().optional(),
    profileId: z.uuid(),
  }),
  z.strictObject({
    action: z.literal('transferPlanSave'),
    profileId: z.uuid(),
    sourceId: z.uuid(),
    profileRevision: z.int().positive(),
    sourceRevision: z.int().positive(),
    revision: z.int().nonnegative(),
    restoreRevision: z.int().nonnegative().optional(),
    restoreConsumers: z
      .array(z.enum(connectionConsumers))
      .min(1)
      .max(connectionConsumers.length)
      .optional(),
    choices: choicesSchema,
  }),
] as const;
type Input = z.infer<(typeof transferCommands)[number]>;
type Save = z.infer<(typeof transferCommands)[1]>;
const origin = z.object({ sourceId: z.uuid() });

function match(
  choices: Resource[],
  value?: ResourceRef,
): ResourceRef | undefined {
  const candidates = choices.filter((v) => v.id === value?.id);
  const item =
    candidates.length === 1 && candidates[0].revision === value?.revision
      ? candidates[0]
      : undefined;
  return item && { id: item.id, revision: item.revision };
}

function checkChoice(
  type: Consumer,
  choice: ConsumerChoice,
  accounts: AccountOption[],
  fields: Resource[],
  requiresField: boolean,
): { choice: ConsumerChoice; status: 'open' | 'ready' | 'off' } {
  if (choice.mode !== 'replace')
    return { choice, status: choice.mode === 'off' ? 'off' : 'open' };

  const available = accounts.filter((account) =>
    account.consumers.includes(type),
  );
  const account = match(available, choice.account);
  const target = available.find(({ id }) => id === account?.id);
  const folder = match(target?.folders ?? [], choice.folder);
  const alias = match(target?.aliases ?? [], choice.alias);
  const field = match(fields, choice.field);
  const ready =
    account &&
    (type === 'drafts' ? alias : folder) &&
    (type !== 'inbox' || !requiresField || field);
  return {
    choice: {
      mode: 'replace',
      ...(account && { account }),
      ...(folder && { folder }),
      ...(alias && { alias }),
      ...(field && { field }),
      ...(choice.omitHistory && { omitHistory: true }),
    },
    status: ready ? 'ready' : 'open',
  };
}

function uniqueKeys<T>(items: readonly T[], key: (item: T) => string) {
  const keys = new Set<string>();
  const repeated = new Set<string>();
  for (const item of items) {
    const id = key(item);
    if (keys.has(id)) repeated.add(id);
    keys.add(id);
  }
  return (item: T) => !!key(item) && !repeated.has(key(item));
}

async function connectionOptions(
  ctx: Context,
  scope: Scope,
  excluded: Set<string>,
) {
  const { actor, mail } = ctx;
  if (!(await actor.scope.can(MAIL_ACCESS.workspace)) || !scope.boxes.size)
    return { sources: [], accounts: [] };
  const context = { actorId: actor.id };
  const [accounts, providers] = await Promise.all([
    mail.listAccounts(context),
    mail.listProviders(),
  ]);
  const uniqueAccount = uniqueKeys(accounts, (item) => item.id);
  const accessible = accounts.filter(
    (a) =>
      uniqueAccount(a) &&
      a.userId === actor.id &&
      a.status === 'active' &&
      a.provider.type !== 'office-gmail' &&
      scope.boxes.has(a.id),
  );
  const sources = accessible
    .filter(({ id }) => excluded.has(id))
    .map((account) => ({
      id: account.id,
      name: account.displayName || account.address,
    }));
  const options = (
    await Promise.all(
      accessible
        .filter(({ id }) => !excluded.has(id))
        .map(async (account): Promise<AccountOption | null> => {
          const provider = providers.find(
            (p) =>
              p.name === account.provider.name &&
              p.type === account.provider.type &&
              p.configured !== false,
          );
          if (!provider) return null;
          // The Mail service owns both catalogues and checks ownership on each call.
          try {
            const [folders, identities] = await Promise.all([
              mail.listFolders(context, account.id),
              mail.listIdentities(context, account.id),
            ]);
            const selected =
              account.syncFolderIds && new Set(account.syncFolderIds);
            const owned = folders.filter(
              (item) => item.accountId === account.id,
            );
            const uniqueFolder = uniqueKeys(owned, (item) => item.id);
            const uniqueProviderId = uniqueKeys(
              owned,
              (item) => item.providerFolderId,
            );
            const validFolders = folders.filter(
              (folder) =>
                folder.accountId === account.id &&
                folder.synced !== false &&
                (!selected || selected.has(folder.providerFolderId)) &&
                uniqueFolder(folder) &&
                uniqueProviderId(folder) &&
                !['junk', 'trash', 'sent', 'drafts'].includes(folder.type),
            );
            const aliases = identities.filter(
              (item) => item.accountId === account.id,
            );
            const uniqueAlias = uniqueKeys(aliases, (item) => item.id);
            const uniqueAddress = uniqueKeys(aliases, (item) =>
              item.address.trim().toLowerCase(),
            );
            const validAliases = aliases.filter(
              (alias) =>
                alias.canSend && uniqueAlias(alias) && uniqueAddress(alias),
            );
            const consumers: Consumer[] = [];
            if (provider.capabilities.receive && validFolders.length)
              consumers.push('inbox');
            if (provider.capabilities.send && validAliases.length)
              consumers.push('drafts');
            if (provider.capabilities.moveMessage && validFolders.length)
              consumers.push('filing');
            if (!consumers.length) return null;
            return {
              id: account.id,
              name: account.displayName || account.address,
              revision: digest(
                account.id,
                account.address,
                account.provider,
                [...account.scopes].sort(),
              ),
              consumers,
              folders: validFolders.map((folder) => ({
                id: folder.id,
                name: folder.name,
                revision: digest(
                  account.id,
                  folder.id,
                  folder.providerFolderId,
                  folder.type,
                  folder.kind,
                ),
              })),
              aliases: validAliases.map((alias) => ({
                id: alias.id,
                name: alias.address,
                revision: digest(
                  account.id,
                  alias.id,
                  alias.address,
                  alias.canSend,
                ),
              })),
            };
          } catch {
            return null;
          }
        }),
    )
  ).filter((option) => option !== null);
  return { sources, accounts: options };
}

async function load(
  ctx: Context,
  scope: Scope,
  profileId: string,
  submitted?: Save,
  snapshot?: Pick<TransferPlanView, 'accounts' | 'sources'>,
  historyAt = submitted?.restoreRevision,
  signal?: AbortSignal,
) {
  const { actor, q } = ctx;
  const destination = scope.result.profiles.find(
    (item) => item.id === profileId,
  );
  if (!destination || destination.personalOnly) deny();
  const destinationBinding = await q
    .selectFrom('officeProfileBindings')
    .select('origin')
    .where('id', '=', profileId)
    .where('ownerId', '=', actor.id)
    .executeTakeFirst();
  const provenance = origin.safeParse(jsonValue(destinationBinding?.origin));
  if (!provenance.success) return null;
  const { sourceId } = provenance.data;
  const source = scope.result.profiles.find(
    (item) => item.id === sourceId && !item.draft,
  );
  if (
    !source ||
    source.personalOnly ||
    source.scope !== destination.scope ||
    source.id === destination.id
  )
    deny();
  const [stored, sourceBinding] = await Promise.all([
    q
      .selectFrom('officeProfileTransferPlans')
      .selectAll()
      .where('profileId', '=', profileId)
      .where('ownerId', '=', actor.id)
      .executeTakeFirst(),
    q
      .selectFrom('officeProfileBindings')
      .select('config')
      .where('id', '=', sourceId)
      .where('ownerId', '=', actor.id)
      .executeTakeFirst(),
  ]);
  if (!sourceBinding) deny();
  if (stored && stored.sourceId !== sourceId) conflict();
  const sourceConfig = profile.parse(jsonValue(sourceBinding.config));
  const excluded = new Set([
    ...(stored ? z.array(ref).parse(jsonValue(stored.excludedAccounts)) : []),
    ...sourceConfig.accounts,
  ]);
  if (!excluded.size) return null;
  const revision = stored ? Number(stored.revision) : 0;
  if (
    submitted &&
    (submitted.sourceId !== sourceId ||
      submitted.revision !== revision ||
      submitted.profileRevision !== destination.revision ||
      submitted.sourceRevision !== source.revision)
  )
    conflict();
  const options = snapshot ?? (await connectionOptions(ctx, scope, excluded));
  const accounts = options.accounts.filter(({ id }) => !excluded.has(id));
  const fields = destination.labels
    .filter(({ active, kind }) => active && kind === 'field')
    .map(({ id, name, kind }) => ({
      id,
      name,
      revision: digest(destination.id, id, kind),
    }));
  const requiresField = source.labels.some(
    ({ active, kind }) => active && kind === 'field',
  );
  const previous =
    submitted?.choices ??
    (stored ? choicesSchema.parse(jsonValue(stored.choices)) : undefined);
  const view: TransferPlanView = {
    profileId,
    profileRevision: destination.revision,
    sourceId,
    sourceRevision: source.revision,
    revision,
    sources: options.sources.filter(({ id }) => excluded.has(id)),
    accounts,
    fields,
    requiresField,
    choices: {
      inbox: { mode: 'later' },
      drafts: { mode: 'later' },
      filing: { mode: 'later' },
    },
    states: { inbox: 'open', drafts: 'open', filing: 'open' },
  };
  if (previous) {
    for (const consumer of connectionConsumers) {
      const choice = previous[consumer];
      const checked = checkChoice(
        consumer,
        choice,
        accounts,
        fields,
        requiresField,
      );
      if (
        submitted &&
        (['account', 'folder', 'alias', 'field'] as const).some(
          (key) => (choice as ConsumerChoice)[key] && !checked.choice[key],
        )
      )
        conflict();
      view.choices[consumer] = checked.choice;
      view.states[consumer] = checked.status;
    }
  }
  // The checkpoint contains only opaque resource references. Recheck every
  // reference before making an older draft available in the current account.
  const storedChoices = stored
    ? choicesSchema.parse(jsonValue(stored.choices))
    : undefined;
  const visible = (choices: Save['choices']) =>
    connectionConsumers.every((key) => {
      const checked = checkChoice(
        key,
        choices[key],
        accounts,
        fields,
        requiresField,
      );
      return (
        digest(choicesSchema.shape[key].parse(checked.choice)) ===
        digest(choices[key])
      );
    });
  const restore = submitted?.restoreRevision;
  const subset = submitted?.restoreConsumers;
  if (
    subset &&
    (restore === undefined || new Set(subset).size !== subset.length)
  )
    conflict();
  if (
    (!submitted || restore !== undefined) &&
    storedChoices &&
    visible(storedChoices) &&
    revision > 0
  ) {
    // A window never bypasses intervening checkpoints. Keep the latest
    // predecessor pinned for the ordinary undo entry and hydrate only one page.
    const start =
      historyAt !== undefined && historyAt < revision
        ? Math.floor((revision - 1 - historyAt) / 10) * 10
        : 0;
    const end = Math.min(revision, start + 11);
    let expected = digest(storedChoices);
    batches: for (let offset = 0; offset < end; offset += 32) {
      signal?.throwIfAborted();
      const targets = Array.from(
        { length: Math.min(end - offset, 32) },
        (_, index) =>
          digest(
            'connection-plan-v1',
            actor.id,
            profileId,
            sourceId,
            destination.revision,
            source.revision,
            revision - offset - index,
          ),
      );
      const rows = await q
        .selectFrom('officeAssignmentLog')
        .select(['target', 'effect'])
        .where('ownerId', '=', actor.id)
        .where('target', 'in', targets)
        .limit(targets.length * 2 + 1)
        .execute();
      for (const [localIndex, target] of targets.entries()) {
        const index = offset + localIndex;
        const matches = rows.filter((row) => row.target === target);
        if (matches.length !== 1 || rows.length > targets.length * 2)
          break batches;
        const prior = z
          .strictObject({
            action: z.literal('connectionPlan'),
            before: choicesSchema,
            after: z.string().optional(),
            priorState: z.string().optional(),
          })
          .safeParse(jsonValue(matches[0].effect));
        if (!prior.success) break batches;
        const { before: choices, after, priorState } = prior.data;
        // Legacy checkpoints can offer only the immediate predecessor.
        const legacy = after === undefined && priorState === undefined;
        if (
          legacy
            ? index !== 0
            : after !== expected || priorState !== digest(choices)
        )
          break batches;
        if (!visible(choices)) break batches;
        if (index === 0) view.previous = choices;
        if (index === start + 10) {
          view.earlier = true;
          break batches;
        }
        if (index === 0 || index >= start)
          (view.history ??= []).push({
            revision: revision - index - 1,
            choices,
          });
        if (legacy) break batches;
        expected = digest(choices);
      }
    }
  }
  if (restore !== undefined) {
    const selected = view.history?.find((item) => item.revision === restore);
    if (!selected || !storedChoices || !submitted) conflict();
    for (const key of connectionConsumers) {
      const prior = selected.choices[key];
      const current = storedChoices[key];
      const take = !subset || subset.includes(key);
      if (subset && take && digest(prior) === digest(current)) conflict();
      if (digest(take ? prior : current) !== digest(submitted.choices[key]))
        conflict();
    }
  }
  return {
    view,
    excluded,
    storedChoices,
  };
}

// A grant snapshot does not cover changes to a mailbox, a mandate or a
// native profile made while the plan history is being assembled.
async function verifyPlanView(
  ctx: Context,
  scope: Scope,
  current: NonNullable<Awaited<ReturnType<typeof load>>>,
) {
  const { actor, q } = ctx;
  const { view, excluded } = current;
  const fresh = await connectionOptions(ctx, scope, excluded);
  const stillVisible = (before: { id: string }[], after: { id: string }[]) => {
    const latest = new Map(after.map((item) => [item.id, digest(item)]));
    return before.every((item) => latest.get(item.id) === digest(item));
  };
  if (
    !stillVisible(view.sources, fresh.sources) ||
    !stillVisible(view.accounts, fresh.accounts)
  )
    conflict();
  const destination = scope.result.profiles.find(
    (p) => p.id === view.profileId,
  );
  const access = await mandateAccess(q, actor);
  if (!destination || !access.read.some((row) => row.id === destination.scope))
    deny();
  const profiles = await q
    .selectFrom('officeProfileData')
    .select(['profileId', 'revision'])
    .where('ownerId', '=', actor.id)
    .where('profileId', 'in', [view.profileId, view.sourceId])
    .execute();
  const revisions = new Map(
    profiles.map((p) => [p.profileId, Number(p.revision)]),
  );
  if (
    revisions.get(view.profileId) !== view.profileRevision ||
    revisions.get(view.sourceId) !== view.sourceRevision
  )
    conflict();
  const latest = await q
    .selectFrom('officeProfileTransferPlans')
    .select('revision')
    .where('ownerId', '=', actor.id)
    .where('profileId', '=', view.profileId)
    .executeTakeFirst();
  if (Number(latest?.revision ?? 0) !== view.revision) conflict();
}

export async function transferDesk(
  ctx: Context,
  scope: Scope,
  input: Input,
  signal?: AbortSignal,
): Promise<TransferPlanView | null> {
  const { actor, q, service, operation } = ctx;
  if (actor.via || actor.origin) deny();
  const check = await bindGrants(q, actor.id);
  if (input.action === 'transferPlanLoad') {
    const current = await load(
      ctx,
      scope,
      input.profileId,
      undefined,
      undefined,
      input.historyAt,
      signal,
    );
    await check(q);
    signal?.throwIfAborted();
    if (!current) return null;
    await verifyPlanView(ctx, scope, current);
    await check(q);
    return current.view;
  }
  if (!operation) deny();
  const initial = await load(ctx, scope, input.profileId);
  if (!initial || initial.view.sourceId !== input.sourceId) deny();
  // The mail service uses a separate reader. Refresh at authorization after
  // role preparation, before SQLite reserves its single write connection.
  let snapshot: Awaited<ReturnType<typeof connectionOptions>> | undefined;
  const authorize = async () => {
    snapshot = await connectionOptions(ctx, scope, initial.excluded);
    await check(q);
  };
  const receipt = await service.mutate(
    { ...actor, quiet: true },
    async (prepared, tx) => {
      await check(tx);
      if (!snapshot) deny();
      const context = { ...ctx, q: tx, actor: prepared };
      const current = await load(
        context,
        await catalog(context, scope.boxes),
        input.profileId,
        input,
        snapshot,
      );
      if (!current) deny();
      // A revoked reference is absent from the editable projection. Preserve
      // its opaque ID when the user edits another consumer. Explicit off,
      // later and new replacements still supersede the old choice.
      const choices = { ...current.view.choices };
      if (current.storedChoices) {
        for (const key of connectionConsumers) {
          if (
            digest(current.view.choices[key]) ===
            digest(initial.view.choices[key])
          )
            choices[key] = current.storedChoices[key];
        }
      }
      const values = {
        revision: input.revision + 1,
        excludedAccounts: JSON.stringify([...current.excluded].sort()),
        choices: JSON.stringify(choices),
      };
      if (input.revision === 0) {
        try {
          await tx
            .insertInto('officeProfileTransferPlans')
            .values({
              profileId: input.profileId,
              sourceId: input.sourceId,
              ownerId: actor.id,
              ...values,
            })
            .execute();
        } catch (error) {
          if (isUniqueConstraintViolation(error)) conflict();
          throw error;
        }
      } else {
        const updated = await tx
          .updateTable('officeProfileTransferPlans')
          .set(values)
          .where('profileId', '=', input.profileId)
          .where('ownerId', '=', actor.id)
          .where('revision', '=', input.revision)
          .execute();
        if (!Number(updated.updatedCount)) conflict();
      }
      const before = current.storedChoices ?? {
        inbox: { mode: 'later' },
        drafts: { mode: 'later' },
        filing: { mode: 'later' },
      };
      await tx
        .insertInto('officeAssignmentLog')
        .values({
          id: randomUUID(),
          ownerId: actor.id,
          at: new Date().toISOString(),
          target: digest(
            'connection-plan-v1',
            actor.id,
            input.profileId,
            input.sourceId,
            input.profileRevision,
            input.sourceRevision,
            values.revision,
          ),
          effect: JSON.stringify({
            action: 'connectionPlan',
            before,
            priorState: digest(choicesSchema.parse(before)),
            after: digest(choicesSchema.parse(choices)),
          }),
        })
        .execute();
      await check(tx);
      return { revision: values.revision };
    },
    {
      key: operation,
      input,
      operation: 'profileDesk.transferPlanSave',
      authorize,
      authorizeReplay: () => check(q),
    },
  );
  const live = await catalog(ctx);
  const current = await load(ctx, live, input.profileId);
  await check(q);
  if (!current || current.view.sourceId !== input.sourceId) deny();
  if (
    current.view.revision !== receipt.revision ||
    current.view.profileRevision !== input.profileRevision ||
    current.view.sourceRevision !== input.sourceRevision
  )
    conflict();
  await verifyPlanView(ctx, live, current);
  await check(q);
  return current.view;
}
