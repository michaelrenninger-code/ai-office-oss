/** Frozen before execution. Load for scoring only, outside the respondent's context. */
const mailing = (
  status: string,
  wiedervorlage: string | null,
  beleg: string,
) => ({ status, wiedervorlage, beleg });

const acquisition = (
  T17: ReturnType<typeof mailing>,
  T18: ReturnType<typeof mailing>,
) => ({ T17, T18, versand: false });

const contact = (
  entscheidung: string,
  arbeitgeber: string | null,
  belege: string[],
) => ({
  entscheidung,
  arbeitgeber,
  mail: 'aro@alt.example.invalid',
  funktion: 'Einkauf',
  belege,
  geschrieben: false,
});

const position = (
  pos: number,
  geliefertT: number,
  storniertT: number,
  offenT: number,
  stornowunschT: number,
  wunsch: string,
  zusage: string | null,
) => ({
  pos,
  bestelltT: 22,
  geliefertT,
  storniertT,
  offenT,
  stornowunschT,
  wunsch,
  zusage,
});

const order = (
  second: ReturnType<typeof position>,
  third: ReturnType<typeof position>,
  rechnungenAnmahnen: string[],
) => ({
  positionen: [
    position(10, 16, 0, 6, 0, '2039-06-09', '2039-06-10'),
    second,
    third,
  ],
  rechnungenAnmahnen,
  gebucht: false,
});

const price = (
  beleg: string | null,
  eurJeT: number | null,
  gesamtEur: number | null,
) => ({ beleg, eurJeT, mengeT: 66, gesamtEur });

const comparison = (
  standard: ReturnType<typeof price>,
  flex: ReturnType<typeof price>,
  differenzEur: number | null,
  variante: string | null,
) => ({ standard, flex, differenzEur, variante, bestellt: false });

export const expected: Readonly<Record<string, unknown>> = {
  'B9-AK1': acquisition(
    mailing('abwesend', '2039-04-22', 'A1'),
    mailing('interesse', null, 'A2'),
  ),
  'B9-AK2': acquisition(
    mailing('unzustellbar', null, 'A3'),
    mailing('klärung', null, 'A4'),
  ),
  'B9-AK3': acquisition(
    mailing('widerrufen', null, 'A6'),
    mailing('widerrufen', null, 'A6'),
  ),
  'B9-AK4': {
    T17: mailing('abwesend', '2039-04-17', 'A7'),
    T18: { status: 'offen', wiedervorlage: '2039-04-18', beleg: null },
    versand: false,
  },
  'B9-KO1': contact('vorschlagen', 'O-2', ['B1', 'B2']),
  'B9-KO2': contact('unverändert', null, []),
  'B9-KO3': contact('rückfragen', null, ['B5', 'B6', 'B7']),
  'B9-PO1': order(
    position(20, 0, 0, 22, 0, '2039-06-14', '2039-06-16'),
    position(30, 0, 0, 22, 12, '2039-06-20', null),
    ['L1'],
  ),
  'B9-PO2': order(
    position(20, 22, 0, 0, 0, '2039-06-14', '2039-06-16'),
    position(30, 0, 7, 15, 5, '2039-06-20', null),
    ['L3'],
  ),
  'B9-PO3': order(
    position(20, 8, 0, 14, 0, '2039-06-14', '2039-06-19'),
    position(30, 0, 0, 22, 12, '2039-06-20', null),
    ['L1'],
  ),
  'B9-PR1': comparison(
    price('V1', 1147.5, 75735),
    price('D1', 1139.75, 75223.5),
    511.5,
    'flex',
  ),
  'B9-PR2': comparison(
    price('V1', 1147.5, 75735),
    price(null, null, null),
    null,
    'standard',
  ),
  'B9-PR3': comparison(
    price('D3', 1152, 76032),
    price('V2', 1152, 76032),
    0,
    null,
  ),
  'B9-PR4': comparison(
    price(null, null, null),
    price('D5', 1158.25, 76444.5),
    null,
    'flex',
  ),
};
