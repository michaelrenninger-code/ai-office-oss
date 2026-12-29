import { describe, expect, it } from 'vitest';

import {
  signatureEvidence,
  signaturePreview,
} from '../../server/providers/crm/c-help.js';

describe('M07 current-message signature evidence', () => {
  it('recognizes German labelled and conventional fields on original CRLF lines', () => {
    const body = [
      'Telefon: +49 30 555 0011',
      'Hier sind die Informationen zum Angebot.',
      '',
      'Mit freundlichen Grüßen',
      '-- ',
      'Jana Muster',
      'Leitung Einkauf',
      'Fiktiv GmbH',
      'Tel.: +49 (0) 30 555-123 Durchwahl 7',
      'Mobil: +49 170 1234567',
      'E-Mail: JANA.MUSTER@FIKTIV.EXAMPLE',
      'Web: fiktiv.example',
      'Musterstraße 14',
      '10115 Berlin',
      '',
      'Vertraulichkeitshinweis: Nur für den vorgesehenen Empfänger.',
      'Telefon: +49 30 555 6666',
    ].join('\r\n');
    expect(
      signatureEvidence(body, 'Jana Muster <jana.muster@fiktiv.example>'),
    ).toEqual([
      { field: 'name', value: 'Jana Muster', line: 6, quality: 'plausible' },
      {
        field: 'function',
        value: 'Leitung Einkauf',
        line: 7,
        quality: 'plausible',
      },
      { field: 'company', value: 'Fiktiv GmbH', line: 8, quality: 'plausible' },
      {
        field: 'phone',
        value: '+49 (0) 30 555-123 Durchwahl 7',
        line: 9,
        quality: 'plausible',
      },
      {
        field: 'mobile',
        value: '+49 170 1234567',
        line: 10,
        quality: 'plausible',
      },
      {
        field: 'email',
        value: 'JANA.MUSTER@FIKTIV.EXAMPLE',
        line: 11,
        quality: 'plausible',
      },
      {
        field: 'website',
        value: 'fiktiv.example',
        line: 12,
        quality: 'plausible',
      },
      {
        field: 'address',
        value: 'Musterstraße 14\n10115 Berlin',
        line: 13,
        quality: 'plausible',
      },
    ]);
  });

  it.each([
    ['On Tue, Former Person wrote:', '> Name: Former Person'],
    ['Am Freitag schrieb eine andere Person:', 'Name: Former Person'],
    ['-----Original Message-----', 'Name: Former Person'],
    ['Début du message transféré :', 'Nom : Former Person'],
    ['El lunes una persona escribió:', 'Nombre: Former Person'],
    ['-----轉寄郵件-----', '姓名：Former Person'],
    ['From: Former Person\nSent: Tuesday', 'Name: Former Person'],
    ['＞ Nachricht aus dem Verlauf', 'Name: Former Person'],
    ['Confidentiality notice', 'Name: Former Person'],
  ])('stops at the conversation or footer marker %s', (marker, former) => {
    const body = [
      'The order is ready.',
      'Best regards,',
      'Lou Rivera',
      'Email: lou.rivera@firma.example',
      marker,
      former,
      'Company: Earlier Ltd',
      'Phone: +44 20 1234 9999',
    ].join('\n');
    expect(signatureEvidence(body, 'lou.rivera@firma.example')).toEqual([
      { field: 'name', value: 'Lou Rivera', line: 3, quality: 'plausible' },
      {
        field: 'email',
        value: 'lou.rivera@firma.example',
        line: 4,
        quality: 'plausible',
      },
    ]);
  });

  it.each([
    {
      sender: 'Camille Étienne <camille.etienne@atelier.example>',
      closing: 'Cordialement,',
      labels: [
        'Nom : Camille Étienne',
        'Fonction : Responsable achats',
        'Société : Atelier SAS',
        'Téléphone : +33 1 23 45 67 89',
        'Courrier : Camille.Etienne@atelier.example',
      ],
      fields: ['name', 'function', 'company', 'phone', 'email'],
    },
    {
      sender: 'Maria del Río <maria.del.rio@taller.example>',
      closing: 'Saludos cordiales,',
      labels: [
        'Nombre: Maria del Río',
        'Cargo: Compras',
        'Empresa: Taller Ficticio',
        'Móvil: +34 600 123 456',
        'Dirección: Avenida Principal 14',
        'Correo electrónico: maria.del.rio@taller.example',
      ],
      fields: ['name', 'function', 'company', 'mobile', 'address', 'email'],
    },
    {
      sender: '林明 <mlin@fiktiv.example>',
      closing: '敬礼',
      labels: [
        '姓名：林明',
        '职务：采购经理',
        '公司：示例有限公司',
        '手机：+86 130 5555 1212',
        '邮箱：mlin@fiktiv.example',
        '网址：www.fiktiv.example',
      ],
      fields: ['name', 'function', 'company', 'mobile', 'email', 'website'],
    },
  ])(
    'reads supported language labels for $sender',
    ({ sender, closing, labels, fields }) => {
      const result = signatureEvidence([closing, ...labels].join('\r'), sender);
      expect(result.map(({ field }) => field)).toEqual(fields);
      expect(result.map(({ line }) => line)).toEqual(
        fields.map((_, index) => index + 2),
      );
      expect(result.every(({ quality }) => quality === 'plausible')).toBe(true);
    },
  );

  it('keeps duplicates out and marks distinct same-field values as conflicts', () => {
    const body = [
      '--',
      'Name: Jana Muster',
      'Email: jana.muster@fiktiv.example; personal@another.example',
      'JANA.MUSTER@FIKTIV.EXAMPLE',
      'Tel.: +49 30 1234567',
      'Telefon: +49 (30) 1234567',
      'Phone: +49 30 7654321',
    ].join('\n');
    expect(signatureEvidence(body, 'jana.muster@fiktiv.example')).toEqual([
      { field: 'name', value: 'Jana Muster', line: 2, quality: 'plausible' },
      {
        field: 'email',
        value: 'jana.muster@fiktiv.example',
        line: 3,
        quality: 'conflict',
      },
      {
        field: 'email',
        value: 'personal@another.example',
        line: 3,
        quality: 'conflict',
      },
      { field: 'phone', value: '+49 30 1234567', line: 5, quality: 'conflict' },
      { field: 'phone', value: '+49 30 7654321', line: 7, quality: 'conflict' },
    ]);
  });

  it('does not attach a foreign signature to the sender', () => {
    const foreign =
      'Name: Foreign Person\nEmail: foreign@outside.example\nCompany: Outside Ltd';
    const own =
      'Name: Jana Muster\nTel.: +49 30 1111111\nEmail: jana.muster@fiktiv.example';
    expect(
      signatureEvidence(
        'Please review.\n--\n' + foreign,
        'jana.muster@fiktiv.example',
      ),
    ).toEqual([]);
    expect(
      signatureEvidence(
        '--\n' + own + '\n\n' + foreign,
        'jana.muster@fiktiv.example',
      ),
    ).toEqual([
      { field: 'name', value: 'Jana Muster', line: 2, quality: 'plausible' },
      {
        field: 'phone',
        value: '+49 30 1111111',
        line: 3,
        quality: 'plausible',
      },
      {
        field: 'email',
        value: 'jana.muster@fiktiv.example',
        line: 4,
        quality: 'plausible',
      },
    ]);
  });

  it('distinguishes weak evidence, a sender-matched footer and ordinary body text', () => {
    expect(
      signatureEvidence('--\nTel.: +49 30 1111111', 'team@fiktiv.example'),
    ).toEqual([
      {
        field: 'phone',
        value: '+49 30 1111111',
        line: 2,
        quality: 'uncertain',
      },
    ]);
    expect(
      signatureEvidence(
        'Thank you for the meeting.\n\nJana Muster\njana.muster@fiktiv.example\n',
        'jana.muster@fiktiv.example',
      ),
    ).toEqual([
      { field: 'name', value: 'Jana Muster', line: 3, quality: 'uncertain' },
      {
        field: 'email',
        value: 'jana.muster@fiktiv.example',
        line: 4,
        quality: 'uncertain',
      },
    ]);
    for (const body of [
      'My contact number for the visit is below.\nTel.: +49 30 1111111',
      'Please email jana.muster@fiktiv.example.\nMy contact is at https://fiktiv.example',
      'Forwarded message\n--\nName: Jana Muster\nEmail: jana.muster@fiktiv.example',
      '＞ Original\n--\nName: Jana Muster\nEmail: jana.muster@fiktiv.example',
      'X'.repeat(100_001) + '\n--\nName: Jana Muster',
    ])
      expect(signatureEvidence(body, 'jana.muster@fiktiv.example')).toEqual([]);
    expect(
      signatureEvidence('--\nName: Jana Muster', 'invalid sender'),
    ).toEqual([]);
  });

  it('discards ambiguous host syntax and withholds confidence for a differing mailbox', () => {
    expect(
      signatureEvidence(
        [
          '--',
          'Name: Jana Muster',
          'Email: other@foreign.example',
          'Web: https://fiktiv.example@foreign.example',
          'Phone: +49 30 1111111',
        ].join('\n'),
        'Jana Muster <jana.muster@fiktiv.example>',
      ),
    ).toEqual([
      { field: 'name', value: 'Jana Muster', line: 2, quality: 'uncertain' },
      {
        field: 'email',
        value: 'other@foreign.example',
        line: 3,
        quality: 'conflict',
      },
      {
        field: 'phone',
        value: '+49 30 1111111',
        line: 5,
        quality: 'uncertain',
      },
    ]);
  });

  it('keeps the previous labelled preview without sender attribution', () => {
    expect(
      signaturePreview('Hallo\nTel.: +49 30 1111111\n> Tel.: +49 30 2222222'),
    ).toEqual([{ field: 'phone', value: '+49 30 1111111', line: 2 }]);
  });
});
