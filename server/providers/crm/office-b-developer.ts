import { createHmac, randomBytes } from 'node:crypto';
import { z } from 'zod';
import {
  officeAnswer,
  officeBinding,
  type OfficeBinding,
} from './office-b-contract.js';
import { companyCountries } from './office-editor-country.js';

const questionKey = randomBytes(32);
const countryCodes = companyCountries.parse(['DE', 'AT']);
const fieldOption = z.strictObject({
  id: officeAnswer.shape.fieldId,
  label: z.string().trim().min(1).max(140),
});

type CountryField = z.input<typeof fieldOption>;
type CountryQuestion = {
  id: string;
  revision: number;
  prompt: string;
  options: CountryField[];
};

type CountryChange = {
  binding: OfficeBinding;
  scope: [string];
  changes: [{ fieldId: string; values: string[]; missing: 'exclude' }];
};

export type OfficeCountryResult =
  | { status: 'question'; question: CountryQuestion }
  | { status: 'conflict'; question: CountryQuestion }
  | { status: 'proposal'; proposal: CountryChange }
  | { status: 'invalid' };

// The editor resolves this slice server-side on each call. An answer supplies
// identifiers only; it cannot provide candidate fields or broaden its scope.
export function proposeOfficeCountryChange(
  context: {
    binding: OfficeBinding;
    countryFields: readonly CountryField[];
  },
  answer?: unknown,
): OfficeCountryResult {
  const binding = officeBinding.safeParse(context.binding).data;
  const options = z
    .array(fieldOption)
    .min(1)
    .max(20)
    .safeParse(context.countryFields).data;
  if (
    !binding ||
    !options ||
    options.some(({ id }, index) => id !== context.countryFields[index].id) ||
    new Set(options.map(({ id }) => id)).size !== options.length
  )
    return { status: 'invalid' };

  const question: CountryQuestion = {
    id: createHmac('sha256', questionKey)
      .update(
        JSON.stringify([
          'office-country-choice-v1',
          binding,
          options.map(({ id }) => id).sort(),
        ]),
      )
      .digest('hex'),
    revision: binding.revision,
    prompt: 'Welches Land zählt?',
    options,
  };
  if (answer === undefined && options.length > 1)
    return { status: 'question', question };

  let fieldId = options[0].id;
  if (answer !== undefined) {
    const response = officeAnswer.safeParse(answer).data;
    if (!response) return { status: 'invalid' };
    if (response.revision !== binding.revision)
      return { status: 'conflict', question };
    if (
      response.questionId !== question.id ||
      !options.some(({ id }) => id === response.fieldId)
    )
      return { status: 'invalid' };
    fieldId = response.fieldId;
  }
  return {
    status: 'proposal',
    proposal: {
      binding,
      scope: [fieldId],
      changes: [{ fieldId, values: [...countryCodes], missing: 'exclude' }],
    },
  };
}
