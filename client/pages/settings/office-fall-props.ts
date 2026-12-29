import type { CaseProps } from './office-fall-panel.js';
import type { CaseRow } from '../../../server/providers/crm/office-fall-profile.js';
export function caseProps(
  data: { profileId: string; cases?: CaseRow[] } | undefined,
  appendCase: CaseProps['appendCase'],
) {
  if (!data || !('cases' in data) || !Array.isArray(data.cases)) return;
  return {
    profileId: data.profileId,
    cases: data.cases,
    appendCase,
  };
}
export function caseConfig(
  data: CaseProps | undefined,
  brand: string,
): Record<string, string> | undefined {
  const first = data?.cases.find((r) => r.binding);
  if (!first || !data) return;
  // Read-only. The server already removed ungranted rows and financial fields.
  return {
    brand,
    profile: data.profileId,
    account: first.account,
    role: 'Leser',
    read: '1',
    access: '1',
    crm: '1',
    write: '0',
    allowRules: '0',
    allowPrice: data.cases.some((r) => r.finance) ? '1' : '0',
    tools: '',
    approver: '',
  };
}
