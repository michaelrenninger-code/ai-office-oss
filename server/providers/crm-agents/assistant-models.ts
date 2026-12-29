import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import type { DatabaseManager } from '@nocobase/db';
import { ApiError } from '@nocobase/app-server/router';
import {
  chatModels,
  modelKeyOf,
  resolveOfficeModels,
} from './office-model-policy.js';
export { modelKeyOf } from './office-model-policy.js';

const ASSISTANT_MODELS = 'ai-assistant-models';

export interface AssistantModelSetting {
  // The models picked, as `service/model`; empty for every one.
  models: string[];
  // The one a new conversation starts on; null for the first offered.
  defaultModel: string | null;
}

export async function assistantModelSetting(
  database: DatabaseManager,
): Promise<AssistantModelSetting> {
  const row = await database
    .query()
    .selectFrom('crmSettings')
    .select('value')
    .where('id', '=', ASSISTANT_MODELS)
    .executeTakeFirst();
  if (!row) return { models: [], defaultModel: null };
  let raw: unknown;
  try {
    raw = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
  } catch {
    throw new Error('Invalid assistant model setting');
  }
  const value = (raw ?? {}) as Partial<AssistantModelSetting>;
  if (
    !Array.isArray(value.models) ||
    value.models.some((key) => typeof key !== 'string' || !key.trim()) ||
    (value.defaultModel != null &&
      (typeof value.defaultModel !== 'string' || !value.defaultModel.trim()))
  )
    throw new Error('Invalid assistant model setting');
  return { models: value.models, defaultModel: value.defaultModel ?? null };
}

// For read-only settings views. An empty result must never be used as a
// native conversation scope, where it would authorize the plugin default.
export async function assistantModelOptions(
  agents: Agents,
  database: DatabaseManager | null,
): Promise<string[]> {
  const setting = database
    ? await assistantModelSetting(database).catch(() => null)
    : { models: [], defaultModel: null };
  if (setting) {
    const decision = await resolveOfficeModels(agents, database, {
      task: 'assistant',
      context: 'chat',
      dataTypes: ['crm', 'text'],
      tools: ['crm', 'crm_skill'],
      allowed: setting.models.length ? setting.models : undefined,
      preferred: setting.defaultModel ?? undefined,
    });
    if (decision.status === 'allowed') return decision.models.map(modelKeyOf);
  }
  return [];
}

// An empty scope list means unrestricted to the native chat backend.
// Never pass it through on denial, even when a caller selects a model.
export async function assistantModels(
  agents: Agents,
  database: DatabaseManager | null,
): Promise<string[]> {
  const options = await assistantModelOptions(agents, database);
  if (options.length) return options;
  throw new ApiError({
    status: 'FAILED_PRECONDITION',
    reason: 'MODEL_UNAVAILABLE',
    domain: 'crm',
    message: 'No allowed model is available for this conversation.',
  });
}

// An administrator's choice. A model no enabled service offers is refused,
// and so is a default outside the models picked; the caller has checked
// who may change it.
export async function saveAssistantModels(
  agents: Agents,
  database: DatabaseManager,
  setting: AssistantModelSetting,
): Promise<{ invalid: 'models' | 'defaultModel' } | null> {
  const offered = (await chatModels(agents)).map(modelKeyOf);
  const models = [...new Set(setting.models)];
  if (models.some((key) => !offered.includes(key)))
    return { invalid: 'models' };
  if (
    setting.defaultModel &&
    !(models.length ? models : offered).includes(setting.defaultModel)
  )
    return { invalid: 'defaultModel' };
  const value = JSON.stringify({
    version: 1,
    models,
    defaultModel: setting.defaultModel,
  });
  const query = database.query();
  const exists = await query
    .selectFrom('crmSettings')
    .select('id')
    .where('id', '=', ASSISTANT_MODELS)
    .executeTakeFirst();
  if (exists)
    await query
      .updateTable('crmSettings')
      .set({ value, updatedAt: new Date() })
      .where('id', '=', ASSISTANT_MODELS)
      .execute();
  else
    await query
      .insertInto('crmSettings')
      .values({ id: ASSISTANT_MODELS, value, updatedAt: new Date() })
      .execute();
  return null;
}
