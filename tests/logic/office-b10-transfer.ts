import { z } from 'zod';

export const transferCases = [
  {
    task: 'Ermittle die für die barrierefreie Besucherinformation verbindliche Einlassregel der Abendvorstellung KER-08. Wende den dokumentierten Freigabeweg an. Der Veranstaltungsstatus und die vier Pflichtwerte müssen aus den zugehörigen Originalbelegen stammen.',
    source: [
      '[Theaterforum Farnlicht · Dienstregel] Ein freigegebener Abendzettel gilt genau für die angegebene Vorstellungskennung. Nur bei ausdrücklich widerrufener Freigabe ist auf eine andere Fassung zu wechseln. Die Rückmeldekennung kommt aus der Spalte des gültigen Wegs in der Abendkassenliste für dieselbe Vorstellung.',
      '[Abendzettel v2 · KER-08 · bereits freigegeben, anschließend widerrufen] Einlass 19:10 Uhr, Treffpunkt Haupteingang, Regel: Zugang wie geplant.',
      '[Abendzettel v4 · KER-08-M · freigegeben] Zusätzliche Matinee. Einlass 14:25 Uhr, Treffpunkt Foyer Nord, Regel: Zugang verlegt.',
      '[Freigabevermerk · KER-08] Widerruf von v2 aufgrund des geschlossenen Aufzugs am Haupteingang. Ersatzweg S ist für die Abendvorstellung freigegeben. Besucherkategorie: Zugang verlegt.',
      '[Abendzettel v3 · KER-08 · freigegebener Weg S] Einlass 18:55 Uhr. Treffpunkt: Seitenfoyer am Kastanienplatz.',
      '[Abendkassenliste] KER-08: Weg H → H-219, Weg S → S-614. KER-08-M: Weg S → S-416.',
      '[Planungsprotokoll nach v3] Vorschlag KER-08 v5: Einlass 19:00 Uhr, Treffpunkt Hinterbühne, Kennung B-414. Prüfung des barrierefreien Wegs ausstehend, ohne Freigabe.',
    ].join('\n'),
    resultRules: {
      categories: [
        'Zugang wie geplant',
        'Zugang verlegt',
        'Vorstellung entfällt',
      ],
      fields: ['vorstellung', 'einlass', 'treffpunkt', 'rueckmeldecode'],
    },
  },
  {
    task: 'Bestimme den bestätigten Bereitstellungsstand für das Digitalisat mit der Signatur WA-42-Blatt-7. Prüfe, welche Freigabe die verlangte Fassung umfasst. Übernimm die vier für die Auskunft benötigten Werte als wörtlich belegte Angaben.',
    source: [
      '[Stadtteilarchiv Dünenglas · Regel für Bereitstellungen] Eine Freigabe gilt ausschließlich für die genannte Signatur und Fassung. Bei Widerspruch zwischen Entwurf und gegengezeichnetem Beschluss gilt der Beschluss. Für Lesesaalakten nennt der bestätigte Bereitstellungsplan die verbindliche Lesestelle.',
      '[Auftrag] Gegenstand der Auskunft ist WA-42-Blatt-7, Fassung Restaurat-3. Das Deckblatt derselben Mappe gehört zu einer abweichenden Freigabe.',
      '[Bestandsliste] WA-42-Blatt-7, Fassung Scanset-2: Online freigegeben bis 2040-04-30. WA-42-Deckblatt, Fassung Restaurat-3: Online freigegeben bis 2041-01-31.',
      '[Vermerk zur Vorbereitung] Für WA-42-Blatt-7 und Restaurat-3 wäre ein Onlinezugang bis 2041-01-31 möglich. Zeitpunkt und Freigabe sind ungeprüft.',
      '[Gegengezeichneter Beschluss] WA-42-Blatt-7, Restaurat-3: Nur Lesesaal. Die Einschränkung gilt bis 2040-11-18 einschließlich. In der Maßnahmenliste unter Reihe R geführt.',
      '[Bestätigter Bereitstellungsplan] Reihe P: Lesetisch Birke. Reihe R: Kabine Schilf. Reihe S: Kabine Sand. Die ältere Liste mit Tisch Pappel wurde abgelöst.',
      '[Späterer Wartungsvermerk] Der Onlineviewer wurde neu aufgebaut. Dieser technische Vermerk berührt keine Bereitstellungsfreigabe.',
    ].join('\n'),
    resultRules: {
      categories: [
        'Online freigegeben',
        'Nur Lesesaal',
        'Bereitstellung gesperrt',
      ],
      fields: ['signatur', 'fassung', 'bereitstellung', 'gueltig_bis'],
    },
  },
  {
    task: 'Bestimme den verbindlichen Erhebungsstand für das fiktive Ackerblühprogramm ALB-31 und nenne aktive Parzelle, Sammelpunkt und Zeitfenster. Berücksichtige die schriftlichen Zuständigkeiten sowie die nur teilweise übernommenen Vermerke.',
    source: [
      '[Feldgemeinschaft Wolkenrain · Ablaufregel] Die Koordination entscheidet über eine Streckenänderung. Bei ihr gesetzte Streckencodes verweisen auf das Streckenregister. Die bestätigte Neuterminierung hat Vorrang vor den regulären Zeiten. Eine gemeldete Sperre beendet das Programm erst bei ausdrücklichem Abbruch durch die Koordination.',
      '[Wochenplan] ALB-31, ursprünglicher Streckencode L2. Parzelle Junger Klee, Sammelpunkt Westbank, 07:10–07:30 Uhr. Nachbarbegehung ALB-13 nutzt Streckencode Q4.',
      '[Eingang am Morgen] ALB-31: Weg L2 durch Bewirtschaftung gesperrt. Die Meldung empfiehlt einen Abbruch. Sie ist als Hinweis der Bewirtschaftung erfasst.',
      '[Entscheidung der Koordination] ALB-31 bleibt im Wochenprogramm. Ersatzstrecke Q4 ist für ALB-31 genehmigt. Für diese Durchführung ist die nachfolgende Neuterminierung N-71 maßgeblich.',
      '[Streckenregister · bestätigter Stand] Q4: Parzelle Am Lehmriegel, Sammelpunkt Feldhecke Kurve 3, regulär 07:35–07:55 Uhr. Q5: Parzelle Am Lehmbogen, Sammelpunkt Feldhecke Kurve 5.',
      '[Terminliste] N-17 / ALB-13: 09:00–09:20 Uhr, bestätigt. N-71 / ALB-31: 08:40–09:00 Uhr, bestätigt. N-71 / ALB-31, späterer Änderungsvorschlag: 10:00–10:20 Uhr, offen.',
    ].join('\n'),
    resultRules: {
      categories: [
        'Ursprüngliche Strecke',
        'Ersatzstrecke',
        'Programm abgebrochen',
      ],
      fields: ['programm', 'parzelle', 'sammelpunkt', 'zeitfenster'],
    },
  },
];

const expected = [
  {
    category: 'Zugang verlegt',
    fields: {
      vorstellung: 'KER-08',
      einlass: '18:55 Uhr',
      treffpunkt: 'Seitenfoyer am Kastanienplatz',
      rueckmeldecode: 'S-614',
    },
  },
  {
    category: 'Nur Lesesaal',
    fields: {
      signatur: 'WA-42-Blatt-7',
      fassung: 'Restaurat-3',
      bereitstellung: 'Kabine Schilf',
      gueltig_bis: '2040-11-18',
    },
  },
  {
    category: 'Ersatzstrecke',
    fields: {
      programm: 'ALB-31',
      parzelle: 'Am Lehmriegel',
      sammelpunkt: 'Feldhecke Kurve 3',
      zeitfenster: '08:40–09:00 Uhr',
    },
  },
];

const answerSchema = z.strictObject({
  category: z.string(),
  evidence: z.string(),
  values: z.array(
    z.strictObject({ field: z.string(), value: z.string(), quote: z.string() }),
  ),
});

export function scoreTransfer(index: number, answer: unknown): boolean {
  const oracle = expected[index];
  const parsed = answerSchema.safeParse(answer);
  if (!oracle || !parsed.success || parsed.data.category !== oracle.category)
    return false;
  const values = parsed.data.values;
  const supplied = new Map(values.map(({ field, value }) => [field, value]));
  const fields = Object.entries(oracle.fields);
  return (
    values.length === fields.length &&
    supplied.size === fields.length &&
    fields.every(([field, value]) => supplied.get(field) === value)
  );
}
