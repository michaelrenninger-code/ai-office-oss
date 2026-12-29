import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { z } from 'zod';
import * as amendment from '../../../server/providers/crm/c-profile-amendment.js';
import * as logo from '../../../server/providers/crm/c-profile-logo.js';
import * as planner from '../../../server/providers/crm/c-profile-planner.js';
import * as profileSources from '../../../server/providers/crm/c-profile-sources.js';
import * as workspaceProfile from '../../../server/providers/crm/c-profile.js';
import * as checkContract from '../../../server/providers/crm/office-check-contract.js';
import * as control from '../../../server/providers/crm/office-control-state.js';
import * as preparation from '../../../server/providers/crm/office-developer-preparation.js';
import * as developer from '../../../server/providers/crm/office-developer.js';
import * as agentDefinition from '../../../server/providers/crm/office-editor-store-agent-definition.js';
import * as agentProposal from '../../../server/providers/crm/office-editor-store-agent-proposal.js';
import * as agents from '../../../server/providers/crm/office-editor-store-agents.js';
import * as flowContract from '../../../server/providers/crm/office-flow-contract.js';
import * as proposal from '../../../server/providers/crm/office-flow-proposal.js';
import * as flows from '../../../server/providers/crm/office-flows.js';
import * as measure from '../../../server/providers/crm/office-measure.js';
import * as rules from '../../../server/providers/crm/office-profile-rules.js';
import * as profile from '../../../server/providers/crm/office-profile.js';
import * as resultRules from '../../../server/providers/crm/office-result-rules.js';
import * as source from '../../../server/providers/crm/office-source.js';
import * as steps from '../../../server/providers/crm/office-steps.js';
import * as trials from '../../../server/providers/crm/office-trials.js';
import * as trigger from '../../../server/providers/crm/office-trigger.js';

const modules = {
  'c-profile': [workspaceProfile, 'primary'],
  'c-profile-amendment': [amendment, 'primary'],
  'office-developer': [developer, 'primary'],
  'office-flow-proposal': [proposal, 'primary'],
  'office-flows': [flows, 'primary'],
  'c-profile-logo': [logo, 'related'],
  'c-profile-planner': [planner, 'related'],
  'c-profile-sources': [profileSources, 'related'],
  'office-check-contract': [checkContract, 'related'],
  'office-control-state': [control, 'related'],
  'office-developer-preparation': [preparation, 'related'],
  'office-editor-store-agent-definition': [agentDefinition, 'related'],
  'office-editor-store-agent-proposal': [agentProposal, 'related'],
  'office-editor-store-agents': [agents, 'related'],
  'office-flow-contract': [flowContract, 'related'],
  'office-measure': [measure, 'related'],
  'office-profile': [profile, 'related'],
  'office-profile-rules': [rules, 'related'],
  'office-result-rules': [resultRules, 'related'],
  'office-source': [source, 'related'],
  'office-steps': [steps, 'related'],
  'office-trigger': [trigger, 'related'],
  'office-trials': [trials, 'related'],
} as const;

type Schema = z.core.$ZodType;
type Scope = 'primary' | 'related';
type Root = { file: string; name: string; scope: Scope; schema: Schema };
type Origin = {
  schema: string;
  path: string;
  relation?: 'shape-preserving-clone';
};
type Presence =
  'root' | 'required' | 'optional' | 'defaulted' | 'dynamic' | 'unknown';
type Scalar =
  string | number | boolean | null | { type: string; value: string };
type Variant = {
  path: string;
  kind: 'union' | 'intersection' | 'pipe';
  index: number;
  discriminator?: string;
  values?: Scalar[];
};
type Check = {
  kind: string;
  parameters?: Record<string, Scalar | Scalar[]>;
  opaque?: true;
  guarded?: true;
};

type Field = {
  schema: string;
  path: string;
  type: string;
  presence: Presence;
  variants: Variant[];
  origins: Origin[];
  optionalAncestors: string[];
  wrappers: string[];
  checks: Check[];
  description?: string;
  format?: string;
  values?: Scalar[];
  unknownKeys?: 'reject' | 'strip' | 'catchall';
  partialRecord?: boolean;
  discriminator?: string;
  coercion?: true;
  referencePath?: string;
};

type Gap = {
  source: string;
  kind: 'private' | 'contextual' | 'opaque' | 'dynamic' | 'traversal';
  reason: string;
  path?: string;
};

type Position = Pick<
  Field,
  'path' | 'presence' | 'variants' | 'origins' | 'optionalAncestors'
>;

// The runtime roots are discovered from module exports. These are inspection
// boundaries where the corresponding object or context-specific schema is private.
const uncovered: Gap[] = [
  {
    source: 'server/providers/crm/c-profile-amendment.ts#reply',
    kind: 'private',
    reason:
      'Internal model response. The exported amendment target and its existing profile contract are inventoried.',
  },
  {
    source: 'server/providers/crm/c-profile-planner.ts#response',
    kind: 'private',
    reason:
      'Internal model response. The exported development, review and recheck commands are inventoried.',
  },
  {
    source: 'server/providers/crm/office-developer.ts#response',
    kind: 'private',
    reason:
      'Internal model response for an existing flow. The exported developer request and result are inventoried.',
  },
  {
    source: 'server/providers/crm/office-developer.ts#initialContract',
    kind: 'private',
    reason: 'Internal model response for an initial flow.',
  },
  {
    source: 'server/providers/crm/office-developer.ts#clarification',
    kind: 'private',
    reason: 'Internal model clarification response.',
  },
  {
    source: 'server/providers/crm/office-developer.ts#simpleReview',
    kind: 'private',
    reason: 'Internal model review response.',
  },
  {
    source: 'server/routes/c-workspace.ts#command',
    kind: 'private',
    reason:
      'Route-local union includes profile saves and previews, additional workspace commands and route-only wrappers.',
  },
  {
    source: 'server/providers/crm/office-flow-contract.ts#describeFlowChanges',
    kind: 'contextual',
    reason:
      'The per-editor proposal schema adds constraints and choices that depend on the actual subject, current draft, linked resources and grants.',
  },
  {
    source: 'server/providers/crm/office-b-settings.ts#officeSettings',
    kind: 'contextual',
    reason:
      'Field visibility, controls and admissible choices depend on current editor settings and context.',
  },
  {
    source: 'server/providers/crm/c-profile.ts#catalog',
    kind: 'contextual',
    reason:
      'Mandates, company and contact links, mailbox scopes and other catalog choices depend on the authorized session and its data.',
  },
  {
    source: 'server/providers/crm/office-flows.ts#saveOfficeFlow',
    kind: 'contextual',
    reason:
      'Native bindings, revision checks, visibility and authorization require application state.',
  },
];

const compare = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0;
const rootId = ({ file, name }: Root) => `${file}#${name}`;
const definition = (schema: Schema) => (schema as z.core.$ZodTypes)._zod.def;
const isSchema = (value: unknown): value is Schema =>
  value instanceof z.core.$ZodType;

function scalar(value: unknown): Scalar {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return value;
  return { type: typeof value, value: String(value) };
}

function constraint(check: z.core.$ZodCheck): Check {
  const def = check._zod.def;
  const parameters = Object.fromEntries(
    Object.entries(def).flatMap<[string, Scalar | Scalar[]]>(
      ([key, value]: [string, unknown]) => {
        if (
          key === 'check' ||
          key === 'error' ||
          value === undefined ||
          typeof value === 'function'
        )
          return [];
        if (value instanceof RegExp) return [[key, value.toString()]];
        if (value instanceof Date && Number.isFinite(value.getTime()))
          return [[key, { type: 'date', value: value.toISOString() }]];
        if (
          Array.isArray(value) &&
          value.every(
            (item: unknown) => item === null || typeof item !== 'object',
          )
        )
          return [[key, value.map(scalar)]];
        if (value === null || typeof value !== 'object')
          return [[key, scalar(value)]];
        return [];
      },
    ),
  );
  return {
    kind: def.check,
    ...(Object.keys(parameters).length > 0 && { parameters }),
    ...(typeof def.when === 'function' && { guarded: true }),
    ...((def.check === 'custom' ||
      def.check === 'overwrite' ||
      ('fn' in def && typeof def.fn === 'function')) && { opaque: true }),
  };
}

function propertySuffix(key: string) {
  return /^[A-Za-z_$][\w$]*$/u.test(key)
    ? `.${key}`
    : `[${JSON.stringify(key)}]`;
}

function descend(
  position: Position,
  suffix: string,
  presence: Presence,
): Position {
  return {
    ...position,
    path: position.path + suffix,
    presence,
    origins: position.origins.map((origin) => ({
      ...origin,
      path: origin.path + suffix,
    })),
    optionalAncestors:
      position.presence === 'optional' || position.presence === 'defaulted'
        ? [...position.optionalAncestors, position.path]
        : position.optionalAncestors,
  };
}

function positionWithOrigin(
  position: Position,
  origins: readonly Origin[],
): Position {
  const combined = new Map(
    [...position.origins, ...origins].map((origin) => [
      JSON.stringify(origin),
      origin,
    ]),
  );
  return { ...position, origins: [...combined.values()] };
}

function presenceOf(schema: Schema): Presence {
  try {
    return schema._zod.optin ?? 'required';
  } catch {
    // A lazy definition can also fail while exposing its optionality.
    return 'unknown';
  }
}

// Walk the runtime Zod graph rather than converting it to JSON Schema. A JSON
// conversion can erase model/metadata wrappers, refinements and dynamic keys.
export function inventorySchemas(roots: readonly Root[]) {
  const orderedRoots = [...roots].sort((a, b) => compare(rootId(a), rootId(b)));
  const exportsBySchema = new Map<Schema, string[]>();
  const fields: Field[] = [];
  const gaps: Gap[] = [];
  const seenGaps = new Set<string>();
  for (const root of orderedRoots) {
    const ids = exportsBySchema.get(root.schema) ?? [];
    ids.push(rootId(root));
    exportsBySchema.set(root.schema, ids);
  }
  function note(gap: Gap) {
    const key = JSON.stringify(gap);
    if (seenGaps.has(key)) return;
    seenGaps.add(key);
    gaps.push(gap);
  }
  function originatingExports(schema: Schema): Origin[] {
    const current = definition(schema);
    const seen = new Set([schema]);
    const origins: Origin[] = (exportsBySchema.get(schema) ?? []).map((id) => ({
      schema: id,
      path: '$',
    }));
    if (current.type !== 'object') return origins;
    for (
      let parent = schema._zod.parent;
      parent && !seen.has(parent);
      parent = parent._zod.parent
    ) {
      const earlier = definition(parent);
      if (
        earlier.type !== 'object' ||
        Object.keys(earlier.shape).length !==
          Object.keys(current.shape).length ||
        Object.entries(current.shape).some(
          ([field, value]) => earlier.shape[field] !== value,
        )
      )
        break;
      seen.add(parent);
      origins.push(
        ...(exportsBySchema.get(parent) ?? []).map((id) => ({
          schema: id,
          path: '$' as const,
          relation: 'shape-preserving-clone' as const,
        })),
      );
    }
    return origins;
  }
  function walk(
    schema: Schema,
    position: Position,
    id: string,
    ancestors: Map<Schema, string>,
    wrappers: string[] = [],
    checks: Check[] = [],
    description?: string,
  ): void {
    const { def } = schema._zod;
    const info = definition(schema);
    const located = positionWithOrigin(position, originatingExports(schema));
    const nextChecks = [...checks, ...(def.checks ?? []).map(constraint)];
    const localDescription: unknown = z.globalRegistry.get(schema)?.description;
    const described =
      description ??
      (typeof localDescription === 'string' ? localDescription : undefined);
    const row = {
      ...located,
      schema: id,
      wrappers,
      checks: nextChecks,
      ...(described !== undefined && { description: described }),
    };
    const report = (kind: Gap['kind'], reason: string) =>
      note({ source: id, path: located.path, kind, reason });
    const referencePath = ancestors.get(schema);
    if (referencePath !== undefined) {
      fields.push({ ...row, type: 'reference', referencePath });
      return;
    }
    if (ancestors.size >= 100) {
      fields.push({ ...row, type: 'unexpanded' });
      report('traversal', 'The schema exceeded the recursion depth budget.');
      return;
    }
    ancestors.set(schema, located.path);
    try {
      if ('innerType' in info) {
        walk(
          info.innerType,
          located,
          id,
          ancestors,
          [...wrappers, info.type],
          nextChecks,
          described,
        );
        return;
      }
      if (info.type === 'lazy') {
        let resolved: Schema;
        try {
          resolved = info.getter();
        } catch {
          fields.push({ ...row, type: 'lazy' });
          report('traversal', 'The lazy schema could not be resolved.');
          return;
        }
        walk(
          resolved,
          located,
          id,
          ancestors,
          [...wrappers, 'lazy'],
          nextChecks,
          described,
        );
        return;
      }
      const discriminator =
        'discriminator' in info && typeof info.discriminator === 'string'
          ? info.discriminator
          : undefined;
      const format =
        'format' in info && typeof info.format === 'string'
          ? info.format
          : undefined;
      fields.push({
        ...row,
        type: info.type,
        ...(format && { format }),
        ...(discriminator && { discriminator }),
        ...(schema._zod.values &&
          (info.type === 'literal' || info.type === 'enum') && {
            values: [...schema._zod.values].map(scalar),
          }),
        ...(info.type === 'object' && {
          unknownKeys: info.catchall
            ? definition(info.catchall).type === 'never'
              ? 'reject'
              : 'catchall'
            : 'strip',
        }),
        ...(info.type === 'record' && { partialRecord: info.partial === true }),
        ...('coerce' in info && info.coerce === true && { coercion: true }),
      });
      if (nextChecks.some((check) => check.opaque))
        report(
          'opaque',
          'The schema has a callback check. Its condition or normalization remains in source.',
        );
      const child = (subschema: Schema, suffix: string, presence: Presence) =>
        walk(subschema, descend(located, suffix, presence), id, ancestors);
      const branch = (
        subschema: Schema,
        kind: Variant['kind'],
        index: number,
      ) => {
        const values = discriminator
          ? subschema._zod.propValues?.[discriminator]
          : undefined;
        const choice = {
          path: located.path,
          kind,
          index,
          ...(discriminator && { discriminator }),
          ...(values && { values: [...values].map(scalar) }),
        };
        walk(
          subschema,
          { ...located, variants: [...located.variants, choice] },
          id,
          ancestors,
        );
      };
      switch (info.type) {
        case 'object':
          for (const [key, subschema] of Object.entries(info.shape).sort(
            ([a], [b]) => compare(a, b),
          ))
            child(subschema, propertySuffix(key), presenceOf(subschema));
          if (info.catchall && definition(info.catchall).type !== 'never')
            child(info.catchall, '{*}', 'dynamic');
          break;
        case 'array':
          child(info.element, '[]', 'dynamic');
          break;
        case 'tuple':
          info.items.forEach((element, index) =>
            child(element, `[${index}]`, presenceOf(element)),
          );
          if (info.rest) child(info.rest, '[...]', 'dynamic');
          break;
        case 'map':
        case 'record':
          child(info.keyType, '{key}', 'dynamic');
          child(info.valueType, '{*}', 'dynamic');
          break;
        case 'set':
          child(info.valueType, '[]', 'dynamic');
          break;
        case 'union':
          info.options.forEach((option, index) =>
            branch(option, 'union', index),
          );
          break;
        case 'intersection':
          branch(info.left, 'intersection', 0);
          branch(info.right, 'intersection', 1);
          break;
        case 'pipe':
          branch(info.in, 'pipe', 0);
          branch(info.out, 'pipe', 1);
          if (info.transform)
            report(
              'opaque',
              'A codec callback converts the declared input and output types.',
            );
          break;
        case 'any':
        case 'unknown':
          report(
            'dynamic',
            'The runtime schema accepts values without declaring their internal fields.',
          );
          break;
        case 'custom':
        case 'transform':
          report(
            'opaque',
            'A callback supplies validation or a transformed type without a traversable field schema.',
          );
          break;
        case 'function':
        case 'template_literal':
          report(
            'traversal',
            'This Zod constructor is recorded as a scalar shape in the field inventory.',
          );
          break;
      }
    } finally {
      ancestors.delete(schema);
    }
  }
  const schemas = orderedRoots.map((root) => {
    const id = rootId(root);
    const start = fields.length;
    walk(
      root.schema,
      {
        path: '$',
        presence: 'root',
        variants: [],
        origins: [],
        optionalAncestors: [],
      },
      id,
      new Map(),
    );
    return {
      id,
      file: root.file,
      export: root.name,
      scope: root.scope,
      fieldCount: fields.length - start,
    };
  });
  return { schemas, fields, gaps };
}

const appendixRegistry = z.object({
  appendix: z.record(z.string(), z.array(z.string())),
});

export function buildCoding06FieldInventory() {
  const roots: Root[] = [];
  for (const [module, [exports, scope]] of Object.entries(modules)) {
    for (const [name, schema] of Object.entries(exports)) {
      if (isSchema(schema))
        roots.push({
          file: `server/providers/crm/${module}.ts`,
          name,
          scope,
          schema,
        });
    }
  }
  const { appendix } = appendixRegistry.parse(
    JSON.parse(
      readFileSync(
        new URL('../../../docs/ai-office/CODING06.json', import.meta.url),
        'utf8',
      ),
    ),
  );
  const rows = Object.entries(appendix)
    .filter(([id]) => /^E-[1-4]\.\d+$/u.test(id))
    .sort(([a], [b]) => compare(a, b))
    .map(([id, references]) => ({
      id,
      section: id.split('.')[0],
      references,
      status: 'unmapped' as const,
    }));
  const inventory = inventorySchemas(roots);
  return {
    version: 1 as const,
    ...inventory,
    gaps: [...uncovered, ...inventory.gaps],
    appendix: rows,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.stdout.write(
    JSON.stringify(buildCoding06FieldInventory(), null, 2) + '\n',
  );
}
