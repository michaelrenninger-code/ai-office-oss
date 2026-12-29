// ISO country codes, grouped geographically. A business address is the only
// input here. Do not infer the employer's country from a person's location.
const regions: Record<string, string> = {
  Europa:
    'AD AL AT AX BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GI GR HR HU IE IS IT LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SK SM UA VA XK',
  Asien:
    'AE AF AM AZ BD BH BN BT CN GE HK ID IL IN IQ IR JO JP KG KH KP KR KW KZ LA LB LK MM MN MO MV MY NP OM PH PK PS QA SA SG SY TH TJ TL TM TR TW UZ VN YE',
  Nordamerika:
    'AG BB BS BZ CA CR CU DM DO GD GT HN HT JM KN LC MX NI PA PR SV TT US VC',
  Südamerika: 'AR BO BR CL CO EC GY PE PY SR UY VE',
  Afrika:
    'AO BF BI BJ BW CD CF CG CI CM CV DJ DZ EG ER ET GA GH GM GN GQ GW KE KM LR LS LY MA MG ML MR MU MW MZ NA NE NG RW SC SD SL SN SO SS ST SZ TD TG TN TZ UG ZA ZM ZW',
  Ozeanien: 'AU FJ FM KI MH NR NZ PG PW SB TO TV VU WS',
};
const names = new Intl.DisplayNames(['de'], { type: 'region' });
const english = new Intl.DisplayNames(['en'], { type: 'region' });
const catalog = new Map<
  string,
  { name: string; continent: string; flag: string }
>();
const codes = new Map<string, string>();
for (const [continent, list] of Object.entries(regions)) {
  for (const code of list.split(' ')) {
    const name = names.of(code) ?? code;
    catalog.set(code, {
      name,
      continent,
      flag: Array.from(code, (c) =>
        String.fromCodePoint(127397 + c.charCodeAt(0)),
      ).join(''),
    });
    for (const v of [name, english.of(code)])
      if (v) codes.set(v.toLowerCase(), code);
  }
}
for (const [key, code] of Object.entries({
  usa: 'US',
  'u.s.a.': 'US',
  uk: 'GB',
  england: 'GB',
  türkiye: 'TR',
  turkey: 'TR',
  'tschechische republik': 'CZ',
  'czech republic': 'CZ',
}))
  codes.set(key, code);
export function locationInfo(country: string) {
  const key = country.trim();
  return catalog.get(codes.get(key.toLowerCase()) ?? key.toUpperCase());
}
// A website can fill a gap, never overrule a recorded location. Read the
// host only, so a path, query parameter or email cannot supply a country.
function europeanWebsite(website: string): string {
  const raw = website.trim();
  if (!raw || /[\s@]/.test(raw)) return '';
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
    const host = url.hostname.replace(/\.$/, '');
    if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) || host === 'co.uk')
      return '';
    const suffix = host.split('.').pop()!.toUpperCase();
    const region = catalog.get(suffix === 'UK' ? 'GB' : suffix);
    return region?.continent === 'Europa' ? region.name : '';
  } catch {
    return '';
  }
}
// Only an explicit local entity name or the leading site in the company's
// structured profile may fill gaps left by generic domains. Exclude mentions
// of customers, contacts, parent companies and additional production sites.
function europeanEntity(name: string, description: string) {
  const site =
    description
      .match(/(?:^|\|)\s*Sitz \/ Fertigung:\s*([^;,|(]+)/i)?.[1]
      ?.trim() ?? '';
  if (
    /^(Remscheid|Frankenthal|Marktoberdorf|Hamburg|Herne|Zweibrücken|Ruhstorf an der Rott)$/i.test(
      site,
    )
  )
    return 'Deutschland';
  if (site && locationInfo(site)?.continent === 'Europa')
    return locationInfo(site)?.name ?? '';
  const entity = name
    .trim()
    .match(
      /\b(Deutschland|Germany|Polska|France|Italia|Schweiz|Österreich)\s*(?:GmbH|S\.\s*A\.|Spółka z o\.o\.|S\.r\.l\.|AG)?$/i,
    )?.[1];
  return entity
    ? entity.toLowerCase() === 'polska'
      ? 'Polen'
      : entity.toLowerCase() === 'italia'
        ? 'Italien'
        : (locationInfo(entity)?.name ?? '')
    : '';
}
export function firmCountry(
  native: string,
  address: string,
  website = '',
  name = '',
  description = '',
) {
  if (native.trim()) return locationInfo(native)?.name ?? '';
  const found = new Set<string>();
  for (const part of address.split(/[,;·|\n]/)) {
    const v = part.trim().replace(/\.$/, '');
    const code =
      codes.get(v.toLowerCase()) ??
      (/^[A-Z]{2}$/.test(v) && catalog.has(v) ? v : '');
    if (code) found.add(code);
  }
  if (/\bUSA$/i.test(address.trim())) found.add('US');
  if (!found.size) {
    if (/\bCH\s*-\s*\d{4}\b/.test(address)) found.add('CH');
    if (/\bH\s*-\s*\d{4}\b/.test(address)) found.add('HU');
    if (/\b(?:MI|FL|IL|OH|WI|PA|CA|NY|TX) +\d{5}\b/.test(address))
      found.add('US');
    if (
      /\bD\s*-\s*\d{5}\b|\b(?:München|Niedersachsen|Werdohl|Neukirchen-Vluyn|Bruckmühl|Zülpich|Traitsching|Furtwangen)\b/i.test(
        address,
      ) ||
      (/straße|str\.|strasse|GmbH/i.test(address) &&
        /\n\s*\d{5} [A-ZÄÖÜ]/.test(address) &&
        !found.size)
    )
      found.add('DE');
  }
  if (!found.size)
    return europeanWebsite(website) || europeanEntity(name, description);
  return found.size === 1 ? (catalog.get([...found][0])?.name ?? '') : '';
}
// Functional group is separate from responsibility. A category manager
// does not imply direct reports. Retain the source wording on the record.
export function roleLevel(job: string, source: string) {
  const title = job
    .toLowerCase()
    .trim()
    .split(/(?:– heute|; heute)/)[0];
  if (/assisten|vertretung|sekretariat/.test(title)) return 'Assistenz';
  const classify = (s: string) => {
    if (
      /\b(ceo|cpo|cto|coo|cfo|geschäftsführ\w*|geschäftsleitung|vorstand|managing director|chief .* officer)\b/i.test(
        s,
      )
    )
      return 'Geschäftsführung';
    if (
      /leiter\b|leiterin\b|leitung|\b(head|director|direktor|team lead|vice president|vp|president|chef|responsable|supervisor)\b/i.test(
        s,
      )
    )
      return 'Leitung';
    if (/\b(senior|sr\.?|lead buyer|principal)\b/i.test(s)) return 'Senior';
    if (
      /einkauf|einkäuf|buyer|purchas|procurement|sourcing|commodity|category manager|achat|technik|ingenieur|engineer|management|manager|vertrieb|entwicklung|produkt|supply chain|fachkraft/i.test(
        s,
      )
    )
      return 'Fachkraft';
    return '';
  };
  return classify(title) || (!title ? classify(source) : '');
}
