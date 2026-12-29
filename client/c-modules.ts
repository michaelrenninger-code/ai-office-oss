import type { AssignedMailSource, Choice, RecordView } from './c-contract.js';
import type {
  CaseCopyReference,
  CaseCopySearchProof,
} from '../shared/office-case-copy-search.js';

export const modules = [
  'tasks',
  'calendar',
  'acquisition',
  'mail',
  'chatSources',
  'notifications',
  'cases',
] as const;
export type ModuleName = (typeof modules)[number];

export function availableSection(value: string | null, personal?: boolean) {
  return modules.find(
    (id) => id === value && !(personal && id === 'acquisition'),
  );
}

const pagedModules: ReadonlySet<ModuleName> = new Set([
  'tasks',
  'calendar',
  'acquisition',
  'mail',
  'chatSources',
  'notifications',
]);

export function hasModulePages(module: ModuleName) {
  return pagedModules.has(module);
}

export type ModuleQuery = {
  profileId: string;
  profileRevision: number;
  module: ModuleName;
  reviewCopy?: string;
  caseFiles?: true;
  caseSearch?: { rowId: string; query: string; batch?: CaseCopyReference[] };
  caseOriginal?: {
    rowId: string;
    fileId: string;
    version: string;
    digest: string;
  };
  id?: string;
  kind?: RecordView['kind'];
  relatedPage?: number;
  linkAnchor?: ModuleLink;
  mailPage?: number;
  mailOrigin?: { account: string; revision: string };
  list?: {
    pageIndex: number;
    pageSize: number;
    anchor?: ModuleAnchor;
  };
  companyId?: string;
  search?: string;
};

export type ModuleRecord = Pick<RecordView, 'id' | 'kind'>;

export type ModuleLink =
  | ModuleRecord
  | { kind: 'mail'; id: string; account: string; revision: string };

export type ModuleAnchor = {
  id: string;
  kind?: ModuleRecord['kind'];
  account?: string;
};

export function matchesModuleAnchor(row: ModuleRow, anchor: ModuleAnchor) {
  return (
    row.id === anchor.id &&
    row.category === anchor.kind &&
    row.mailSource?.account === anchor.account
  );
}

export type ModuleRow = Choice & {
  mailSource?: AssignedMailSource;
  category?: RecordView['kind'];
  instant?: string;
  zone?: string;
  allDay?: boolean;
  unread?: boolean;
  sender?: string;
  alias?: string;
  account?: string;
};

export type ModuleView = {
  canEditPhone?: true;
  source?: RecordView;
  related?: RecordView[];
  linkedMail?: {
    rows: ModuleRow[];
    current: number;
    total: number;
    incomplete: boolean;
  };
  relatedPages?: { current: number; total: number };
  canReviewCopies?: true;
  caseMatches?: {
    hits: string[];
    checked: number;
    total: number;
    proofs?: CaseCopySearchProof[];
  };
  caseOriginal?: import('./c-contract.js').ArchiveDownload;
  caseFiles?: { id: string; name: string; version: string }[];
  cases?: import('../server/providers/crm/office-fall-profile.js').CaseRow[];
  rows: ModuleRow[];
  list?: { pageIndex: number; count: number };
  companies?: Choice[];
  rules?: RecordView['rules'];
  truncated: boolean;
  incomplete?: true;
};

export type ModuleClient = {
  modules(query: ModuleQuery, signal?: AbortSignal): Promise<ModuleView>;
};
