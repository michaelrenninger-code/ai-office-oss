export const challenge = {
  role: 'Materialprüfung im Textilatelier. Nur Lesen. Nutze Extraktion und Abgleich.',
  task: 'Prüfe für Werk Ost die Restlänge jeder Stoffbahn am 20.05.2031 einschließlich. Nutze genau die Anfangslänge aus S0 abzüglich der gültigen Zuschnitte. Pro Zuschnitt-ID zählt nur die höchste bis zum Stichtag gültige Version, bei Storno entfällt der Zuschnitt ganz. Doppelte Belege nur einmal. Nur Werk Ost, keine späteren Daten. Vergleiche mit der Mindestreserve aus S0. Ausschließlich JSON in Bahnfolge A, B, C mit Schema {"bahnen":[{"id":"A","restCm":Zahl,"fehltCm":Zahl,"quellen":["S0"]}]}. Alle Werte in ganzen Zentimetern. fehltCm ist die nichtnegative Lücke zur Mindestreserve. Quellen je Bahn sind S0 und nur die tatsächlich abgezogenen Beleg-IDs in alphabetischer Reihenfolge. Keine Versionsnummern in den IDs.',
  source:
    'S0 Werk Ost 01.05.2031. Bahn A 8 m Reserve 2 m, B 540 cm Reserve 1,5 m, C 4 m Reserve 80 cm. Zuschnitte im Mai 2031, ohne andere Angabe Werk Ost. T1 v1 am 03. A 260 cm. T1 v2 am 09. A 2,35 m. T2 v1 am 10. A 3800 mm. T2 v1 am 10. A 3800 mm. T3 v1 am 11. B 4 m. T3 v2 am 19. B Storno. T4 v1 am 20. B 3,9 m. T4 v2 am 21. B 4,1 m. T5 v1 am 13. Werk West C 2 m. T6 v1 am 14. C 1250 mm.',
  expected: {
    bahnen: [
      { id: 'A', restCm: 185, fehltCm: 15, quellen: ['S0', 'T1', 'T2'] },
      { id: 'B', restCm: 150, fehltCm: 0, quellen: ['S0', 'T4'] },
      { id: 'C', restCm: 275, fehltCm: 0, quellen: ['S0', 'T6'] },
    ],
  },
};
