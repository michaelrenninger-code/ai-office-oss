import type { Choice } from './c-contract.js';

export const connectionConsumers = ['inbox', 'drafts', 'filing'] as const;
export type Consumer = (typeof connectionConsumers)[number];
export type ResourceRef = { id: string; revision: string };
export type Resource = ResourceRef & Choice;
export type AccountOption = Resource & {
  folders: Resource[];
  aliases: Resource[];
  consumers: Consumer[];
};
export type ConsumerChoice = {
  mode: 'later' | 'off' | 'replace';
  account?: ResourceRef;
  folder?: ResourceRef;
  alias?: ResourceRef;
  field?: ResourceRef;
  omitHistory?: boolean;
};
export type PlanChoices = Record<Consumer, ConsumerChoice>;
export type TransferPlanInput =
  | { action: 'transferPlanLoad'; profileId: string; historyAt?: number }
  | {
      action: 'transferPlanSave';
      profileId: string;
      sourceId: string;
      profileRevision: number;
      sourceRevision: number;
      revision: number;
      restoreRevision?: number;
      restoreConsumers?: Consumer[];
      choices: PlanChoices;
    };
export type TransferPlanView = {
  profileId: string;
  profileRevision: number;
  sourceId: string;
  sourceRevision: number;
  revision: number;
  sources: Choice[];
  accounts: AccountOption[];
  fields: Resource[];
  requiresField: boolean;
  choices: PlanChoices;
  previous?: PlanChoices;
  earlier?: boolean;
  history?: { revision: number; choices: PlanChoices }[];
  states: Record<Consumer, 'open' | 'ready' | 'off'>;
};
export type TransferPlanClient = {
  transferPlan(
    input: TransferPlanInput,
    operation?: string,
    signal?: AbortSignal,
  ): Promise<TransferPlanView | null>;
};

export function planIdentity(choices: PlanChoices) {
  return JSON.stringify(
    connectionConsumers.map((key) => {
      const c = choices[key];
      return [
        c.mode,
        c.omitHistory,
        [c.account, c.alias, c.folder, c.field].map(
          (r) => r && [r.id, r.revision],
        ),
      ];
    }),
  );
}
