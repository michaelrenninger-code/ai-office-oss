import type { QueryAdapter } from '@nocobase/db';
import type { Actor } from './authorization.js';
import { bindGrants } from './grant-snapshot.js';
import { exclusiveMandate, nextAccess } from './next.js';
import { CrmError } from './schema.js';
import type { CrmService } from './service.js';

export async function submitPrivateChange<T>(
  service: CrmService,
  actor: Actor,
  operation: 'next.edit' | 'next.import',
  input: unknown,
  key: string | undefined,
  onReplay: () => void,
  change: (query: QueryAdapter, mandate: string) => Promise<T>,
) {
  const checkGrants = await bindGrants(service.database.query(), actor.id);
  const mid = await nextAccess(service, actor);
  if (!key) throw new CrmError('required', 400, 'Idempotency-Key');
  const authorize = async () => {
    if ((await nextAccess(service, actor)) !== mid)
      throw new CrmError('conflict', 409);
  };
  return service.mutate(
    { ...actor, users: [] },
    async (_, query) => {
      await checkGrants(query);
      if ((await exclusiveMandate(query, actor.id)) !== mid)
        throw new CrmError('conflict', 409);
      return change(query, mid);
    },
    {
      key,
      operation,
      input: { mid, input },
      authorize,
      authorizeReplay: authorize,
      onReplay,
    },
  );
}
