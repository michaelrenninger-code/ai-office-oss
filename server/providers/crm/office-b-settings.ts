import { editableCheckSettings } from './office-check-contract.js';
import { triggerConfig } from './office-trigger.js';
import { outputDefaults, sourceDefaults } from './office-flow-defaults.js';
import {
  resolveOfficeNativeTarget,
  type NativeFlowTarget,
} from './office-b-capabilities.js';

// Both roles consume the same authorized JSON schema. A missing capability or
// a condition that this client cannot evaluate is never treated as permission.
type Scalar = string | number | boolean;
type Schema = {
  type?: string;
  const?: Scalar;
  enum?: Scalar[];
  anyOf?: Schema[];
  oneOf?: Schema[];
  properties?: Record<string, Schema>;
  items?: Schema | false;
  description?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  'x-id'?: string;
  'x-reference'?: { query?: string };
  'x-effect'?: string;
  'x-mustMatch'?: string;
  'x-clearsOn'?: null;
  'x-preservesExistingGoals'?: boolean;
  'x-requiredWhen'?: Record<string, Scalar>;
  'x-appliesWhen'?: Record<string, Scalar>;
};
type Shape = {
  kind: string;
  start: string;
  event: string;
  profileId: string;
  goals: string[];
  steps?: { id: string; type: string; rule: string }[];
  sourceSettings?: { origin: string; secondary: boolean };
  businessCheck?: { id: string; requireReleaseDate?: boolean };
  outputSettings?: object;
  mapping?: unknown[];
};
type StructuredSetting =
  | { kind: 'addSteps'; types: string[]; anchors: string[] }
  | { kind: 'moveSteps'; ids: string[]; anchors: string[] }
  | {
      kind: 'mapping';
      targets: string[];
      sourceQuery: string;
      targetQuery: string;
      goals?: string[];
    }
  | { kind: 'trigger'; removable?: boolean };

export type Setting = {
  path: string;
  group: string;
  key: string;
  stage: number;
  stepId?: string;
  schema: Schema;
  options: Scalar[];
  reference?: string;
  multiple: boolean;
  current: unknown;
  structured?: StructuredSetting;
};
function strings(field?: Schema) {
  return Object.hasOwn(field ?? {}, 'not')
    ? []
    : (field?.enum ?? []).filter((id): id is string => typeof id === 'string');
}

function structuredSetting(
  path: string,
  field: Schema,
  d: Shape,
  goalChoices: string[],
): StructuredSetting | undefined {
  const item = field.items || undefined;
  const props = item?.properties;
  if (
    path === 'addSteps' &&
    field['x-effect'] === 'insert-steps-before-anchor-in-request-order'
  ) {
    const types = strings(props?.changes?.properties?.type);
    if (types.length && props?.id?.['x-effect'] === 'allocate-step-uuid')
      return { kind: path, types, anchors: strings(props.beforeId) };
  }
  if (
    path === 'moveSteps' &&
    field['x-effect'] === 'move-existing-steps-before-anchor-in-request-order'
  ) {
    const ids = strings(props?.id);
    const anchors = strings(props?.beforeId);
    if (ids.length && anchors.length) return { kind: path, ids, anchors };
  }
  if (path === 'mapping' && field['x-effect'] === 'propose-field-mapping') {
    const sourceQuery = props?.sourceId?.['x-reference']?.query;
    const targetQuery = props?.targetId?.['x-reference']?.query;
    const goal = field['x-requiredWhen']?.addsGoal;
    const addGoal = typeof goal === 'string' && !d.goals.includes(goal);
    const nextGoals = addGoal
      ? [...(field['x-preservesExistingGoals'] ? d.goals : []), goal]
      : undefined;
    if (
      sourceQuery === 'mapping.sourceId' &&
      targetQuery === 'mapping.targetId' &&
      (!nextGoals || nextGoals.every((value) => goalChoices.includes(value)))
    )
      return {
        kind: path,
        sourceQuery,
        targetQuery,
        targets: strings(props?.previousTargetId),
        ...(nextGoals && { goals: nextGoals }),
      };
  }
  if (
    path === 'sourceSettings.trigger' &&
    field['x-mustMatch'] === 'event' &&
    triggerConfig.options.some((option) => option.shape.event.value === d.event)
  )
    return {
      kind: 'trigger',
      ...(field['x-clearsOn'] === null && { removable: true }),
    };
}

export function officeSettings(
  raw: Record<string, unknown>,
  subject: { flowId: string; expectedRevision: number; definition: Shape },
) {
  const meta = raw['x-office-flow'] as
    | {
        capabilities?: {
          id: string;
          path: string;
          control: string;
          mode: string;
          operations: string[];
        }[];
        version: number;
        subject: {
          flowId: string;
          expectedRevision: number;
          profileId: string;
          kind: string;
        };
        unavailable: string[];
        operations: { propose: string; release: string; execute: string };
        choices: { context: string; nextOffset: number | null };
      }
    | undefined;
  const root = raw as Schema;
  const d = subject.definition;
  if (
    meta?.version !== 1 ||
    meta.subject?.flowId !== subject.flowId ||
    meta.subject.expectedRevision !== subject.expectedRevision ||
    meta.subject.kind !== d.kind ||
    meta.subject.profileId !== d.profileId ||
    meta.operations?.propose !== 'review' ||
    meta.operations.execute !== 'unavailable' ||
    meta.operations.release !== 'unavailable' ||
    !Array.isArray(meta.unavailable) ||
    !meta.choices?.context ||
    !root.properties
  )
    throw Error('catalog');
  const goalSchema = root.properties.goals;
  const goalChoices =
    !meta.unavailable.includes('goals') &&
    !Object.hasOwn(goalSchema ?? {}, 'not')
      ? strings(goalSchema?.items || undefined)
      : [];
  const source = d.sourceSettings ?? sourceDefaults;
  const fields: Setting[] = [];
  function walk(
    schema: Schema,
    base: object,
    group: string,
    step?: NonNullable<Shape['steps']>[number],
  ) {
    for (const [key, field] of Object.entries(schema.properties ?? {})) {
      const path = step
        ? 'steps.' + step.id + '.' + key
        : group
          ? group + '.' + key
          : key;
      const expected = step ? 'steps[].changes.' + key : path;
      if (
        !field ||
        Object.hasOwn(field, 'not') ||
        field['x-id'] !== 'office.flow.' + expected ||
        meta?.unavailable.includes(path) ||
        field.items === false
      )
        continue;
      const current: unknown = Object.hasOwn(base, key)
        ? (base as Record<string, unknown>)[key]
        : undefined;
      const conditions: Record<string, Scalar | undefined> = {
        stepType: step?.type,
        rule: step?.rule,
        kind: d.kind,
        start: d.start,
        event: d.event,
        startUsesEvent: ['both', 'event'].includes(d.start),
        manualStart: d.kind !== 'chat' && d.start !== 'event',
        mailInput: source.origin === 'E-Mail' || /Mail|Antwort/u.test(d.event),
        supplementalContext: source.secondary,
        legacyAgentBinding: !d.steps?.some((s) => s.type === 'Agent'),
      };
      const structured = structuredSetting(path, field, d, goalChoices);
      if (
        !Object.entries(field['x-appliesWhen'] ?? {}).every(([k, v]) =>
          k === 'goal'
            ? d.goals.includes(String(v)) ||
              (structured?.kind === 'mapping' &&
                structured.goals?.includes(String(v)))
            : Object.hasOwn(conditions, k) && conditions[k] === v,
        )
      )
        continue;
      if (structured) {
        fields.push({
          path,
          group,
          key,
          schema: field,
          structured,
          current,
          options: [],
          multiple: !!field.items,
          stage:
            structured.kind === 'trigger'
              ? 0
              : structured.kind === 'mapping'
                ? 2
                : 1,
        });
        continue;
      }
      // Edges are edited as a single graph. A free-text UUID must never become a navigation target.
      if (step && (key === 'routes' || key === 'resultRules')) continue;
      if (field.properties && current && typeof current === 'object') {
        walk(field, current, path);
        continue;
      }
      if (key === 'steps' && field.items?.properties?.changes) {
        for (const item of d.steps ?? [])
          walk(field.items.properties.changes, item, 'steps', item);
        continue;
      }
      const settingSchema = field.items || field;
      const variants = settingSchema.anyOf;
      const inner =
        // The catalog removes null when there is no saved value to clear.
        variants?.length === 1
          ? variants[0]
          : variants?.length === 2 &&
              variants.some(({ type }) => type === 'null')
            ? (variants.find(({ type }) => type !== 'null') ?? settingSchema)
            : settingSchema;
      const reference = field['x-reference']?.query?.replace(
        '<id>',
        step?.id ?? '',
      );
      if (field['x-reference'] && !reference) continue;
      let options =
        inner.const !== undefined
          ? [inner.const]
          : (inner.enum ??
            (inner.anyOf ?? inner.oneOf ?? []).flatMap((v) =>
              v.const === undefined ? [] : [v.const],
            ));
      if (step && key === 'skills' && Object.hasOwn(raw, 'x-step-skills')) {
        const grants = raw['x-step-skills'] as Record<string, unknown> | null;
        const allowed = grants?.[step.id];
        options = options.filter(
          (value) => Array.isArray(allowed) && allowed.includes(value),
        );
      }
      if (inner.enum && !options.length) continue;
      if (
        !options.length &&
        !reference &&
        !['boolean', 'integer', 'number', 'string'].includes(inner.type ?? '')
      )
        continue;
      if (field.items && !options.length && !reference) continue;
      fields.push({
        path,
        group,
        key,
        stepId: step?.id,
        schema:
          !field.items && inner !== field ? { ...inner, ...field } : field,
        reference,
        current,
        options:
          inner.type === 'boolean' && !options.length ? [true, false] : options,
        multiple: !!field.items,
        stage:
          step ||
          key === 'removeSteps' ||
          key === 'instructions' ||
          key === 'agent'
            ? 1
            : group === 'outputSettings' ||
                key === 'removeMappings' ||
                key === 'goals'
              ? 2
              : 0,
      });
    }
  }
  // An absent group is shown with these same values in the manual editor.
  walk(
    root,
    {
      ...d,
      checkSettings: editableCheckSettings(d.businessCheck),
      sourceSettings: source,
      outputSettings: d.outputSettings ?? outputDefaults,
    },
    '',
  );
  return {
    capabilities: Array.isArray(meta.capabilities)
      ? meta.capabilities.flatMap<{
          path: string;
          control: string;
          mode: string;
          target?: NativeFlowTarget;
        }>((c) => {
          if (!c || typeof c.path !== 'string' || typeof c.control !== 'string')
            return [];
          const native = resolveOfficeNativeTarget(raw, subject, {
            path: c.path,
            context: meta.choices.context,
          });
          if (native)
            return [
              {
                path: c.path,
                control: c.control,
                mode: c.mode,
                target: native.target,
              },
            ];
          return c.mode === 'guided' &&
            c.id === 'office.flow.' + c.path &&
            fields.some(({ path }) => path === c.path)
            ? [
                {
                  path: c.path,
                  control: c.control,
                  mode: c.mode,
                  target: undefined,
                },
              ]
            : [];
        })
      : [],
    fields,
    context: meta.choices.context,
    next: meta.choices.nextOffset,
  };
}
export function settingChange(field: Setting, value: unknown) {
  const changes = { [field.key]: value };
  if (field.structured?.kind === 'mapping' && field.structured.goals)
    return { ...changes, goals: field.structured.goals };
  if (field.stepId) return { steps: [{ id: field.stepId, changes }] };
  return field.group ? { [field.group]: changes } : changes;
}
