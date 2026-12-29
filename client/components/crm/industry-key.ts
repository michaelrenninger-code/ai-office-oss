import {
  industrialIndustry,
  INDUSTRIAL_INDUSTRIES,
} from '../../../server/providers/crm/industry-catalog.js';

// Codes, sheet aliases and translated captions all use one palette.
export function industryKey(value: string) {
  const industry =
    industrialIndustry(value) ??
    INDUSTRIAL_INDUSTRIES.find(
      (entry) => entry.en === value || entry.zh === value,
    );
  return industry?.sourceCode ?? 'other';
}
