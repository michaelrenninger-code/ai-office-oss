import type { ProfileRule } from '../../../server/providers/crm/office-profile-rules.js';
// Keys are exact currency codes or units. A wildcard only sets display
// punctuation and never changes the unit, currency or numerical scale.
export function numberStyle(rules: ProfileRule[], key: string) {
  const approved = rules.filter((r) => r.kind === 'number' && r.approved);
  return (
    approved.find((r) => r.key === key)?.value ??
    approved.find((r) => r.key === '*')?.value
  );
}
export function displayExact(raw: string, scale: 0 | 2, style: string) {
  const parts = raw.padStart(scale + 1, '0');
  const whole = scale ? parts.slice(0, -scale) : parts;
  const separator = style[1] === '2' ? '' : style[1];
  const grouped = separator
    ? whole.replace(/\B(?=(\d{3})+(?!\d))/gu, separator)
    : whole;
  return scale ? grouped + style.at(-3) + parts.slice(-scale) : grouped;
}
