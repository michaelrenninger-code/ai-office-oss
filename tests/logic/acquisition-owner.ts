import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type { signIn } from '@nocobase/app-plugin-authentication/testing';

// The test administrator must explicitly be a seller before owning CRM rows.
export async function provisionSyntheticSeller(
  admin: Awaited<ReturnType<typeof signIn>>,
) {
  const path = '/users/' + admin.user.id;
  const current = await admin.fetch(path);
  expect(current.status).toBe(200);
  const roles: string[] = (await current.json()).data.roleScopes.app;
  if (roles.includes('crm-sales-manager')) return;
  const result = await admin.fetch(path, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      Origin: 'http://localhost',
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
    },
    body: JSON.stringify({
      roleScopes: { app: [...roles, 'crm-sales-manager'] },
    }),
  });
  expect(result.status).toBe(200);
}
