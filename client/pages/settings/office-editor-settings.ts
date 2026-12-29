import type { Definition, Version } from './office-draft.js';
type Fields = Record<string, string>;
export const personalKey = 'office.r14.personal';
export function personalValues(v: Fields) {
  return Object.fromEntries(
    [
      'Anzeigename',
      'Name des Eintrags',
      'Datumsformat',
      'Zeitzone',
      'Sprache',
      'Farbschema',
    ].flatMap((k) => (typeof v[k] === 'string' ? [[k, v[k]]] : [])),
  );
}
export function affectedFlows(
  versions: Version[],
  area: number,
  values: Fields,
  prefs: Record<string, Fields>,
) {
  const models = values.Modelle?.split(/,\s*/) ?? [];
  const services = values.Dienste?.split(/,\s*/) ?? [];
  return versions
    .filter(({ definition: d, archived }) => {
      if (archived) return false;
      if (area === 1) {
        const bindings = [
          { name: d.agent, slot: d.agentSlot },
          ...(d.steps ?? [])
            .filter((step) => step.type === 'Agent')
            .map((step) => ({ name: step.agent, slot: step.agentSlot })),
          ...(d.goals.includes('O6')
            ? [
                {
                  name: d.outputSettings?.transfer,
                  slot: d.outputSettings?.transferSlot,
                },
              ]
            : []),
        ].filter(({ name, slot }) => name || slot);
        const explicitModels = (d.steps ?? [])
          .filter((step) => step.type === 'Agent')
          .map(({ model }) => model)
          .filter((model) => model && model !== 'Vom Agenten');
        const recipeModel = String(d.recipe?.values.model ?? '').split(
          ' · ',
        )[0];
        if (
          d.kind === 'automation' &&
          !d.goals.includes('O6') &&
          !bindings.length &&
          !explicitModels.length &&
          !recipeModel
        )
          return false;
        if (!models.length) return true;
        const prefix = 'office.r14.' + d.profileId.toLowerCase() + '.1.0.';
        return (
          explicitModels.some((model) => models.includes(model)) ||
          Object.entries(prefs).some(
            ([key, agent]) =>
              key.startsWith(prefix) &&
              models.includes(agent.Modell) &&
              bindings.some(({ name, slot }) =>
                slot ? key.slice(prefix.length) === slot : name === agent.Name,
              ),
          ) ||
          (!bindings.length && models.includes(recipeModel))
        );
      }
      if (area === 2) {
        const mail =
          d.event.includes('Mail') ||
          d.sourceSettings?.origin === 'E-Mail' ||
          d.goals.includes('O4');
        return (
          ((!services.length || services.includes('E-Mail')) && mail) ||
          (services.includes('Kalender') && d.event === 'Zeitplan') ||
          (services.includes('Aufgaben') && d.goals.includes('O5')) ||
          (services.includes('Kontakte') &&
            d.sourceSettings?.origin === 'Kunde')
        );
      }
      return false;
    })
    .map((v) => ({
      id: v.flowId + ':' + v.revision,
      name: v.definition.name + ' · V' + v.revision,
    }));
}
export function profileChange(d: Definition): Partial<Definition> {
  return {
    agent: undefined,
    agentSlot: undefined,
    ruleIds: undefined,
    ruleStamp: undefined,
    agentStamp: undefined,
    knowledgeStamp: undefined,
    recipe: undefined,
    documentSkill: undefined,
    steps: d.steps?.map((s) => ({
      ...s,
      agent: '',
      agentSlot: undefined,
      pdf: false,
      skills: [],
      model: 'Vom Agenten',
    })),
    mapping: d.goals.includes('O2')
      ? [{ source: '', table: '', field: '' }]
      : [],
    sourceSettings: d.sourceSettings && {
      ...d.sourceSettings,
      readTables: [],
      formulaFields: undefined,
      trigger: undefined,
      fileSource: undefined,
      akLabel: '',
      filter: '',
      except: '',
      before: '',
      after: '',
    },
    outputSettings: d.outputSettings && {
      ...d.outputSettings,
      transfer: '',
      transferSlot: undefined,
      recipient: '',
      folder: '',
      task: '',
      payload: [],
    },
  };
}
export function matchModules<T extends { path: string; label: string }>(
  groups: { links: T[] }[],
  query: string,
) {
  const key = query.trim().toLocaleLowerCase('de');
  return Array.from(
    new Map(
      groups
        .flatMap((g) => g.links)
        .filter((l) => l.label.toLocaleLowerCase('de').includes(key))
        .map((l) => [l.path, l]),
    ).values(),
  ).sort((a, b) => a.label.localeCompare(b.label, 'de'));
}
export function evidenceFields(
  v: Record<string, string | string[]>,
  scope: string[],
  profileId: string,
  prefs: Record<string, Fields>,
) {
  const prefix = 'office.r14.' + profileId + '.';
  const role = prefs[prefix + '5.1'],
    provider = prefs[prefix + '1.1'],
    account = prefs[prefix + '2.1'];
  const context = String(v.context),
    model = String(v.model).split(' · ')[0];
  const has = (value: string | undefined, key: string) =>
    value?.split(/,\s*/).includes(key);
  if (
    !role ||
    !['Lesen', 'Bearbeitung'].includes(role.Rolle) ||
    !has(role.Vorgänge, 'Lesen') ||
    !has(role['Sichtbare Bereiche'], context) ||
    !provider ||
    provider.Freigabe === 'Gesperrt' ||
    !has(provider.Modelle, model) ||
    !has(provider.Aufgaben, 'Chat')
  )
    return [];
  if (
    context === 'E-Mail' &&
    (!account ||
      account.Kontoname !== v.account ||
      !has(account.Dienste, 'E-Mail') ||
      ['Trennen', 'Recht entzogen'].includes(account.Verbindung) ||
      !has(prefs[prefix + '5.0']?.['Aktionen je Profil'], 'Mailtext'))
  )
    return [];
  return scope.filter((k) => has(role.Feldrechte, k));
}
export function voiceStatus(
  sample: boolean,
  personal: Fields,
  preview: Fields,
) {
  const shown = preview.allowVoice !== '0';
  const enabled = personal['Diktat anbieten'] === 'Ja';
  const service =
    preview.voiceService === '1' ||
    (sample && preview.voiceService === undefined);
  return {
    warning: sample && shown && (!enabled || !service),
    usable: shown && enabled && service,
  };
}
