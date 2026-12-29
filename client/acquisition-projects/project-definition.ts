import { settingRequest } from '../pages/settings/office-setting-request.js';

export const resourceGroups = [
  ['companies', 'plants', 'contacts', 'lists'],
  ['excludeCompanies', 'excludeContacts'],
  ['sources', 'events', 'opportunities', 'tasks', 'campaigns'],
  ['classifications', 'responsibilities', 'roles', 'rules', 'reports', 'chats'],
] as const;
export type Resource = (typeof resourceGroups)[number][number];
export const projectFields = ['name', 'description', 'goal'] as const;
export const filterFields = ['industry', 'country', 'search'] as const;
type ProjectField = (typeof projectFields)[number];
type FilterField = (typeof filterFields)[number];
export const processFields = [
  'principal',
  'offer',
  'territory',
  'roles',
  'limits',
] as const;
export const stepKinds = ['workflow', 'agent', 'automation', 'chat'] as const;
export const stepSources = [
  'companies',
  'contacts',
  'events',
  'sources',
] as const;
export const stepTargets = [
  'assessment',
  'taskProposal',
  'opportunityProposal',
  'replyBrief',
] as const;
export const stepTriggers = ['manual', 'onReview'] as const;
export type ProjectKnowledge = {
  name: string;
  content: string;
  source: string;
  validUntil: string;
  active: boolean;
};
export type ProjectSkill = {
  name: string;
  instruction: string;
  active: boolean;
};
export type ProjectStep = {
  name: string;
  kind: (typeof stepKinds)[number];
  skill: string;
  source: (typeof stepSources)[number];
  target: (typeof stepTargets)[number];
  trigger: (typeof stepTriggers)[number];
  after?: string;
  active: boolean;
};
export type ProjectProcess = Record<(typeof processFields)[number], string> & {
  knowledge: ProjectKnowledge[];
  skills: ProjectSkill[];
  steps: ProjectStep[];
};
export const processCollections = ['knowledge', 'skills', 'steps'] as const;
type ProcessCollection = (typeof processCollections)[number];
type ProcessField = (typeof processFields)[number];
type Field =
  | ProjectField
  | FilterField
  | Resource
  | Exclude<ProcessField, 'roles'>
  | ProcessCollection
  | 'logo'
  | 'targetRoles';
type RequestLabels = Record<
  | Field
  | ProjectStep['kind' | 'source' | 'target' | 'trigger']
  | 'enabled'
  | 'disabled',
  string
>;

export function emptyProcess(): ProjectProcess {
  return {
    principal: '',
    offer: '',
    territory: '',
    roles: '',
    limits: '',
    knowledge: [],
    skills: [],
    steps: [],
  };
}
export type ProjectDefinition = Record<ProjectField, string> &
  Record<Resource, string[]> & {
    filter: Record<FilterField, string>;
    logo?: string;
    process?: ProjectProcess;
  };

export function emptyProject(): ProjectDefinition {
  return {
    name: '',
    description: '',
    goal: '',
    filter: { industry: '', country: '', search: '' },
    companies: [],
    plants: [],
    contacts: [],
    lists: [],
    excludeCompanies: [],
    excludeContacts: [],
    sources: [],
    events: [],
    opportunities: [],
    tasks: [],
    campaigns: [],
    classifications: [],
    responsibilities: [],
    roles: [],
    rules: [],
    reports: [],
    chats: [],
  };
}

export type Option = { id: string; name: string };
export function copyProjectCapability(
  target: ProjectProcess,
  source: ProjectProcess,
  stepName: string,
  newStepName: string,
  newSkillName: string,
): ProjectProcess | undefined {
  const step = source.steps.find(({ name }) => name === stepName);
  const skill = step && source.skills.find(({ name }) => name === step.skill);
  const name = newStepName.trim();
  const skillName = newSkillName.trim();
  const comparable = (value: string) =>
    value.trim().normalize('NFKC').toLowerCase();
  if (
    !step ||
    !skill ||
    !name ||
    !skillName ||
    name.length > 100 ||
    skillName.length > 100 ||
    target.steps.length >= 20 ||
    target.skills.length >= 20 ||
    target.steps.some((entry) => comparable(entry.name) === comparable(name)) ||
    target.skills.some(
      (entry) => comparable(entry.name) === comparable(skillName),
    )
  )
    return;
  return {
    ...target,
    skills: [
      ...target.skills,
      { name: skillName, instruction: skill.instruction, active: false },
    ],
    steps: [
      ...target.steps,
      {
        name,
        skill: skillName,
        kind: step.kind,
        source: step.source,
        target: step.target,
        trigger: step.trigger,
        active: false,
      },
    ],
  };
}

export type ProjectOptions = Partial<Record<Resource, Option[]>>;
type Status = 'active' | 'draft' | 'archived';
type Revision = {
  revision: number;
  status: Status;
  definition: ProjectDefinition;
};
export type Project = Revision & {
  id: string;
  profileId: string;
  name: string;
  mandate: string;
  history: Revision[];
};
export type ProjectCatalog = {
  profiles: (Option & { mandate: string })[];
  projects: Project[];
  options?: ProjectOptions;
  canManage: boolean;
  canDevelop: boolean;
};
export type ProjectCommand = {
  profileId: string;
  projectId?: string;
  revision: number;
  definition: ProjectDefinition;
  via: 'editor' | 'developer';
  action: 'draft' | 'activate' | 'archive' | 'restore' | 'copy' | 'rollback';
  targetRevision?: number;
};
export type ProjectPreview = {
  token: string;
  hits: string[];
  added: string[];
  removed: string[];
  conflicts: string[];
  definition: ProjectDefinition;
};
export const projectEndpoint = 'workspace/acquisition/projects';

// Every proposed assignment resolves to the same fields and to resources
// already present in the editor's current profile catalog.
export function draftProjectRequest(
  request: string,
  basis: ProjectDefinition,
  options: ProjectOptions,
  labels: RequestLabels,
): ProjectDefinition | undefined {
  const match = (left: string, right: string) =>
    left.trim().normalize('NFKC').toLowerCase() ===
    right.trim().normalize('NFKC').toLowerCase();
  const next = structuredClone(basis);
  const used = new Set<Field>();
  const collections = new Set<ProcessCollection>();
  const emptyCollections = new Set<ProcessCollection>();
  const lines = request.split(/\r?\n/u).filter((line) => line.trim());
  const knownFields = [
    ...projectFields,
    ...filterFields,
    ...resourceGroups.flat(),
    ...processFields.filter((field) => field !== 'roles'),
    'targetRoles',
    ...processCollections,
    'logo',
  ] as const;
  const resolve = <T extends string>(
    choices: readonly T[],
    input: string,
    label: (choice: T) => string,
  ) => {
    const matches = choices.filter(
      (choice) => match(choice, input) || match(label(choice), input),
    );
    return matches.length === 1 ? matches[0] : undefined;
  };
  const enabled = (entry: string) => {
    const result = resolve(
      ['enabled', 'disabled'] as const,
      entry,
      (choice) => labels[choice],
    );
    return result === undefined ? undefined : result === 'enabled';
  };
  if (!lines.length) return;
  for (const line of lines) {
    const assignment = settingRequest(line);
    if (!assignment) return;
    const { key, value } = assignment;
    const field = resolve(knownFields, key, (choice) => labels[choice]);
    if (!field || used.has(field)) return;
    if (field === 'knowledge' || field === 'skills' || field === 'steps') {
      if (emptyCollections.has(field) || (!value && collections.has(field)))
        return;
      const process = (next.process ??= emptyProcess());
      if (!collections.has(field)) process[field] = [];
      collections.add(field);
      if (!value) {
        emptyCollections.add(field);
        continue;
      }
      const columns = value
        .split('|')
        .map((column) => column.trim().replaceAll('\\n', '\n'));
      const [name, first, second, third, fourth, fifth] = columns;
      const active = enabled(
        (field === 'steps' ? columns[6] : columns.at(-1)) ?? '',
      );
      if (
        !name ||
        name.length > 100 ||
        active === undefined ||
        process[field].length >= 20 ||
        process[field].some((entry) => match(entry.name, name))
      )
        return;
      if (
        field === 'knowledge' &&
        columns.length === 5 &&
        first &&
        second &&
        (!third || /^\d{4}-\d{2}-\d{2}$/u.test(third))
      ) {
        if (first.length > 2000 || second.length > 2000) return;
        process.knowledge.push({
          name,
          content: first,
          source: second,
          validUntil: third,
          active,
        });
      } else if (
        field === 'skills' &&
        columns.length === 3 &&
        first &&
        first.length <= 2000
      ) {
        process.skills.push({ name, instruction: first, active });
      } else if (
        field === 'steps' &&
        (columns.length === 7 || columns.length === 8)
      ) {
        const kind = resolve(stepKinds, first, (item) => labels[item]);
        const source = resolve(stepSources, third, (item) => labels[item]);
        const target = resolve(stepTargets, fourth, (item) => labels[item]);
        const trigger = resolve(stepTriggers, fifth, (item) => labels[item]);
        const after = columns[7] ?? '';
        if (
          !kind ||
          !source ||
          !target ||
          !trigger ||
          second.length > 100 ||
          after.length > 100 ||
          (after && trigger !== 'onReview')
        )
          return;
        process.steps.push({
          name,
          kind,
          skill: second,
          source,
          target,
          trigger,
          active,
          ...(after ? { after } : {}),
        });
      } else return;
      continue;
    }
    used.add(field);
    if (field === 'name' || field === 'description' || field === 'goal') {
      next[field] = value;
    } else if (
      field === 'industry' ||
      field === 'country' ||
      field === 'search'
    ) {
      next.filter[field] = value;
    } else if (
      field === 'principal' ||
      field === 'offer' ||
      field === 'territory' ||
      field === 'targetRoles' ||
      field === 'limits'
    ) {
      if (value.length > 2000) return;
      (next.process ??= emptyProcess())[
        field === 'targetRoles' ? 'roles' : field
      ] = value;
    } else if (field === 'logo') {
      if (value) return;
      next.logo = '';
    } else {
      const ids: string[] = [];
      for (const entry of value ? value.split(',') : []) {
        const choices = options[field]?.filter(
          (item) => item.id === entry.trim() || match(item.name, entry),
        );
        if (choices?.length !== 1 || ids.includes(choices[0].id)) return;
        ids.push(choices[0].id);
      }
      next[field] = ids;
    }
  }
  const process = next.process;
  if (process && (collections.has('steps') || collections.has('skills'))) {
    for (const step of process.steps) {
      if (step.skill) {
        const skills = process.skills.filter((skill) =>
          match(skill.name, step.skill),
        );
        if (skills.length === 1) step.skill = skills[0].name;
      }
      if (step.after) {
        const predecessor = step.after;
        const matches = process.steps.filter(
          (entry) =>
            entry.active &&
            entry.kind !== 'chat' &&
            entry.trigger === 'manual' &&
            entry.source === step.source &&
            match(entry.name, predecessor),
        );
        if (matches.length === 1) step.after = matches[0].name;
      }
    }
  }
  return next;
}
