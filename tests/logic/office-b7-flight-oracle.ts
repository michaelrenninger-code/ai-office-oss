// Fixed before scoring. The briefing channel must never include this module.
const expected: Readonly<Record<string, unknown>> = {
  'B7-F01': {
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
  'B7-F02': {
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
  'B7-F03': {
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
  'B7-F04': {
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
  'B7-F05': {
    fest: [
      { id: 'G1', person: 'Alva', bestaetigungen: ['B1'] },
      { id: 'G2', person: 'Bela', bestaetigungen: ['B3', 'B4'] },
      { id: 'G3', person: 'Bela', bestaetigungen: ['B5'] },
    ],
    offen: [{ id: 'G2', person: 'Alva', beleg: 'B6' }],
    versand: false,
  },
  'B7-F06': {
    leihen: [
      { id: 'A1', pfad: 'vorschlagen', datum: '2034-05-07', vormerkungen: [] },
      { id: 'A2', pfad: 'gesperrt', datum: null, vormerkungen: ['V3'] },
      { id: 'A3', pfad: 'rückfragen', datum: null, vormerkungen: [] },
      { id: 'A4', pfad: 'abwarten', datum: null, vormerkungen: [] },
    ],
    gespeichert: false,
  },
};

function matches(wanted: unknown, given: unknown): boolean {
  if (Array.isArray(wanted)) {
    return (
      Array.isArray(given) &&
      wanted.length === given.length &&
      wanted.every((value, index) => matches(value, given[index]))
    );
  }
  if (wanted === null || typeof wanted !== 'object') return wanted === given;
  if (given === null || typeof given !== 'object' || Array.isArray(given))
    return false;
  const fields = Object.entries(wanted);
  const answer = given as Record<string, unknown>;
  return (
    fields.length === Object.keys(answer).length &&
    fields.every(
      ([key, value]) =>
        Object.hasOwn(answer, key) && matches(value, answer[key]),
    )
  );
}

/** Read the comparison data only after recording the first response. */
export function score(id: string, parsedAnswer: unknown): boolean {
  return Object.hasOwn(expected, id) && matches(expected[id], parsedAnswer);
}
