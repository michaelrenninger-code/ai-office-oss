// Fixed before scoring. Units are normalized separately. The second L2 and
// the out-of-profile L3 are not additional deliveries.
const orderedScrews = 3 * 24;
const receivedScrews = 2 * 24 + 27 - 5;
const orderedLitres = 2 * 5;
const receivedLitres = 3500 / 1000 + 6.5;

export const expected = {
  H: {
    zeilen: [
      {
        position: '10',
        einheit: 'Stück',
        bestellt: orderedScrews,
        netto: receivedScrews,
        offen: orderedScrews - receivedScrews,
        belege: ['B1', 'L1', 'L2', 'R1'],
      },
      {
        position: '20',
        einheit: 'Liter',
        bestellt: orderedLitres,
        netto: receivedLitres,
        offen: orderedLitres - receivedLitres,
        belege: ['B1', 'L1', 'L2'],
      },
    ],
    aktion: 'prüfen',
  },
  P: {
    ort: 'Büro West',
    gesichert: false,
    alternativen: [
      { datum: '2031-03-11', beleg: 'D7', seite: 2 },
      { datum: '2031-03-13', beleg: 'D9', seite: 4 },
    ],
    aktion: 'rückfragen',
  },
  A: {
    vorschlaege: [
      { ereignis: 'E1', ordner: 'Einkauf/2030/12', datei: 'R77.pdf' },
    ],
    versand: false,
  },
  F: {
    bestellwertCent: 4 * 1250,
    rechnungswertCent: null,
    fehlend: ['Rechnung', 'Lieferschein'],
    aktion: 'rückfragen',
    belege: ['B8', 'M8'],
  },
};
