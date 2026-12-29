import { expect, it } from 'vitest';
import { officeReviewOutcomeText } from '../../client/locales/office-review-outcome.js';
import { readOutcome } from '../../client/pages/settings/office-business-outcome-values.js';
import type { CheckId } from '../../server/providers/crm/office-check-contract.js';
import { reviewEvidence } from '../../server/providers/crm/office-business-review.js';
import { practiceCases } from '../logic/helpers/coding06-cases.js';

const locales = ['de-DE', 'en-US', 'zh-CN'] as const;
const actions = [
  ['demometal-employer', /Sperre einhalten/u, /Keep the block/u, /维持联系禁令/u],
  [
    'demometal-project',
    /Offene Menge .* erfragen/u,
    /Ask for the outstanding quantity/u,
    /询问.*剩余数量/u,
  ],
  [
    'demometal-follow-up',
    /Keine Wiedervorlage zur Ansprache/u,
    /Do not create an outreach follow-up/u,
    /勿创建.*跟进事项/u,
  ],
  [
    'demometal-potenzial',
    /Branche und Teileklasse/u,
    /industry and part category/u,
    /行业和零件类别/u,
  ],
  [
    'akquise-ruecklauf',
    /Kontakt nicht ansprechen/u,
    /Do not contact/u,
    /勿联系/u,
  ],
  [
    'np-calloff',
    /Liefer- und Rechnungsrest je Position/u,
    /delivery and invoice balances by line/u,
    /逐项跟进待交货和待开票/u,
  ],
  [
    'np-visit-change',
    /Bestätigten Termin beibehalten/u,
    /Keep the confirmed appointment/u,
    /保留已确认日程/u,
  ],
  [
    'np-batch',
    /Qualitätsfreigabe separat/u,
    /quality approval separately/u,
    /另行办理质量批准/u,
  ],
  [
    'np-antwort',
    /Freigegebene Kundenkondition vor dem Entwurf.*Einkaufspreise intern/u,
    /approved customer terms before drafting.*purchase prices internal/u,
    /起草前.*采购价格仅限内部/u,
  ],
] as const satisfies readonly [CheckId, RegExp, RegExp, RegExp][];

it.each(actions)(
  'gives the computed %s branch an actionable next step in all three languages',
  async (check, ...expected) => {
    const source = JSON.stringify(practiceCases[check].source);
    const review = await reviewEvidence({ id: check, version: 1 }, source);
    if (!review) throw new Error('Review missing for ' + check);
    const { branch, result } = review.review;
    if (!result) throw new Error('Structured result missing for ' + check);
    for (const index of [0, 1, 2] as const) {
      const language = locales[index];
      const copy = officeReviewOutcomeText(language);
      const outcome = readOutcome(
        check,
        branch,
        result,
        language,
        copy.field,
        source,
      );
      if (!outcome) throw new Error('Outcome missing for ' + check);
      const [, action] = copy.guidance(
        outcome.additionalGuidance ?? outcome.guidance,
      );
      expect(action).toMatch(expected[index]);
    }
  },
);

it('keeps projected actions distinct when confirmation, identity or the basis for comparison is missing', () => {
  const { guidance } = officeReviewOutcomeText('de-DE');
  expect(guidance('projectMissing')[1]).toMatch(/Vorgangsnummer/u);
  expect(guidance('projectSelection')[1]).toMatch(/Vorgangsnummer und Datum/u);
  expect(guidance('campaignReview')[1]).toMatch(/erst nach Bestätigung/u);
  expect(guidance('campaignPaused')[1]).toMatch(/pausiert lassen/u);
  expect(guidance('followUpExisting')[1]).toMatch(/Keine zweite anlegen/u);
  expect(guidance('batchSelection')[1]).toMatch(/bestätigten Belegs/u);
  expect(guidance('offerIncomparable')[1]).toMatch(
    /Preisbasis, Einheit und Währung/u,
  );
  expect(guidance('offerTie')[1]).toMatch(/Internen Gleichstand/u);
});
