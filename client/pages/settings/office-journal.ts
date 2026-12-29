import type { Company } from './office-mail-link.js';
import type { Result } from './office-mail-actions.js';
import type { workState } from './office-preview-config.js';
export interface Held {
  message: string;
  index: number;
  event: boolean;
  version: string;
  flow: string;
  company: Company;
  a: boolean;
  b: boolean;
  format: number;
  recipient: number;
  price: boolean;
  attach: boolean;
  quoted: boolean;
  unknown: boolean;
  fail: string;
  minutes: number;
  changed: boolean;
  values: Record<string, string>;
}
export interface Journal {
  revision: string;
  account: string;
  answers: Record<string, Company>;
  rules: Record<string, Company>;
  questions: string[];
  results: Result[];
  pending: Held[];
  work: Pick<
    typeof workState,
    'visit' | 'report' | 'switched' | 'merged' | 'archived'
  >;
}
