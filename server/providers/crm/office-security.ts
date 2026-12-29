import type { AuditConfig } from '@nocobase/audit';
import { z } from 'zod';
import { type Actor, requireCapability } from './authorization.js';
import { CrmError } from './schema.js';

export const securityStatus = z.strictObject({
  checkedAt: z.iso.datetime(),
  passwordLogin: z.boolean(),
  selfRegistration: z.boolean(),
  resetEnabled: z.boolean(),
  storedSessions: z.boolean(),
  technicalDays: z.number().positive().nullable(),
  audit: z.enum(['off', 'missing', 'configured']),
  fileDays: z.array(z.number().positive()),
  otherDestinations: z.boolean(),
});
export async function requireSecurityManager(actor: Actor) {
  if (actor.via || actor.origin) throw new CrmError('forbidden', 403);
  await requireCapability(actor, 'manage', 'settings');
}

// checkedAt timestamps the configuration read only. Probes require an explicit run.
export async function inspectSecurity(
  actor: Actor,
  read: (key: string) => unknown,
) {
  await requireSecurityManager(actor);
  const audit = read('audit') as AuditConfig | undefined;
  const destinations =
    audit?.enabled === false ? [] : Object.values(audit?.transports ?? {});
  const passwordLogin = read('auth.emailAndPassword.enabled') === true;
  // Only disclose operational flags and durations, never transport paths or sender configuration.
  return securityStatus.parse({
    checkedAt: new Date().toISOString(),
    passwordLogin,
    selfRegistration:
      passwordLogin && read('auth.emailAndPassword.disableSignUp') === false,
    resetEnabled: read('auth.passwordReset.enabled') === true,
    storedSessions: read('auth.session.storeSessionInDatabase') === true,
    technicalDays:
      read('logging.file.enabled') === true
        ? (read('logging.file.retentionDays') ?? null)
        : null,
    audit:
      audit?.enabled === false
        ? 'off'
        : destinations.length
          ? 'configured'
          : 'missing',
    fileDays: destinations
      .filter((d) => d.driver === 'file')
      .map((d) => d.options?.retentionDays ?? 180),
    otherDestinations: destinations.some((d) => d.driver !== 'file'),
  });
}
