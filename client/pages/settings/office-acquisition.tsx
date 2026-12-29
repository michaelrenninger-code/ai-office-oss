import {ProjectTaskLinks} from '../../acquisition-projects/project-task-links.js';
import { AcquisitionProjectChat } from './acquisition-project-chat.js';
import { ProjectRuns } from '../../acquisition-projects/project-runs.js';
import { acquisitionScopeText } from '../../locales/crm/acquisition-scope.js';
import { navigationDestination as projectDestination } from '../../routing/navigation-destination.js';
import { useRouteAccess as useProjectRouteAccess, useRouteTree as useProjectRouteTree } from '../../routing/route-context.js';
import { OfficeRecipientEntry } from '#components/crm/office-recipient-entry';
import {locationInfo} from '../../../server/providers/crm/profile.js';
import {CompanyName} from '#components/crm/company-mark';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {FormerContacts} from './acquisition-former.js';
import {Input} from '#components/ui/input';
import {ImportPanel} from './acquisition-import-panel.js';
import { z } from 'zod';
import { AcquisitionCompanyFlows } from './office-acquisition-company-flows.js';
import { Workplace } from './office-workplace.js';
import {CrmReadAccess,useMetadata,useLiveSessionUserId} from '#components/crm/api';
import {ProfileMark} from '#components/crm/profile-mark';
import { ApiClientError, createUuid, useNavigationGuard } from '@nocobase/app-client';
import { useQueryClient } from '@tanstack/react-query';
import {useDirectory,reachText} from '#components/crm/directory-data';
import {WorkInsights} from '#components/crm/work-insights';
import {fits,ruleFor} from '../../../server/providers/crm/work-insights.js';
import {matchesSet,unpack} from '../../../server/providers/crm/column-sets.js';
import {facetValues} from '../../../server/providers/crm/reach.js';
import { countedValues } from '#components/crm/counted-values';
import {ValueFilter} from '#components/crm/value-filter';
import {Popover,PopoverContent,PopoverTrigger} from '#components/ui/popover';
import {WorkspaceChoice} from './workspace-choice.js';
import {Button} from '#components/ui/button';
import {fieldLabelKey,profileFacetLabel,useCrmText} from '#components/crm/api';
import {ArrowLeft, BookOpen, ListFilter, RotateCcw} from 'lucide-react';
import {MailScale,CompanyPeople,CompanyInfo,ContactReach} from '../../components/crm/demometal-directory.js';
import {NextEvidence} from './next-evidence.js';
import { useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {Link,useNavigate,useSearchParams} from 'react-router';
import { AcquisitionLink } from '#components/crm/acquisition-link';
import {
  acquisitionArea,
  acquisitionHref,
  acquisitionScopeSearch,
  acquisitionSelection,
  type AcquisitionArea,
  type AcquisitionSelection,
} from '#components/crm/acquisition-navigation';
import { acquisitionProjectManagementText, acquisitionProjectText } from '../../locales/crm/acquisition-projects.js';
import {
  acquisitionPicker,
  useAcquisitionControl,
  useAcquisitionPosition,
  type AcquisitionCatalog,
  type AcquisitionProject,
} from './acquisition-project-selection.js';
import {DirectoryStrip} from '#components/crm/directory-workspace';
import {createPortal} from 'react-dom';
import {useWorkspaceToolbar} from '../../layouts/components/workspace-toolbar.js';
import {AcquisitionReports,AcquisitionGoal} from './acquisition-reports.js';
import {ChartColumn,LayoutList,Columns3,History,Search,RefreshCw,Upload,X,Users,SlidersHorizontal,LayoutDashboard,ChartNoAxesCombined} from 'lucide-react';
import {useCrmApi,useEvidenceQuery,useRefresh} from '../../components/crm/api.js';
import {metrics,pastAssignments,personCounts,type Metric,type CompanySummary} from '../../../server/providers/crm/acquisition-model.js';
import {activeResearchIndustries,ARCHIVED_INDUSTRY} from '../../../server/providers/crm/industry-catalog.js';
import type {AcquisitionView,ImportPreview} from '../../../server/providers/crm/acquisition.js';
import {programLabels,emailLabels} from './acquisition-labels.js';
import {labelTone} from '../../../server/providers/crm/acquisition-timeline.js';
import {AcquisitionChronology} from './acquisition-timeline.js';
import {PersonalCampaignEntry} from './personal-campaign-entry.js';
import WinterRound from './office-round.js';
import './office-acquisition.css';
const labels:Record<Metric,string>={
  companies:'Unternehmen',programs:'Firmenprogramm belegt',groups:'Nur Gruppenbeleg',parts:'Konkrete Bauteilgruppen',
  noContacts:'Ohne aktuelle Kontakte',buyers:'Mit belegter Einkaufsfunktion',direct:'Mit direkter Einkaufsadresse',
  derived:'Mit Musteradresse',noBuyingContact:'Einkaufsfunktion offen',programNoAddress:'Programm ohne Einkaufsadresse',
  programNoParts:'Programm ohne A/B-Gruppen',patternOpen:'E-Mail-Recherche offen',historical:'Historische Kontakte',candidates:'C-Kandidaten offen',
};
const contactMetrics = new Set<string>([
  'buyers','direct','derived','noContacts','noBuyingContact','programNoAddress','patternOpen','historical',
]);
const personFacets = ['name','role','company','labels','contactCountry','personReach','level','personAge','qualitySet'];
const stages:Record<string,string>={contact:'Kontakt',qualification:'Qualifizierung',validation:'Validierung',contract:'Vertrag',paused:'Pausiert',proposal:'Angebot',negotiation:'Verhandlung',won:'Gewonnen',lost:'Verloren',closedWon:'Gewonnen',closedLost:'Verloren'};
type AcquisitionTask = { id: string; companyId: string; name: string; calendarDay?: string };
function MetricTile({m,rows,active,select}:{m:Metric;rows:CompanySummary[];active:boolean;select:()=>void}) {
  return <Button variant='ghost' data-office-action='' type="button" data-kpi-tone={['programs','parts','buyers','direct'].includes(m)?'positive':['noContacts','noBuyingContact','patternOpen','programNoAddress','programNoParts','candidates'].includes(m)?'warning':m==='groups'||m==='derived'?'technical':'info'} className={'acq-kpi '+(active?'acq-active':'')} onClick={select}><span>{labels[m]}</span><strong>{rows.filter(metrics[m]).length}</strong></Button>;
}
export default function OfficeAcquisition() {
  const user = useLiveSessionUserId();
  return user ? <AcquisitionProjectWorkspace key={user} user={user} /> : null;
}

function AcquisitionProjectWorkspace({ user }: { user: string }) {
  const [params, setParams] = useSearchParams();
  const [legacyArea, setLegacyArea] = useState<AcquisitionArea>('overview');
  const [legacyMandateLost, setLegacyMandateLost] = useState(false);
  const requested = acquisitionSelection(params, useContext(CrmReadAccess)?.workProfile);
  const pickerSearch = new URLSearchParams({ picker: '1' });
  if (requested.profileId) pickerSearch.set('profileId', requested.profileId);
  if (requested.projectId) pickerSearch.set('projectId', requested.projectId);
  const catalog = useEvidenceQuery<AcquisitionCatalog>('workspace/acquisition/projects?' + pickerSearch.toString());
  const projects = catalog.data;
  const picker = projects && acquisitionPicker(projects, requested);
  const project = picker?.project;
  const profile = picker?.profile;
  const inaccessible = Boolean(picker?.invalid);
  // A failed catalog read must never open the legacy, unscoped inventory.
  const ready = Boolean(projects && !catalog.isError && !inaccessible);
  const mandate = project?.mandate ?? profile?.mandate ?? requested.mandate;
  const profileId = project?.profileId ?? requested.profileId;
  // Complete a project-only bookmark before rendering controls. Otherwise the
  // first tab change would replace the catalog and detach the focused tab.
  const inferred = !requested.profileId && !inaccessible
    ? (project ? profile : projects?.profiles.length === 1 && !requested.projectId
      ? picker?.available[0] : undefined)
    : undefined;
  const inferredProfile = inferred && (requested.mandate === undefined || inferred.mandate === requested.mandate)
    ? inferred : undefined;
  const resolvedProfile = inferredProfile ?? (!requested.projectId && project ? profile : undefined);
  useLayoutEffect(() => {
    if (!resolvedProfile) return;
    const updated = new URLSearchParams(params);
    if (project) updated.set('projectId', project.id);
    updated.set('profileId', resolvedProfile.id);
    updated.set('mandate', resolvedProfile.mandate);
    setParams(updated, { replace: true, preventScrollReset: true });
  }, [params, setParams, resolvedProfile, project]);
  if (resolvedProfile) return null;
  const scope = ready && profile && !picker?.needsReview && catalog.accessRevision
    ? JSON.stringify([user, profile.id, project?.id, project?.revision, catalog.accessRevision])
    : undefined;
  const workspaceKey = JSON.stringify([
    user, profileId, requested.projectId, mandate, project?.revision,
    profileId ? catalog.accessScope : undefined,
  ]);
  const projectWorkspace = Boolean(requested.projectId || requested.profileId || projects?.profileRequired || projects?.profiles.length || projects?.projects.length);
  const area = projectWorkspace ? acquisitionArea(params.get('acquisitionView')) : legacyArea;

  function updateSelection(next: AcquisitionSelection, view: AcquisitionArea, replace = false) {
    if (next.mandate !== requested.mandate || next.projectId !== requested.projectId)
      setLegacyMandateLost(false);
    if (!projectWorkspace && !next.projectId && !next.profileId) {
      setLegacyArea(view);
      if (next.mandate === requested.mandate) return;
    }
    const changed = new URLSearchParams(params);
    for (const key of ['projectId', 'profileId', 'mandate', 'acquisitionView']) changed.delete(key);
    acquisitionScopeSearch(changed, next);
    if (view !== 'overview') changed.set('acquisitionView', view);
    setParams(changed, { replace, preventScrollReset: true });
  }
  return <AcquisitionWorkspace
    key={workspaceKey}
    user={user}
    catalog={projects}
    project={project}
    selection={{ projectId: project?.id ?? requested.projectId, profileId, mandate }}
    view={area}
    setSelection={updateSelection}
    scope={scope}
    ready={ready}
    inaccessible={inaccessible}
    catalogPending={catalog.isPending}
    catalogError={catalog.isError}
    retryCatalog={() => void catalog.refetch()}
    legacyMandateLost={legacyMandateLost}
    resetLegacyMandate={() => {
      updateSelection({}, 'overview', true);
      setLegacyMandateLost(true);
    }}
  />;
}

// Scope drafts, searches, filters and drill-downs to the signed-in reader.
function AcquisitionWorkspace({
  user, catalog, project, selection, view, setSelection, scope,
  ready, inaccessible, catalogPending, catalogError, retryCatalog, legacyMandateLost, resetLegacyMandate,
}: {
  user: string;
  catalog?: AcquisitionCatalog;
  project?: AcquisitionProject;
  selection: AcquisitionSelection;
  view: AcquisitionArea;
  setSelection: (selection: AcquisitionSelection, view: AcquisitionArea, replace?: boolean) => void;
  scope?: string;
  ready: boolean;
  inaccessible: boolean;
  catalogPending: boolean;
  catalogError: boolean;
  retryCatalog: () => void;
  legacyMandateLost: boolean;
  resetLegacyMandate: () => void;
}) {
  const navigate = useNavigate();
  const filterPanelId = useId();
  const viewId = useId();
  const tabList = useRef<HTMLElement>(null);
  const restoreTabFocus = useRef(false);
  const [drill,setDrill] = useAcquisitionControl<{from:AcquisitionArea;page:number;key:string;target:'list'|'contacts'} | undefined>(scope, 'drill', undefined);
  const [facets,setFacets] = useAcquisitionControl<Record<string,string[]>>(scope, 'facets', {});
  const changeFacet=(key:string,value:string[])=>{setFacets(prev=>{const next={...prev};if(value.length)next[key]=value;else delete next[key];return next});setPage(0)};
  const companyLabels=(r:CompanySummary)=>[...new Set([r.research,...r.sourceLabels.filter(f=>['DEMOMETAL-Entscheidung','Firmenstatus / Sperre','Recherche-Label','Zusatzlabels'].includes(f.field)).map(f=>f.value)])].filter(Boolean);

  const { text, language } = useCrmText();
  const projectText = acquisitionProjectText(language);
  const profileText = acquisitionProjectManagementText(language);
  const mandateText = acquisitionScopeText(language);
  const [periodHost, setPeriodHost] = useState<HTMLDivElement | null>(null);
  const [filtersOpen, setFiltersOpen] = useAcquisitionControl(scope, 'filtersOpen', false);
  const [search, setSearch] = useAcquisitionControl(scope, 'search', '');
  const [industry, setIndustry] = useAcquisitionControl(scope, 'industry', '');
  const [metric, setMetric] = useAcquisitionControl<Metric>(scope, 'metric', 'companies');
  const [customer, setCustomer] = useAcquisitionControl(scope, 'customer', '');
  const [decision, setDecision] = useAcquisitionControl(scope, 'decision', '');
  const [archiveChoice, setArchiveChoice] = useAcquisitionControl<boolean | undefined>(scope, 'archiveChoice', undefined);
  const [quality, setQuality] = useAcquisitionControl(scope, 'quality', '');
  const [buyersOnly, setBuyersOnly] = useAcquisitionControl(scope, 'buyersOnly', false);
  const [contactSort, setContactSort] = useAcquisitionControl<'name' | 'company' | 'role'>(scope, 'contactSort', 'name');
  const [sort, setSort] = useAcquisitionControl<keyof Pick<CompanySummary, 'name' | 'industry' | 'verifiedParts'>>(scope, 'sort', 'name');
  const [desc, setDesc] = useAcquisitionControl(scope, 'desc', false);
  const [page, setPage] = useAcquisitionControl(scope, 'page', 0);
  const [importOpen, setImportOpen] = useState(false);
  const [switchBlocked, setSwitchBlocked] = useState(false);
  const [worklistOrigin, setWorklistOrigin] = useState<{
    view: AcquisitionArea;
    page: number;
    metric: Metric;
    industry: string;
    customer: string;
    quality: string;
    buyersOnly: boolean;
    facets: Record<string, string[]>;
    search: string;
    decision: string;
    archiveChoice: boolean | undefined;
    filtersOpen: boolean;
    scope: string | undefined;
    revision: string | undefined;
  }>();
  useLayoutEffect(() => {
    if (!restoreTabFocus.current) return;
    restoreTabFocus.current = false;
    tabList.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus();
  }, [view]);
  function browseTabs(event: KeyboardEvent<HTMLElement>) {
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]'));
    const index = tabs.findIndex((tab) => tab === event.target);
    if (index < 0) return;
    const targets: Record<string, HTMLButtonElement | undefined> = {
      ArrowLeft: tabs[(index - 1 + tabs.length) % tabs.length],
      ArrowRight: tabs[(index + 1) % tabs.length],
      Home: tabs[0],
      End: tabs.at(-1),
    };
    const target = targets[event.key];
    if (!target) return;
    event.preventDefault();
    target.focus();
    target.click();
  }
  const industryLabel = text(fieldLabelKey('companies', 'industry', text));
  const contactIndustry = profileFacetLabel('sector', text);
  const primaryIndustry = text.hasLabel?.('companies.industry') ? industryLabel : 'Hauptbranche';
  const api=useCrmApi(),refreshAll=useRefresh(),[sampleBusy,setSampleBusy]=useState(false),[sampleError,setSampleError]=useState('');
  const [goalOpen, setGoalOpen] = useState(false);
  const [analysisMode, setAnalysisMode] = useAcquisitionControl<'summary' | 'matrix' | 'research'>(scope, 'analysisMode', 'summary');
  const [campaignOpen, setCampaignOpen] = useState(false);
  const dockHost=useWorkspaceToolbar(view!=='sample'&&view!=='registers',300);
  const picker = catalog && acquisitionPicker(catalog, selection);
  const profileRequired = Boolean(catalog?.profileRequired || catalog?.profiles.length || catalog?.projects.length);
  const projectRequired = profileRequired && !project && !(picker?.profile?.profileOnly && !selection.projectId);
  const workspaceSearch = acquisitionScopeSearch(new URLSearchParams(), selection);
  const q = useEvidenceQuery<AcquisitionView & { projectTasks?: AcquisitionTask[]; projectReports?: string[] }>(
    'workspace/acquisition' + (workspaceSearch.size ? '?' + workspaceSearch.toString() : ''),
    ready && !projectRequired,
    undefined,
    selection.profileId ? viewId : undefined,
  );
  const client = useQueryClient();
  const accessCheck = useRef(0);
  const [checkingAccess, setCheckingAccess] = useState(false);

  const accessKey = ['crm', user, 'accessRevision'];
  const currentAccess = client.getQueryState<{ revision: string; scope: string }>(accessKey);
  const d =
    !ready ||
    projectRequired ||
    checkingAccess ||
    q.isError ||
    currentAccess?.status !== 'success' ||
    q.accessRevision !== currentAccess.data?.revision ||
    q.accessScope !== currentAccess.data?.scope
      ? undefined
      : q.data;
  const sample = useEvidenceQuery<{ sampleRound?: boolean }>(
    'workspace',
    Boolean(d?.sample),
  );
  const allowSample = Boolean(d?.sample && sample.data?.sampleRound);
  const allowRegisters = Boolean(project || (d?.active && !d.sample && d.importEnabled));
  const pendingAccess = catalogPending || (ready && !projectRequired && (checkingAccess || q.isPending));
  const position = useAcquisitionPosition(scope ? JSON.stringify([scope, view]) : undefined, Boolean(d));
  const denied = q.error instanceof ApiClientError && [401, 403, 404].includes(q.error.status);
  const projectDenied = denied && Boolean(selection.projectId || selection.profileId);
  const mandateLost = legacyMandateLost || denied;
  useLayoutEffect(() => {
    if (!selection.projectId && !selection.profileId && selection.mandate !== undefined &&
      q.error instanceof ApiClientError && q.error.status === 403
    ) resetLegacyMandate();
  }, [q.error, resetLegacyMandate, selection]);
  const hasOpenInput = importOpen || goalOpen || campaignOpen || sampleBusy;
  useNavigationGuard(useCallback(() => {
    if (!project || !d || !hasOpenInput) return true;
    setSwitchBlocked(true);
    return false;
  }, [project, d, hasOpenInput]));

  async function checkAccess() {
    const sequence = ++accessCheck.current;
    setCheckingAccess(true);
    const query = { queryKey: accessKey, exact: true } as const;
    try {
      // Cancel an older revision check so the new area cannot admit a late
      // result from before the operator changed views.
      await client.cancelQueries(query);
      if (sequence === accessCheck.current) await client.refetchQueries(query);
    } finally {
      if (sequence === accessCheck.current) setCheckingAccess(false);
    }
  }

  function openView(next: AcquisitionArea) {
    if (next === view || (project && !canSwitch())) return;
    setSelection(selection, next);
    void checkAccess();
  }

  const [companyFlow, setCompanyFlow] = useState<{ id: string; mandate: string; accessScope: string }>();
  const [dealFocus, setDealFocus] = useAcquisitionControl(scope, 'dealFocus', '');

  function canSwitch() {
    if (hasOpenInput) {
      setSwitchBlocked(true);
      return false;
    }
    setSwitchBlocked(false);
    return true;
  }

  function switchProfile(id: string) {
    const target = picker?.available.find((item) => item.id === id);
    if (!target || (!inaccessible && target.id === selection.profileId) || !canSwitch()) return;
    setSelection({ profileId: target.id, mandate: target.mandate }, view === 'sample' || view === 'registers' ? 'overview' : view);
  }

  function resetFilters() {
    setDealFocus('');
    setDrill(undefined);
    setWorklistOrigin(undefined);
    setFacets({});
    setIndustry('');
    setCustomer('');
    setDecision('');
    setArchiveChoice(undefined);
    setMetric('companies');
    setQuality('');
    setBuyersOnly(false);
    setSearch('');
    setPage(0);
  }

  const unavailableView = Boolean(d && (
    (view === 'registers' && !allowRegisters) ||
    (view === 'sample' && (!d.sample || (sample.data && !allowSample)))
  ));
  if (importOpen && (view !== 'registers' || unavailableView)) setImportOpen(false);
  useLayoutEffect(() => {
    if (unavailableView) setSelection(selection, 'overview', true);
  }, [selection, setSelection, unavailableView]);
  const availableMetric = (key:string) => d?.contactsKnown || !contactMetrics.has(key);
  const archive=useDirectory(Boolean(!project && d?.privateArchive));
  const directory=!project&&d?.privateArchive&&!archive.isError?archive.data:undefined;
  // The private directory also infers a region from address and website.
  // Only the native inventory has a single CRM country field as its source.
  const countryFallback = view === 'contacts' ? 'deskCompanyCountry' : 'desk_region';
  const countryLabel = d?.privateArchive
    ? text(countryFallback)
    : text(fieldLabelKey('companies','country',text,countryFallback));
  const companyCountry = (row: CompanySummary) =>
    directory?.companies[row.id]?.country || locationInfo(row.country ?? '')?.name || row.country || 'desk_unknown';
  const contactCountry = (country?: string) =>
    locationInfo(country ?? '')?.name || country || 'desk_unknown';
  const rows=useMemo(()=>d?.rows??[],[d]);
  const tasksByCompany = useMemo(() => {
    const groups = new Map<string, AcquisitionTask[]>();
    for (const task of d?.projectTasks ?? []) {
      const tasks = groups.get(task.companyId);
      if (tasks) tasks.push(task);
      else groups.set(task.companyId, [task]);
    }
    return groups;
  }, [d?.projectTasks]);
  const industries=useMemo(()=>activeResearchIndustries(rows),[rows]);
  const decisions=useMemo(()=>[...new Set(rows.flatMap(r=>r.sourceLabels.filter(f=>f.field==='DEMOMETAL-Entscheidung').map(f=>f.value)))].sort(),[rows]);
  const archiveDefault=d?.active==='demometal';
  const showArchive=archiveChoice??archiveDefault;
  const archived=rows.filter(r=>r.industry===ARCHIVED_INDUSTRY).length;
  const customers=useMemo(()=>[...new Set(rows.flatMap(r=>r.customerIndustries))].sort(),[rows]);
  const cohort=rows.filter(r=>(showArchive||r.industry!==ARCHIVED_INDUSTRY)&&(!decision||r.sourceLabels.some(f=>f.field==='DEMOMETAL-Entscheidung'&&f.value===decision))&&(!industry||r.industry===industry)&&(!customer||r.customerIndustries.includes(customer))&&(!search||[r.name,r.industry,r.industryDetail,directory?.companies[r.id]?.location,directory?.companies[r.id]?.website,...r.sourceLabels.map(f=>f.value),...(metric==='historical'?pastAssignments(r).map(p=>p.name):[]),...r.contacts.filter(c=>c.current).flatMap(c=>[c.name,c.role,reachText(directory?.contacts[c.id]),...c.sourceLabels.map(f=>f.value)])].join(' ').toLocaleLowerCase('de').includes(search.toLocaleLowerCase('de'))));
  const candidates=cohort.filter(metrics[metric]).map(r=>({...r,original:r,contacts:r.contacts.filter(c=>c.current)}));
  const firmValues = (row: CompanySummary, key: string): string[] => {
    switch (key) {
      case 'region':
        return directory ? facetValues(directory, 'companies', row.id, key) : [companyCountry(row)];
      case 'continent':
      case 'reach':
      case 'age':
        return directory ? facetValues(directory, 'companies', row.id, key) : [];
      case 'customerSet':
        return row.customerIndustries;
      case 'decisionSet':
        return row.sourceLabels.filter(field => field.field === 'DEMOMETAL-Entscheidung').map(field => field.value);
      case 'firm':
        return [row.name];
      case 'branch':
        return [row.industry];
      case 'program':
        return [row.eligible ? programLabels[row.program] : '—'];
      default:
        return companyLabels(row);
    }
  };
  const reportMetrics = (Object.keys(metrics) as Metric[]).filter(key => facets['report.' + key]);
  const matchesCompany = (r:CompanySummary, except='') =>
    reportMetrics.every(key => metrics[key](r)) &&
    (!directory || drill?.target !== 'list' || facetValues(directory,'companies',r.id,'insight').includes(drill.key)) &&
    ['firm','branch','program','classification','region','continent','reach','age','customerSet','decisionSet']
      .every(k => k === except || !facets[k] || matchesSet(firmValues(r,k),facets[k]));
  const firmsFor=(except='')=>candidates.filter(r=>matchesCompany(r,except));
  const filtered=firmsFor();
  // Opening a tile replaces the current metric but preserves the other filters.
  // Keep the original employment data for the historical contacts tile.
  const analysisRows = view === 'analysis' ? cohort.filter(r => matchesCompany(r)) : [];
  const firmFacet=(key:string,label:string)=><ValueFilter profileField={key} initials={key==='firm'} colored={key==='classification'||key==='program'} label={label} value={facets[key]||[]} options={countedValues(firmsFor(key).flatMap(r=>firmValues(r,key).map(v=>[v,key==='reach'||key==='age'||v==='desk_unknown'?text(v):v] as const)))} onChange={v=>changeFacet(key,v)}/>;

  const personRows = filtered.map(r => ({
    ...r,
    contacts: r.contacts.map(c=>({
      ...c,
      name:directory?.contacts[c.id]?.name || c.name,
      role:directory?.contacts[c.id]?.job || c.role,
      company:r.name, companyCountry:companyCountry(r), companyId:r.id, industry:r.industry,
    })).filter(c=>!search || [c.name,c.company,c.role,c.industry,reachText(directory?.contacts[c.id]),...c.sourceLabels.map(f=>f.value)]
      .join(' ').toLocaleLowerCase('de').includes(search.toLocaleLowerCase('de'))),
  }));
  const counts = personCounts(personRows);
  const people = personRows.flatMap(r=>r.contacts)
    .filter(c=>(!quality || c.quality===quality) && (!buyersOnly || c.purchasing))
    .sort((a,b)=>a[contactSort].localeCompare(b[contactSort],'de')*(desc?-1:1));
  const contactValues = (contact: typeof people[number], key: string): string[] => {
    switch (key) {
      case 'contactCountry':
        return [contactCountry(contact.country)];
      case 'qualitySet':
        return [emailLabels[contact.quality]];
      case 'personReach':
      case 'level':
      case 'personAge': {
        const field = key === 'personReach' ? 'reach' : key === 'personAge' ? 'age' : key;
        return directory ? facetValues(directory, 'contacts', contact.id, field) : [];
      }
      case 'labels':
        return [...new Set(contact.sourceLabels.map(field => field.value))];
      case 'company':
        return [contact.company];
      case 'role':
        return [contact.role];
      default:
        return [contact.name];
    }
  };
  const peopleFor=(except='')=>people.filter(c=>personFacets.every(k=>k===except||!facets[k]||matchesSet(contactValues(c,k),facets[k])));
  const contacts=peopleFor().filter(c=>!directory||drill?.target!=='contacts'||facetValues(directory,'contacts',c.id,'insight').includes(drill.key));
  const contactFacet=(key:string,label:string)=><ValueFilter profileField={key} initials={key==='company'||key==='name'} colored={key==='labels'} label={label} value={facets[key]||[]} options={countedValues(peopleFor(key).flatMap(c=>contactValues(c,key).map(v=>[v,key==='personReach'||key==='personAge'||v==='desk_unknown'?text(v):v] as const)))} onChange={v=>changeFacet(key,v)}/>;
  const ordered=[...filtered].sort((a,b)=>(typeof a[sort]==='number'?Number(a[sort])-Number(b[sort]):String(a[sort]).localeCompare(String(b[sort]),'de'))*(desc?-1:1));
  const ids=new Set(filtered.map(r=>r.id)),allDeals=(d?.opportunities??[]).filter(o=>ids.has(o.companyId));
  const worklistSize = view === 'contacts' ? contacts.length : ordered.length;
  const lastWorklistPage = Math.max(0, Math.ceil(worklistSize / 40) - 1);
  const worklistPage = Math.min(page, lastWorklistPage);
  const dealRule=ruleFor('opportunities',dealFocus);
  const pipeline=view==='pipeline'&&dealRule?allDeals.filter(o=>fits(o,dealRule)):allDeals;
  function rememberWorklistOrigin() {
    if (view === 'list' || view === 'contacts') return;
    setWorklistOrigin({
      view, page, metric, industry, customer, quality, buyersOnly, facets,
      search, decision, archiveChoice, filtersOpen,
      scope: q.accessScope, revision: q.accessRevision,
    });
  }
  const returnOrigin = worklistOrigin &&
    worklistOrigin.scope === q.accessScope &&
    worklistOrigin.revision === q.accessRevision
      ? worklistOrigin
      : undefined;
  function returnToWorklistOrigin() {
    const source = returnOrigin;
    if (!source) return;
    setWorklistOrigin(undefined);
    setMetric(source.metric);
    setIndustry(source.industry);
    setCustomer(source.customer);
    setQuality(source.quality);
    setBuyersOnly(source.buyersOnly);
    setFacets(source.facets);
    setSearch(source.search);
    setDecision(source.decision);
    setArchiveChoice(source.archiveChoice);
    setFiltersOpen(source.filtersOpen);
    setPage(source.page);
    restoreTabFocus.current = true;
    openView(source.view);
  }
  function showPeople(purchasing: boolean) {
    rememberWorklistOrigin();
    setFacets(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !personFacets.includes(key))));
    setQuality('');
    setBuyersOnly(purchasing);
    setPage(0);
    openView('contacts');
  }
  function choose(m: Metric) {
    rememberWorklistOrigin();
    if (reportMetrics.includes(m)) changeFacet('report.' + m, []);
    setMetric(m);
    setPage(0);
    openView('list');
  }
  function openReportMetric(m: Metric) {
    // Report totals are calculated inside the active worklist. Preserve
    // that constraint and keep each added condition individually removable.
    if (metric === 'companies') return choose(m);
    rememberWorklistOrigin();
    if (m !== 'companies' && m !== metric) changeFacet('report.' + m, [labels[m]]);
    setPage(0);
    openView('list');
  }
  const order=(s:typeof sort)=>{setDesc(sort===s?!desc:false);setSort(s);setPage(0);};
  const refreshSample=async()=>{setSampleBusy(true);setSampleError('');try{const result=await api<{data:ImportPreview}>('workspace/acquisition/sample','POST',{},Date.now()+'.'+createUuid());if(!result.data.committed)throw Error();setSelection({ mandate: 'demometal-beispiel' }, view);await refreshAll();}catch{setSampleError('Beispielbestand konnte nicht bestätigt werden.');}finally{setSampleBusy(false);}};
  const filterCaption = (key:string, value:unknown) => {
    if (key === 'contactCountry') return text('deskContactCountry') + ' · ' + String(value);
    if (key === 'region' && (view === 'contacts' || (!d?.privateArchive && text.hasLabel?.('companies.country')))) return countryLabel + ' · ' + String(value);
    return String(value);
  };
  const activeFilters=Object.entries({...Object.fromEntries(Object.entries(facets).map(([k,v])=>[k,(unpack(v).without?text('deskWithout')+' ':'')+unpack(v).values.map(s=>s==='desk_unknown'||['personReach','reach','age','personAge'].includes(k)?text(s):s).join(' '+text(unpack(v).all?'deskAnd':'deskOr')+' ')] as const).filter(([k])=>view==='contacts'||!personFacets.includes(k))),industry,customer,decision,metric:metric==='companies'?'':labels[metric],archive:showArchive===archiveDefault?'':showArchive?ARCHIVED_INDUSTRY:text('deskWithout')+' · '+ARCHIVED_INDUSTRY,quality:view==='contacts'&&quality?emailLabels[quality as keyof typeof emailLabels]:'',purchasing:view==='contacts'&&buyersOnly?'Nur belegter Einkauf':''}).filter(([,v])=>v);
 const routeTree = useProjectRouteTree();
 const routeAccess = useProjectRouteAccess();
 const projectMail = projectDestination('/mail', routeTree, routeAccess);
 const projectFlows = project && projectDestination(
   { pathname: '/ablaeufe', search: '?' + new URLSearchParams({ profile: project.profileId }).toString() },
   routeTree,
   routeAccess,
 );
 const companyInventory = projectDestination('/companies', routeTree, routeAccess);
 const contactInventory = projectDestination('/contacts', routeTree, routeAccess);
 const workplaceMeta=useMetadata();
 const workplaceAccess=workplaceMeta.data?.settingsAccess && !workplaceMeta.error;
 const selectedCompanyFlow = companyFlow?.mandate === d?.active &&
   companyFlow?.accessScope === q.accessScope ? companyFlow?.id : undefined;
 const tools=view!=='sample'&&view!=='registers'&&<div className="acq-tools ai-office-workspace-tools">
 {project && d && !mandateLost && projectMail && view==='timeline' && <AcquisitionLink className='acq-link' to={'/mail'}>{text('navigation.mailbox')}</AcquisitionLink>}
 {workplaceAccess && d && !mandateLost && <Workplace place="acquisition"  profileId={selection.profileId} anchor={project ? { projectId: project.id } : undefined}/>}
{d&&view!=='timeline'&&<><span data-ai-office-workspace-count="" className="desk-count" aria-live="polite">{view==='contacts'?(d.contactsKnown?contacts.length:'—')+' Kontakte':view==='pipeline'?(d.pipelineKnown?pipeline.length:'—')+' '+text(d.pipelineKnown&&pipeline.length===1?'entity.opportunities':'entities.opportunities'):filtered.length+' Firmen'}</span><Button className="desk-filter-trigger" variant="outline" aria-expanded={filtersOpen} aria-controls={filtersOpen ? filterPanelId : undefined} onClick={()=>setFiltersOpen(!filtersOpen)}><ListFilter/>{text('deskFilters')}{activeFilters.length>0&&<strong>{activeFilters.length}</strong>}</Button>{!activeFilters.length&&search&&<Button variant="ghost" size="icon" aria-label={text('deskReset')} title={text('deskReset')} onClick={resetFilters}><RotateCcw/></Button>}
{(view==='overview'||view==='reports')&&<div ref={setPeriodHost}/>}</>}
<label className="acq-search"><Search size={16}/><Input aria-label="Unternehmen, Kontakt oder Quelllabel suchen" value={search} placeholder="Suchen" onChange={e=>{setSearch(e.target.value);setPage(0)}}/></label><Button variant='ghost' type='button' data-office-action='' className="acq-control" onClick={()=>void refreshAll()} title="Aktualisieren" aria-label="Aktualisieren"><RefreshCw size={16}/></Button>{(view==='overview'||view==='reports')&&<Button variant='ghost' type='button' data-office-action='' className="acq-control acq-goal-button" aria-expanded={goalOpen} disabled={!d} onClick={()=>setGoalOpen(!goalOpen)}><SlidersHorizontal size={16}/> <span>Ziel &amp; Frist</span></Button>}</div>;
  const managementSearch = new URLSearchParams({
    manageAcquisition: '1',
    acquisitionReturn: acquisitionHref(selection, view),
  });
  if (project) managementSearch.set('acquisitionProject', project.id);
  if (selection.profileId) managementSearch.set('profile', selection.profileId);
  return <div className="acq-workspace">
    {dockHost&&createPortal(tools,dockHost)}
    <header className="acq-toolbar">
      <nav className="acq-nav" role="tablist" aria-label="Kaltakquise-Ansichten" ref={tabList} onKeyDown={browseTabs}>
        {([['overview','Überblick','Überblick',LayoutDashboard],['timeline','Verlauf','Verlauf',History],['reports','Auswertung','Auswertung',ChartNoAxesCombined],['analysis','Potenzialanalyse','Potenzial',ChartColumn],['list','Unternehmen','Unternehmen',LayoutList],['contacts','Kontakte','Kontakte',Users],['pipeline','Vertriebspipeline','Pipeline',Columns3],['registers',text('deskRegisters'),text('deskRegisters'),BookOpen],['sample','Test-Runde','Test',LayoutList]] as const).filter(([v])=>v==='registers'?allowRegisters:v!=='sample'||allowSample).map(([v,label,short,Icon])=><Button variant='ghost' data-office-action='' type="button" key={v} role="tab" aria-label={label} title={label} aria-selected={view===v} tabIndex={view===v?0:-1} onClick={()=>{
          if (project && !canSwitch()) return;
          setDrill(undefined);
          setWorklistOrigin(undefined);
          if(!project&&d?.privateArchive&&!d.sample&&!search&&!activeFilters.length&&!filtersOpen&&(v==='list'||v==='contacts')){
            void navigate(v==='list'?'/companies':'/contacts');
            return;
          }
          openView(v);setPage(0);setGoalOpen(false);setImportOpen(false);if(v==='timeline'||v==='registers')setFiltersOpen(false)}}><Icon size={16}/><span className="acq-tab-full">{label}</span><span className="acq-tab-short">{short}</span></Button>)}
      </nav>
      <div className="acq-context">
        {picker && picker.available.length > 0 && <WorkspaceChoice compact label={profileText.profile}
          value={picker.profile?.id ?? ''} options={picker.available.map(({ id, name }) => [id, name] as const)}
          logos={new Map(picker.available.flatMap(({ id, logo }) => logo ? [[id, logo]] : []))}
          change={switchProfile}/>}
        {!profileRequired && !project && q.data && view!=='sample' && <WorkspaceChoice compact label="Mandat"
          value={q.data.active} options={[...(q.data.nativeInventory?[['', mandateText.unassigned] as const]:[]),...q.data.mandates.map(m=>[m.slug,m.label.replace(' · synthetische Beispieldaten','')] as const)]} change={v=>{
            if (v === q.data?.active || !canSwitch()) return;
            resetFilters();
            setSelection({ mandate: v }, view);
          }}/>}
        {d && project && scope && !mandateLost && (
          <AcquisitionProjectChat projectId={project.id} revision={project.revision}
            accessScope={scope} language={language} setup={workplaceAccess ? projectFlows : undefined}/>
        )}
        {catalog?.canManage && <Button variant="outline" type="button" className="acq-control"
          title={projectText.manage} aria-label={projectText.manage} onClick={() => {
            if (canSwitch()) void navigate('/settings?' + managementSearch.toString());
          }}><SlidersHorizontal aria-hidden="true"/></Button>}
        {d?.sample&&<span className="acq-demo" title="Ausschließlich künstliche Daten. Kein Versand.">Testdaten · kein Versand</span>}
      </div>
      {!dockHost&&tools}
    </header>
    {view==='sample'&&allowSample?<WinterRound key={q.accessRevision}/>:<div className="acq-content" key={view} ref={position}>
      {pendingAccess&&<p>{catalogPending ? projectText.loading : 'Recherchebestand wird geladen …'}</p>}
      {catalogError && <p role="alert" className="acq-panel text-destructive">{projectText.error} <Button variant="ghost" onClick={retryCatalog}>{projectText.retry}</Button></p>}
      {(inaccessible || legacyMandateLost || projectDenied) && <p role="alert" className="acq-notice">{selection.projectId || selection.profileId ? projectText.unavailable : text('errors.forbidden')}</p>}
      {ready && projectRequired && <p role="status" className="acq-notice">{picker?.needsReview || picker?.profile
        ? projectText.review
        : (picker?.available.length ? profileText.chooseProfile : profileText.profileUnavailable)}</p>}
      {switchBlocked && hasOpenInput && <p role="status" className="acq-notice">{projectText.closeInput}</p>}
      {ready && q.isError && !projectDenied &&<p role="alert" className="acq-panel text-destructive">Daten konnten nicht geladen werden. <Button variant='ghost' type='button' data-office-action='' onClick={()=>void q.refetch()}>Erneut versuchen</Button></p>}
      {d&&<>
        {project && !mandateLost && <ProjectRuns canOpenMail={Boolean(projectMail)}
          key={JSON.stringify([project.id, project.profileId, project.revision])}
          projectId={project.id} profileId={project.profileId} revision={project.revision}/>}
        {view==='contacts'&&d.active&&!selection.profileId&&!d.sample&&!mandateLost&&<OfficeRecipientEntry entry="acquisition" mandateId={d.mandates.find(m=>m.slug===d.active)?.id}/>}
        {view==='registers'&&allowRegisters&&<PersonalCampaignEntry key={JSON.stringify([user,d.active])} userId={user} projectId={project?.id} profileId={selection.profileId} onOpenChange={setCampaignOpen}/>}
        {view==='registers'&&d.active&&!d.sample&&d.importEnabled&&<section className="acq-panel"><div className="desk-row"><h2>{text('deskRegisters')}</h2><Button variant="ghost" aria-expanded={importOpen} disabled={importOpen||!user} onClick={()=>setImportOpen(true)}><Upload/>{text('deskImport')}</Button></div>{d.privateArchive&&<NextEvidence archive showImport={importOpen} field="sheet" value="VORGÄNGE"/>}</section>}
        {view==='registers'&&importOpen&&user&&d.active&&!d.sample&&d.importEnabled&&<ImportPanel key={JSON.stringify([user,d.active])} user={user} mandate={d.active} programIndustries={d.mandates.find(m=>m.slug===d.active)?.programIndustries??[]} onClose={()=>setImportOpen(false)} refresh={()=>void refreshAll()}/>}
        {goalOpen&&<AcquisitionGoal key={JSON.stringify([user,d.active])} user={user} contactsKnown={d.contactsKnown} mandate={d.active} projectId={project?.id} rows={rows} onClose={()=>setGoalOpen(false)}/>}
        {view!=='timeline'&&view!=='registers'&&(filtersOpen||activeFilters.length>0)&&<div className="desk-filterbar">
{activeFilters.length>0&&<div className="desk-row"><Button size="sm" variant="outline" onClick={resetFilters}>{text('desk_reset')}</Button>{activeFilters.map(([k,v])=><Button variant="secondary" size="sm" className="desk-chip" title={filterCaption(k,v)} key={k} onClick={()=>{
 if(k==='industry')setIndustry('');else if(k==='customer')setCustomer('');else if(k==='decision')setDecision('');else if(k==='metric')setMetric('companies');else if(k==='archive'){setArchiveChoice(undefined);if(industry===ARCHIVED_INDUSTRY)setIndustry('')}else if(k==='quality')setQuality('');else if(k==='purchasing')setBuyersOnly(false);else changeFacet(k,[]);setPage(0)
}}><span>{filterCaption(k,v)}</span><X/></Button>)}</div>}
 {filtersOpen&&<div id={filterPanelId} className="desk-filtergrid">
{directory&&<div className="desk-board-filters">{firmFacet('continent',text('desk_continent'))}{firmFacet('region',countryLabel)}{view==='contacts'?<>{contactFacet('level',text('desk_level'))}{contactFacet('personReach',text('desk_reach'))}{contactFacet('personAge',text('desk_age'))}</>:<>{firmFacet('reach',text('desk_reach'))}{firmFacet('age',text('desk_age'))}</>}</div>}
<div className="desk-board-filters">{firmFacet('branch',primaryIndustry)}{customers.length>0&&firmFacet('customerSet','Kundenbranche')}{decisions.length>0&&firmFacet('decisionSet','DEMOMETAL-Entscheidung')}</div>
<WorkspaceChoice label="Arbeitsliste" value={metric} change={v=>{if(reportMetrics.includes(v as Metric))changeFacet('report.'+v,[]);setMetric(v as Metric);setPage(0)}} options={Object.entries(labels).filter(([key])=>availableMetric(key))}/>
{view==='contacts'&&<><div className="desk-board-filters">{!directory&&firmFacet('region',countryLabel)}{contactFacet('contactCountry',text('deskContactCountry'))}{contactFacet('qualitySet','E-Mail')}</div><Button variant="outline" aria-pressed={buyersOnly} onClick={()=>{setBuyersOnly(!buyersOnly);setPage(0)}}>Nur belegter Einkauf</Button></>}
{archived>0&&<Button variant="outline" aria-pressed={showArchive} onClick={()=>{setArchiveChoice(!showArchive);if(industry===ARCHIVED_INDUSTRY)setIndustry('');setPage(0)}}>{showArchive?'Archivierte ausblenden':'Archivierte einblenden'} ({archived})</Button>}
</div>}</div>}
{d.sample&&!d.mandates.some(m=>m.slug==='demometal-beispiel')&&<div className="acq-notice flex items-center justify-between gap-2"><Button variant='ghost' type='button' data-office-action='' className="acq-control" disabled={sampleBusy} onClick={()=>void refreshSample()}>{sampleBusy?'Testdaten werden angelegt …':'Vollständige Beispieldaten anlegen'}</Button></div>}
        {sampleError&&<p className="text-destructive" role="alert">{sampleError}</p>}
        {!d.contactsKnown&&<p className="acq-notice">{text('contactCoverageUnavailable')}</p>}
        {!d.active && (
          <div className='acq-notice grid gap-2'>
            <p>{mandateText.note}</p>
            <div className='flex flex-wrap gap-3'>
              {companyInventory && <Link className='acq-link' to={companyInventory}>{text('entities.companies')}</Link>}
              {contactInventory && <Link className='acq-link' to={contactInventory}>{text('entities.contacts')}</Link>}
            </div>
          </div>
        )}
        {(['list','contacts','analysis','reports','overview'].includes(view))&&directory&&<DirectoryStrip onSegment={(key,value)=>{changeFacet(key,[value]);if(view!=='contacts')openView('list')}} focus={drill?.key} onFocusChange={key=>{
          if(!key&&drill){setPage(drill.page);restoreTabFocus.current=drill.from!==view;openView(drill.from);setDrill(undefined);return;}
          const target=view==='contacts'?'contacts':'list';
          setDrill({from:view,page,key,target});openView(target);setPage(0);
        }} entity={view==='contacts'?'contacts':'companies'} directory={directory} rows={view==='contacts'?contacts:ordered} total={view==='contacts'?contacts.length:ordered.length} scoped onFirms={view==='overview'?()=>{openView('list');setPage(0)}:undefined} onPeople={view==='overview'?()=>{openView('contacts');setPage(0)}:undefined}/>}
        {(view==='overview'||view==='reports')&&<AcquisitionReports compactDirectory={Boolean(directory)} periodHost={periodHost} key={d.active+view} mode={view} mandate={d.active} selection={selection} stateScope={scope} projectReports={project ? d.projectReports : undefined} rows={filtered} opportunities={pipeline} pipelineKnown={d.pipelineKnown} contactsKnown={d.contactsKnown} search={search} includeUnassigned={!Object.keys(facets).length&&!industry&&!customer&&!decision&&metric==='companies'&&!search} onMetric={openReportMetric} persons={counts} onPeople={showPeople} onPipeline={()=>openView('pipeline')} onIndustry={i=>{setIndustry(i);openView('list');setPage(0)}}/>}
        {view==='overview'&&d.sample&&d.active==='demometal-beispiel'&&<div className="flex justify-end"><Button variant='ghost' data-office-action='' type="button" className="acq-control" disabled={sampleBusy} onClick={()=>void refreshSample()}><RefreshCw size={14}/>{sampleBusy?'Beispielbestand wird geprüft …':'Beispielbestand aktualisieren'}</Button></div>}
        {view==='analysis'&&<>
          <div className="acq-segments" role="group" aria-label="Potenzialanalyse">{([['summary','Kennzahlen'],['matrix','Branchenmatrix'],['research','Recherche-Arbeitslisten']] as const).map(([v,label])=><Button variant='ghost' type='button' data-office-action='' className="acq-control" key={v} aria-pressed={analysisMode===v} onClick={()=>setAnalysisMode(v)}>{label}</Button>)}</div>
          {analysisMode==='summary'&&<>
          <div className="acq-kpis">{(['companies','parts','buyers','direct','derived','noContacts','noBuyingContact','patternOpen'] as Metric[]).filter(availableMetric).map(m=><MetricTile key={m} m={m} rows={analysisRows} active={metric===m} select={()=>choose(m)}/>)}</div>
          {rows.some(r=>r.eligible)&&<section className="acq-panel"><h2>Zeichnungsteileprogramm · konfigurierte Branche</h2><div className="acq-kpis">{(['programs','groups','programNoParts','programNoAddress'] as Metric[]).filter(availableMetric).map(m=><MetricTile key={m} m={m} rows={analysisRows} active={metric===m} select={()=>choose(m)}/>)}</div></section>}
          {d.contactsKnown&&<div className="acq-panel"><h2>Personen im aktuellen Lesebereich</h2><div className="acq-persons">{[['Kontakte',counts.people],['Einkauf belegt',counts.buyers],['Direkt belegt',counts.direct],['Muster belegt',counts.derived],['E-Mail offen/sonstige',counts.open]].map(([l,n])=><div key={l}><span>{l}</span><strong>{n}</strong></div>)}</div></div>}
          </>}
          {analysisMode==='matrix'&&<><section className="acq-panel"><h2>Branchenmatrix · Firmen und Kontaktabdeckung</h2><div className="acq-table-scroll" tabIndex={0} role="region" aria-label={primaryIndustry}><table className="acq-table"><thead><tr>{['industry','Firmen','A/B-Gruppen',...(d.contactsKnown?['Einkauf','Direkt','Muster','Einkauf offen']:[])].map(l=><th key={l}>{l==='industry'?primaryIndustry:l}</th>)}</tr></thead><tbody>{(industry?(industries.includes(industry)?[industry]:[]):industries).map(i=>{
            const rs=analysisRows.filter(r=>r.industry===i);
            return <tr key={i}><th><Button variant='ghost' type='button' data-office-action='' onClick={()=>{setIndustry(i);choose('companies')}}>{i}</Button></th>{(['companies','parts','buyers','direct','derived','noBuyingContact'] as Metric[]).filter(availableMetric).map((m,index)=>{
              const n=rs.filter(metrics[m]).length;return <td key={m}><Button variant='ghost' type='button' data-office-action='' className="acq-bar-cell" onClick={()=>{setIndustry(i);choose(m)}}><span style={{width:(rs.length?100*n/rs.length:0)+'%',background:'var(--chart-'+((index%5)+1)+')'}}/><b>{n}</b></Button></td>;
            })}</tr>
          })}</tbody></table></div></section>
          {customers.length>0&&<section className="acq-panel"><h2>Belegte Kundenbranchen · Mehrfachzuordnungen</h2><div className="acq-kpis">{customers.map(c=><Button variant='ghost' type='button' data-office-action='' className="acq-kpi" key={c} onClick={()=>{rememberWorklistOrigin();setCustomer(c);openView('list');setPage(0)}}><span>{c}</span><strong>{filtered.filter(r=>r.customerIndustries.includes(c)).length}</strong></Button>)}</div></section>}
          </>}
          {analysisMode==='research'&&<section className="acq-panel"><h2>Recherche-Arbeitslisten</h2><div className="acq-kpis">{(['noBuyingContact','patternOpen','historical','candidates','programNoParts','programNoAddress'] as Metric[]).filter(m=>!m.startsWith('program')||rows.some(r=>r.eligible)).filter(availableMetric).map(m=><MetricTile key={m} m={m} rows={analysisRows} active={metric===m} select={()=>choose(m)}/>)}</div></section>}
        </>}

        {returnOrigin && (view === 'list' || view === 'contacts') && (
          <Button className='acq-back-worklist' type='button' variant='outline' onClick={returnToWorklistOrigin}>
            <ArrowLeft aria-hidden='true' />{text('back')}
          </Button>
        )}
        {view==='list'&&<section className="acq-panel"><div className="acq-table-scroll" tabIndex={0} role="region" aria-label={text('entities.companies')}><table className="acq-table desk-firms"><thead><tr><th><Button variant='ghost' type='button' data-office-action='' onClick={()=>order('name')}>{text(fieldLabelKey('companies','name', text))} {sort==='name'?(desc?'↓':'↑'):''}</Button>{firmFacet('firm',text(fieldLabelKey('companies','name',text,'entities.companies')))}</th><th><Button variant='ghost' type='button' data-office-action='' onClick={()=>order('industry')}>{industryLabel}</Button>{firmFacet('branch',industryLabel)}</th><th>{countryLabel}{firmFacet('region',countryLabel)}</th><th>{text('desk_reach')}{firmFacet('reach',text('desk_reach'))}</th><th>{text('desk_age')}{firmFacet('age',text('desk_age'))}</th><th>Programm{firmFacet('program','Programm')}</th><th><Button variant='ghost' type='button' data-office-action='' onClick={()=>order('verifiedParts')}>A/B · C</Button></th><th>Einkauf</th><th>Recherche{firmFacet('classification','Recherche')}</th><th>{text(fieldLabelKey('companies','website',text,'desk_website'))}</th></tr></thead><tbody>{ordered.slice(worklistPage*40,(worklistPage+1)*40).map(r=><tr key={r.id}>
          <td><AcquisitionLink className="acq-link" data-acq-focus={'company-'+r.id} to={'/companies/'+r.id}><CompanyName id={r.id} name={r.name}/></AcquisitionLink></td><td><ProfileMark field="sector" value={r.industry}/></td><td><ProfileMark field="region" value={companyCountry(r)}/></td><td className="demometal-company-cell">{metric==='historical'?<FormerContacts compact company={r.original}/>:directory?.companies[r.id]?<CompanyPeople directory={directory} id={r.id}/>:r.contacts.map(c=><AcquisitionLink className="block acq-link" key={c.id} data-acq-focus={'contact-'+c.id} to={'/contacts/'+c.id}>{c.name}</AcquisitionLink>)}</td><td><MailScale directory={directory} entity="companies" id={r.id}/></td><td>{r.eligible?<span className={'acq-pill '+(r.program==='company'?'acq-good':r.program==='group'?'acq-info':'')}>{programLabels[r.program]}</span>:'—'}</td><td>{r.verifiedParts} · {r.candidates}</td>
          <td>{r.contacts.filter(c=>c.purchasing).length} / {r.contacts.filter(c=>c.current).length}</td><td><div className="desk-research" data-office-cluster="control">
{companyLabels(r).filter(v=>/sperr|stopp|nicht angehen|nicht kontaktieren|verbot/i.test(v)).slice(0,1).map(v=><span className="act-tag max-w-64 whitespace-normal wrap-anywhere" data-label-tone="negative" key={v} title={v}>{v}</span>)}
{!companyLabels(r).some(v=>/sperr|stopp|nicht angehen|nicht kontaktieren|verbot/i.test(v))&&<span className="act-tag max-w-64 whitespace-normal wrap-anywhere" data-label-tone={labelTone(r.research)} title={r.research}>{r.research}</span>}
<Popover><PopoverTrigger className="desk-research-trigger" data-acq-focus={'research-'+r.id}>{text('detailsGroup')}</PopoverTrigger>
<PopoverContent className="desk-research-details" align="end"><strong><CompanyName id={r.id} name={r.name}/></strong>
<div>{companyLabels(r).map(v=><span className="act-tag" key={v} data-label-tone={labelTone(v)}>{v}</span>)}</div>
{r.industryDetail&&<p>{r.industryDetail}</p>}{r.nextStep&&<p>{r.nextStep}</p>}
<AcquisitionLink className="acq-link" data-acq-focus={'company-'+r.id} to={'/companies/'+r.id}>{text('entities.companies')} · <CompanyName id={r.id} name={r.name}/></AcquisitionLink>
<ProjectTaskLinks tasks={tasksByCompany.get(r.id)??[]}/>

</PopoverContent></Popover>
 {workplaceAccess && !mandateLost && !d.sample && q.accessScope && z.uuid().safeParse(r.id).success && (
  <AcquisitionCompanyFlows
    data-office-cluster='panel'
    companyId={r.id}
    companyName={r.name}
    profileId={selection.profileId}
    projectId={project?.id}
    expanded={selectedCompanyFlow === r.id}
    language={language}
    toggle={() => {
      if (q.accessScope)
        setCompanyFlow(
          selectedCompanyFlow === r.id
            ? undefined
            : {
                id: r.id,
                mandate: d.active,
                accessScope: q.accessScope,
              },
        );
    }}
  />
)}
</div></td>
        <td className="demometal-company-cell"><CompanyInfo company={directory?.companies[r.id]} compact/></td></tr>)}</tbody></table></div>{!ordered.length&&<p className="p-3 text-muted-foreground">Keine Unternehmen in dieser Auswahl.</p>}<footer className="acq-table-pagination flex flex-wrap items-center justify-end gap-3 p-2"><Button variant='ghost' type='button' data-office-action='' className="acq-control" disabled={worklistPage===0} onClick={()=>setPage(worklistPage-1)}>Zurück</Button><span>Seite {worklistPage+1} von {Math.max(1,Math.ceil(ordered.length/40))}</span><Button variant='ghost' type='button' data-office-action='' className="acq-control" disabled={worklistPage>=lastWorklistPage} onClick={()=>setPage(worklistPage+1)}>Weiter</Button></footer></section>}
        {view==='contacts'&&d.contactsKnown&&<section className="acq-panel"><div className="acq-table-scroll" tabIndex={0} role="region" aria-label={text('entities.contacts')}><table className="acq-table desk-contacts"><thead><tr>{([['name',text(fieldLabelKey('contacts','name', text))]] as const).map(([key,label])=><th key={key}><Button variant='ghost' type='button' data-office-action='' onClick={()=>{setDesc(contactSort===key?!desc:false);setContactSort(key);setPage(0)}}>{label} {contactSort===key?(desc?'↓':'↑'):''}</Button>{contactFacet(key,label)}</th>)}<th>{contactIndustry}{firmFacet('branch',contactIndustry)}</th><th>{countryLabel}{firmFacet('region',countryLabel)}</th>{([['company',text(fieldLabelKey('contacts','companyId', text))],['role',text(fieldLabelKey('contacts','jobTitle', text))]] as const).map(([key,label])=><th key={key}><Button variant='ghost' type='button' data-office-action='' onClick={()=>{setDesc(contactSort===key?!desc:false);setContactSort(key);setPage(0)}}>{label} {contactSort===key?(desc?'↓':'↑'):''}</Button>{contactFacet(key,label)}</th>)}<th>{text('deskContactCountry')}{contactFacet('contactCountry',text('deskContactCountry'))}</th><th>{text('desk_level')}{contactFacet('level',text('desk_level'))}</th><th>{text('desk_reach')}{contactFacet('personReach',text('desk_reach'))}</th><th>{text('desk_age')}{contactFacet('personAge',text('desk_age'))}</th><th>Quellklassifizierungen{contactFacet('labels','Quellklassifizierungen')}</th></tr></thead><tbody>{contacts.slice(worklistPage*40,(worklistPage+1)*40).map(c=><tr key={c.id}><td><AcquisitionLink className="acq-link" data-acq-focus={'contact-'+c.id} to={'/contacts/'+c.id}>{c.name}</AcquisitionLink>{!c.current&&<span className="act-tag" data-label-tone="warning">Historisch</span>}</td><td><ProfileMark field="sector" value={c.industry}/></td><td><ProfileMark field="region" value={c.companyCountry}/></td><td><AcquisitionLink className="acq-link" to={'/companies/'+c.companyId}><CompanyName id={c.companyId} name={c.company}/></AcquisitionLink></td><td>{c.role}{c.purchasing&&<span className="act-tag block w-fit mt-1" data-label-tone="positive">Einkauf belegt</span>}</td><td><ProfileMark field="region" value={contactCountry(c.country)}/></td><td><ProfileMark field="level" value={directory?.contacts[c.id]?.level}/></td><td>{!directory?.contacts[c.id]&&c.quality!=='derived'&&<span className="act-tag" data-label-tone={c.quality==='direct'?'positive':c.quality==='bounced'?'negative':'warning'}>{emailLabels[c.quality]}</span>}{directory?.contacts[c.id]?<ContactReach person={directory.contacts[c.id]} directory={directory} id={c.id}/>:null}</td><td><MailScale directory={directory} entity="contacts" id={c.id}/></td><td><Disclosure><CollapsibleTrigger>{c.sourceLabels.length} Quellklassifizierungen</CollapsibleTrigger><CollapsibleContent keepMounted>{c.sourceLabels.map(f=><span className="act-tag acq-source-label" key={f.field+f.value} title={f.field+': '+f.value} data-label-tone={labelTone(f.value)}>{f.value}</span>)}</CollapsibleContent></Disclosure></td></tr>)}</tbody></table></div>{!contacts.length&&<p className="p-3 text-muted-foreground">Keine Kontakte in dieser Auswahl.</p>}<footer className="acq-table-pagination flex flex-wrap items-center justify-end gap-3 p-2"><Button variant='ghost' type='button' data-office-action='' className="acq-control" disabled={worklistPage===0} onClick={()=>setPage(worklistPage-1)}>Zurück</Button><span>Seite {worklistPage+1} von {Math.max(1,Math.ceil(contacts.length/40))}</span><Button variant='ghost' type='button' data-office-action='' className="acq-control" disabled={worklistPage>=lastWorklistPage} onClick={()=>setPage(worklistPage+1)}>Weiter</Button></footer></section>}
        {view==='timeline'&&<AcquisitionChronology mandate={d.active} stateScope={scope} query={search} selection={industry||customer||decision||metric!=='companies'||facets.firm||facets.branch||facets.program||facets.classification||facets.region||facets.continent||facets.reach||facets.age||facets.decisionSet||facets.customerSet?{entity:'companies',ids}:undefined}/>}
        {view==='pipeline'&&<section className="acq-panel"><header className="flex flex-wrap items-center justify-between gap-2"><h2>Konkrete Verkaufschancen ({pipeline.length})</h2><WorkInsights entity="opportunities" params={new URLSearchParams()} rows={allDeals} focus={dealFocus} onFocusChange={setDealFocus} readable={()=>true}/>{!selection.profileId&&<Link className="acq-link" to="/opportunities">Verkaufschancen bearbeiten</Link>}</header><p className="text-sm text-muted-foreground">Nur vorhandene CRM-Verkaufschancen. Recherchepotenziale werden nicht als Verkaufschance gezählt.</p><div className="acq-board">{[...new Set(pipeline.map(r=>r.stage))].map(stage=><div className="acq-lane" data-ai-office-group={stage} data-stage-tone={stage==='won'?'positive':stage==='lost'?'negative':stage==='paused'?'warning':'info'} key={stage}><h3>{stages[stage]??stage} <span>{pipeline.filter(r=>r.stage===stage).length}</span></h3>{pipeline.filter(r=>r.stage===stage).map(o=><AcquisitionLink className="acq-deal" data-acq-focus={'deal-'+o.id} data-board-card="" title={o.name} to={'/opportunities/'+o.id} key={o.id}><strong>{o.name}</strong><small><CompanyName id={o.companyId} name={rows.find(r=>r.id===o.companyId)?.name??''}/></small></AcquisitionLink>)}</div>)}</div>{!pipeline.length&&<p className="text-muted-foreground p-3">{d.pipelineKnown?'Keine Verkaufschancen in dieser Auswahl.':'Verkaufschancen nicht freigegeben.'}</p>}</section>}
      </>}
    </div>}
  </div>;
}
