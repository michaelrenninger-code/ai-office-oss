import { ownText } from './mail-context.js';

const forwarded =
  /^(?:\s*(?:re|aw)\s*(?:\[\d+\]\s*)?[:：]\s*)*(?:fwd?|wg|weitergeleitet)\s*[:：]/iu;
// Local synchronized plain text may have unprefixed Outlook or wrapped reply
// history. Cut at the boundary before extracting fields or showing the excerpt.
const unprefixedHistory =
  /^[ \t]*(?:(?:From|Von)\s*[:：]|Begin forwarded message\s*[:：]|[-_]+[ \t]*(?:Original Message|Forwarded message|Ursprüngliche Nachricht|Original[ -]?Nachricht|Weitergeleitete Nachricht)[ \t]*[-_]+[ \t]*$|(?:On |Am )[^\n]+(?:\n[ \t]*|[ \t]+)(?:wrote|schrieb\b[^\n]*)\s*[:：][ \t]*$|--+[ \t]*$|_{3,}[ \t]*$)/imu;
const drawingLabel =
  /^(?:(?:Zeichnungs[ -]?(?:nummer|nr\.?)|Zeichnung[ -]nr\.?|Zeichn\.[ -]?nr\.?|(?:Drawing|Dwg\.?)\s+(?:number|no\.?|id))\s*[:：=]|(?:Drawing|Dwg\.?)\s*#\s*[:：=]?)/iu;
const drawingValue = /^[a-z\d][a-z\d._/-]{0,79}$/iu;

export function evidenceLines(text: string) {
  return text.split(/[\r\n\f]+/u).map((line) => line.trim());
}

const htmlQuote =
  /<blockquote\b|<[^<>]*\b(?:class|id)\s*=\s*(?:["'][^"']*\b(?:gmail_quote|divRplyFwdMsg|yahoo_quoted|moz-cite-prefix|gmail_signature|moz-signature)\b|(?:gmail_quote|divRplyFwdMsg|yahoo_quoted|moz-cite-prefix|gmail_signature|moz-signature)\b)/iu;
const hiddenHtml =
  /<!--[\s\S]*?-->|<(head|script|style|template)\b[^>]*>[\s\S]*?<\/\1>/giu;
const htmlTag = /<\/?[a-z][\w:-]*(?:[^"'<>]|"[^"]*"|'[^']*')*>/giu;
const blockTag = /^<(?:br\b|\/(?:address|div|h[1-6]|li|p|pre|tr)\b)/iu;
const cellTag = /^<\/(?:td|th)\b/iu;
const entities: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
  auml: 'ä',
  Auml: 'Ä',
  ouml: 'ö',
  Ouml: 'Ö',
  uuml: 'ü',
  Uuml: 'Ü',
  szlig: 'ß',
};

function htmlText(value: string) {
  return value
    .split(/(<pre\b[^>]*>[\s\S]*?<\/pre>)/giu)
    .map((part, index) =>
      index % 2 ? part : part.replace(/[ \t\r\n]+/gu, ' '),
    )
    .join('')
    .replace(htmlTag, (tag) =>
      blockTag.test(tag) ? '\n' : cellTag.test(tag) ? ' ' : '',
    )
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/giu, (original, entity: string) => {
      if (!entity.startsWith('#'))
        return Object.hasOwn(entities, entity) ? entities[entity] : original;
      const hex = entity[1]?.toLowerCase() === 'x';
      const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : original;
    });
}

const mailTextLimit = 8_000;

function authoredText(text: string) {
  const plain = text.replace(/\r\n?|[\f\u2028\u2029]/gu, '\n');
  const history = plain.search(unprefixedHistory);
  return ownText(
    history < 0 ? plain : plain.slice(0, history),
    mailTextLimit + 1,
  );
}

type AuthoredMail =
  | { status: 'ready'; text: string }
  | { status: 'missing' }
  | { status: 'uncertain'; orderId?: string };

function comparedLines(text: string) {
  return evidenceLines(text)
    .filter(Boolean)
    .map((line) => line.replace(/\s+/gu, ' '));
}

export function authoredMail(
  text: unknown,
  subject: string,
  html?: unknown,
): AuthoredMail {
  if (forwarded.test(subject)) return { status: 'missing' };
  if (
    (text != null && typeof text !== 'string') ||
    (html != null && typeof html !== 'string')
  )
    return { status: 'uncertain' };
  const plain = typeof text === 'string' ? authoredText(text) : '';
  if (typeof html !== 'string' || !html.trim()) {
    if (!plain) return { status: 'missing' };
    return plain.length <= mailTextLimit
      ? { status: 'ready', text: plain }
      : { status: 'uncertain' };
  }
  const markup = html.replace(hiddenHtml, '');
  const boundary = markup.search(htmlQuote);
  const alternate = authoredText(
    htmlText(boundary < 0 ? markup : markup.slice(0, boundary)),
  );
  if (!alternate && (boundary >= 0 || !plain)) return { status: 'missing' };
  if (!plain || !alternate || alternate.length > mailTextLimit)
    return { status: 'uncertain' };
  const plainLines = comparedLines(plain);
  const htmlLines = comparedLines(alternate);
  const common = htmlLines.every((line, index) => line === plainLines[index]);
  if (!common || (boundary < 0 && plainLines.length !== htmlLines.length)) {
    const sharedOrder =
      plain.length <= mailTextLimit ? evidenceOrder(plain) : undefined;
    return {
      status: 'uncertain',
      orderId:
        sharedOrder === evidenceOrder(alternate) ? sharedOrder : undefined,
    };
  }
  if (plain.length <= mailTextLimit && plainLines.length === htmlLines.length)
    return { status: 'ready', text: plain };
  if (boundary < 0 || plainLines.length <= htmlLines.length)
    return { status: 'uncertain' };
  // A flattened plain alternative can continue into the quote. Keep only the
  // contiguous, confirmed plain prefix, without borrowing HTML-only values.
  const prefix = plain
    .split('\n')
    .filter((line) => line.trim())
    .slice(0, htmlLines.length)
    .join('\n');
  return prefix.length <= mailTextLimit
    ? { status: 'ready', text: prefix }
    : { status: 'uncertain' };
}

export function ownMailExcerpt(body: string | undefined) {
  if (!body || body.length <= 2_000) return body;
  const excerpt = body
    .slice(0, 1_996)
    .replace(/[\uD800-\uDBFF]$/u, '')
    .trimEnd();
  return excerpt + '\n[…]';
}

export function labelledValue(lines: string[], label: RegExp, allowed: RegExp) {
  const matches = lines.filter((line) => label.test(line));
  const values = [
    ...new Set(matches.map((line) => line.replace(label, '').trim())),
  ];
  return values.length === 1 && allowed.test(values[0]) ? values[0] : undefined;
}

export function drawingNumber(lines: string[]) {
  return labelledValue(lines, drawingLabel, drawingValue);
}

const internetId = /^(?:<([^<>\s]+@[^<>\s]+)>|([^<>\s]+@[^<>\s]+))$/u;

export function mailInternetId(value: unknown) {
  if (typeof value !== 'string') return;
  const match = internetId.exec(value.trim());
  const id = match?.[1] ?? match?.[2];
  if (id && id.length <= 255) return id;
}

export const evidenceOrderLabel = /^(?:Bestellnummer|Order number)\s*[:：]/iu;
const orderId = /^[a-z\d][a-z\d._/-]{0,127}$/iu;

export function evidenceOrder(text: string) {
  return labelledValue(evidenceLines(text), evidenceOrderLabel, orderId);
}

const decimal = /^\d{1,9}(?:\.\d{1,6})?$/u;
const germanDecimal = /^(?:\d{1,9}|[1-9]\d{0,2}(?:\.\d{3})+),\d{1,6}$/u;
const groupedGermanInteger = /^[1-9]\d{0,2}(?:\.\d{3}){2,}$/u;
const ambiguousGermanDot = /^[1-9]\d{0,2}\.\d{3}$/u;
const plainComma = /^\d{1,9},\d{1,6}$/u;
const ambiguousEnglishComma = /^[1-9]\d{0,2},\d{3}$/u;
const groupedEnglishDecimal = /^[1-9]\d{0,2}(?:,\d{3})+\.\d{1,6}$/u;

// Keep the decimal lexical; conversion to Number can lose an original digit.
// A single German dot with three trailing digits could also be legacy dot decimal.
export function evidenceDecimal(value: string, german: boolean) {
  if (german && ambiguousGermanDot.test(value)) return;
  const normalized =
    german && (germanDecimal.test(value) || groupedGermanInteger.test(value))
      ? value.replaceAll('.', '').replace(',', '.')
      : !german && groupedEnglishDecimal.test(value)
        ? value.replaceAll(',', '')
        : !german &&
            plainComma.test(value) &&
            !ambiguousEnglishComma.test(value)
          ? value.replace(',', '.')
          : value;
  if (!decimal.test(normalized)) return;
  const [whole, fraction = ''] = normalized.split('.');
  const integer = whole.replace(/^0+(?=\d)/u, '');
  const exactFraction = fraction.replace(/0+$/u, '');
  if (integer === '0' && !exactFraction) return;
  return { integer, fraction: exactFraction };
}
