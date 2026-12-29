import { expect, it } from 'vitest';

import type { Workplace } from '../../client/locales/office-workplace.js';
import {
  fresh,
  sourceDefaults,
} from '../../client/pages/settings/office-draft.js';
import type { OfficeOriginalAnchor } from '../../client/pages/settings/office-original-picker.js';
import {
  calculationVersions,
  workplaceVersions,
} from '../../client/pages/settings/office-start-options.js';

function setup() {
  const campaign = fresh('workflow');
  campaign.active = true;
  campaign.revision = 3;
  campaign.sequence = 4;
  campaign.definition.businessCheck = { id: 'akquise-ruecklauf', version: 1 };
  campaign.definition.sourceSettings = {
    ...sourceDefaults,
    akView: '5',
    origin: 'E-Mail',
  };
  const drawing = fresh('workflow');
  drawing.definition = {
    ...campaign.definition,
    businessCheck: { id: 'demometal-project', version: 1 },
  };
  drawing.active = true;
  drawing.revision = 3;
  drawing.sequence = 4;
  return { campaign, drawing };
}

const company: OfficeOriginalAnchor = {
  context: { entity: 'companies', id: 'f48c2058-4efb-4430-b031-066f961ea182' },
};
const contact: OfficeOriginalAnchor = {
  context: { entity: 'contacts', id: '803543da-15c2-407d-b0da-d09b553ac854' },
};
const mail: OfficeOriginalAnchor = {
  mail: { accountId: 'message-owner', messageId: 'message-id' },
};

it.each<{
  place: Workplace;
  anchor?: OfficeOriginalAnchor;
  result: 'campaign' | 'both' | 'empty';
}>([
  { place: 'inbox', result: 'campaign' },
  { place: 'acquisition', result: 'campaign' },
  { place: 'acquisition', anchor: company, result: 'campaign' },
  { place: 'companies', anchor: company, result: 'campaign' },
  { place: 'companies', anchor: contact, result: 'campaign' },
  { place: 'companies', result: 'empty' },
  { place: 'today', result: 'campaign' },
  { place: 'mail', anchor: mail, result: 'both' },
  { place: 'calendar', result: 'empty' },
])(
  'places campaign in $place with its exact anchor and reveals project only from Mail',
  ({ place, anchor, result }) => {
    const { campaign, drawing } = setup();
    const expected =
      result === 'both'
        ? [campaign, drawing]
        : result === 'campaign'
          ? [campaign]
          : [];
    expect(
      workplaceVersions([campaign, drawing], place, undefined, anchor),
    ).toEqual(expected);
  },
);

it('keeps current active versions in Today and refuses overlapping approved definitions', () => {
  const { campaign, drawing } = setup();
  expect(calculationVersions([campaign, drawing])).toEqual([campaign, drawing]);
  expect(
    workplaceVersions([campaign, { ...campaign, revision: 2 }], 'inbox'),
  ).toEqual([]);
  expect(
    workplaceVersions([campaign], 'companies', 'other-profile', company),
  ).toEqual([]);
});
