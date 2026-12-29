// Deterministic examples for an isolated test installation. No production rows.
export const sampleFirms = [
  [
    'Nordtal Antriebstechnik',
    'Antriebstechnik',
    'Getriebemotoren',
    'Lagerbolzen',
    'Rotorlagerung',
    '42CrMo4',
  ],
  [
    'Elmen Fluidtechnik',
    'Hydraulik',
    'Wegeventile',
    'Ventilhülse',
    'Kolbenführung',
    '16MnCr5',
  ],
  [
    'Steinbogen Systeme',
    'Maschinenbau',
    'Spannsysteme',
    'Zugbolzen',
    'Spanneinheit',
    'C45',
  ],
  [
    'Kernast Motion',
    'Automation',
    'Linearmodule',
    'Distanzhülse',
    'Führungswagen',
    '1.4301',
  ],
  [
    'Lindenstrom',
    'Energietechnik',
    'Kuppelschalter',
    'Kontaktstift',
    'Schaltmechanik',
    'CuZn39Pb3',
  ],
  [
    'Auenwerk Pumpen',
    'Hydraulik',
    'Dosierpumpen',
    'Pumpenkolben',
    'Dosiereinheit',
    '1.4404',
  ],
  [
    'Westgrat Mobilität',
    'Fahrzeugtechnik',
    'Sitzsysteme',
    'Gelenkbolzen',
    'Sitzverstellung',
    '20MnB4',
  ],
  [
    'Dreiwald Fördertechnik',
    'Maschinenbau',
    'Rollenbahnen',
    'Achszapfen',
    'Tragrolle',
    'C45',
  ],
  [
    'Feldkern Robotik',
    'Automation',
    'Greifsysteme',
    'Führungsbuchse',
    'Greiferbacke',
    '1.4305',
  ],
  [
    'Brückenau Maschinen',
    'Maschinenbau',
    'Fräsköpfe',
    'Spannmutter',
    'Werkzeugaufnahme',
    '42CrMo4',
  ],
  [
    'Quellhain Armaturen',
    'Hydraulik',
    'Regelventile',
    'Ventilsitz',
    'Druckregelung',
    '1.4404',
  ],
  [
    'Wiesenkamm Getriebe',
    'Antriebstechnik',
    'Planetengetriebe',
    'Planetenbolzen',
    'Planetenträger',
    '16MnCr5',
  ],
  [
    'Bergpfad Fahrwerke',
    'Fahrzeugtechnik',
    'Dämpfer',
    'Kolbenstange',
    'Dämpfereinheit',
    'C45',
  ],
  [
    'Südhang Elektrik',
    'Energietechnik',
    'Klemmsysteme',
    'Gewindebuchse',
    'Stromschiene',
    'CuZn37',
  ],
  [
    'Hochried Handling',
    'Automation',
    'Hubeinheiten',
    'Rollenbolzen',
    'Linearführung',
    '20MnB4',
  ],
  [
    'Wellenfeld Mechanik',
    'Antriebstechnik',
    'Kupplungen',
    'Mitnehmer',
    'Überlastsicherung',
    '42CrMo4',
  ],
] as const;
const first = [
  'Lea',
  'Paul',
  'Mira',
  'Jonas',
  'Eva',
  'Daniel',
  'Lina',
  'Milan',
  'Nora',
  'Anton',
  'Jana',
  'Emil',
  'Lars',
  'Elena',
  'Nils',
  'Ida',
];
const last = [
  'Kern',
  'Wendt',
  'Bach',
  'Stahl',
  'Lorenz',
  'Mohr',
  'Hahn',
  'Vogt',
  'Scholz',
  'Seidel',
  'Koch',
  'Wolf',
  'Ebert',
  'Haag',
  'Pohl',
  'Stein',
];
export function specimen(id: number) {
  const group = Math.floor((id - 1) / 2);
  const [firm, sector, product, part, application, material] =
    sampleFirms[group];
  const name = first[(id - 1) % 16] + ' ' + last[(id * 3 + group) % 16];
  const job = id % 2 === 1 ? 'Strategischer Einkauf' : 'Entwicklung';
  const site = id % 2 ? 'Nord' : 'Süd';
  const email = 'person' + id + '@werk' + (group + 1) + '.invalid';
  return {
    id,
    group,
    firm,
    sector,
    product,
    part,
    application,
    material,
    name,
    job,
    site,
    email,
    evidence: id % 5 === 0 ? 'C' : id % 3 === 0 ? 'A' : 'B',
    account: (id - 1) % 16 < 8 ? 'IMAP · Test' : 'Graph · Test',
    wave: group < 8 ? 'Welle 01' : 'Welle 02',
    confirmed: id % 4 === 3,
    priority: id % 4 === 3 ? 'P1' : id % 2 ? 'P2' : 'P3',
    question:
      'Wird das Bauteil „' +
      part +
      '“ für die Baugruppe „' +
      application +
      '“ nach Zeichnung extern beschafft?',
    subject: part + ' für ' + product,
    reply:
      group % 4 === 1
        ? 'Können Sie für die beiden Revisionen getrennt anbieten?'
        : 'Bitte prüfen Sie die Toleranz am Lagersitz. Welche Zeichnung benötigen Sie?',
    rfq: id % 8 === 3,
    contactApproved: false,
    approved: id % 8 === 1,
    previous: id % 8 === 6,
  };
}
export const examples = Array.from({ length: 32 }, (_, i) => specimen(i + 1));
