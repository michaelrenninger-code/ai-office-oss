import type { DatabaseManager } from '@nocobase/db';
import type { Actor } from './authorization.js';
import { CrmError } from './schema.js';
import type { ProfileRule } from './office-profile-rules.js';

type Selection = { profileId: string; ruleIds?: string[]; ruleStamp?: string };
// Never read a customer identity from trial data, an instruction or a display name.
// A chosen rule is data for the operator. It cannot grant an agent tools or fields.
export async function trialRules(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  draft: Selection,
  saving = false,
) {
  if (!draft.ruleIds?.length) return;
  if (!saving && !draft.ruleStamp) throw new CrmError('conflict', 409);
  const { resolveOfficeProfileRules } = await import('./office-profile.js');
  const context = await resolveOfficeProfileRules(
    db,
    actor,
    draft.profileId,
    async () => null,
    // A native selection starts without a stamp. A retained selection
    // must still match its original approval even during a new save.
    draft.ruleStamp,
  );
  const rules: ProfileRule[] = [];
  for (const id of draft.ruleIds) {
    const rule = context.rules.find((r) => r.id === id);
    if (!rule || rule.scope === 'customer')
      throw new CrmError('forbidden', 403);
    rules.push(rule);
  }
  return { stamp: context.stamp, revision: context.revision, rules };
}
