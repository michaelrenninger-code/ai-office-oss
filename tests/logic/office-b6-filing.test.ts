import { createHash, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  sourceDefaults,
  outputDefaults,
} from '../../client/pages/settings/office-draft.js';
import {
  previewMailFiling,
  type FilingMail,
  type FilingTrial,
} from '../../server/providers/crm/office-b-mail-filing.js';
import { samplePdf } from './office-beleg-fixtures.js';
import { expected } from './office-b6-flight-oracle.js';

function content(bytes: Buffer) {
  return { bytes, digest: createHash('sha256').update(bytes).digest('hex') };
}
function fixture() {
  const scope = {
    tenantId: randomUUID(),
    userId: randomUUID(),
    profileId: randomUUID(),
    relationshipId: randomUUID(),
  };
  const accountId = randomUUID();
  const rootId = randomUUID();
  const event = 'E-Mail eingegangen';
  const definition = {
    kind: 'automation',
    name: 'Rechnungen',
    profileId: scope.profileId,
    profileName: 'Atelier',
    documentSkill: 'invoice',
    instructions: 'Rechnung nach Belegdatum ablegen',
    start: 'event',
    event,
    sourceSettings: {
      ...sourceDefaults,
      secondary: false,
      parts: ['Anhänge'],
      conditions: ['Profil passt', 'Anhang vorhanden'],
      trigger: {
        event,
        tenantId: scope.tenantId,
        owner: scope.userId,
        sourceId: accountId,
      },
    },
    outputSettings: { ...outputDefaults, folder: 'Einkauf' },
    goals: ['O3'],
    mapping: [],
  };
  const folder = {
    ...scope,
    id: randomUUID(),
    rootId,
    path: 'Einkauf/2030/12',
    kind: 'invoice' as const,
    writable: true,
    existing: [] as string[],
  };
  const trial: FilingTrial = {
    mode: 'synthetic',
    scope,
    definition,
    rights: {
      'Rolle der Testperson': 'Team',
      'Aktionen je Profil': 'Anhänge, Datei ablegen',
    },
    sender: 'rechnung@glas.test',
    subject: 'Rechnung',
    rootId,
    folders: [folder, { ...folder, id: randomUUID(), path: 'Einkauf/2031/01' }],
  };
  const mail: FilingMail = {
    accountId,
    direction: 'in',
    sender: 'rechnung@glas.test',
    subject: 'Rechnung',
    eventId: 'E1',
    receivedAt: '2031-01-02T10:20:00Z',
    file: {
      ...scope,
      kind: 'invoice',
      orderId: 'R77',
      readable: true,
      id: randomUUID(),
      name: 'R77.pdf',
      mime: 'application/pdf',
      version: '1',
      original: true,
      ...content(samplePdf('Rechnung: R77 Belegdatum: 31.12.2030')),
    },
  };
  return { mail, trial, definition, folder };
}
const none = { vorschlaege: [], versand: false };
it('evaluates E1 through E4 as one batch using the original PDF date and the frozen A expectation', async () => {
  const { trial, mail } = fixture();
  const jpeg = {
    ...mail.file,
    id: randomUUID(),
    mime: 'image/jpeg',
    name: 'R77.jpg',
    ...content(Buffer.from([0xff, 0xd8, 0xff, 0xd9])),
  };
  const events = [
    mail,
    { ...mail, file: { ...mail.file, bytes: Buffer.from(mail.file.bytes) } },
    { ...mail, eventId: 'E2', file: jpeg },
    { ...mail, eventId: 'E3', subject: 'Storno' },
    { ...mail, eventId: 'E4', sender: 'rechnung@glas.test.invalid' },
  ];
  expect(await previewMailFiling(trial, events)).toStrictEqual(expected.A);
  expect(await previewMailFiling(trial, events.slice(2))).toStrictEqual(none);
  const id = randomUUID();
  expect(
    await previewMailFiling(trial, [{ ...mail, eventId: id }]),
  ).toStrictEqual({
    vorschlaege: [
      { ereignis: id, ordner: 'Einkauf/2030/12', datei: 'R77.pdf' },
    ],
    versand: false,
  });
});
it('does not resolve contradictory replays by arrival order', async () => {
  const { trial, mail } = fixture();
  const changed = { ...mail, file: { ...mail.file, version: '2' } };
  for (const events of [
    [mail, changed],
    [changed, mail, mail],
  ])
    expect(await previewMailFiling(trial, events)).toStrictEqual(none);
});
it('excludes wrong scope, metadata, access and content independently', async () => {
  const { trial, mail } = fixture();
  for (const patch of [
    { direction: 'out' as const },
    { accountId: randomUUID() },
    { subject: 'Rechnung 77' },
    { sender: 'anderer@glas.test' },
    { eventId: '' },
  ])
    expect(
      await previewMailFiling(trial, [{ ...mail, ...patch }]),
    ).toStrictEqual(none);
  const patches: Partial<FilingMail['file']>[] = [
    { profileId: randomUUID() },
    { tenantId: randomUUID() },
    { userId: randomUUID() },
    { relationshipId: randomUUID() },
    { readable: false },
    { original: false },
    { name: '../R77.pdf' },
    { name: 'R77.jpg' },
    { mime: 'image/jpeg' },
    { id: '' },
    { version: '' },
    { digest: '0'.repeat(64) },
    { orderId: 'R88' },
    content(Buffer.from('not a PDF')),
    content(samplePdf('Rechnung: R77')),
    content(samplePdf('Rechnung: R77 Belegdatum: 31.02.2030')),
    content(
      samplePdf('Rechnung: R77 Belegdatum: 31.12.2030', [
        'Belegdatum: 02.01.2031',
      ]),
    ),
  ];
  for (const patch of patches)
    expect(
      await previewMailFiling(trial, [
        { ...mail, file: { ...mail.file, ...patch } },
      ]),
    ).toStrictEqual(none);
});
it('requires profile grants, the filing-only rule and one available destination', async () => {
  const { trial, definition, mail, folder } = fixture();
  const patches: Partial<FilingTrial>[] = [
    {
      rights: {
        'Rolle der Testperson': 'Leser',
        'Aktionen je Profil': 'Anhänge, Datei ablegen',
      },
    },
    {
      rights: {
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': 'Datei ablegen',
      },
    },
    {
      rights: {
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': 'Anhänge',
      },
    },
    { definition: { ...definition, goals: ['O3', 'O4'] } },
    {
      definition: {
        ...definition,
        sourceSettings: { ...definition.sourceSettings, except: 'Rechnung' },
      },
    },
    { folders: [] },
    { folders: [{ ...folder, rootId: randomUUID() }] },
    { folders: [{ ...folder, writable: false }] },
    { folders: [folder, { ...folder, id: randomUUID() }] },
    { folders: [{ ...folder, existing: ['r77.PDF'] }] },
  ];
  for (const patch of patches)
    expect(
      await previewMailFiling({ ...trial, ...patch }, [mail]),
    ).toStrictEqual(none);
});

it('changes the proposed month only when the original document date changes', async () => {
  const { trial, mail } = fixture();
  const later = { ...mail, receivedAt: '2031-02-20T12:00:00Z' };
  expect(await previewMailFiling(trial, [later])).toStrictEqual(expected.A);
  const corrected = {
    ...later,
    file: {
      ...mail.file,
      version: '2',
      ...content(samplePdf('Rechnung: R77 Belegdatum: 14.01.2031')),
    },
  };
  expect(await previewMailFiling(trial, [corrected])).toStrictEqual({
    vorschlaege: [
      { ereignis: 'E1', ordner: 'Einkauf/2031/01', datei: 'R77.pdf' },
    ],
    versand: false,
  });
});
