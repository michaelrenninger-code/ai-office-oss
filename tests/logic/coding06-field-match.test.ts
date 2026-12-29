import { describe, expect, it } from 'vitest';

import {
  matchOfficeField,
  type FieldCandidate,
  type FieldIntent,
} from '../../server/providers/crm/office-field-match.js';

const phone: FieldIntent = {
  name: 'Telefon privat',
  object: 'contacts',
  purpose: 'contact-person-privately',
  type: 'phone',
  multiple: false,
  validity: 'while-current',
  writer: 'contact-owner',
};
const reference: FieldIntent = {
  ...phone,
  name: 'Firmenbezug',
  purpose: 'responsible-company',
  type: 'relation',
  target: 'companies',
};
const mass: FieldIntent = {
  ...phone,
  name: 'Nettogewicht',
  object: 'orders',
  purpose: 'net-shipped-mass',
  type: 'number',
  unit: 'kg',
};
const result = (kind: 'reuse' | 'review' | 'new', ...ids: string[]) => ({
  kind,
  ids,
});
const candidate = (
  intent: FieldIntent,
  patch: Partial<FieldCandidate> = {},
): FieldCandidate => ({ ...intent, id: 'existing', ...patch });

describe('D13 field reuse', () => {
  it('reuses one field with a normalized current name and the exact full definition', () => {
    expect(
      matchOfficeField(phone, [
        candidate(phone, { name: ' Ｔｅｌｅｆｏｎ　PRIVAT  ' }),
      ]),
    ).toEqual(result('reuse', 'existing'));
    expect(matchOfficeField(mass, [candidate(mass)])).toEqual(
      result('reuse', 'existing'),
    );
    expect(matchOfficeField(reference, [candidate(reference)])).toEqual(
      result('reuse', 'existing'),
    );
  });

  it.each<[string, FieldIntent, Partial<FieldCandidate>]>([
    ['purpose', phone, { purpose: 'route-central-enquiries' }],
    ['type', phone, { type: 'text' }],
    ['unit', mass, { unit: 'g' }],
    ['case-sensitive unit', { ...mass, unit: 'MB' }, { unit: 'Mb' }],
    ['missing unit', mass, { unit: undefined }],
    ['multiplicity', phone, { multiple: true }],
    ['relation target', reference, { target: 'subsidiaries' }],
    ['identifier case', reference, { target: 'Companies' }],
    ['missing relation target', reference, { target: undefined }],
    ['validity', phone, { validity: 'until-contract-ends' }],
    ['writer', phone, { writer: 'tenant-admin' }],
    ['missing stored purpose', phone, { purpose: ' ' }],
  ])('does not equate fields that differ in %s', (_, intent, patch) => {
    expect(matchOfficeField(intent, [candidate(intent, patch)])).toEqual(
      result('review', 'existing'),
    );
  });

  it('keeps fields of another object outside the match even when a name or alias agrees', () => {
    expect(
      matchOfficeField(phone, [candidate(phone, { object: 'companies' })]),
    ).toEqual(result('new'));
    expect(
      matchOfficeField(reference, [
        candidate(reference, {
          id: 'other',
          object: 'Contacts',
          name: 'Frühere Relation',
          aliases: [reference.name],
        }),
        candidate(reference),
      ]),
    ).toEqual(result('reuse', 'existing'));
  });

  it.each([
    ['Handy', 'Mobilnummer'],
    ['mobile phone', '手机号码'],
    ['Handynummer', '行動電話'],
    ['E-mail address', '邮箱地址'],
    ['客户编号', 'Kundennummer'],
    ['postal address', 'Anschrift'],
    ['Telefon privat', 'Zentrale'],
    ['Net price', 'Bruttopreis'],
    ['Net price', 'Price net'],
    ['Nettogewicht', 'Nettogwei cht'],
    ['Firmenbezug', 'Firmenbezug aktuell'],
  ])(
    'finds %s and %s for review without equating their names',
    (left, right) => {
      const intent = { ...phone, name: left };
      expect(
        matchOfficeField(intent, [candidate(intent, { name: right })]),
      ).toEqual(result('review', 'existing'));
    },
  );

  it('finds each old name but requires review even when the remaining definition matches', () => {
    const renamed = candidate(phone, {
      name: 'Nummer für privaten Rückruf',
      aliases: ['Privates Telefon', 'Telefon privat', '私人电话'],
    });
    expect(matchOfficeField(phone, [renamed])).toEqual(
      result('review', 'existing'),
    );
    expect(matchOfficeField({ ...phone, name: '私人电话' }, [renamed])).toEqual(
      result('review', 'existing'),
    );
    expect(
      matchOfficeField(phone, [
        { ...renamed, purpose: 'route-central-enquiries' },
      ]),
    ).toEqual(result('review', 'existing'));
  });

  it('lists all plausible fields separately and deterministically, even beside an exact name', () => {
    const options = [
      candidate(phone, { id: 'z-direct' }),
      candidate(phone, {
        id: 'a-central',
        name: 'Zentrale',
        purpose: 'route-central-enquiries',
      }),
      candidate(phone, {
        id: 'c-former',
        name: 'Persönlicher Anschluss',
        aliases: ['Telefon privat'],
      }),
      candidate(phone, { id: 'hidden', object: 'companies' }),
    ];
    const expected = result('review', 'a-central', 'c-former', 'z-direct');
    expect(matchOfficeField(phone, Object.freeze(options))).toEqual(expected);
    expect(matchOfficeField(phone, options.toReversed())).toEqual(expected);
  });

  it('deduplicates consistent observations but stops on conflicting descriptions of the same ID', () => {
    const one = candidate(phone);
    expect(
      matchOfficeField(phone, [one, { ...one, aliases: ['Privates Telefon'] }]),
    ).toEqual(result('reuse', 'existing'));
    expect(
      matchOfficeField(phone, [
        one,
        { ...one, name: 'Servicezeit', purpose: 'support-hours' },
      ]),
    ).toEqual(result('review', 'existing'));
  });

  it('suggests a new field only with a complete intent and no relevant name in the allowed catalog', () => {
    expect(matchOfficeField(phone, [])).toEqual(result('new'));
    expect(
      matchOfficeField(phone, [
        candidate(phone, {
          name: 'Auftragsdatum',
          purpose: 'document-timeline',
        }),
      ]),
    ).toEqual(result('new'));
    expect(matchOfficeField({ ...phone, writer: ' ' }, [])).toEqual(
      result('review'),
    );
    expect(
      matchOfficeField({ ...phone, purpose: '' }, [candidate(phone)]),
    ).toEqual(result('review', 'existing'));
  });
});
