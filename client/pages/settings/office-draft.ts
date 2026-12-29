import type { z } from 'zod';
import type {
  flowProposalInput,
  flowProposalResult,
} from '../../../server/providers/crm/office-flow-proposal.js';
import type { TriggerConfig } from '../../../server/providers/crm/office-trigger.js';
import { officeStepDefaults } from '../../../server/providers/crm/office-steps.js';
import {
  outputDefaults,
  sourceDefaults,
} from '../../../server/providers/crm/office-flow-defaults.js';
export { outputDefaults, sourceDefaults };
import { createUuid } from '@nocobase/app-client';
export const kinds = ['automation', 'workflow', 'chat'] as const;
export type Kind = (typeof kinds)[number];
export interface FlowStep {
  resultRules?: import('../../../server/providers/crm/office-result-rules.js').ResultRules;
  routes?: z.infer<
    typeof import('../../../server/providers/crm/office-steps.js').stepRoutes
  >;
  id: string;
  type: string;
  instruction: string;
  skills?: string[];
  scope: string[];
  agent: string;
  agentSlot?: string;
  model: string;
  action: string;
  pdf: boolean;
  rule: string;
  yes: string;
  no: string;
  many: string;
  unknown?: string;
  days: number;
  stop: string;
  after: string;
}
export interface Definition {
  isTemplate?: boolean;
  moduleKey?: import('../../../shared/office-flow-modules.js').FlowModuleKey;
  businessCheck?: import('../../../server/providers/crm/office-check-contract.js').CheckBinding;
  recipe?: import('./office-recipe.js').Recipe;
  outputSettings?: typeof outputDefaults & { transferSlot?: string };

  sourceSettings?: typeof sourceDefaults & {
    fileSource?: string;
    trigger?: TriggerConfig;
    companyCountries?: string[];
    offerMinimumCents?: number;
    formulaFields?: { tableId: string; fieldId: string; recordId?: string }[];
  };
  steps?: FlowStep[];
  name: string;
  profileId: string;
  profileName: string;
  agent?: string;
  agentSlot?: string;
  documentSkill?: 'invoice' | 'order';
  kind: Kind;
  start: string;
  event: string;
  ruleIds?: string[];
  ruleStamp?: string;
  agentStamp?: string;
  knowledgeStamp?: string;
  instructions: string;
  goals: string[];
  mapping: {
    sourceBinding?: { table: string; field: string; type: string };
    binding?: { table: string; field: string; type: string };
    source: string;
    table: string;
    field: string;
  }[];
}
export type FlowProposalInput = {
  formContext?: true;
  guided?: { path: string; context: string };
  flowId: string;
  expectedRevision: number;
  definition: Definition;
  changes: z.input<typeof flowProposalInput>['changes'];
};
export type FlowProposalResult = Omit<
  z.output<typeof flowProposalResult>,
  'definition'
> & { definition: Definition };

export interface Version {
  archived?: boolean;
  launchBlocked?: boolean;
  knowledgeReview?: boolean;
  active?: boolean;
  sequence?: number;
  flowId: string;
  revision: number;
  definition: Definition;
}
export function fresh(kind: Kind): Version {
  return {
    flowId: createUuid(),
    revision: 0,
    definition: {
      name: '',
      profileId: createUuid(),
      profileName: '',
      kind,
      start: kind === 'chat' ? 'dialog' : 'manual',
      event: '',
      instructions: '',
      goals: ['O1'],
      mapping: [],
    },
  };
}

export function step(type: string, instruction: string, agent = ''): FlowStep {
  return {
    ...officeStepDefaults(),
    id: createUuid(),
    type,
    instruction,
    agent,
  };
}

export function initialOfficeStep(
  kind: Kind,
  goals: string[],
  instruction: string,
  agent = '',
) {
  const action = step(
    kind === 'automation' ? 'Regel' : 'Agent',
    instruction,
    agent,
  );
  if (
    kind === 'chat' ||
    (kind === 'workflow' && goals.every((g) => g === 'O1'))
  )
    action.action = 'Lesen';
  return action;
}
