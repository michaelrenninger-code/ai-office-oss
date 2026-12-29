export type FieldIntent = {
  name: string;
  object: string;
  purpose: string;
  type: string;
  unit?: string;
  multiple: boolean;
  target?: string;
  validity: string;
  writer: string;
};

export type FieldCandidate = FieldIntent & { id: string; aliases?: string[] };

type FieldMatch = { kind: 'reuse' | 'review' | 'new'; ids: string[] };

const dimensions = [
  'object',
  'purpose',
  'type',
  'unit',
  'multiple',
  'target',
  'validity',
  'writer',
] as const satisfies readonly (keyof FieldIntent)[];

const currentName = (name: string) =>
  name.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');

const searchName = (name: string) =>
  currentName(name)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ß/gu, 'ss')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const joined = (name: string) => name.replaceAll(' ', '');

// These groups retrieve related candidates. They never establish field equivalence.
const terms = [
  [
    'mobilnummer',
    'handy',
    'handynummer',
    'mobiltelefon',
    'mobile',
    'mobile number',
    'mobile phone',
    'cell phone',
    'cellphone',
    '手机号',
    '手机号码',
    '移动电话',
    '手機號碼',
    '行動電話',
  ],
  [
    'telefon',
    'telefonnummer',
    'phone',
    'phone number',
    'telephone',
    'telephone number',
    'telefon privat',
    'privattelefon',
    'private phone',
    'home phone',
    'zentrale',
    'telefonzentrale',
    'switchboard',
    'main phone',
    '电话',
    '电话号码',
    '私人电话',
    '家庭电话',
    '总机',
    '電話',
    '總機',
  ],
  [
    'e-mail',
    'email',
    'mailadresse',
    'e-mail-adresse',
    'email address',
    '电子邮件',
    '邮箱',
    '邮箱地址',
    '電子郵件',
    '電子郵件地址',
  ],
  [
    'adresse',
    'anschrift',
    'address',
    'postal address',
    'mailing address',
    '地址',
    '邮寄地址',
    '郵寄地址',
  ],
  [
    'firma',
    'firmenname',
    'unternehmen',
    'company',
    'company name',
    'organisation',
    'organization',
    '公司',
    '公司名称',
    '公司名稱',
    '企业',
  ],
  [
    'kundennummer',
    'kunden-nr',
    'customer number',
    'customer id',
    '客户编号',
    '客戶編號',
  ],
  [
    'artikelnummer',
    'teilenummer',
    'part number',
    'item number',
    '零件编号',
    '料号',
    '料號',
  ],
  [
    'preis',
    'stückpreis',
    'nettopreis',
    'bruttopreis',
    'price',
    'unit price',
    'net price',
    'gross price',
    '价格',
    '单价',
    '單價',
    '净价',
    '含税价',
  ],
].map((group) => new Set(group.map((term) => joined(searchName(term)))));

function closeSpelling(left: string, right: string) {
  const [short, long] = [[...left], [...right]].sort(
    (a, b) => a.length - b.length,
  );
  if (short.length < 5 || long.length - short.length > 1) return false;
  const difference = short.findIndex((character, i) => character !== long[i]);
  if (difference < 0) return true;
  const tail = short.slice(difference + 1).join('');
  if (short.length < long.length)
    return (
      short.slice(difference).join('') === long.slice(difference + 1).join('')
    );
  if (tail === long.slice(difference + 1).join('')) return true;
  return (
    short[difference] === long[difference + 1] &&
    short[difference + 1] === long[difference] &&
    short.slice(difference + 2).join('') === long.slice(difference + 2).join('')
  );
}

function relatedNames(left: string, right: string) {
  if (!left || !right) return false;
  const leftJoined = joined(left);
  const rightJoined = joined(right);
  if (
    leftJoined === rightJoined ||
    terms.some((group) => group.has(leftJoined) && group.has(rightJoined))
  )
    return true;
  const [short, long] = [left.split(' '), right.split(' ')].sort(
    (a, b) => a.length - b.length,
  );
  if (
    long.length - short.length <= 1 &&
    short.some((word) => word.length >= 4) &&
    short.every((word) => long.includes(word))
  )
    return true;
  return closeSpelling(leftJoined, rightJoined);
}

function complete(intent: FieldIntent) {
  return (
    !!searchName(intent.name) &&
    dimensions.every((dimension) => {
      const value = intent[dimension];
      if (dimension === 'multiple') return typeof value === 'boolean';
      if (value === undefined)
        return dimension === 'unit' || dimension === 'target';
      return typeof value === 'string' && value.trim().length > 0;
    })
  );
}

function sameDefinition(intent: FieldIntent, candidate: FieldCandidate) {
  return (
    currentName(candidate.name) === currentName(intent.name) &&
    dimensions.every((dimension) => candidate[dimension] === intent[dimension])
  );
}

/** Review or reuse only records from the caller's already authorized catalog. */
export function matchOfficeField(
  intent: FieldIntent,
  allowed: readonly FieldCandidate[],
): FieldMatch {
  const name = searchName(intent.name);
  const candidates = allowed.filter(
    (candidate) => candidate.id && candidate.object === intent.object,
  );
  const ids = [
    ...new Set(
      candidates
        .filter(({ name: label, aliases = [] }) =>
          [label, ...aliases].some((value) =>
            relatedNames(name, searchName(value)),
          ),
        )
        .map(({ id }) => id),
    ),
  ].sort();
  if (!complete(intent)) return { kind: 'review', ids };
  if (!ids.length) return { kind: 'new', ids };
  if (
    ids.length === 1 &&
    candidates
      .filter(({ id }) => id === ids[0])
      .every((candidate) => sameDefinition(intent, candidate))
  )
    return { kind: 'reuse', ids };
  return { kind: 'review', ids };
}
