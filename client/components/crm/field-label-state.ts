import type { Submission } from '@nocobase/app-client';
import { createContext } from 'react';
import type { Entity } from './api.js';
export type PersonalLabels = Record<
  string,
  { label: string; revision: number; changedAt: string }
>;
export type LabelChange = {
  entity: Entity;
  field: string;
  revision: number;
  label: string;
};
export const FieldLabels = createContext<
  | {
      user: string;
      labels: PersonalLabels;
      accessRevision?: string;
      update: (change: LabelChange, submission: Submission) => Promise<void>;
      busy: boolean;
    }
  | undefined
>(undefined);
