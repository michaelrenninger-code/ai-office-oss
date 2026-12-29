import {industryKey} from '#components/crm/industry-key';
import {Button} from '#components/ui/button';
import {OfficeDate} from '#components/office/office-date';
import { OfficeSelect } from '#components/office/OfficeSelect';
import {ValidatedInput} from '#components/office/validated-input';
import {createPortal} from 'react-dom';
import {Popover,PopoverTrigger,PopoverContent} from '#components/ui/popover';
import {fieldLabelKey,useCrmText} from '#components/crm/api';
import {useState} from 'react';
import { AcquisitionLink } from '#components/crm/acquisition-link';
import { acquisitionScopeSearch, type AcquisitionSelection} from '#components/crm/acquisition-navigation';
import {ArrowUpRight,CalendarDays,ChartColumn,X} from 'lucide-react';
import {useEvidenceQuery} from '../../components/crm/api.js';
import {metrics,type personCounts,type CompanySummary,type Metric} from '../../../server/providers/crm/acquisition-model.js';
import {eventReport} from '../../../server/providers/crm/acquisition-reports.js';
import {ARCHIVED_INDUSTRY} from '../../../server/providers/crm/industry-catalog.js';
import type {TimelineEvent} from '../../../server/providers/crm/acquisition-timeline.js';
import type {AcquisitionView} from '../../../server/providers/crm/acquisition.js';
import {Timeline} from './acquisition-timeline.js';
import { useAcquisitionControl } from './acquisition-project-selection.js';

type ReportLine={industry?:string;label:string;value:number;tone:string;open:()=>void};
function Bars({title,lines,note}:{title:string;lines:ReportLine[];note?:string}) {
  const max=Math.max(1,...lines.map(l=>l.value));
  return <section className="acq-panel"><h2>{title}</h2>{note&&<p className="acq-report-note">{note}</p>}<div className="acq-report-bars">{lines.map(l=><Button variant='ghost' data-office-action='' type="button" className="acq-report-bar" data-tone={l.tone} data-bar-industry={l.industry} key={l.label} onClick={l.open}><span>{l.label}</span><span className="acq-report-track"><i style={{width:100*l.value/max+'%'}}/></span><b>{l.value}</b></Button>)}{!lines.length&&<p className="acq-report-note">Keine Datensätze im gewählten Bereich.</p>}</div></section>;
}
type Props={compactDirectory?:boolean;periodHost?:HTMLDivElement|null;mode:'overview'|'reports';mandate:string;selection?:AcquisitionSelection;stateScope?:string;projectReports?:string[];rows:CompanySummary[];opportunities:AcquisitionView['opportunities'];pipelineKnown:boolean;contactsKnown:boolean;search:string;includeUnassigned:boolean;onMetric:(m:Metric)=>void;persons:ReturnType<typeof personCounts>;onPeople:(purchasing:boolean)=>void;onPipeline:()=>void;onIndustry:(i:string)=>void};
export function AcquisitionReports({compactDirectory,periodHost,mode,mandate,selection,stateScope,projectReports,rows,opportunities,pipelineKnown,contactsKnown,search,includeUnassigned,onMetric,persons,onPeople,onPipeline,onIndustry}:Props) {
  const {text}=useCrmText();
  const [selectedReport,setReport] = useAcquisitionControl(stateScope, 'reportCategory', 'Rückmeldungen');
  const [from,setFrom] = useAcquisitionControl(stateScope, 'reportFrom', '');
  const [to,setTo] = useAcquisitionControl(stateScope, 'reportTo', '');
  const [detail,setDetail] = useState<{title:string;ids:string[]} | null>(null);
  const [dealStage,setDealStage] = useState<string | null>(null);
  const params = acquisitionScopeSearch(new URLSearchParams({ timeline: '1' }), { ...selection, mandate });
  const q = useEvidenceQuery<TimelineEvent[]>('workspace/acquisition?' + params.toString());
  const ids=new Set(rows.map(r=>r.id));
  const eventRows=(q.data??[]).filter(e=>!search||[e.title,e.companyName,e.summary,e.detail,...e.labels,...e.people.map(p=>p.name)].join(' ').toLocaleLowerCase('de').includes(search.toLocaleLowerCase('de'))||Boolean(e.companyId&&ids.has(e.companyId)));
  const r=eventReport(eventRows,ids,includeUnassigned,from,to);
  const eLine=(label:string,events:TimelineEvent[],tone='info'):ReportLine=>({label,value:events.length,tone,open:()=>{setDetail({title:label,ids:events.map(e=>e.id)});setDealStage(null)}});
  const mLine=(label:string,m:Metric,tone='info'):ReportLine=>({label,value:rows.filter(metrics[m]).length,tone,open:()=>onMetric(m)});
  const industryTitle = text.hasLabel?.('companies.industry')
    ? text('entities.companies') + ' · ' + text(fieldLabelKey('companies', 'industry', text))
    : undefined;
  const branches=[...new Set(rows.map(c=>c.industry))].map(i=>({label:i,industry:industryKey(i),value:rows.filter(c=>c.industry===i).length,tone:'technical',open:()=>onIndustry(i)})).sort((a,b)=>b.value-a.value||a.label.localeCompare(b.label,'de'));
  const signal=[eLine('Persönliche Originaleingänge',r.personal,'info'),eLine('Interesse',r.interest,'positive'),eLine('Interesse und Absage',r.mixed,'warning'),eLine('Absage',r.decline,'negative'),eLine('Fragen',r.question,'warning'),eLine('Terminsignale',r.meeting,'positive')];
  const delivery=[eLine('Eigene Ausgänge',r.outgoing),eLine('Als Erstversand klassifiziert',r.sent,'technical'),eLine('Rückläufer gemeldet',r.bounce,'negative'),eLine('Abwesenheiten',r.away,'warning')];
  const period=[...new Set(r.sent.map(e=>e.at.slice(0,7)))].sort().map(m=>eLine(m,r.sent.filter(e=>e.at.startsWith(m)),'technical'));
  const stages:Record<string,string>={contact:'Kontakt',qualification:'Qualifizierung',validation:'Validierung',contract:'Vertrag',paused:'Pausiert',proposal:'Angebot',negotiation:'Verhandlung',won:'Gewonnen',lost:'Verloren',closedWon:'Gewonnen',closedLost:'Verloren'};
  const stageLines=[...new Set(opportunities.map(o=>o.stage))].map(stage=>({label:stages[stage]??stage,value:opportunities.filter(o=>o.stage===stage).length,tone:['won','closedWon'].includes(stage)?'positive':['lost','closedLost'].includes(stage)?'negative':'technical',open:()=>{setDealStage(stage);setDetail(null)}}));
  const research=[mLine('Unternehmen','companies'),mLine('Belegte Bauteile A/B','parts','positive'),...(contactsKnown?[mLine('Einkaufsfunktion belegt','buyers','positive'),mLine('Ohne aktuelle Kontakte','noContacts','warning'),mLine('Einkaufsfunktion offen','noBuyingContact','warning'),mLine('Direkte Einkaufsadresse','direct','positive'),mLine('Musteradresse','derived','technical')]:[])];
  const allReports = ['Rückmeldungen', 'Versandverlauf', 'Branchen', 'Zustellung', 'Aufgaben', 'Anfragen & Angebote'];
  const reports = projectReports?.length
    ? allReports.filter((label) => projectReports.includes(label))
    : allReports;
  const report = reports.includes(selectedReport) ? selectedReport : reports[0];
  const showEvents=!q.isPending&&!q.isError;
  return <>
    {mode==='reports'&&<div className="acq-segments" role="group" aria-label="Auswertungen">{reports.map(v=><Button variant='ghost' type='button' data-office-action='' key={v} className="acq-control" aria-pressed={report===v} onClick={()=>{setReport(v);setDetail(null);setDealStage(null)}}>{v}</Button>)}</div>}
    {periodHost&&createPortal(<div className="desk-period"><Popover><PopoverTrigger className="acq-control"><CalendarDays size={16}/>{text('deskPeriod')}{(from||to)&&' · '+(from||'…')+' – '+(to||'…')}</PopoverTrigger><PopoverContent align="start"><div className="acq-report-filter"><label>Ereignisse von<OfficeDate  value={from} onChange={(nextDate) =>{setFrom(nextDate);setDetail(null)}}/></label><label>Bis<OfficeDate  value={to} onChange={(nextDate) =>{setTo(nextDate);setDetail(null)}}/></label>{(from||to)&&<Button variant='ghost' type='button' data-office-action='' className="acq-control" onClick={()=>{setFrom('');setTo('');setDetail(null)}}>Zeitraum löschen</Button>}<span className="acq-report-note">Zeitraum gilt nur für Quellenereignisse.</span></div></PopoverContent></Popover></div>,periodHost)}
    {q.isPending&&<p>Quellenchronik wird geladen …</p>}{q.isError&&<p role="alert">Quellenchronik konnte nicht geladen werden. Keine Ereigniskennzahlen verfügbar.</p>}
    {mode==='overview'&&<>
      <div className="acq-kpis">{[{label:'Unternehmen',value:rows.length,open:()=>onMetric('companies'),tone:'info'},...(contactsKnown?[{label:'Kontakte (Personen)',value:persons.people,open:()=>onPeople(false),tone:'info'},{label:'Einkauf belegt (Personen)',value:persons.buyers,open:()=>onPeople(true),tone:'positive'},{label:'Ohne aktuelle Kontakte',value:rows.filter(metrics.noContacts).length,open:()=>onMetric('noContacts'),tone:'warning'}]:[]),...(showEvents?[{label:'Persönliche Eingänge',value:r.personal.length,open:()=>setDetail({title:'Persönliche Eingänge',ids:r.personal.map(e=>e.id)}),tone:'positive'}]:[]),...(pipelineKnown?[{label:'CRM-Verkaufschancen',value:opportunities.length,open:onPipeline,tone:'technical'}]:[])].filter(k=>!compactDirectory||!['Unternehmen','Kontakte (Personen)'].includes(k.label)).map(k=><Button variant='ghost' type='button' data-office-action='' className="acq-kpi" data-kpi-tone={k.tone} key={k.label} onClick={k.open}><span>{k.label}</span><strong>{k.value}</strong></Button>)}</div>
      <div className="acq-report-grid"><Bars title="Recherche & Kontaktabdeckung" lines={research} note="Firmen · unabhängig von der Korrespondenz"/>{showEvents&&<Bars title="Rückmeldungen & Signale" lines={signal} note="Eindeutige Quellenereignisse · Kategorien können sich überschneiden."/>}<Bars title={industryTitle ?? 'Unternehmen nach Hauptbranche'} lines={branches}/>{pipelineKnown&&<Bars title="Konkrete Verkaufschancen nach Phase" lines={stageLines} note="Native CRM-Chancen, keine Recherchekandidaten."/>}</div>
    </>}
    {mode==='reports'&&<div className="acq-report-grid">
      {report==='Rückmeldungen'&&showEvents&&<Bars title="Persönliche Rückmeldungen" lines={signal} note="Originaleingang mit eindeutiger Von-Rolle. Interesse mit gleichzeitiger Absage separat."/>}
      {report==='Versandverlauf'&&showEvents&&<Bars title="Belegte Erstversand-Ereignisse nach Monat" lines={period} note="Monat des Quellenereignisses. Echte Versandwellen und Tracking-IDs sind nicht im bisherigen Importvertrag enthalten; keine geschätzten Wellen oder Antwortquoten."/>}
      {report==='Branchen'&&<><Bars title={industryTitle ?? 'Firmen nach Hauptbranche'} lines={branches}/><Bars title="Bestandsqualität" lines={research}/></>}
      {report==='Zustellung'&&showEvents&&<Bars title="Versand- und Rücklaufbelege" lines={delivery} note="Ereignisse, nicht eindeutige Zustellungen oder Empfänger. Fehlende Rückläufer beweisen keine Zustellung."/>}
      {report==='Aufgaben'&&showEvents&&<Bars title="Übernommene Aufgabenbezüge" lines={[eLine('Quellereignisse mit Aufgabenreferenz',r.tasks,'warning')]} note="Historische Aufgabenreferenzen sind keine offenen CRM-Aufgaben. Aktuelle Aufgaben im Aufgabenbereich."/>}
      {report==='Aufgaben'&&!selection?.projectId&&<section className="acq-panel"><h2>CRM-Aufgaben</h2><AcquisitionLink className="acq-link" to="/tasks">Aufgaben öffnen <ArrowUpRight size={14} className="inline"/></AcquisitionLink></section>}
      {report==='Anfragen & Angebote'&&pipelineKnown&&<Bars title="Tatsächliche CRM-Chancen und Phasen" lines={stageLines} note="Anfragen ohne native Chancenverknüpfung sind hier nicht als Verkaufschance gezählt."/>}
      {report==='Anfragen & Angebote'&&!pipelineKnown&&<p>Verkaufschancen nicht freigegeben.</p>}
    </div>}
    {dealStage!==null&&<section className="acq-panel"><header className="flex items-center justify-between"><h2>{stages[dealStage]??dealStage} · konkrete Chancen</h2><Button variant='ghost' type='button' data-office-action='' className="acq-control" onClick={()=>setDealStage(null)} aria-label="Details schließen"><X size={16}/></Button></header>{opportunities.filter(o=>o.stage===dealStage).map(o=><div key={o.id} className="py-2 border-b"><AcquisitionLink className="acq-link" to={'/opportunities/'+o.id}>{o.name}</AcquisitionLink><span className="ml-3 text-muted-foreground">{rows.find(c=>c.id===o.companyId)?.name}</span></div>)}</section>}
    {detail&&showEvents&&<section className="acq-panel"><header className="flex items-center justify-between"><h2>{detail.title} · konkrete Belege</h2><Button variant='ghost' type='button' data-office-action='' className="acq-control" onClick={()=>setDetail(null)} aria-label="Belege schließen"><X size={16}/></Button></header><Timeline key={detail.title} events={r.scope.filter(e=>detail.ids.includes(e.id))} initialCompact showSearch={false} projectScoped={Boolean(selection?.projectId)}/></section>}
    {showEvents&&r.unassigned.length>0&&<p className="acq-report-note">{r.unassigned.length} Quellenereignisse ohne eindeutige Firmenzuordnung – keine nachträgliche Zuordnung durch Namensvergleich.</p>}
  </>;
}
/** A personal planning aid, not a second CRM task store. No new collections. */
export function AcquisitionGoal({user,contactsKnown,mandate,projectId,rows,onClose}:{user:string;contactsKnown:boolean;mandate:string;projectId?:string;rows:CompanySummary[];onClose:()=>void}) {
  const key='ai-office-acquisition-goal:'+user+':'+(projectId ? 'project:'+projectId : mandate);
  const [saved,setSaved]=useState(false);
  const [goal,setGoal]=useState<{metric:'buyers'|'direct'|'parts';target:string;deadline:string}>(()=>{try{const v:unknown=JSON.parse(localStorage.getItem(key)??'null');if(v&&typeof v==='object'&&'metric' in v&&'target' in v&&'deadline' in v&&typeof v.target==='string'&&typeof v.deadline==='string'&&(v.metric==='buyers'||v.metric==='direct'||v.metric==='parts'))return {metric:v.metric,target:v.target,deadline:v.deadline};}catch{/* Unavailable or corrupt browser storage uses the default goal. */}return {metric:contactsKnown?'buyers':'parts',target:'',deadline:''};});
  const available = contactsKnown || goal.metric === 'parts';
  const current=available ? rows.filter(r=>r.industry!==ARCHIVED_INDUSTRY&&metrics[goal.metric](r)).length : '—';
  return <section className="acq-panel acq-goal"><header className="flex items-center justify-between"><h2 className="flex items-center gap-2"><ChartColumn size={17}/> Ziel &amp; Frist</h2><Button variant='ghost' type='button' data-office-action='' className="acq-control" onClick={onClose} aria-label="Schließen"><X size={16}/></Button></header><form className="acq-report-filter" onSubmit={e=>{e.preventDefault();if(!available)return;try{localStorage.setItem(key,JSON.stringify(goal));setSaved(true);}catch{setSaved(false);}}}><OfficeSelect label='Firmenziel' placeholder='' clearable={false} value={goal.metric}
        options={[
          {id:'buyers',name:'Belegte Einkaufsfunktion',disabled:!contactsKnown},
          {id:'direct',name:'Direkte Einkaufsadresse',disabled:!contactsKnown},
          {id:'parts',name:'Belegte Bauteilgruppen'}
        ]}
        onChange={metric=>{setGoal({...goal,metric:metric as typeof goal.metric});setSaved(false)}} /><label>Zielanzahl<ValidatedInput type="number" lower="1" value={goal.target} mandatory onChange={e=>{setGoal({...goal,target:e.target.value});setSaved(false)}}/></label><label>Frist<OfficeDate  value={goal.deadline} mandatory onChange={(nextDate) =>{setGoal({...goal,deadline:nextDate});setSaved(false)}}/></label><Button variant='ghost' data-office-action='' className="acq-control" type="submit" disabled={!available}>Speichern</Button><strong>{current}{goal.target?' / '+goal.target:''} Firmen</strong>{saved&&<span role="status">Gespeichert</span>}</form><p className="acq-report-note">Persönliches Planungsziel in diesem Browser, getrennt je Mandat. Der Iststand stammt aus dem nicht archivierten Bestand. Keine Versandfreigabe und keine automatisch erzeugten Aufgaben.</p></section>;
}
