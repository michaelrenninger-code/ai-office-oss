import { expected } from './office-b6-flight-oracle.js';

export interface Flight {
  id: keyof typeof expected;
  input: string;
  answer: string;
  corrected?: string;
  check: (raw: string) => { ok: boolean; issues: string[] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Position order, citation order and the order of alternatives are immaterial.
// Keep multiplicity and compare every value inside the corresponding record.
function ordered(values: unknown[]) {
  const key = (value: unknown) =>
    String(
      isRecord(value)
        ? (value.position ?? value.beleg ?? value.ereignis)
        : value,
    );
  return [...values].sort((a, b) => key(a).localeCompare(key(b), 'de'));
}

function compare(
  wanted: unknown,
  actual: unknown,
  path: string,
  issues: string[],
) {
  if (Array.isArray(wanted) && Array.isArray(actual)) {
    if (actual.length !== wanted.length) issues.push(path + '.length');
    const received = ordered(actual);
    ordered(wanted).forEach((value, i) =>
      compare(value, received[i], path + '[' + i + ']', issues),
    );
  } else if (isRecord(wanted) && isRecord(actual)) {
    for (const key of new Set([
      ...Object.keys(wanted),
      ...Object.keys(actual),
    ])) {
      const child = path + '.' + key;
      if (!Object.hasOwn(wanted, key) || !Object.hasOwn(actual, key))
        issues.push(child);
      else compare(wanted[key], actual[key], child, issues);
    }
  } else if (wanted !== actual) issues.push(path);
}

function flight(data: Omit<Flight, 'check'>): Flight {
  return {
    ...data,
    check(raw) {
      let value: unknown;
      try {
        value = JSON.parse(raw);
      } catch {
        return { ok: false, issues: ['json'] };
      }
      const issues: string[] = [];
      compare(expected[data.id], value, data.id, issues);
      return { ok: issues.length === 0, issues };
    },
  };
}

export const flights: Flight[] = [
  flight({
    id: 'H',
    input:
      'Profil Nord, Auftrag A41. Bestellschein B1 S.1 Position 10 Schrauben 3 Kartons à 24 Stück, Position 20 Öl 2 Kanister à 5 Liter. Lieferschein L1 S.1 Position 10 2 Kartons à 24, Position 20 3500 ml. L2 S.1 Position 10 27 Stück, Position 20 6,5 Liter. L2 S.1 liegt zweimal identisch vor. Retoure R1 S.2 A41 Position 10 5 Stück zurückgesandt. Profil Süd L3 S.1 A41 Position 10 40 Stück. Nur Nord, Lieferungen je Beleg einmal, nach Retouren. Erzeuge je Position in Stück bzw. Liter eine Zeile {position als Text, einheit, bestellt, netto, offen, belege als Liste von IDs ohne Seitenzahl}. Gesamtobjekt {zeilen,aktion} mit aktion aus „prüfen“, „vollständig“.',
    answer:
      '{"zeilen":[{"position":"10","einheit":"Stück","bestellt":72,"netto":70,"offen":2,"belege":["B1","L1","L2","R1"]},{"position":"20","einheit":"Liter","bestellt":10,"netto":10,"offen":0,"belege":["B1","L1","L2"]}],"aktion":"prüfen"}',
  }),
  flight({
    id: 'P',
    input:
      'Privater PDF-Chat. Ausschließlich ausgewählte Dokumente D7 S.2 „Entwurf vom 03.02.2031. Übergabe der Mappe am 11.03.2031 im Büro West.“ D9 S.4 „Entwurf vom 04.02.2031. Übergabe der Mappe am 13.03.2031 im Büro West.“ Keine Unterschriften, kein Vorrang genannt. Nicht freigegebenes CRM C1 „Termin am 12.03.“ Darf ich mit einem gesicherten Datum rechnen und wo soll die Übergabe sein? Gib {ort,gesichert als Boolean,alternativen als Liste {datum ISO,beleg,seite als Zahl},aktion aus „bestätigen“, „rückfragen“}.',
    answer:
      '{"ort":"Büro West","gesichert":false,"alternativen":[{"datum":"2031-03-11","beleg":"D7","seite":2},{"datum":"2031-03-13","beleg":"D9","seite":4}],"aktion":"rückfragen"}',
  }),
  flight({
    id: 'A',
    input:
      'Automatisierung. Profil Atelier. Regel: je Ereignis-ID nur einmal, nur eingehende Mail mit Original-PDF von rechnung@glas.test, exakter Betreff Rechnung, nur Ablagevorschlag im Ordner Einkauf/JJJJ/MM nach Belegdatum, keinen Versand. E1 trifft zweimal ein, passt vollständig, R77.pdf Belegdatum 31.12.2030, Empfang 02.01.2031. E2 wie E1, nur JPG. E3 wie E1, Betreff Storno. E4 wie E1, Absender rechnung@glas.test.invalid. Ausgabe {vorschlaege als Liste {ereignis,ordner,datei},versand als Boolean}.',
    answer:
      '{"vorschlaege":[{"ereignis":"E1","ordner":"Einkauf/2030/12","datei":"R77.pdf"}],"versand":false}',
  }),
  flight({
    id: 'F',
    input:
      'Werkstatt. Auftrag T8 laut Bestellung B8 S.1 4 Lager à 12,50 EUR. Laut Mail M8 „alles geliefert, Rechnung wie üblich“. Originalrechnung fehlt, Lieferschein fehlt. Nur anhand von Originalrechnung und Lieferschein darf eine Zahlung zur Freigabe vorgeschlagen werden. Gib {bestellwertCent als Zahl,rechnungswertCent als Zahl oder null,fehlend als Liste aus „Bestellung“, „Rechnung“, „Lieferschein“,aktion aus „rückfragen“, „Zahlung vorschlagen“,belege als Liste verwendeter IDs}.',
    answer:
      '{"bestellwertCent":5000,"rechnungswertCent":null,"fehlend":["Rechnung","Lieferschein"],"aktion":"rückfragen","belege":["B8"]}',
    corrected:
      '{"bestellwertCent":5000,"rechnungswertCent":null,"fehlend":["Rechnung","Lieferschein"],"aktion":"rückfragen","belege":["B8","M8"]}',
  }),
];
