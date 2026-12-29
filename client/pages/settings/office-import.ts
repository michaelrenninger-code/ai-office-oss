import { ApiClientError, createUuid } from '@nocobase/app-client';
import type { useCrmApi } from '../../components/crm/api.js';
import type { Version } from './office-draft.js';
import { examples } from './office-examples.js';

type Api = ReturnType<typeof useCrmApi>;
type Preferences = Record<string, Record<string, string>>;
const preferencesPath = 'users/me/preferences';
const agentsPath = 'systemSettings/officeAgents';
const flowsPath = 'systemSettings/officeFlows';
const defaultKey = 'office.r14.default';
const agentKey =
  /^office\.r14\.(personal|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.1\.0\.([a-f0-9]{12})$/u;
const entries = Object.entries(examples.preferences).map(([key, value]) => {
  const match = agentKey.exec(key);
  return {
    key,
    value,
    agent: match && { profileId: match[1], slot: match[2] },
  };
});

function hasPreference(
  prefs: Preferences,
  { key, agent }: (typeof entries)[number],
) {
  if (Object.hasOwn(prefs, key)) return true;
  return (
    !!agent &&
    prefs[`office.r14.${agent.profileId}.archive.1.0`]?.[agent.slot] === '1'
  );
}

async function createExample(
  api: Api,
  path: string,
  input: unknown,
  exists: () => Promise<boolean>,
) {
  try {
    await api(path, 'POST', input, Date.now() + '.' + createUuid());
  } catch (error) {
    // Another import can win the create-only check after our initial read.
    if (
      !(error instanceof ApiClientError && error.status === 409) ||
      !(await exists())
    )
      throw error;
  }
}

export async function importExamples(
  api: Api,
  ownerId: string,
  progress: (done: number, total: number) => void,
) {
  const readPreferences = async () =>
    (
      await api<{ data: Preferences }>(
        preferencesPath +
          '?' +
          new URLSearchParams({ expectedUserId: ownerId }).toString(),
      )
    ).data;
  const readFlows = async () =>
    (await api<{ data: Version[] }>(flowsPath)).data;
  const read = () => Promise.all([readPreferences(), readFlows()]);
  // Read committed entries on every start. A lost response can be recovered
  // from these fixed identities, without replaying an edit or storing drafts.
  const [prefs, flows] = await read();
  const savedFlow = (
    versions: Version[],
    example: (typeof examples.flows)[number],
  ) =>
    versions.some(
      (v) =>
        v.flowId === example.flowId &&
        v.definition.profileId === example.definition.profileId,
    );
  const total = entries.length + examples.flows.length;
  let done = 0;
  progress(done, total);
  for (const entry of entries) {
    if (!hasPreference(prefs, entry)) {
      if (entry.agent)
        await createExample(
          api,
          agentsPath,
          {
            ...entry.agent,
            action: 'save',
            expected: null,
            expectedUserId: ownerId,
            value: entry.value,
          },
          async () => hasPreference(await readPreferences(), entry),
        );
      else
        await createExample(
          api,
          'officePreferences/write',
          {
            key: entry.key,
            expected: null,
            value: entry.value,
            expectedUserId: ownerId,
          },
          async () => hasPreference(await readPreferences(), entry),
        );
    }
    progress(++done, total);
  }
  for (const example of examples.flows) {
    if (!savedFlow(flows, example))
      await createExample(api, flowsPath, example, async () =>
        savedFlow(await readFlows(), example),
      );
    progress(++done, total);
  }
  const [next, versions] = await read();
  if (
    entries.some((entry) => !hasPreference(next, entry)) ||
    examples.flows.some((example) => !savedFlow(versions, example))
  )
    throw Error('Incomplete import');

  const first = examples.profiles['Firma Nord'];
  if (
    !Object.hasOwn(next, defaultKey) &&
    !versions.some(
      (v) => !examples.flows.some((example) => example.flowId === v.flowId),
    )
  )
    await createExample(
      api,
      'officePreferences/write',
      {
        key: defaultKey,
        expected: null,
        value: { profile: first },
        expectedUserId: ownerId,
      },
      async () => Object.hasOwn(await readPreferences(), defaultKey),
    );
  return first;
}
