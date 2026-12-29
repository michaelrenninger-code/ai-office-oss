import {
  authorizeSchemaAmendment,
  saveSchemaAmendment,
} from '../providers/crm/c-profile-amendment-schema.js';
import {
  phoneCommands,
  phoneDesk,
  phoneProfiles,
} from '../providers/crm/c-contact-phone.js';
import {
  applySignature,
  changeSignature,
} from '../providers/crm/c-signature-change.js';
import {
  decideLocalMail,
  localMailDecision,
} from '../providers/crm/mail-local-decisions.js';
import {
  previewContacts,
  confirmContacts,
  inspectContacts,
  createPersonalContacts,
  personalTarget,
} from '../providers/crm/c-personal-contacts.js';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import {
  recheckProfilePlan,
  developProfile,
  reviewProfilePlan,
  profileReview,
  planProfile,
  recheckProfile,
  verifyProfileReview,
} from '../providers/crm/c-profile-planner.js';
import {
  assignedMailDesk,
  objectCommands,
} from '../providers/crm/c-object-actions.js';
import { shares, shareDesk } from '../providers/crm/c-share.js';
import { transferCommands, transferDesk } from '../providers/crm/c-transfer.js';
import { moduleCommands, moduleDesk } from '../providers/crm/c-modules.js';
import {
  responsibility,
  setResponsibility,
  teamScope,
} from '../providers/crm/c-team.js';
import { profileRecords, recordQuery } from '../providers/crm/c-records.js';
import { archiveDesk, historyCommands } from '../providers/crm/c-history.js';
import {
  applyInbox,
  verifyMoveReceipt,
  inspectInbox,
  prepareWrite,
  reads,
  writes,
} from '../providers/crm/c-inbox.js';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { isDemoMode } from '@nocobase/app-plugin-demo-mode/server';
import type { Application } from '@nocobase/app-server/application';
import {
  apiErrorResponses,
  apiValidator,
  dataResponse,
  describeRoute,
  invalidApiInputError,
} from '@nocobase/app-server/router';
import { describeAudit } from '@nocobase/audit';
import type { Hono } from 'hono';
import { z } from 'zod';
import { crmToken } from '../providers/crm/index.js';
import { bindGrants } from '../providers/crm/grant-snapshot.js';
import {
  catalog,
  conflict,
  deny,
  completeProfileEdit,
  previousProfile,
  recoveryOptions,
  restoreTemplate,
  profileEdit,
  profilePatch,
  localTarget,
  readLocal,
  saveInput,
  saveProfile,
  type Context,
} from '../providers/crm/c-profile.js';
import { type CrmEnv, verifyPersonalSession } from './context.js';

const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('catalog') }),
  z.strictObject({
    action: z.literal('previousProfile'),
    isolate: z.literal(true).optional(),
    traceLinks: z.literal(true).optional(),
    version: z.int().nonnegative().optional(),
    id: z.uuid(),
    revision: z.int().positive(),
  }),
  localMailDecision,
  previewContacts,
  confirmContacts,
  z.strictObject({
    action: z.literal('workProfiles'),
    select: z
      .strictObject({ id: z.uuid(), revision: z.int().positive() })
      .optional(),
  }),
  recheckProfilePlan,
  developProfile,
  reviewProfilePlan,
  z.strictObject({ action: z.literal('localProfile'), id: z.uuid() }),
  saveInput.extend({
    profile: profileEdit,
    local: localTarget.optional(),
    review: profileReview.optional(),
    restoreTemplate: z.literal(true).optional(),
    restoreVersion: z.int().nonnegative().optional(),
    preserveLogo: z.literal(true).optional(),
    linkReview: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
    isolate: z.literal(true).optional(),
  }),
  saveInput.extend({
    profile: profileEdit,
    local: localTarget.optional(),
    action: z.literal('draftPreview'),
  }),
  z.strictObject({ action: z.literal('definition') }),
  recordQuery,
  responsibility,
  ...reads,
  ...objectCommands,
  ...phoneCommands,
  applySignature,
  ...writes,
  ...historyCommands,
  ...shares,
  ...transferCommands,
  ...moduleCommands,
]);
export function registerProfileWorkspace(
  app: Application,
  router: Hono<CrmEnv>,
) {
  const service = app.container.resolve(crmToken),
    db = service.database;
  router.post(
    '/workspace/profileDesk',
    describeRoute({
      tags: ['Workspace'],
      operationId: 'personalProfileDesk',
      summary: 'Review personal profile sources and submit explicit decisions',
      security: [{ cookieAuth: [] }],
      responses: { '200': dataResponse(z.unknown()), ...apiErrorResponses },
    }),
    describeAudit(false),
    async (c, next) => {
      c.header('Cache-Control', 'private, no-store');
      await verifyPersonalSession(app, c);
      if (isDemoMode(app.container)) deny();
      await next();
    },
    apiValidator('json', command),
    async (c) => {
      const actor = c.get('actor'),
        input = c.req.valid('json');
      const check = await bindGrants(db.query(), actor.id);
      const ctx: Context = {
        actor,
        q: db.query(),
        service,
        mail: app.container.resolve(mailServiceToken),
      };
      const scope = await catalog(ctx);
      const reply = async (data: unknown) => {
        await check(ctx.q);
        if (scope.team.size) {
          const current = await teamScope(ctx, scope.boxes);
          if ([...scope.team.keys()].some((id) => !current.has(id))) deny();
        }
        return c.json({ data });
      };
      if (input.action === 'workProfiles') {
        const choices = scope.result.profiles.filter((p) => !p.draft);
        const selection = input.select;
        const selected =
          selection && choices.find((p) => p.id === selection.id);
        if (selection && !selected) deny();
        if (selected && selected.revision !== selection?.revision) conflict();
        // Keep contact, mailbox, and configuration data off the switcher.
        return reply(
          (selected ? [selected] : choices).map((p) => ({
            id: p.id,
            revision: p.revision,
            name: p.name,
            ...(p.personalOnly && { personalOnly: true }),
            ...(choices.some(
              (other) => other.id !== p.id && other.name === p.name,
            ) && {
              mandate: scope.result.scopes.find((s) => s.id === p.scope)?.name,
            }),
          })),
        );
      }
      if (
        input.action === 'developProfile' ||
        input.action === 'reviewProfilePlan'
      ) {
        const data = await planProfile(
          ctx,
          scope,
          app.container.has(agentsToken)
            ? app.container.resolve(agentsToken)
            : undefined,
          input,
          c.req.raw.signal,
          async () => {
            await verifyPersonalSession(app, c);
            await check(ctx.q);
          },
        );
        return reply(data);
      }
      if (input.action === 'recheckProfilePlan')
        return reply(await recheckProfile(ctx, scope, input));
      if (input.action === 'definition')
        return reply({
          version: 1,
          schema: z.toJSONSchema(saveInput, { io: 'input' }),
          patchSchema: z.toJSONSchema(
            saveInput.omit({ origin: true }).extend({ profile: profilePatch }),
            { io: 'input' },
          ),
          options: scope.result.scopes.map((s) => s.id),
        });
      if (input.action === 'previousProfile') {
        const {
          profile,
          previousLink,
          linkReview,
          transitions,
          preserveLogo,
          unchanged,
          sourceRevision,
          version,
          older,
          retained,
        } = await previousProfile(
          ctx,
          scope,
          input.id,
          input.revision,
          input.version,
          input.isolate,
          input.traceLinks,
        );
        await verifyPersonalSession(app, c);
        const live = await catalog(ctx);
        const visible = live.result.profiles.find((p) => p.id === input.id);
        if (!visible) deny();
        if (visible.revision !== input.revision) conflict();
        const source =
          previousLink &&
          live.result.profiles.find((p) => p.id === previousLink.sourceId);
        if (previousLink) {
          if (
            !source ||
            source.draft ||
            source.personalOnly ||
            source.scope !== visible.scope
          )
            deny();
          if (source.revision !== sourceRevision) conflict();
        }
        if (
          profile.accounts.some(
            (id) => scope.boxes.get(id)?.key !== live.boxes.get(id)?.key,
          )
        )
          deny();
        // Changes to a mailbox, CRM membership or an assignment are independent
        // of a role grant. Revalidate the projected draft before exposing it.
        await saveProfile(ctx, live, { action: 'save', profile }, true);
        return reply({
          profile,
          template: !!previousLink,
          ...(linkReview && { linkReview, transitions }),
          ...(preserveLogo && { preserveLogo: true }),
          ...(unchanged && { unchanged: true }),
          ...(input.isolate ? { isolated: true } : {}),
          ...(previousLink && source
            ? {
                link: {
                  name: source.name,
                  revision: previousLink.sourceRevision,
                  subscribed: 'labelMap' in previousLink,
                },
              }
            : {}),
          version,
          older,
          retained,
        });
      }
      if (input.action === 'localProfile')
        return reply(await readLocal(ctx, scope, input.id));
      if (input.action === 'draftPreview')
        return reply(
          (
            await saveProfile(
              ctx,
              scope,
              {
                ...input,
                action: 'save',
                profile: await completeProfileEdit(ctx, scope, input),
              },
              true,
              undefined,
              input.local,
            )
          ).preview,
        );
      if (input.action === 'profileModules')
        return reply(await moduleDesk(ctx, scope, input));
      if (input.action === 'records')
        return reply(await profileRecords(ctx, scope, input));
      if (
        input.action === 'assignedMail' ||
        input.action === 'assignedAttachment' ||
        input.action === 'runMailAction'
      )
        return reply(
          await assignedMailDesk(
            {
              ...ctx,
              verify: async (q) => {
                await check(q);
                await verifyPersonalSession(app, c);
              },
              signal: c.req.raw.signal,
            },
            scope,
            input,
          ),
        );
      if (input.action === 'catalog') {
        const editable = await phoneProfiles(ctx, scope);
        return reply({
          ...scope.result,
          ...(editable.length ? { phoneProfiles: editable } : {}),
          recovery: await recoveryOptions(ctx, scope),
        });
      }
      if (
        input.action === 'list' ||
        input.action === 'detail' ||
        input.action === 'history' ||
        input.action === 'preview'
      )
        return reply(await inspectInbox(ctx, scope, input));
      if (input.action === 'previewContacts')
        return reply((await inspectContacts(ctx, scope, input)).preview);
      const key = c.req.header('Idempotency-Key');
      if (
        input.action === 'findPhone' ||
        input.action === 'reviewPhone' ||
        input.action === 'savePhone'
      )
        return reply(await phoneDesk(ctx, scope, input, key, check));
      if (input.action === 'applySignatureChange') {
        if (!key) throw invalidApiInputError([]);
        return reply(await changeSignature(ctx, scope, input, key, check));
      }
      if (input.action === 'localMailDecision') {
        if (!key) throw invalidApiInputError([]);
        return reply(await decideLocalMail(ctx, scope, input, key, check));
      }
      if (input.action === 'confirmContacts') {
        if (!key) throw invalidApiInputError([]);
        const authorize = async () => {
          await check(ctx.q);
          personalTarget(scope, input);
        };
        const result = await service.mutate(
          { ...actor, quiet: true },
          async (prepared, query) => {
            await check(query);
            const tx = { ...ctx, q: query, actor: prepared, operation: key };
            const receipt = await createPersonalContacts(
              tx,
              await catalog(tx, scope.boxes),
              input,
            );
            await check(query);
            return receipt;
          },
          {
            key,
            operation: 'profileDesk.confirmContacts',
            input,
            authorize,
            authorizeReplay: authorize,
          },
        );
        const current = personalTarget(await catalog(ctx), input);
        if (!result.created.every((id) => current.contacts.includes(id)))
          deny();
        return reply(result);
      }
      if (
        input.action === 'sharedCompanies' ||
        input.action === 'captionCompany' ||
        input.action === 'revokeCompany' ||
        input.action === 'offerCompany'
      )
        return reply(await shareDesk({ ...ctx, operation: key }, scope, input));
      if (
        input.action === 'transferPlanLoad' ||
        input.action === 'transferPlanSave'
      ) {
        if (input.action === 'transferPlanSave' && !key)
          throw invalidApiInputError([]);
        const plan = await transferDesk(
          { ...ctx, operation: key },
          scope,
          input,
          c.req.raw.signal,
        );
        await verifyPersonalSession(app, c);
        return reply(plan);
      }
      if (
        input.action === 'attachment' ||
        input.action === 'archive' ||
        input.action === 'transfer' ||
        input.action === 'inspect' ||
        input.action === 'remove'
      )
        return reply(
          await archiveDesk(
            { ...ctx, operation: key, verify: check, signal: c.req.raw.signal },
            scope,
            input,
          ),
        );
      if (!key) throw invalidApiInputError([]);
      if (input.action === 'responsibility')
        return reply(await setResponsibility(ctx, scope, input, key));
      let authorizedBoxes = scope.boxes;
      const authorize = async () => {
        await check(ctx.q);
        if (input.action === 'save') {
          await verifyPersonalSession(app, c);
          const fresh = await catalog(ctx);
          const affected = new Set([
            ...(input.profile.accounts ?? []),
            ...(scope.result.profiles.find((p) => p.id === input.profile.id)
              ?.accounts ?? []),
          ]);
          for (const id of affected) {
            if (scope.boxes.get(id)?.key !== fresh.boxes.get(id)?.key)
              conflict();
          }
          authorizedBoxes = fresh.boxes;
        }
        if (input.action !== 'save' || !input.review?.schema) return;
        const current = scope.result.profiles.find(
          ({ id }) => id === input.profile.id,
        );
        if (!current) deny();
        await verifyPersonalSession(app, c);
        await authorizeSchemaAmendment(ctx, current, input.review.schema);
      };
      if (input.action !== 'save') {
        const messages = await prepareWrite(ctx, scope, input);
        const receipt = await service.mutate(
          { ...actor, quiet: true },
          async (prepared, query) => {
            await check(query);
            const tx = { ...ctx, q: query, actor: prepared };
            const effect = await applyInbox(
              tx,
              await catalog(tx, scope.boxes),
              input,
              messages,
            );
            await check(query);
            return effect;
          },
          {
            key,
            operation: 'profileDesk.' + input.action,
            input,
            authorize,
            authorizeReplay: authorize,
          },
        );
        if (input.action === 'confirm') {
          const fresh = await catalog(ctx);
          if (input.selection.moveFrom)
            await verifyMoveReceipt(ctx, fresh, input.selection, receipt.id);
          const profile = fresh.result.profiles.find(
            (p) => p.id === receipt.profileId,
          );
          if (
            !profile ||
            !profile.accounts.includes(messages[0].row.account) ||
            (receipt.contactId &&
              !fresh.result.contacts.some(
                (c) => c.id === receipt.contactId && c.scope === profile.scope,
              )) ||
            (receipt.companyId &&
              !fresh.result.companies.some(
                (c) => c.id === receipt.companyId && c.scope === profile.scope,
              ))
          )
            deny();
        }
        return reply(receipt);
      }
      const receipt = await service.mutate(
        { ...actor, quiet: true },
        async (prepared, query) => {
          await check(query);
          const tx = { ...ctx, q: query, actor: prepared };
          const current = await catalog(tx, authorizedBoxes);
          if (
            (input.isolate || input.linkReview || input.preserveLogo) &&
            input.restoreVersion === undefined
          )
            conflict();
          if (input.restoreTemplate || input.restoreVersion !== undefined) {
            if (
              input.review ||
              input.local ||
              input.origin ||
              input.removeLogoId
            )
              deny();
            const exact = saveInput.shape.profile.safeParse(input.profile);
            if (!exact.success) conflict();
            const effect = await restoreTemplate(
              tx,
              current,
              exact.data,
              input.restoreVersion,
              !!input.restoreTemplate,
              input.isolate,
              input.linkReview,
              input.preserveLogo,
            );
            await check(query);
            return effect;
          }
          const profile = await completeProfileEdit(tx, current, input);
          let initialTables;
          if (input.review) {
            if (
              input.origin ||
              (input.local && (!input.review.existing || input.local.private))
            )
              deny();
            initialTables = await verifyProfileReview(
              tx,
              profile,
              input.review,
              current,
            );
          }
          if (input.review?.schema && (input.local || input.removeLogoId))
            deny();
          const effect = input.review?.schema
            ? await saveSchemaAmendment(tx, profile, input.review.schema)
            : await saveProfile(
                tx,
                current,
                { ...input, profile },
                false,
                initialTables,
                input.local,
              );
          await check(query);
          return effect;
        },
        {
          key,
          operation: 'profileDesk.' + input.action,
          input,
          authorize,
          authorizeReplay: authorize,
        },
      );
      const fresh = await catalog(ctx);
      const saved = input.local
        ? (await readLocal(ctx, fresh, receipt.id)).current
        : fresh.result.profiles.find((p) => p.id === receipt.id);
      if (!saved) deny();
      if (saved.revision !== receipt.revision) conflict();
      return reply(saved);
    },
  );
}
