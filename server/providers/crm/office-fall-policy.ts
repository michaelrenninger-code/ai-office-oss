import { approvalDecision } from './office-fall-time.js';
import { CrmError } from './schema.js';
export {
  personalNotice,
  explainPersonalNotice,
  taskNotice,
} from './office-notice-policy.js';

export async function checkSelections(
  input: { roles: readonly string[]; users: readonly string[] },
  eligible: (roles: string[], users: string[]) => Promise<ReadonlySet<string>>,
) {
  const roles = [...new Set(input.roles)],
    users = [...new Set(input.users)];
  if (!roles.length && !users.length)
    throw new CrmError('noApprovers', 400, 'roles');
  for (const role of roles)
    if (!role || !(await eligible([role], [])).size)
      throw new CrmError('noApprovers', 400, 'roles');
  for (const id of users)
    if (!id || !(await eligible([], [id])).has(id))
      throw new CrmError('noApprovers', 400, 'users');
}
type Rule = Parameters<typeof approvalDecision>[0] & {
  priority: number;
  blocked: boolean;
};
export function reviewPolicy(
  rules: Rule[],
  ctx: Parameters<typeof approvalDecision>[1],
  members: Record<string, string[]>,
) {
  const [first, second] = [...rules].sort((a, b) => b.priority - a.priority);
  if (
    !first ||
    !Number.isSafeInteger(first.priority) ||
    first.priority === second?.priority ||
    rules.some((r) => r.blocked)
  )
    return null;
  return approvalDecision(first, {
    ...ctx,
    people: ctx.people.filter((id) => members[first.role]?.includes(id)),
  });
}
