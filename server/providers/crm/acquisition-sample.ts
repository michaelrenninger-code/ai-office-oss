import {INDUSTRIAL_INDUSTRIES,ARCHIVED_INDUSTRY} from './industry-catalog.js';
import type {Bundle,FactInput,CompanyInput} from './acquisition-model.js';
import type {TimelineInput} from './acquisition-timeline.js';
export const SAMPLE_MANDATE='demometal-beispiel';
/** Fully invented, unmistakably marked data. Never copy a real company,
 * contact, address, source URL or internal DEMOMETAL decision into this fixture. */
export function sampleAcquisitionBundle():Bundle{
  const industries=[...INDUSTRIAL_INDUSTRIES.map(x=>x.de),'Verbindungstechnik','Verbindungstechnik',ARCHIVED_INDUSTRY];
  const qualities=['direct','derived','uncertain','general','missing','historical','bounced'] as const;
  const classifications:Record<string,string[]>={
    'DEMOMETAL-Entscheidung':['Offen','von DEMOMETAL freigegeben','Gesperrt','DEMOMETAL will Rücksprache'],
    'DEMOMETAL-Entscheidung ƒ':['Offen','von DEMOMETAL freigegeben','Gesperrt','DEMOMETAL will Rücksprache'],
    'Firmenstatus / Sperre':['Firmenfreigabe / Bedarf prüfen','DEMOMETAL-SPERRE – NICHT ANGEHEN','Nicht freigeben – Identität abweichend','DEMOMETAL-FREIGABE NÖTIG','Zurückstellen – negative Rückmeldung','Gesperrt','DEMOMETAL-FREIGABE NÖTIG · DEMOMETAL will Rücksprache','Automotive – nicht angehen','Zurückstellen – Eigenfertigung / Wettbewerb prüfen','Freigegeben – Sonderwelle, konkreten Bedarf prüfen','Gesperrt – Lkw-Hersteller','Ausschluss – Logistik (archiviert)','Freigegeben – nur Konzern-Kontaktklärung','Gesperrt – Pkw-Hersteller','von DEMOMETAL freigegeben · Kontaktprüfung offen','Zurückgestellt – nicht angehen','Gesperrt – Pkw- und Lkw-Hersteller'],
    'Recherche-Label':['WETTBEWERBER | REFERENZFIRMA','REFERENZFIRMA','WETTBEWERBER','PERSÖNLICHER BESTANDSKONTAKT','🔩 Nur Standard – keine aktive Akquise'],
    'Zusatzlabels':['TOP ZUSATZPOTENTIAL | KONTAKT FEHLT','TOP ZUSATZPOTENTIAL','KONTAKT FEHLT','Wettbewerbshinweis','P2 – Hohes Potenzial','HVT Potential','P1 – Sehr hohes Potenzial','EXAMPLEFORGE-KUNDE','REFERENZFIRMA','WETTBEWERBER','DEMOMETAL-Wettbewerber','HVT · Teststandort'],
    'Zusatzlabels ƒ':['TOP ZUSATZPOTENTIAL','KONTAKT FEHLT','Wettbewerbshinweis','P2 – Hohes Potenzial','P1 – Sehr hohes Potenzial','EXAMPLEFORGE-KUNDE','REFERENZFIRMA','WETTBEWERBER','HVT · Teststandort'],
    'DEMOMETAL-Potenzial (Firmenprofil)':['Hoch','Mittel','Offen','Nicht geeignet'],
    'Geltung / Beleg':['A · Einzelteil','B · Bauteilgruppe','C · Recherchekandidat','Konzernnachweis'],
    'Make-or-buy (Firmenprofil)':['Eigenfertigung','Handel','Fremdbeschaffung','Offen'],
    'Versandfreigabe (Vorgänge)':['Keine Freigabe','Prüfen','Teststatus · freigegeben'],
    'Vertriebsstatus (Vorgänge)':['Interesse','Absage','Rückmeldung offen','Anfrage','Termin'],
    'Priorität (Vorgänge)':['1 – HOCH','P2 – Hohes Potenzial','1 – Recherche / Freigabe offen','P1 – Sehr hohes Potenzial','3 – SELEKTIV'],
    'Anfragestand RFQ':['Offen','Anfrage erhalten','Angebot erstellt','Abgeschlossen'],
    'Hinweis / Ausschluss':['Prüfen','Gesperrt','Keine Sperre belegt'],
    'Absagegrund':['Kein Bedarf','Andere Quelle','Zeitpunkt offen'],
    'Aktive K-ID':['TEST-K','Offen'], 'Bauteilgruppen':['Bauteilgruppen ↗','Prüfstand ↗'],
    'Belegte Firmenvergleiche':['Fiktiver Firmenvergleich'], 'Fehlende Angaben · README':['Zeichnung','Einkauf','Zuständigkeit'],
    'Funktion':['Einkauf','Vertrieb','Entwicklung'], 'DEMOMETAL angefragt':['Ja','Unklar'],
    'Hinweis ↗':['Testhinweis'], 'Historischer Rücklauf':['Rückläufer','Historisch','Keiner'],
    'Kerngeschäft · Altangabe 2023':['Historisches Testprofil'],
    'Kontaktführung':['Bestand','Vertretung befristet','Ausgeschieden','Zu klären','Federführend'],
    'Offene Frage':['Warengruppe','Werk','Mengen'],
    'Produktarten · belegt':['Testprodukt A','Testprodukt B'],
    'Verbindungselemente · Hypothese 2023':['Fiktive Hypothese'],
    'Exampleforge-Kunde':['Unklar','Ja'],
    'Wettbewerber von (Referenzfirmen / IDs)':['Test-Referenzunternehmen'],
    'Wettbewerbsbeziehungen (Details)':['Fiktiver Vergleich'],
    'Wettbewerbsprüfung':['Offen','Geprüft'],
    'Zugang':['PRÜFEN','DIALOG','OHNE_AP','PERSÖNLICH','FÜHREND'],
  };
  const make=(key:string,extra:Partial<FactInput>={}):FactInput=>({key,kind:'sourceProfile',label:'Synthetische Testquelle',detail:'[]',source:'Fiktiver AI OFFICE-Beleg · keine externe Quelle',locator:'TEST '+key,scope:'company',grade:'none',state:'sourceRecorded',...extra});
  const profile=(values:Record<string,string>)=>JSON.stringify(Object.entries(values).map(([field,value],column)=>({field,value,column:column+1})));
  const companies:CompanyInput[]=industries.map((industry,i)=>{
    const externalId='TEST-F-'+i;
    const contacts=i===5||industry===ARCHIVED_INDUSTRY?[]:[0,1].map(j=>({externalId:'TEST-K-'+i+'-'+j,name:'Beispielkontakt '+(i+1)+'-'+(j+1),jobTitle:j?'Operativer Einkauf':'Strategischer Einkauf'}));
    const facts:FactInput[]=[
      make('profile',{kind:'classification',label:'Synthetische Firmenklassifizierungen',detail:profile(Object.fromEntries(Object.entries(classifications).map(([k,values])=>[k,values[i%values.length]])))}),
      make('industry',{kind:'industryDetail',label:'Branchenprofil',detail:'Fiktiver Testbetrieb · '+industry}),
      make('research',{kind:'research',label:i%3===0?'Recherche offen':'Recherche fortgeschritten',detail:'Belegqualität und Zuständigkeit prüfen.',state:'open'}),
    ];
    if(i%3!==2)facts.push(make('part',{kind:'part',label:'Fiktive Bauteilgruppe '+i,grade:i%3===0?'A':'B',state:'verified',detail:'Synthetischer Produktbeleg.'}));
    facts.push(make('candidate',{kind:'part',label:'Offener Testkandidat '+i,grade:'C',scope:'unknown',state:'open'}));
    if(industry==='Verbindungstechnik'){
      const variant=i===2?0:i===industries.length-3?1:2;
      facts.push(make('programme',{kind:'program',label:'Fiktives Zeichnungsteileprogramm',grade:variant===2?'none':'B',scope:variant===0?'company':variant===1?'group':'unknown',state:variant===2?'open':'verified',detail:'Ausschließlich synthetischer Test des Programmnachweises.'}));
      facts.push(make('application',{kind:'application',label:'Fiktiver Maschinenbau-Einsatz',grade:'B',state:'verified'}));
      facts.push(make('sector',{kind:'customerIndustry',label:'Maschinen- & Anlagenbau',grade:'B',state:'verified'}));
      facts.push(make('sector2',{kind:'customerIndustry',label:'Hydraulik',grade:'B',state:variant===2?'open':'verified'}));
      if(variant===0)facts.splice(facts.findIndex(f=>f.key==='part'),facts.some(f=>f.key==='part')?1:0);
    }
    for(const [j,p] of contacts.entries()){
      const quality=qualities[(i*2+j)%qualities.length],role=quality==='historical'?'historical':i%4===0?'open':'verified';
      facts.push(make('role-'+j,{kind:'purchasing',label:p.jobTitle??'Einkauf',grade:'B',state:role,contactExternalId:p.externalId,detail:'Fiktive Warengruppen-/Werkszuständigkeit.'}));
      facts.push(make('email-'+j,{kind:'email',label:'Synthetische E-Mail-Qualität',state:quality,grade:'B',contactExternalId:p.externalId,address:quality==='missing'?'':quality==='general'?'info@example.invalid':'kontakt'+i+'-'+j+'@example.invalid',pattern:quality==='derived'?'Belegtes Testmuster: kollege@example.invalid':''}));
      facts.push(make('labels-'+j,{kind:'classification',label:'Synthetische Kontaktklassifizierungen',contactExternalId:p.externalId,detail:profile({'AP-Status':role==='historical'?'Historisch':role==='verified'?'Aktiv':'Offen','E-Mail-Status':quality,'Ebene':j?'MA Einkauf':'Leitung Einkauf','Warengruppe / Zuständigkeit':j?'Normteile':'Zeichnungsteile','Mandat':role==='historical'?'BEENDET':'OFFEN','Kontaktkanal':['E-Mail','Telefon','Persönlich','LinkedIn','Offen'][(i+j)%5],'Kontaktführung':classifications.Kontaktführung[(i*2+j)%5],'DEMOMETAL-Entscheidung ƒ':classifications['DEMOMETAL-Entscheidung ƒ'][(i*2+j)%4],'Zusatzlabels':classifications.Zusatzlabels[(i*2+j)%classifications.Zusatzlabels.length],'Zusatzlabels ƒ':classifications['Zusatzlabels ƒ'][(i*2+j)%classifications['Zusatzlabels ƒ'].length]})}));
    }
    return {externalId,name:'AI OFFICE Beispiel · '+industry+' · '+(i+1),industry,description:'Ausschließlich synthetischer Testdatensatz; kein reales Unternehmen.',contacts,facts};
  });
  const kinds=['AUS','EIN','CRM','AUTO','INTERN','TECHNIK','SYSTEM','DRITTE','EIN','EIN','EIN','EIN','AUTO','CRM','EIN','EIN','EIN','AUS'];
  const labels=[['|SENT|'],['|REPLY|INTEREST|'],['CRM','Prüfen'],['|AWAY|'],['Intern'],['Technischer Beleg'],['|BOUNCE|'],['CC'],['|REPLY|DECLINE|'],['|REPLY|QUESTION|INTEREST|'],['|REPLY|MEETING|INTEREST|'],['|REPLY|FOLLOWUP|INTEREST|HVT|'],['|AWAY|CONTACT|'],['|CONTACT|'],['|REPLY|'],['|REPLY|DECLINE|INTEREST|'],['|REPLY|FOLLOWUP|INTEREST|'],['|SENT|MEETING|']];
  const events:TimelineInput[]=companies.flatMap((c,i)=>[0,1,2].map(j=>{
    const n=i*3+j,id='TEST-E-'+n,unresolved=n===4;
    return {externalId:id,companyExternalId:unresolved?'':c.externalId,companyName:unresolved?'Zuordnung offen':c.name,at:'2026-12-'+String(1+n%24).padStart(2,'0')+'T'+String(8+n%10).padStart(2,'0')+':00',dateLabel:'Testdatum',kind:kinds[n%kinds.length],title:'Synthetisches Ereignis '+(n+1),summary:'Fiktives Beispiel für '+kinds[n%kinds.length]+' · keine echte Korrespondenz.',proof:'Testbeleg',assignment:unresolved?'F_OFFEN':'VERKNÜPFT',gmailId:'',threadId:'',labels:labels[n%labels.length],source:'',detail:'Fiktiver Beleginhalt zum Testen der Darstellung.',taskReference:n%5===0?'TEST-Aufgabenbezug':'',hints:n%7===0?[{id:'H-'+id,kind:'Wichtiger Hinweis',detail:'Beispielhafte offene Frage',scope:'Test',task:''}]:[],people:c.contacts.slice(0,j===2?2:1).map((p,k)=>({externalId:id+'-P-'+k,contactExternalId:p.externalId,companyExternalId:c.externalId,role:k?'CC':kinds[n%kinds.length]==='AUS'?'AN':'VON',name:p.name,detail:p.jobTitle??'',proof:'Testbeleg',source:''}))};
  }));
  return {version:1,mandate:SAMPLE_MANDATE,label:'DEMOMETAL · synthetische Beispieldaten',programIndustries:['Verbindungstechnik'],companies,events};
}
