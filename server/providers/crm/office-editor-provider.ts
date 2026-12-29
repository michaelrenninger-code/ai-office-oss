import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import { createHash } from 'node:crypto';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { type Actor, requireCapability } from './authorization.js';
import { CrmError } from './schema.js';
import { ledgerHead, appendLedger } from './office-editor-store.js';
import type { flowDefinition } from './office-flows.js';

import {
  archivedNativeProviderSlots,
  currentNativeBinding,
  type editorModelTask,
  manageNativeProvider,
  nativeBindingStatus,
  nativeProviderInput,
  nativeProviderRegistry,
} from './office-editor-provider-native.js';
export { scopedNativeEditorBinding } from './office-editor-provider-native.js';

const candidate = z.strictObject({
  service: z.enum(['OpenAI', 'Anthropic', 'Lokaler Dienst']),
  reference: z.enum(['valid', 'invalid']),
  models: z
    .array(z.enum(['Kompakt', 'Standard', 'Analyse', 'Lokal']))
    .min(1)
    .max(4),
  tasks: z
    .array(z.enum(['Dokumente', 'Vertrieb', 'Chat', 'Planung', 'Freigaben']))
    .min(1)
    .max(5),
  enabled: z.boolean(),
});
export const trialProviderInput = z.strictObject({
  profileId: z.uuid(),
  slot: z.string().regex(/^(?:[a-f0-9]{12})?$/),
  action: z.enum(['check', 'replace']),
  candidate,
  expectedRevision: z.number().int().nonnegative().optional(),
});
export const providerInput = z.union([nativeProviderInput, trialProviderInput]);
export const providerResult = z.object({
  revision: z.number().int().nonnegative(),
  available: z.boolean(),
  valid: z.boolean(),
  models: z.array(z.string()),
  evidence: z.string().optional(),
  bound: z.boolean().optional(),
  bindingStatus: nativeBindingStatus.optional(),
  selection: z
    .object({
      modelService: z.string(),
      models: z.array(z.object({ alias: z.string(), model: z.string() })),
      tasks: z.array(z.string()),
    })
    .optional(),
});
const catalog = {
  OpenAI: ['Kompakt', 'Standard'],
  Anthropic: ['Analyse'],
  'Lokaler Dienst': ['Lokal'],
} as Record<string, string[]>;
const registered = candidate.extend({
  region: z.literal('local-test'),
  maxContext: z.number().int().positive().max(8192),
  budget: z.literal(0),
});
type Binding = z.infer<typeof registered>;
const stream = (owner: string, profile: string, slot: string) =>
  createHash('sha256')
    .update(JSON.stringify(['provider', owner, profile, slot]))
    .digest('hex');
// Isolated simulated reference registry. Never takes a raw credential.
export async function manageProvider(
  db: DatabaseManager,
  actor: Actor,
  input: z.infer<typeof providerInput>,
  agents?: Agents,
) {
  await requireCapability(actor, 'manage', 'settings');
  if (actor.via || actor.origin) throw new CrmError('forbidden', 403);
  const trial = trialProviderInput.safeParse(input);
  if (!trial.success)
    return manageNativeProvider(
      db,
      actor,
      nativeProviderInput.parse(input),
      agents,
    );
  const {
    candidate: c,
    action,
    expectedRevision,
    profileId,
    slot,
  } = trial.data;
  const key = stream(actor.id, profileId, slot);
  const probe = () =>
    c.reference === 'valid' &&
    c.models.every((m) => catalog[c.service].includes(m)) &&
    new Set(c.models).size === c.models.length &&
    new Set(c.tasks).size === c.tasks.length;
  return db.transaction(async ({ query }) => {
    const revision = (await ledgerHead(query, key))?.revision ?? 0;
    if (action === 'check')
      return {
        revision,
        valid: probe(),
        available: c.enabled && probe(),
        models: c.enabled && probe() ? c.models : [],
      };
    if (expectedRevision !== revision || !probe())
      throw new CrmError('conflict', 409);
    const binding: Binding = {
      ...c,
      region: 'local-test',
      maxContext: 8192,
      budget: 0,
    };
    await appendLedger(query, key, revision + 1, 'provider', binding);
    return {
      revision: revision + 1,
      valid: true,
      available: c.enabled,
      models: c.enabled ? c.models : [],
    };
  });
}
export async function providerBindings(
  q: QueryAdapter,
  owner: string,
  d: z.infer<typeof flowDefinition>,
  agents: Record<string, unknown>[],
  slots: string[],
  archived: ReadonlySet<string> = new Set(),
) {
  const refs = [];
  const task: z.infer<typeof editorModelTask> =
    d.kind === 'chat'
      ? 'Chat'
      : d.documentSkill || d.goals.includes('O3')
        ? 'Dokumente'
        : d.goals.includes('O5')
          ? 'Planung'
          : 'Vertrieb';
  const tasks = new Set<z.infer<typeof editorModelTask>>([task]);
  if (
    d.documentSkill ||
    d.goals.includes('O3') ||
    d.steps?.some((t) => t.type === 'Agent' && t.pdf)
  )
    tasks.add('Dokumente');
  if (d.goals.includes('O5')) tasks.add('Planung');
  const native = await nativeProviderRegistry(q, owner, d.profileId);
  if (native) {
    const archivedNative = await archivedNativeProviderSlots(
      q,
      owner,
      d.profileId,
    );
    const configured = [];
    for (const [slot, entry] of Object.entries(native.slots ?? {})) {
      if (!entry || archived.has(slot) || archivedNative?.[slot] === '1')
        continue;
      if (
        [...tasks].every((needed) => entry.candidate.tasks.includes(needed)) &&
        (await currentNativeBinding(q, entry))
      )
        configured.push({ slot, entry });
    }
    for (const a of agents) {
      const model = String(a.Modell);
      const services = configured.flatMap(({ slot, entry }) =>
        entry.candidate.models
          .filter(({ alias }) => alias === model)
          .map(({ model }) => ({
            kind: 'native' as const,
            slot,
            revision: native.revision,
            modelService: entry.candidate.modelService,
            model,
          })),
      );
      if (!services.length)
        return {
          issue: 'Keine aktuelle native Modellreferenz für diese Aufgabe.',
          refs: [],
        };
      refs.push({ agent: a.Name, task, model, services });
    }
    return { issue: '', refs };
  }
  const configured = [];
  let hasRegistration = archived.size > 0;
  for (const slot of new Set(['', ...slots])) {
    const record = await ledgerHead(q, stream(owner, d.profileId, slot));
    if (!record) continue;
    hasRegistration = true;
    const parsed = registered.safeParse(record.entry);
    if (
      !archived.has(slot) &&
      record.kind === 'provider' &&
      parsed.success &&
      parsed.data.models.every((m) => catalog[parsed.data.service].includes(m))
    )
      configured.push({
        slot,
        revision: record.revision,
        b: parsed.data,
      });
  }
  for (const a of agents) {
    const model = String(a.Modell);
    const inputLength = (
      (typeof a.Anweisung === 'string' ? a.Anweisung : '') +
      String(d.recipe?.values.prompt ?? '') +
      d.instructions +
      (d.steps ?? []).map((s) => s.instruction).join('')
    ).length;
    const allowed = configured.filter(
      ({ b }) =>
        b.enabled &&
        b.reference === 'valid' &&
        b.region === 'local-test' &&
        b.budget === 0 &&
        b.maxContext >= inputLength &&
        b.models.some((m) => m === model) &&
        [...tasks].every((needed) => b.tasks.some((t) => t === needed)),
    );
    if (hasRegistration && !allowed.length)
      return {
        issue: 'Kein geprüfter Anbieter für Modell, Aufgabe und Kontext.',
        refs: [],
      };
    refs.push({
      agent: a.Name,
      task,
      model,
      services: allowed.map(({ slot, revision, b }) => ({
        slot,
        revision,
        modelService: b.service,
        model,
      })),
    });
  }
  return { issue: '', refs };
}
