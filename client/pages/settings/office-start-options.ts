import { registeredAction } from '../../../server/providers/crm/office-action-registry.js';
import { fitsCheck } from '../../../server/providers/crm/office-check-contract.js';
import type { Workplace } from '../../locales/office-workplace.js';
import type { OfficeOriginalAnchor } from './office-original-picker.js';
import type { Version } from './office-draft.js';
export type StartTranslate = (de: string, en: string) => string;

export const flowPath = 'systemSettings/officeFlows';
export function launchIssue(version: Version, officeText: StartTranslate) {
  const d = version.definition;
  if (!version.sequence)
    return officeText(
      'Die Freigabesequenz fehlt.',
      'The approval sequence is missing.',
    );
  if (d.sourceSettings?.companyCountries || d.goals?.includes('O2'))
    return officeText(
      'Dieser Auftrag braucht einen berechtigten Datensatz in seiner Arbeitsansicht.',
      'This job requires an authorized record in its work view.',
    );
  return undefined;
}

export function goalLabels(version: Version, officeText: StartTranslate) {
  const label: Record<string, string> = {
    O1: officeText('Anzeige', 'Display'),
    O2: officeText('Datensatzänderung', 'Record change'),
    O3: officeText('Dokumententwurf', 'Document draft'),
    O4: officeText('E-Mail-Aktion', 'Email action'),
    O5: officeText('Aufgabe oder Termin', 'Task or appointment'),
    O6: officeText('Übergabeprobe', 'Handoff check'),
  };
  return (version.definition.goals ?? []).map((goal) => label[goal] ?? goal);
}

// Primary launch points come from the saved source view. The two overview
// surfaces are shortcuts, never additional dispatch targets.
const workplaceViews = {
  companies: '9',
  mail: '5',
  calendar: '12',
  calloffs: '17',
  documents: '18',
} as const;
export function workplaceAction(
  v: Version,
  place: Workplace,
  profileId?: string,
  anchor?: OfficeOriginalAnchor,
) {
  const d = v.definition;
  if (profileId !== undefined && d.profileId !== profileId) return;
  if (
    !d.profileId ||
    !d.sourceSettings ||
    !Array.isArray(d.goals) ||
    d.goals.length !== 1 ||
    d.goals[0] !== 'O1' ||
    d.sourceSettings.companyCountries ||
    !fitsCheck(d)
  )
    return;
  if (
    !d.businessCheck &&
    (d.kind === 'chat' || !['manual', 'both'].includes(d.start))
  )
    return;
  const source = d.sourceSettings.akView;
  const check = d.businessCheck?.id;
  const campaign = check === 'akquise-ruecklauf';
  if (anchor?.projectId && !campaign) return;
  if (place === 'inbox' || place === 'today') {
    if (!campaign) return;
  } else if (place === 'acquisition') {
    if (!campaign && check !== 'demometal-potenzial') return;
  } else if (workplaceViews[place] !== source) {
    if (place !== 'companies' || !campaign || !anchor?.context) return;
  }
  return registeredAction(v, Number(source));
}
export function workplaceVersions(
  history: Version[],
  place: Workplace,
  profileId?: string,
  anchor?: OfficeOriginalAnchor,
) {
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  const active = history.filter((version) => {
    if (!version.active) return false;
    if (seen.has(version.flowId)) ambiguous.add(version.flowId);
    seen.add(version.flowId);
    return true;
  });
  return active.filter(
    (v) =>
      !ambiguous.has(v.flowId) && workplaceAction(v, place, profileId, anchor),
  );
}

// Today offers shortcuts to the approved primary views. It does not
// register a new action or supply a different source to the server.
export function calculationVersions(history: Version[], profileId?: string) {
  return Object.keys(workplaceViews).flatMap((place) =>
    workplaceVersions(
      history,
      place as keyof typeof workplaceViews,
      profileId,
    ).filter((v) => v.definition.businessCheck),
  );
}
