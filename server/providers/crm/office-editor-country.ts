import { z } from 'zod';
import { countryCodes, isCountry } from './geography.js';

const countryCode = z
  .string()
  .regex(/^[A-Z]{2}$/)
  .refine(isCountry);
const preset = ['DE', 'AT'] as const;

export function sameCompanyCountrySelection(
  previous: readonly string[] | undefined,
  next: readonly string[] | undefined,
) {
  if (!previous || !next) return previous === next;
  if (previous.length !== next.length) return false;
  const prior = new Set(previous);
  return (
    prior.size === previous.length &&
    new Set(next).size === next.length &&
    next.every((code) => prior.has(code))
  );
}

export const companyCountrySelection = z
  .array(countryCode)
  .min(1)
  .max(countryCodes.length - 1)
  .refine((codes) => new Set(codes).size === codes.length)
  .transform((codes) =>
    sameCompanyCountrySelection(preset, codes)
      ? [...preset]
      : [...codes].sort(),
  );

// The legacy shortcut remains limited to its preset. Explicit user choices
// use the separate countrySelection command and the general storage schema.
export const companyCountries = companyCountrySelection.refine((codes) =>
  sameCompanyCountrySelection(preset, codes),
);
export type CompanyCountries = z.infer<typeof companyCountrySelection>;

export function narrowsCompanyCountries(
  previous: readonly string[] | undefined,
  next: readonly string[],
) {
  return previous
    ? next.length < previous.length &&
        next.every((code) => previous.includes(code))
    : next.length < countryCodes.length;
}

// Use the stored CRM ISO code. Blank, null, foreign and legacy free-text
// values all fail the check. Countries are never inferred from other fields.
export function companyCountryAllowed(
  countries: readonly string[],
  country: unknown,
) {
  return countries.some((code) => code === country);
}

export const countryProbe = z.object({
  country: countryCode.nullable(),
  before: z.boolean(),
  after: z.boolean(),
});

export function companyCountryProbes(
  countries: CompanyCountries,
  previous?: CompanyCountries,
) {
  const relevant = new Set([
    ...(sameCompanyCountrySelection(preset, countries)
      ? preset
      : countries.slice(0, 2)),
    previous?.find((code) => !countries.includes(code)),
    ['CH', ...countryCodes].find(
      (code) =>
        !countries.includes(code) && (!previous || !previous.includes(code)),
    ),
  ]);
  const examples = [...relevant].filter(
    (code): code is string => code !== undefined,
  );
  return [...examples, null].map((country) => ({
    country,
    before: !previous || companyCountryAllowed(previous, country),
    after: companyCountryAllowed(countries, country),
  }));
}
