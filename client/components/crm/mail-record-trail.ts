import { maximumParents } from './record-journey.js';
export { maximumParents };
import { z } from 'zod';

export const crmMailLocation = z.strictObject({
  pathname: z
    .string()
    .regex(
      /^\/(companies|contacts|opportunities|leads)\/[a-zA-Z0-9_-]{1,160}\/mail$/u,
    ),
  search: z
    .string()
    .regex(
      /^(?:\?(?:scope|view)=(?:mine|team|all)(?:&(?:scope|view)=(?:mine|team|all))?)?$/u,
    )
    .refine((search) => {
      const keys = [...new URLSearchParams(search).keys()];
      return keys.length === new Set(keys).size;
    }),
  hash: z.enum(['', '#mail']),
});

export const drawerEntry = z.object({
  target: z
    .string()
    .regex(
      /^(companies|contacts|opportunities|tasks|approvals|leads)\/[^/?#]+$/u,
    ),
  tab: z
    .string()
    .regex(/^[A-Za-z][A-Za-z-]{0,40}$/u)
    .optional(),
  event: z.string().optional(),
});
export type DrawerEntry = z.infer<typeof drawerEntry>;

export const drawerTrail = z.object({
  target: z.string(),
  token: z.string().optional(),
  parents: z.array(drawerEntry).max(maximumParents),
});

export function permittedTab({ target, tab }: DrawerEntry) {
  const entity = target.split('/')[0];
  if (tab === 'mail')
    return ['companies', 'contacts', 'opportunities', 'leads'].includes(entity);
  if (tab === 'tasks')
    return ['companies', 'opportunities', 'leads'].includes(entity);
  return true;
}

export function drawerPath({ target, tab }: DrawerEntry) {
  return '/' + target + (tab ? '/' + tab : '');
}

// Interpret pasted links and cross-workspace returns identically. A duplicate
// event is as ambiguous as a duplicate entity or tab.
export function linkedDrawerSelection(
  params: URLSearchParams,
  target: string | null | undefined,
) {
  if (
    !target ||
    params.get('open') !== target ||
    ['open', 'openTab', 'event'].some((key) => params.getAll(key).length > 1)
  )
    return;
  const entry = drawerEntry.safeParse({
    target,
    tab: params.get('openTab') ?? undefined,
    event: params.get('event') ?? undefined,
  }).data;
  return entry && permittedTab(entry) ? entry : undefined;
}
