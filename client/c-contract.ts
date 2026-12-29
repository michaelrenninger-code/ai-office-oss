import type { output } from 'zod';
import type { schemaAmendmentReview } from '../server/providers/crm/c-profile-amendment-schema.js';

export type ArchiveAttachment = {
  pdfPreview?: 'ready' | 'limit';
  id: string;
  name: string;
  size: number;
};

export type ArchiveDownload = {
  name: string;
  base64: string;
};

export type Choice = { id: string; name: string };
export type Label = Choice & {
  icon: string;
  color: string;
  kind: 'role' | 'contact' | 'company' | 'field' | 'area';
  active: boolean;
  related: string[];
};
export type ProfileLogo = { png: string; id?: string; hidden?: boolean };
export type Profile = Choice & {
  personalOnly?: true;
  logo?: ProfileLogo;
  motif?: number;
  subtitle?: string;
  tasks?: string[];
  revision: number;
  scope: string;
  icon: string;
  color: string;
  labels: Label[];
  companies: string[];
  contacts: string[];
  accounts: string[];
  domains: string[];
  excluded: string[];
  draft: boolean;
};
export type LinkTransition = {
  version: number;
  subscribed: boolean;
  revision: number;
};
export type RestoredLink = {
  name: string;
  revision: number;
  subscribed: boolean;
};
export type Origin = {
  sourceId: string;
  sourceRevision: number;
  template?: { labelMap: Record<string, string> };
};
export type Catalog = {
  recovery?: Record<
    string,
    { revision: number; copy: boolean; previous?: boolean; inUse?: true }
  >;
  canCreatePersonal?: true;
  phoneProfiles?: string[];
  tasks?: (Choice & { companyId: string; dueAt: string })[];
  writeScopes?: string[];
  templateLinks?: Record<
    string,
    {
      sourceId: string;
      sourceRevision: number;
      labelMap: Record<string, string>;
      base: Label[];
    }
  >;
  profiles: Profile[];
  scopes: Choice[];
  accounts: (Choice & { team?: boolean })[];
  responsibilities?: { id: string; account: string; delegate: string }[];
  companies: (Choice & { scope: string })[];
  contacts: (Choice & {
    scope: string;
    companyId: string;
    email: string;
    contactType?: string;
  })[];
};
export type MoveLabels = {
  roleId?: string;
  contactType?: string;
  companyType?: string;
};
export type RetainedShare = {
  profileId: string;
  revision: number;
  messageIds: string[];
  files: number;
};
export type AssignmentOrigin = MoveLabels & {
  shareVersion?: string;
  ruleSince?: string;
  groupVersion?: string;
  companyId?: string;
  contactId?: string;
  linkVersion?: string;
  account: string;
  profileId: string;
  profileRevision: number;
  operationId: string;
};
export type MailRow = {
  canAddContact?: boolean;
  move?: {
    from: AssignmentOrigin;
    shares?: RetainedShare[];
    originals?: { company: string; contact?: string };
    previous?: MoveLabels & { profileId: string };
    targets: (Pick<Profile, 'id' | 'name' | 'revision'> & {
      suggested: boolean;
    })[];
  };
  manualOnly?: boolean;
  operationId?: string;
  roleId?: string;
  hasRule?: boolean;
  viaRule?: string;
  groupSize?: number;
  id: string;
  revision: string;
  sender: string;
  address: string;
  subject: string;
  received: string;
  account: string;
  alias: string;
  ambiguous: boolean;
  later?: string;
};
export type MailPage = {
  balance?: { assigned: number; later: number; open: number; visible: number };
  rows: MailRow[];
  count: number;
  cursor?: string;
  complete: boolean;
  asOf: string;
};
export type Selection = {
  afterAssignment?: string;
  moveFrom?: AssignmentOrigin;
  transferRule?: true;
  retainShares?: true;
  id: string;
  revision: string;
  profileId: string;
  profileRevision: number;
  roleId?: string;
  contactId?: string;
  companyId?: string;
  contactType?: string;
  companyType?: string;
  newContact?: string;
  newCompany?: string;
  phone?: string;
  jobTitle?: string;
  website?: string;
  address?: string;
  future?: boolean;
  more?: string[];
};
export type Decision = { token: string; selection: Selection };
export type Receipt = {
  shareVersion?: string;
  movedIds?: string[];
  ruleSince?: string;
  id: string;
  profileId: string;
  messageId: string;
  contactId?: string;
  companyId?: string;
};
export type MailDetail = MailRow & {
  body: string;
  replyTo: string;
  profiles: Profile[];
  matches: { profileId: string; reason: 'address' | 'domain' }[];
};
export type AssignedMailSource = {
  id: string;
  account: string;
  revision: string;
  profileId: string;
};
export type MailSignatureAction = {
  id: 'mail.signature';
  version: 1;
  status: 'available';
  sourceRevision: string;
};
export type AssignedMail = MailRow & {
  attachments?: ArchiveAttachment[];
  omittedAttachments?: number;
  body: string;
  profile: Choice;
  actions: MailSignatureAction[];
};
export type MailSignatureResult = {
  status: 'completed';
  action: 'mail.signature';
  version: 1;
  findings: {
    field: string;
    value: string;
    line: number;
    quality?: 'plausible' | 'uncertain' | 'conflict';
    change?: {
      target: 'contacts' | 'companies';
      name: string;
      field: 'phone' | 'jobTitle' | 'website' | 'address';
      current: string;
      proof: string;
    };
  }[];
};
export type SharedCompany = {
  id: string;
  revision: number;
  company: string;
  recipient?: string;
  name?: string;
  caption?: string;
};
export type ShareChange =
  | {
      action: 'offerCompany';
      company: string;
      recipient: string;
      destination: string;
    }
  | { action: 'captionCompany'; id: string; revision: number; caption: string }
  | { action: 'revokeCompany'; id: string; revision: number };
export type ProfileSourceOption = Choice & {
  team?: boolean;
  company?: Choice;
  dueAt?: string;
};
export type ProfileSourceDecision = {
  id: string;
  kind: 'companies' | 'contacts' | 'tasks' | 'accounts';
  name: string;
  options: ProfileSourceOption[];
  overflow: boolean;
  selected?: string;
};
export type ProfileReview = {
  existing?: true;
  schema?: output<typeof schemaAmendmentReview>;
  context: string;
  proof: string;
  columns: {
    id: string;
    area: string;
    type: string;
    settings?: {
      currency?: string;
      fieldEN?: string;
      relationId?: string;
      items?: { id: string; label: string; initial: boolean }[];
      initial?: string;
      measure?: import('../server/providers/crm/office-measure.js').Measure;
    };
  }[];
};
export type ProfilePlanResult =
  | { status: 'blocked' }
  | {
      status: 'preview' | 'question';
      question?: string;
      reason?: string;
      recommended?: number;
      choices: {
        label: string;
        consequence: string;
        profile: Profile;
        sources?: ProfileSourceDecision[];
        parts?: { areaId: string; fieldIds: string[] }[];
        review: ProfileReview;
      }[];
    };
export type PersonalContactInput = {
  profileId: string;
  profileRevision: number;
  source?: string;
  rows: { key: string; name: string; email: string; contactType: string }[];
};
type PhoneContext = {
  profileId: string;
  profileRevision: number;
  operation: string;
};
export type ContactPhoneClient = {
  findPhone(
    input: PhoneContext &
      ({ search: string; page: number } | { contactId: string }),
  ): Promise<{
    rows: { ref: string; name: string; company: string }[];
    total: number;
  }>;
  reviewPhone(input: PhoneContext & { ref: string; value?: string }): Promise<{
    name: string;
    company: string;
    current: string;
    next?: string;
    proof?: string;
  }>;
  savePhone(
    input: PhoneContext & { ref: string; value: string; proof: string },
  ): Promise<{ id: string }>;
};
export type PersonalContactPreview = {
  storage?: {
    status: 'ready' | 'unknown' | 'insufficient' | 'unverified';
    available: number | null;
    required: number | null;
    measuredAt: string | null;
    blocked: ('storage' | 'quota' | 'recovery')[];
  };
  checks: ('new' | 'identical' | 'unclear' | 'error')[];
  proof: string;
};
export type PersonalContactsClient = {
  previewContacts: (
    input: PersonalContactInput,
  ) => Promise<PersonalContactPreview>;
  confirmContacts: (
    input: PersonalContactInput,
    proof: string,
  ) => Promise<{ created: string[]; revision: number }>;
};
export type OfficeClient = {
  recheckProfile?: (
    profile: Profile,
    context: string,
    columns: ProfileReview['columns'],
  ) => Promise<{ profile: Profile; review: ProfileReview }>;
  amendProfile?: (
    profile: Profile,
    goal: string,
    operationId: string,
    signal: AbortSignal,
  ) => Promise<ProfilePlanResult>;
  developProfile?: (
    scope: string,
    goal: string,
    operationId: string,
    signal: AbortSignal,
  ) => Promise<ProfilePlanResult>;
  sharedCompanies?(profile: Profile): Promise<SharedCompany[]>;
  changeShare?(profile: Profile, input: ShareChange): Promise<{ id: string }>;
  responsibility?(
    account: string,
    delegate: string,
    remove?: string,
  ): Promise<{ id: string }>;
  catalog(): Promise<Catalog>;
  localProfile?: (id: string) => Promise<{
    entry: {
      profileId: string;
      revision: number;
      name: string;
      kind: number;
      private: boolean;
    };
    tables: { id: string; name: string; fields: string[] }[];
    current?: Profile;
  }>;
  previousProfile?: (
    id: string,
    revision: number,
    version?: number,
    isolate?: true,
    traceLinks?: true,
  ) => Promise<{
    profile: Profile;
    template: boolean;
    link?: RestoredLink;
    transitions?: LinkTransition[];
    linkReview?: string;
    preserveLogo?: true;
    unchanged?: true;
    version?: number;
    isolated?: true;
    older?: boolean;
    retained?: number;
  }>;
  draftPreview?: (
    profile: Profile,
    local?: { owner: string; private: boolean },
    removeLogoId?: string,
  ) => Promise<Profile>;
  save(
    profile: Profile,
    operation: string,
    origin?: Origin,
    review?: ProfileReview,
    local?: { owner: string; private: boolean },
    removeLogoId?: string,
    restoreTemplate?: true,
    restoreVersion?: number,
    isolate?: true,
    confirmation?: { linkReview?: string; preserveLogo?: true },
  ): Promise<Profile>;
  list(query: {
    account?: string;
    search?: string;
    filter?: 'open' | 'later' | 'ambiguous';
    cursor?: string;
  }): Promise<MailPage>;
  detail(
    id: string,
    signatureRevision?: string,
    afterAssignment?: string,
  ): Promise<
    MailDetail & {
      signature?: { field: string; value: string; line: number }[];
    }
  >;
  preview(selection: Selection): Promise<Decision>;
  confirm(decision: Decision, operation: string): Promise<Receipt>;
  undo(id: string, operation: string): Promise<void>;
  later(
    id: string,
    revision: string,
    until: string,
    zone: string,
    operation: string,
  ): Promise<void>;
  assignedMail?: (source: AssignedMailSource) => Promise<AssignedMail>;
  assignedAttachment?: (
    source: AssignedMailSource,
    attachmentId: string,
  ) => Promise<ArchiveDownload>;
  applySignatureChange?: (
    source: AssignedMailSource,
    proof: string,
  ) => Promise<{ id: string }>;
  runMailAction?: (
    source: AssignedMailSource,
    action: MailSignatureAction,
  ) => Promise<MailSignatureResult>;
  history(profileId: string, moves?: boolean): Promise<MailRow[]>;
};
export type ArchiveRequest = {
  account?: string;
  attachmentIds?: string[];
  sourceId: string;
  sourceRevision: number;
  profileId: string;
  profileRevision: number;
  messageId: string;
  revision: string;
  mode: 'copy' | 'share';
};
export type ArchiveEntry = {
  version?: string;
  sourceId?: string;
  attachments?: ArchiveAttachment[];
  id: string;
  mode: 'copy' | 'share';
  subject: string;
  address: string;
  received: string;
  body: string;
};
export type RecordView = Choice & {
  rules?: { id: string; key: string; value: string }[];
  kind: 'companies' | 'contacts' | 'tasks';
  dueAt?: string;
  email?: string;
};
export type ArchiveClient = {
  previewPdf?(
    profileId: string,
    id: string,
    attachmentId: string,
  ): Promise<{
    sheets: { page: number; text: string; method: 'ocr' | 'text' | 'empty' }[];
  }>;
  attachment?(
    profileId: string,
    id: string,
    attachmentId: string,
  ): Promise<ArchiveDownload>;
  revokeRule(operationId: string): Promise<void>;
  records(
    profileId: string,
    search: string,
    exportData?: boolean,
    id?: string,
  ): Promise<RecordView[]>;
  archive(profileId: string): Promise<ArchiveEntry[]>;
  archiveEntry?(
    profileId: string,
    id: string,
    version: string,
  ): Promise<ArchiveEntry[]>;
  inspect(request: ArchiveRequest): Promise<{
    token: string;
    body: string;
    attachments?: ArchiveAttachment[];
  }>;
  transfer(request: ArchiveRequest, token: string): Promise<{ id: string }>;
  remove(
    profileId: string,
    id: string,
    version?: string,
  ): Promise<{ id: string }>;
};
