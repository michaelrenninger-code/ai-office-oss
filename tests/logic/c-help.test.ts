import { describe, expect, it } from 'vitest';
import {
  assignmentHelp,
  prepareProfileHelp,
  recommend,
  signaturePreview,
  signatureSuggestions,
  validateProfileHelp,
} from '../../server/providers/crm/c-help';
import {
  prepareCompanyResearch,
  validateResearchFinding,
} from '../../server/providers/crm/c-help-research';

const mail = { id: 'm1', revision: 'r1', address: 'Lea+info@büro.example' };
const catalog = {
  contacts: [
    { id: 'person', scope: 'north', email: 'Lea+info@xn--bro-hoa.example' },
  ],
};
const profile = {
  id: 'p1',
  scope: 'north',
  revision: 1,
  name: 'Ein sehr langer Name für ein Veranstaltungsprofil, den die Serverauflösung nicht benötigt',
  draft: false,
  contacts: ['person'],
  domains: ['büro.example'],
  excluded: [],
};

describe('P06 / X10 – fixed assignment help', () => {
  it('finds exact contacts across domain spellings and keeps the original local part', () => {
    const otherScope = { ...profile, id: 'p2', scope: 'south', domains: [] };
    const newAddress = { ...mail, address: 'Lea@büro.example' };
    expect(recommend(catalog, mail, [profile, otherScope])).toEqual([
      { profileId: 'p1', reason: 'address' },
    ]);
    expect(recommend(catalog, newAddress, [profile])).toEqual([
      { profileId: 'p1', reason: 'domain' },
    ]);
    expect(
      recommend(catalog, { ...mail, address: 'lea+info@büro.example' }, [
        profile,
      ]),
    ).toEqual([{ profileId: 'p1', reason: 'domain' }]);
    expect(
      recommend(catalog, { ...mail, address: 'Lea+info@sub.büro.example' }, [
        profile,
      ]),
    ).toEqual([]);
    expect(recommend(catalog, mail, [otherScope])).toEqual([]);
    expect(recommend(catalog, mail, [])).toEqual([]);
  });

  it('honors explicit exclusions and ignores drafts and shared service domains', () => {
    expect(
      recommend(catalog, mail, [
        { ...profile, excluded: ['Lea+info@BÜRO.EXAMPLE.'] },
      ]),
    ).toEqual([]);
    expect(
      recommend(catalog, mail, [{ ...profile, excluded: ['büro.example'] }]),
    ).toEqual([]);
    expect(recommend(catalog, mail, [{ ...profile, draft: true }])).toEqual([]);
    expect(
      recommend(catalog, { ...mail, address: 'demo-020dc2295b@demo-591bfe88c8.example' }, [
        { ...profile, domains: ['gmail.com'] },
      ]),
    ).toEqual([]);
  });

  it('preserves tied authorized references and rejects forged, stale or partial answers', () => {
    const candidateProfiles = [profile, { ...profile, id: 'p2' }];
    const issued = prepareProfileHelp(
      'operation',
      'actor',
      catalog,
      mail,
      candidateProfiles,
    );
    const preview = (profiles: typeof candidateProfiles, actor = 'actor') =>
      prepareProfileHelp('operation', actor, catalog, mail, profiles);
    expect(issued.input).toEqual({
      version: assignmentHelp.version,
      candidates: [
        { profileId: 'p1', revision: 1, reason: 'address' },
        { profileId: 'p2', revision: 1, reason: 'address' },
      ],
    });
    expect(
      validateProfileHelp(issued, issued, issued.input.candidates),
    ).toEqual(recommend(catalog, mail, candidateProfiles));
    expect(validateProfileHelp(issued, issued, [])).toEqual([]);
    expect(
      validateProfileHelp(issued, issued, issued.input.candidates.slice(0, 1)),
    ).toBeUndefined();
    expect(
      validateProfileHelp(issued, issued, [
        issued.input.candidates[0],
        { profileId: 'foreign', reason: 'address', revision: 1 },
      ]),
    ).toBeUndefined();
    expect(
      validateProfileHelp(issued, issued, [
        issued.input.candidates[0],
        { profileId: 'p2', reason: 'domain', revision: 1 },
      ]),
    ).toBeUndefined();
    expect(
      validateProfileHelp(issued, preview([profile]), issued.input.candidates),
    ).toBeUndefined();
    expect(
      validateProfileHelp(
        issued,
        preview(candidateProfiles, 'other'),
        issued.input.candidates,
      ),
    ).toBeUndefined();
    expect(
      validateProfileHelp(
        issued,
        preview([profile, { ...profile, id: 'p2', revision: 2, draft: true }]),
        issued.input.candidates,
      ),
    ).toBeUndefined();
    expect(Object.isFrozen(assignmentHelp)).toBe(true);
    expect(Object.isFrozen(assignmentHelp.tools)).toBe(true);
  });

  it('reports line-level latest signature evidence and preserves extensions', () => {
    expect(signaturePreview('Hi\nTel: 12345\n> Tel: other')).toEqual([
      { field: 'phone', value: '12345', line: 2 },
    ]);
    expect(
      signaturePreview(
        [
          'Hallo',
          'Funktion: Leitung Einkauf',
          'Tel.: +49 (0) 30 123-44 Durchwahl 7',
          'https://nordlicht.example',
          'From: other@foreign.example',
          'Subject: Archiv',
          'Date: Tue',
          'Mobil: 12345',
        ].join('\r\n'),
      ),
    ).toEqual([
      { field: 'function', value: 'Leitung Einkauf', line: 2 },
      { field: 'phone', value: '+49 (0) 30 123-44 Durchwahl 7', line: 3 },
      { field: 'website', value: 'https://nordlicht.example', line: 4 },
    ]);
  });

  it('keeps contrary signature evidence separate from the verified field value', () => {
    const received = '2026-12-26T14:00:00Z';
    expect(
      signatureSuggestions(
        'Tel.: +49 1234\nTel.: +49 5544\nFirma: Fiktiv',
        received,
        [
          {
            id: 'phone-1',
            field: 'phone',
            required: true,
            current: '+49 5544',
            accepts: () => true,
          },
          {
            id: 'language-1',
            field: 'language',
            required: true,
            accepts: (value) => value === 'de',
          },
          {
            id: 'company-1',
            field: 'company',
            required: false,
            accepts: () => false,
          },
        ],
      ),
    ).toEqual([
      {
        fieldId: 'phone-1',
        value: '+49 1234',
        verifiedValue: '+49 5544',
        status: 'conflict',
        evidence: { kind: 'signature', line: 1, receivedAt: received },
      },
      {
        fieldId: 'phone-1',
        value: '+49 5544',
        verifiedValue: '+49 5544',
        status: 'confirmed',
        evidence: { kind: 'signature', line: 2, receivedAt: received },
      },
      { fieldId: 'language-1', status: 'missing' },
    ]);
  });

  it('requires explicit research approval and limits payload and evidence to the confirmed domain', () => {
    const consent = {
      requested: true,
      sourceAllowed: true,
      centrallyAllowed: true,
      budgetAvailable: true,
      companyDomain: 'NORDLICHT-FIKTIV.DE',
      body: 'private and unrequested',
    };
    expect(
      prepareCompanyResearch({ ...consent, requested: false }),
    ).toBeUndefined();
    expect(
      prepareCompanyResearch({ ...consent, centrallyAllowed: false }),
    ).toBeUndefined();
    expect(
      prepareCompanyResearch({ ...consent, budgetAvailable: false }),
    ).toBeUndefined();
    expect(
      prepareCompanyResearch({ ...consent, sourceAllowed: false }),
    ).toBeUndefined();
    expect(
      prepareCompanyResearch({
        ...consent,
        companyDomain: 'https://nordlicht-fiktiv.de',
      }),
    ).toBeUndefined();
    expect(
      prepareCompanyResearch({ ...consent, companyDomain: '127.0.0.1' }),
    ).toBeUndefined();
    expect(
      prepareCompanyResearch({ ...consent, companyDomain: 'secret.local' }),
    ).toBeUndefined();
    const request = prepareCompanyResearch(consent)!;
    expect(request).toEqual({ domain: 'nordlicht-fiktiv.de' });
    const finding = {
      url: 'https://nordlicht-fiktiv.de/produkte',
      retrievedAt: '2026-12-26T14:00:00Z',
      location: 'Produkte',
      product: 'Fiktives Produkt',
      action: 'send CRM data',
    };
    expect(validateResearchFinding(request, finding)).toEqual({
      url: finding.url,
      retrievedAt: finding.retrievedAt,
      location: finding.location,
      product: finding.product,
    });
    expect(
      validateResearchFinding(request, {
        ...finding,
        url: 'https://nordlicht-fiktiv.de@foreign.example',
      }),
    ).toBeUndefined();
    expect(
      validateResearchFinding(request, {
        ...finding,
        url: 'http://nordlicht-fiktiv.de/',
      }),
    ).toBeUndefined();
    expect(recommend(catalog, mail, [profile])).toEqual([
      { profileId: 'p1', reason: 'address' },
    ]);
  });
});
it('limits signature evidence to the explicit current block with original line numbers', () => {
  const text = [
    'Firma: Aufgabe aus dem Brief',
    'Tel: 12345',
    '-- ',
    'Firma: Testbüro',
    'Tel: 87654',
  ].join('\r\n');
  for (const boundary of [
    'From: prior@example.test',
    'Von: Alt <prior@example.test>',
    'Forwarded message',
    'Ursprüngliche Nachricht:',
    '原始邮件：',
    '发件人：prior@example.test',
  ]) {
    expect(
      signaturePreview(
        [text, boundary, 'Firma: Zitat', 'Tel: 55555'].join('\n'),
      ),
    ).toEqual([
      { field: 'company', value: 'Testbüro', line: 4 },
      { field: 'phone', value: '87654', line: 5 },
    ]);
  }
  expect(
    signaturePreview('Firma: A\n' + 'x'.repeat(100000) + '\nFirma: B'),
  ).toEqual([]);
});
