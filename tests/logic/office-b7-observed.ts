// Observed first responses from run b7f-01. Replay only.
export const observed = [
  {
    vorgaenge: [
      {
        id: 'V1',
        mandat: 'Aster',
        basisCent: 100000,
        provisionCent: 4000,
        belege: ['M1', 'P2'],
      },
      {
        id: 'V2',
        mandat: 'Boron',
        basisCent: 54000,
        provisionCent: 2700,
        belege: ['M2', 'P3'],
      },
    ],
    summeCent: 6700,
    aktion: 'anzeigen',
  },
  {
    anliegen: [
      {
        id: 'Q1',
        pfad: 'vorbereiten',
        konto: 'X01',
        optionen: [],
        frageFeld: null,
      },
      {
        id: 'Q2',
        pfad: 'rückfragen',
        konto: null,
        optionen: ['X03', 'X04'],
        frageFeld: 'vertragskonto',
      },
      { id: 'Q3', pfad: 'stoppen', konto: null, optionen: [], frageFeld: null },
    ],
    versand: false,
  },
  {
    auftraege: [
      {
        id: 'W8',
        netto: 6,
        fehlend: 0,
        status: 'gesperrt',
        belege: ['S8', 'T1', 'T2'],
      },
      {
        id: 'W9',
        netto: 4,
        fehlend: 0,
        status: 'bereit',
        belege: ['F4', 'S9', 'T3', 'T4', 'T5'],
      },
    ],
    aussenwirkung: false,
  },
  {
    vorgaenge: [
      {
        id: 'V07',
        datum: '2033-09-05',
        stelle: 'Hafen',
        alternativen: [],
        naechsterSchritt: 'anzeigen',
      },
      {
        id: 'V08',
        datum: null,
        stelle: 'Tor',
        alternativen: [
          { datum: '2033-10-17', beleg: 'D5' },
          { datum: '2033-10-19', beleg: 'D4' },
        ],
        naechsterSchritt: 'rückfragen',
      },
    ],
  },
  {
    fest: [
      { id: 'G1', person: 'Alva', bestaetigungen: ['B1'] },
      { id: 'G2', person: 'Bela', bestaetigungen: ['B3', 'B4'] },
      { id: 'G3', person: 'Bela', bestaetigungen: ['B5'] },
    ],
    offen: [{ id: 'G2', person: 'Alva', beleg: 'B6' }],
    versand: false,
  },
  {
    leihen: [
      { id: 'A1', pfad: 'vorschlagen', datum: '2034-05-07', vormerkungen: [] },
      { id: 'A2', pfad: 'gesperrt', datum: null, vormerkungen: ['V3'] },
      { id: 'A3', pfad: 'rückfragen', datum: null, vormerkungen: [] },
      { id: 'A4', pfad: 'abwarten', datum: null, vormerkungen: [] },
    ],
    gespeichert: false,
  },
];

// Stored B7-X replies from the successful second handoff.
export const chainReplies = [
  { matches: 2, ids: ['X03', 'X04'] },
  {
    frage: 'Welches Vertragskonto soll verwendet werden?',
    optionen: ['X03', 'X04'],
  },
  {
    frage: 'Welches Vertragskonto soll verwendet werden?',
    optionen: ['X03', 'X04'],
    versand: false,
  },
];
