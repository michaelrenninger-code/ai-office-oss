import type { ProfileRule } from '../../../server/providers/crm/office-profile-rules.js';
import { instructionRuleValue } from '../../../server/providers/crm/office-instruction-rules.js';
import { displayExact } from './office-number-style.js';

export type InstructionAmount = {
  minorUnits: string;
  scale: 0 | 2;
  source: { kind: 'currency'; code: string } | { kind: 'unit'; code: string };
};

export function instructionAmountText(
  value: InstructionAmount,
  rules: readonly ProfileRule[],
  fallbackLocale: string,
  languageKey = '*',
) {
  if (!/^-?\d{1,40}$/u.test(value.minorUnits)) return;
  const locale =
    instructionRuleValue(rules, 'language', languageKey) ?? fallbackLocale;
  const { code, kind } = value.source;
  const style = instructionRuleValue(rules, 'number', code);
  const number = BigInt(value.minorUnits);
  const absolute = (number < 0n ? -number : number).toString();
  const base = 10n ** BigInt(value.scale);
  const fraction = (BigInt(absolute) % base).toLocaleString(locale, {
    minimumIntegerDigits: value.scale || 1,
    useGrouping: false,
  });
  const digits = style
    ? displayExact(absolute, value.scale, style)
    : new Intl.NumberFormat(locale, { minimumFractionDigits: value.scale })
        .formatToParts(BigInt(absolute) / base)
        .map((part) => (part.type === 'fraction' ? fraction : part.value))
        .join('');
  const unitAlias =
    kind === 'unit' ? instructionRuleValue(rules, 'unit', code) : undefined;
  // Only the unit's caption can change. Keep the original symbol visible
  // and always retain the currency of the underlying amount.
  const label =
    unitAlias && unitAlias !== code ? unitAlias + ' (' + code + ')' : code;
  return (number < 0n ? '-' : '') + digits + ' ' + label;
}
