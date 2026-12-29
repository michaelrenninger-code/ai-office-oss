import {FormerContacts} from './acquisition-former.js';
import { ProfileMark } from '#components/crm/profile-mark';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {useDirectory} from '#components/crm/directory-data';
import {ContactReach} from '../../components/crm/demometal-directory.js';
import { AcquisitionLink } from '#components/crm/acquisition-link';
import { acquisitionScopeSearch, useAcquisitionSelection} from '#components/crm/acquisition-navigation';
import {useCrmText,useEvidenceQuery} from '../../components/crm/api.js';
import type {CompanyAcquisition} from '../../../server/providers/crm/acquisition.js';
import {labelTone} from '../../../server/providers/crm/acquisition-timeline.js';
import './acquisition-timeline.css';
import {sourceFields,type Fact} from '../../../server/providers/crm/acquisition-model.js';
import {programLabels,emailLabels} from './acquisition-labels.js';
const kindLabels={program:'Zeichnungsteileprogramm',part:'Bauteilgruppe',customerIndustry:'Kundenbranche',application:'Anwendungsfeld',purchasing:'Einkaufsfunktion',email:'Persönliche Geschäftsadresse',research:'Recherche',industryDetail:'Branchenprofil',classification:'Klassifizierungen & Labels',sourceProfile:'Quellprofil & Historie'};
export function FactItem({fact:f}:{fact:Fact}){
  const fields=sourceFields(f);
  return <article className="rounded-md border bg-card p-3 break-words">
    <div className="flex items-start justify-between gap-2"><strong>{f.label||kindLabels[f.kind]}</strong>
    <span data-label-tone={labelTone(f.grade!=='none'?f.grade:f.state)} className="act-tag shrink-0">{f.grade!=='none'?f.grade:f.state==='verified'?'Belegt':f.state==='sourceRecorded'?'Quellwert':f.state}</span></div>
    <p className="text-xs text-muted-foreground">{kindLabels[f.kind]} · {f.scope==='company'?'Gesellschaft':f.scope==='group'?'Gruppe / Marke':'Reichweite offen'} {f.observedAt&&'· '+f.observedAt}</p>
    {fields.length>0?<dl className="grid gap-2 my-2 text-sm">{fields.map(field=><div key={field.column} className="border-b pb-1"><dt className="text-xs font-medium text-muted-foreground">{field.field}</dt><dd className="whitespace-pre-wrap break-words">{field.value}</dd></div>)}</dl>:f.detail&&<p className="my-1 whitespace-pre-wrap text-sm">{f.detail}</p>}
    {f.address&&<p className="my-1 text-sm">{f.address} · {emailLabels[f.state as keyof typeof emailLabels]??'Nicht geprüft'}</p>}
    {f.pattern&&<p className="text-xs whitespace-pre-wrap">Muster: {f.pattern}</p>}
    {f.source&&<Disclosure className="mt-1 text-xs"><CollapsibleTrigger className="cursor-pointer text-info">Quelle · {f.locator}</CollapsibleTrigger><CollapsibleContent keepMounted><p className="whitespace-pre-wrap">{f.source}</p></CollapsibleContent></Disclosure>}
    {f.contactId&&<AcquisitionLink className="text-info text-xs" to={'/contacts/'+f.contactId}>Kontakt öffnen</AcquisitionLink>}
  </article>
}
export function AcquisitionCompany({companyId,showEmpty=false}:{companyId:string;showEmpty?:boolean}){
  const {text}=useCrmText();
  const scope = useAcquisitionSelection();
  const directory = useDirectory(!scope.projectId).data;
  const query = acquisitionScopeSearch(new URLSearchParams({ companyId }), scope);
  const q = useEvidenceQuery<CompanyAcquisition[]>('workspace/acquisition?' + query.toString());
  if(q.isPending||q.isError||!q.data?.length)return showEmpty?<p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground" role={q.isError?'alert':undefined}>{q.isPending?'Recherche wird geladen …':q.isError?'Recherche derzeit nicht verfügbar.':'Noch keine Recherchebelege zu diesem Unternehmen.'}</p>:null;
  return <section className="rounded-lg border bg-card p-3 space-y-3">
    <h3 className="font-semibold">Recherche &amp; Firmenpotenzial</h3>
    {q.data.map(({mandate,summary:r,facts,history})=><div key={mandate.slug} className="space-y-2 border-t pt-2">
      <p className="text-sm font-semibold">{mandate.label} · <ProfileMark field='sector' value={r.industry}/></p>{r.industryDetail&&<p className="text-sm text-muted-foreground">{r.industryDetail}</p>}
      {r.sourceLabels.length>0&&<div className="flex flex-wrap gap-1">{r.sourceLabels.map(f=><span title={f.field+': '+f.value} data-label-tone={labelTone(f.value)} className="act-tag max-w-full truncate" key={f.field}>{f.field}: {f.value}</span>)}</div>}
      {r.eligible&&<p className="rounded bg-muted p-2 text-sm">{programLabels[r.program]}</p>}
      <p className="text-sm">{r.verifiedParts} belegte Gruppen · {r.candidates} offene Kandidaten</p>
      {r.customerIndustries.length>0&&<p className="text-sm">Kundenbranchen: {r.customerIndustries.join(' · ')}</p>}
      {r.applications.length>0&&<p className="text-sm">Anwendungen: {r.applications.join(' · ')}</p>}
      <p className="text-sm">Recherche: {r.research}</p>
      {r.nextStep&&<p className="text-sm"><strong>Nächster Schritt:</strong> {r.nextStep}</p>}
      {r.contactsKnown ? <>
      <Disclosure className="text-sm" defaultOpen><CollapsibleTrigger className="cursor-pointer font-medium">Einkauf &amp; Kontaktqualität ({r.contacts.filter(c=>c.current).length})</CollapsibleTrigger><CollapsibleContent keepMounted>
      {r.contacts.filter(c=>c.current).map(c=><AcquisitionLink className="block rounded border bg-background my-1 p-2 hover:bg-hover" key={c.id} to={'/contacts/'+c.id}><strong>{c.name}</strong><p className="text-xs">{c.role||'Zuständigkeit offen'} · {emailLabels[c.quality]}{!c.current?' · Historisch':''}</p>{directory?.contacts[c.id]?<ContactReach person={directory.contacts[c.id]} phone/>:c.evidenceAddress&&<p className="text-xs text-muted-foreground">{c.evidenceAddress}</p>}</AcquisitionLink>)}
      </CollapsibleContent></Disclosure>
      <FormerContacts company={r}/>
      </> : <p className="text-sm text-muted-foreground">{text('contactCoverageUnavailable')}</p>}
      {(['program','part','customerIndustry','application','purchasing','email','research'] as const).map(kind=>{
        if(!r.eligible&&['program','customerIndustry','application'].includes(kind))return null;
        const group=facts.filter(f=>f.kind===kind);
        if(!group.length)return null;
        return <Disclosure key={kind} className="text-sm border-t pt-2" defaultOpen={kind==='program'}><CollapsibleTrigger className="cursor-pointer font-medium">{kindLabels[kind]} ({group.length})</CollapsibleTrigger><CollapsibleContent keepMounted><div className="space-y-2 mt-2">{group.map(f=><FactItem key={f.id} fact={f}/>)}</div></CollapsibleContent></Disclosure>;
      })}
      <Disclosure className="text-sm"><CollapsibleTrigger className="cursor-pointer font-medium">Original-Klassifizierungen &amp; Rechercheprofil</CollapsibleTrigger><CollapsibleContent keepMounted><p className="text-xs text-muted-foreground">Unveränderte Quellwerte; keine neue Vertriebs- oder Versandfreigabe.</p><div className="space-y-2 mt-2">{facts.filter(f=>['classification','sourceProfile','industryDetail'].includes(f.kind)&&!f.contactId).map(f=><FactItem key={f.id} fact={f}/>)}</div></CollapsibleContent></Disclosure>
      {history.length>0&&<Disclosure className="text-sm"><CollapsibleTrigger>Belegverlauf ({history.length})</CollapsibleTrigger><CollapsibleContent keepMounted><div className="space-y-2 mt-2">{history.map(f=><FactItem key={f.id} fact={f}/>)}</div></CollapsibleContent></Disclosure>}
      <p className="text-xs text-muted-foreground">Recherchebelege sind weder Bedarfs- noch Versandfreigaben.</p>
    </div>)}
  </section>;
}

/** Contact evidence uses the same native company membership and permission checks. */
export function AcquisitionContact({companyId,contactId,showEmpty=false}:{companyId:string;contactId:string;showEmpty?:boolean}){
  const scope = useAcquisitionSelection();
  const directory = useDirectory(!scope.projectId).data;
  const query = acquisitionScopeSearch(new URLSearchParams({ companyId }), scope);
  const q = useEvidenceQuery<CompanyAcquisition[]>('workspace/acquisition?' + query.toString(), Boolean(companyId));
  const records=q.data?.filter(d=>d.summary.contacts.some(c=>c.id===contactId))??[];
  if(q.isPending||q.isError||!records.length)return showEmpty?<p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground" role={q.isError?'alert':undefined}>{q.isPending?'Recherche wird geladen …':q.isError?'Recherche derzeit nicht verfügbar.':'Noch keine Recherchebelege zu diesem Kontakt.'}</p>:null;
  return <section className="rounded-lg border bg-card p-3 space-y-3"><h3 className="font-semibold">Einkaufszuständigkeit &amp; Recherche</h3>{records.map(({mandate,summary,facts})=>{
    const c=summary.contacts.find(p=>p.id===contactId)!;
    return <div key={mandate.slug} className="space-y-2"><p className="text-sm font-medium">{mandate.label} · {c.role||'Zuständigkeit offen'} · {emailLabels[c.quality]}{!c.current?' · Historisch':''}</p>
      {c.country&&<ProfileMark field='region' value={c.country}/>}
      <ContactReach person={directory?.contacts[c.id]} phone/>
      <div className="flex flex-wrap gap-1">{c.sourceLabels.map(f=><span key={f.field} title={f.field+': '+f.value} data-label-tone={labelTone(f.value)} className="act-tag max-w-full truncate">{f.field}: {f.value}</span>)}</div>
      <div className="space-y-2">{facts.filter(f=>f.contactId===contactId&&['email','purchasing'].includes(f.kind)).map(f=><FactItem key={f.id} fact={f}/>)}</div>
      <Disclosure><CollapsibleTrigger className="cursor-pointer text-sm font-medium">Original-Klassifizierungen und Quellen</CollapsibleTrigger><CollapsibleContent keepMounted><div className="space-y-2 mt-2">{facts.filter(f=>f.contactId===contactId&&['classification','sourceProfile'].includes(f.kind)).map(f=><FactItem key={f.id} fact={f}/>)}</div></CollapsibleContent></Disclosure>
    </div>;
  })}<p className="text-xs text-muted-foreground">Adressnachweis und ursprüngliche Versandstatus sind keine Versandberechtigung.</p></section>;
}
