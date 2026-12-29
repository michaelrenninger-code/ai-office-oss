import {CompanyName} from '#components/crm/company-mark';
import {Input} from '#components/ui/input';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {OfficeDate} from '#components/office/office-date';
import {Button} from '#components/ui/button';
import {useDirectory} from '#components/crm/directory-data';
import {InsightMenu} from '#components/crm/insight-menu';
import {eventReason} from '../../../server/providers/crm/work-insights.js';
import {matchesSet} from '../../../server/providers/crm/column-sets.js';
import {ContactReach} from '#components/crm/demometal-directory';
import {useMemo,useState} from 'react';
import { AcquisitionLink } from '#components/crm/acquisition-link';
import { acquisitionScopeSearch, useAcquisitionSelection} from '#components/crm/acquisition-navigation';
import {ArrowDownWideNarrow,CalendarDays,Building2,Users,Mail,Search,LayoutList,Columns3,RotateCcw} from 'lucide-react';
import {ValueFilter} from '#components/crm/value-filter';
import {countedValues} from '#components/crm/counted-values';
import {useCrmText,useEvidenceQuery} from '../../components/crm/api.js';
import {eventLabels,eventTone,labelTone,selectTimeline,type TimelineEvent} from '../../../server/providers/crm/acquisition-timeline.js';
import './acquisition-timeline.css';
import { useAcquisitionControl } from './acquisition-project-selection.js';
function DateMark({event}:{event:TimelineEvent}) {
  const day=event.at.slice(0,10),time=event.at.includes('T')?event.at.slice(11,16):'';
  const date=new Date(day+'T12:00:00Z');
  return <div className="act-date"><div className="act-stamp"><strong>{Number.isNaN(date.getTime())?'Datum offen':new Intl.DateTimeFormat('de-DE',{day:'numeric',month:'short',timeZone:'UTC'}).format(date)}</strong><small>{day.slice(0,4)}{time?' · '+time:''}</small></div></div>;
}
export function Timeline({events,companyId,contactId,query='',onOpen,initialCompact=false,showSearch=true,projectScoped=false,stateScope}:{events:TimelineEvent[];companyId?:string;contactId?:string;query?:string;onOpen?:(event:TimelineEvent)=>void;initialCompact?:boolean;showSearch?:boolean;projectScoped?:boolean;stateScope?:string}) {
  const [search,setSearch] = useAcquisitionControl(stateScope, 'timelineSearch', '');
  const [kind,setKind] = useAcquisitionControl<string[]>(stateScope, 'timelineKind', []);
  const [from,setFrom] = useAcquisitionControl(stateScope, 'timelineFrom', '');
  const [to,setTo] = useAcquisitionControl(stateScope, 'timelineTo', '');
  const [important,setImportant] = useAcquisitionControl(stateScope, 'timelineImportant', false);
  const [ascending,setAscending] = useAcquisitionControl(stateScope, 'timelineAscending', false);
  const [compact,setCompact] = useAcquisitionControl(stateScope, 'timelineCompact', initialCompact);
  const [page,setPage] = useAcquisitionControl(stateScope, 'timelinePage', 1);
  const [firm,setFirm] = useAcquisitionControl<string[]>(stateScope, 'timelineCompany', []);
  const [person,setPerson] = useAcquisitionControl<string[]>(stateScope, 'timelinePerson', []);
  const directory=useDirectory(!projectScoped).data;
  const scope=useMemo(()=>selectTimeline(events,{companyId,contactId}),[events,companyId,contactId]);
  const {text}=useCrmText();
  const [picked,setPicked] = useAcquisitionControl<string[]>(stateScope, 'timelineLabels', []);
  const tokens=(e:TimelineEvent)=>[...new Set(e.labels.flatMap(v=>v.startsWith('|')?v.split('|'):v.length<=45?[v]:[]).map(v=>v.trim()).filter(Boolean))];
  const base=useMemo(()=>selectTimeline(scope,{query:[query,search].filter(Boolean).join(' '),from,to,important,ascending}),[scope,query,search,from,to,important,ascending]);
  const values=(e:TimelineEvent,k:string):[string,string][]=>k==='firm'?[[e.companyId??'',e.companyName]]:k==='kind'?[[e.kind,eventLabels[e.kind]??e.kind]]:k==='person'?[...new Map(e.people.map(p=>[p.contactId??'',p.name])).entries()]:tokens(e).map(t=>[t,t]);
  const choices={firm,person,kind,picked};
  const subset=(skip='')=>base.filter(e=>Object.entries(choices).every(([k,v])=>k===skip||!v.length||matchesSet(values(e,k).map(([id])=>id),v)));
  const options=(k:string)=>countedValues(subset(k).flatMap(e=>values(e,k)));
  const [detail,setDetail]=useState({key:'',previous:1});
  const all=subset();
  const counts=new Map<string,number>();
  for(const event of all){const reason=eventReason(event);counts.set(reason,(counts.get(reason)??0)+1)}
  const filtered=detail.key?all.filter(e=>eventReason(e)===detail.key):all;
  const update=(callback:()=>void)=>{callback();setPage(1);};
  const participants=new Set(filtered.flatMap(e=>e.people.map(p=>p.contactId||p.contactExternalId).filter(Boolean))).size;
  return <section className="act-timeline" aria-label="Chronik">
    <div className="act-controls">
      {showSearch&&<label className="act-search"><Search size={16}/><Input aria-label="Chronik durchsuchen" value={search} placeholder="Chronik durchsuchen" onChange={e=>update(()=>setSearch(e.target.value))}/></label>}
      {!companyId&&<ValueFilter initials label={text('entities.companies')} value={firm} onChange={v=>update(()=>setFirm(v))} options={options('firm')}/>}
      {!contactId&&<ValueFilter initials label={text('entities.contacts')} value={person} onChange={v=>update(()=>setPerson(v))} options={options('person')}/>}
      <ValueFilter label="Ereignisart" value={kind} onChange={v=>update(()=>setKind(v))} options={options('kind')} colored/>
      <ValueFilter label={text('deskLabels')} value={picked} onChange={v=>update(()=>setPicked(v))} options={options('picked')} colored/>
      <Disclosure className="act-period"><CollapsibleTrigger className="act-button"><CalendarDays size={15}/>{from||to?'Zeitraum aktiv':'Zeitraum'}</CollapsibleTrigger><CollapsibleContent keepMounted><div className="act-period-panel"><label>Von<OfficeDate aria-label="Zeitraum von"  value={from} onChange={(nextDate) =>update(()=>setFrom(nextDate))}/></label><label>Bis<OfficeDate aria-label="Zeitraum bis"  value={to} onChange={(nextDate) =>update(()=>setTo(nextDate))}/></label>{(from||to)&&<Button variant='ghost' data-office-action='' type="button" className="act-button" onClick={()=>update(()=>{setFrom('');setTo('');})}>Zeitraum zurücksetzen</Button>}</div></CollapsibleContent></Disclosure>
      <Button variant='ghost' data-office-action='' type="button" className="act-button" aria-pressed={important} onClick={()=>update(()=>setImportant(!important))}>Wichtige Hinweise <b>{scope.filter(e=>e.hints.length||e.taskReference).length}</b></Button>
      <div className="act-right"><Button variant='ghost' data-office-action='' type="button" className="act-button" aria-label={ascending?'Neueste zuerst':'Älteste zuerst'} title={ascending?'Neueste zuerst':'Älteste zuerst'} onClick={()=>update(()=>setAscending(!ascending))}><ArrowDownWideNarrow size={16}/>{ascending?'Älteste':'Neueste'}</Button>
      <Button variant='ghost' data-office-action='' type="button" className="act-button" aria-label="Chronik" title="Chronik" aria-pressed={!compact} onClick={()=>setCompact(false)}><Columns3 size={16}/></Button><Button variant='ghost' data-office-action='' type="button" className="act-button" aria-label="Kompakte Liste" title="Kompakte Liste" aria-pressed={compact} onClick={()=>setCompact(true)}><LayoutList size={16}/></Button></div>
    </div>
    <div className="act-count">{(all.length>0||detail.key)&&<InsightMenu total={all.length} unit={text(all.length===1?'workEvent':'workEvents')} counts={counts} reasons={['eventInterest','eventQuestion','eventBounce','eventStop','eventIn','eventAuto','eventOut','eventOther']} focus={detail.key} onFocusChange={key=>{setDetail({key,previous:page});setPage(key?1:detail.previous)}} note={text('focusNote')}/>}<strong>{filtered.length} {filtered.length===1?'Ereignis':'Ereignisse'}</strong><span>{participants} {participants===1?'beteiligter Kontakt':'beteiligte Kontakte'}</span>{!!(detail.key||search||firm.length||person.length||kind.length||picked.length||from||to||important)&&<Button variant='ghost' data-office-action='' type="button" className="act-button" onClick={()=>update(()=>{setDetail({key:'',previous:1});setSearch('');setKind([]);setFrom('');setTo('');setImportant(false);setPicked([]);setFirm([]);setPerson([]);})}><RotateCcw size={14}/>{text('desk_reset')}</Button>}</div>
    <div className={'act-stream '+(compact?'act-compact':'')}>{filtered.slice(0,page*30).map((e,i)=><article data-continuation={!!e.companyId&&filtered[i-1]?.companyId===e.companyId&&filtered[i-1].at.slice(0,10)===e.at.slice(0,10)} key={e.id} className="act-event" data-tone={eventReason(e)==='eventInterest'?'positive':eventTone(e.kind,e.labels)}>
      <DateMark event={e}/>
      <div className="act-company">
        <div className="act-event-type"><Mail size={16}/><strong>{onOpen?<Button variant='ghost' data-office-action='' type="button" className="hover:underline" onClick={()=>onOpen(e)}>{eventLabels[e.kind]??e.kind}</Button>:eventLabels[e.kind]??e.kind}</strong>{!e.companyId&&<span className="act-tag" data-label-tone="warning">Firmenzuordnung offen</span>}</div>
        {(!companyId||companyId!==e.companyId)&&<div className="act-company-name"> {!e.companyId&&<Building2 size={15}/>}{e.companyId?<AcquisitionLink to={'/companies/'+e.companyId}><CompanyName id={e.companyId} name={e.companyName}/></AcquisitionLink>:e.companyName||'Firma nicht zugeordnet'}</div>}
        {((e.title!=='SIGNAL'&&e.title!=='DETAIL')||!e.summary)&&<h3>{e.title}</h3>}{e.summary&&(e.summary!==e.title||e.title==='SIGNAL'||e.title==='DETAIL')&&<p>{e.summary}</p>}
        {e.labels.length>0&&<div className="act-labels">{tokens(e).map(v=><span className="act-tag" data-label-tone={labelTone(v)} key={v}>{v}</span>)}{e.labels.filter(v=>!v.startsWith('|')&&v.length>45).map(v=><p className="desk-excerpt" key={v}>{v}</p>)}</div>}
        {e.hints.map(h=><div key={h.id} className="act-hint"><strong>{h.kind}</strong> · {h.detail}{h.scope&&<small>{h.scope}</small>}</div>)}

      </div>
      <div className="act-people"><div className="act-event-type"><Users size={15}/><strong>Beteiligte</strong><span>{e.people.length}</span></div>
        {!e.people.length&&<p className="act-note">Keine eindeutig verknüpfte Person.</p>}
        {e.people.map(p=><div className="act-person" key={p.externalId}>
          <div className="act-avatar">{p.name.trim().split(/\s+/).slice(0,2).map(v=>v[0]).join('').toUpperCase()||'?'}</div>
          <div className="act-person-body"><div className="act-person-name">{p.contactId?<AcquisitionLink to={'/contacts/'+p.contactId}>{p.name||directory?.contacts[p.contactId]?.name}</AcquisitionLink>:p.name||'Zuordnung offen'} <span className="act-tag" data-label-tone={labelTone(p.role)}>{p.role}</span></div>{p.contactId&&p.companyId&&directory?.contacts[p.contactId]?.companyId===p.companyId&&!directory.contacts[p.contactId].historical&&<ContactReach person={directory.contacts[p.contactId]} directory={directory} id={p.contactId}/>}{p.detail&&p.detail.trim()!==e.summary?.trim()&&<p>{p.detail}</p>}</div>
        </div>)}
      </div>
    </article>)}</div>
    {!filtered.length&&<div className="act-empty">Keine zugeordneten Ereignisse in dieser Auswahl.</div>}
    {page*30<filtered.length&&<Button variant='ghost' data-office-action='' type="button" className="act-button act-more" onClick={()=>setPage(page+1)}>Weitere Ereignisse anzeigen ({filtered.length-page*30})</Button>}
  </section>;
}
export function AcquisitionChronology({mailOnly,original,selection,mandate,companyId,contactId,query,showEmpty=false,stateScope}:{mailOnly?:boolean;original?:{id:string;gmailId:string};selection?:{entity:string;ids:Set<string>};mandate?:string;companyId?:string;contactId?:string;query?:string;showEmpty?:boolean;stateScope?:string}){
  const scope = useAcquisitionSelection();
  const search = acquisitionScopeSearch(
    new URLSearchParams({ timeline: original ? 'original' : '1' }),
    { ...scope, mandate: mandate ?? scope.mandate },
  );
  if (original) search.set('eventId', original.id);
  if (companyId) search.set('companyId', companyId);
  if (contactId) search.set('contactId', contactId);
  const q=useEvidenceQuery<TimelineEvent[]>('workspace/acquisition?'+search.toString());
  if(q.isPending)return <p className="act-note">Quellenchronik wird geladen …</p>;
  if(q.isError)return <p className="act-note" role="alert">Quellenchronik nicht verfügbar.</p>;
  const target=companyId||contactId?new URLSearchParams(window.location.search).get('event'):null;
  const focus=target?q.data?.find(e=>e.id===target&&(!companyId||e.companyId===companyId)&&(!contactId||e.people.some(p=>p.contactId===contactId))):undefined;
  const selected=original?q.data?.filter(e=>e.id===original.id&&(e.gmailId===original.gmailId||Boolean(scope.projectId&&mailOnly&&!original.gmailId&&e.gmailId))):focus?[focus]:mailOnly?q.data?.filter(e=>['EIN','AUS','AUTO','Persönlich','Ausgang','Automatik','Abwesenheit'].includes(e.kind)):selection?q.data?.filter(e=>selection.entity==='companies'?Boolean(e.companyId&&selection.ids.has(e.companyId)):e.people.some(p=>p.contactId&&selection.ids.has(p.contactId))):q.data;
  if(selection&& !selected?.length)return <p className="act-empty">Keine Ereignisse für diese Auswahl.</p>;
  if(!selected?.length)return showEmpty?<div className="act-frame"><div className="act-empty">Noch keine zugeordneten Akquise-Ereignisse. Den allgemeinen Datensatzverlauf findest du unter CRM-Verlauf.</div></div>:companyId||contactId?null:<p className="act-note">Noch keine Quellenereignisse für dieses Mandat übernommen.</p>;
  return <div className="act-frame">{selected.some(e=>e.proof==='Testbeleg')&&<p className="act-note">Testbelege · keine echten E-Mails</p>}<Timeline events={selected} companyId={companyId} contactId={contactId} query={query} showSearch={query===undefined} projectScoped={Boolean(scope.projectId)} stateScope={stateScope}/></div>;
}
