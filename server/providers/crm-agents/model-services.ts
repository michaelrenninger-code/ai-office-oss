import type { Application } from '@nocobase/app-server/application';
import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import { loggingToken } from '@nocobase/app-server/logging';
import { databaseManagerToken, type QueryAdapter } from '@nocobase/db';
import { jsonValue } from '../crm/values.js';
import type { CrmModelService } from '../../config/ai.js';

// Compatibility bridge for legacy ai.llmServices configuration. Native
// Model services remain authoritative for credentials and ordinary changes.
const claimed = JSON.stringify({ version: 1 });
const disablePending = JSON.stringify({ version: 1, disablePending: true });

// The provider names config.yml uses (the AI Employee plugin's, which the
// CRM once ran on), as the Agents plugin's.
const PROVIDERS: Record<string, string> = {
  dashscope: 'alibaba',
  openai: 'openai',
  deepseek: 'deepseek',
};
// The Agents plugin's Alibaba provider calls the international endpoint;
// the CRM's DashScope keys are the China region's.
const DASHSCOPE_CHINA = 'https://dashscope.aliyuncs.com/compatible-mode/v1';

// Match the native service name derived from a title (including the 48
// character limit). The receipt fits the crmSettings primary key.
function serviceName(title: string, provider: string): string {
  return (
    title
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 48) || provider
  );
}

function sourceProvider(service: CrmModelService) {
  const name = service.provider ?? '';
  return Object.hasOwn(PROVIDERS, name) ? PROVIDERS[name] : undefined;
}

export function configuredModelServiceDisabled(
  configured: Record<string, CrmModelService> | undefined,
  name: string,
) {
  return Object.entries(configured ?? {}).some(
    ([title, service]) =>
      service.enabled === false &&
      serviceName(title, sourceProvider(service) ?? '') === name,
  );
}

const receiptId = (name: string) => 'ai-provision:' + name;

function provisioningReceipt(q: QueryAdapter, name: string) {
  return q
    .selectFrom('crmSettings')
    .select('value')
    .where('id', '=', receiptId(name))
    .executeTakeFirst();
}

function hasPendingDisable(value: unknown) {
  const receipt = jsonValue(value);
  return (
    typeof receipt === 'object' &&
    receipt !== null &&
    'disablePending' in receipt &&
    receipt.disablePending === true
  );
}

export async function modelServiceDisablePending(
  q: QueryAdapter,
  name: string,
) {
  return hasPendingDisable((await provisioningReceipt(q, name))?.value);
}

// A disabled source also blocks CRM resolution if the native disable failed.
const revoked = new WeakMap<
  Agents,
  { names: Set<string>; unavailable: boolean }
>();
export function serviceRevoked(agents: Agents, name: string): boolean {
  const state = revoked.get(agents);
  return Boolean(state?.unavailable || state?.names.has(name));
}

export async function provisionModelServices(
  app: Application,
  agents: Agents,
): Promise<void> {
  const configured =
    app.config?.get<Record<string, CrmModelService>>('ai.llmServices') ?? {};
  const disabled = new Set<string>();
  const entries = new Map<
    string,
    { title: string; service: CrmModelService; provider?: string }
  >();
  for (const [title, service] of Object.entries(configured)) {
    const provider = sourceProvider(service);
    const name = serviceName(title, provider ?? '');
    if (!name) continue;
    if (service.enabled === false) disabled.add(name);
    if (!entries.has(name)) entries.set(name, { title, service, provider });
  }
  const state = { names: new Set(disabled), unavailable: false };
  revoked.set(agents, state);
  const warn = () =>
    app.container
      .resolve(loggingToken)
      .getLogger('crm-agents')
      .warn('Model service provisioning incomplete');
  let existing;
  try {
    existing = new Map(
      (await agents.models.services.list()).map((service) => [
        service.name,
        service,
      ]),
    );
  } catch {
    // Outstanding disable requests cannot be matched to the native inventory.
    state.unavailable = true;
    warn();
    return;
  }
  const names = new Set([...entries.keys(), ...existing.keys()]);

  for (const name of names) {
    if (name.length > 48) continue;
    const current = existing.get(name);
    const entry = entries.get(name);
    const off = disabled.has(name);
    const id = receiptId(name);
    let disable = off && Boolean(current?.enabled);
    try {
      const query = app.container.resolve(databaseManagerToken).query();
      const receipt = await provisioningReceipt(query, name);
      const pending = hasPendingDisable(receipt?.value);
      disable ||= pending && Boolean(current?.enabled);
      if (pending) state.names.add(name);
      const now = new Date();
      if (disable && !pending) {
        // Persist intent before the native mutation. Removing or changing the
        // legacy source cannot cancel an outstanding disable.
        if (receipt) {
          await query
            .updateTable('crmSettings')
            .set({ value: disablePending, updatedAt: now })
            .where('id', '=', id)
            .execute();
        } else {
          await query
            .insertInto('crmSettings')
            .values({ id, value: disablePending, updatedAt: now })
            .execute();
        }
      }
      if (disable)
        await agents.models.services.update(name, { enabled: false });
      if (disable || pending) {
        // The native service is now off. Keep the one-time receipt, and leave
        // a future deliberate re-enable to native administration.
        await query
          .updateTable('crmSettings')
          .set({ value: claimed, updatedAt: new Date() })
          .where('id', '=', id)
          .execute();
        if (!off) state.names.delete(name);
        continue;
      }
      if (receipt || !entry) continue;

      const { title, service, provider } = entry;
      const apiKey = service.options?.apiKey;
      const models = service.enabledModels ?? [];
      if (
        !current &&
        !off &&
        (service.options?.provisionOnStart !== true ||
          !provider ||
          typeof apiKey !== 'string' ||
          !apiKey.trim() ||
          !models.length)
      )
        continue;

      // Claim before creating. The native store owns later deletion, and a
      // prior installation without a receipt still requires explicit opt-in.
      await query
        .insertInto('crmSettings')
        .values({
          id,
          value: claimed,
          updatedAt: now,
        })
        .execute();
      if (current || off || !provider || typeof apiKey !== 'string') continue;
      const baseUrl =
        typeof service.options?.baseURL === 'string'
          ? service.options.baseURL
          : provider === 'alibaba'
            ? DASHSCOPE_CHINA
            : null;
      const created = await agents.models.services.create({
        title,
        provider,
        baseUrl,
        apiKey,
        enabled: false,
        models: models.map(({ value, label }) => ({ value, label })),
      });
      if (service.title && service.title !== created.title)
        await agents.models.services.update(created.name, {
          title: service.title,
        });
    } catch {
      if (disable || current) state.names.add(name);
      // Neither provider exceptions nor configuration values belong in logs.
      warn();
    }
  }
}

// For a separately authorized administrative rotation only. Startup never
// probes a service. Pin the probe to the reviewed endpoint and recheck it
// before replacing the native secret. Never return the provider's message.
export async function rotateOfficeModelKey(
  agents: Agents,
  target: {
    modelService: string;
    model: string;
    provider: string;
    baseUrl: string | null;
  },
  apiKey: string,
): Promise<'rotated' | 'blocked' | 'probeFailed' | 'unknown'> {
  const { modelService, model, provider, baseUrl } = target;
  const services = agents.models.services;
  const current = async () =>
    (await services.list()).find(
      (service) =>
        service.name === modelService &&
        service.enabled &&
        !serviceRevoked(agents, modelService) &&
        service.provider === provider &&
        service.baseUrl === baseUrl &&
        service.models.some(
          (item) => item.kind === 'chat' && item.value === model,
        ),
    );
  if (!apiKey.trim()) return 'blocked';
  try {
    const service = await current();
    if (!service) return 'blocked';
    const result = await services.check({
      provider: service.provider,
      baseUrl,
      model,
      kind: 'chat',
      apiKey,
    });
    if (result.ok !== true) return 'probeFailed';
    if (!(await current())) return 'blocked';
  } catch {
    return 'probeFailed';
  }
  try {
    await services.update(modelService, { apiKey });
    return 'rotated';
  } catch {
    return 'unknown';
  }
}
