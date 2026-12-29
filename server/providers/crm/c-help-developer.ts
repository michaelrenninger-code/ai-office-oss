import { z } from 'zod';
import {
  catalog,
  deny,
  profile,
  saveProfile,
  type Context,
} from './c-profile.js';
import { bindGrants } from './grant-snapshot.js';

const editable = profile
  .pick({ name: true, color: true, icon: true, labels: true })
  .partial();
type DraftField = keyof z.infer<typeof editable>;

const proposalSchema = z.strictObject({
  version: z.literal(1),
  changes: editable,
});

// The editor supplies its current draft and the explicitly authorized fields.
// The external proposal cannot select another profile or change its identity,
// sources, draft state or grants. Preview uses the existing profile service.
export async function previewDeveloperProposal(
  ctx: Context,
  draft: z.input<typeof profile>,
  allowedFields: ReadonlySet<DraftField>,
  proposal: unknown,
) {
  const parsed = proposalSchema.safeParse(proposal);
  if (!parsed.success) deny();
  const { changes } = parsed.data;
  for (const key of Object.keys(changes) as DraftField[]) {
    if (!allowedFields.has(key) || changes[key] === undefined) deny();
  }
  const checked = profile.safeParse({ ...draft, ...changes });
  if (!checked.success) deny();
  const verify = await bindGrants(ctx.q, ctx.actor.id);
  const scope = await catalog(ctx);
  const result = await saveProfile(
    ctx,
    scope,
    { action: 'save', profile: checked.data },
    true,
  );
  await verify(ctx.q);
  return result.preview;
}
