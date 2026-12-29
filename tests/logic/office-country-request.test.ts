import { expect, it } from 'vitest';
import { requestedCountries } from '../../client/pages/settings/office-country-request.js';

const allowed = ['FR', 'JP', 'CH', 'AT'];
it.each([
  ['de-DE', 'nur Japan und Frankreich'],
  ['de-AT', ' Nur  JP, FR '],
  ['en-US', 'Japan and France only'],
  ['zh-CN', '仅限日本和法国'],
])('prepares an editable subset in %s', (lang, text) => {
  expect(requestedCountries(text, lang, allowed)).toEqual(['JP', 'FR']);
});

it.each([
  'nur JP, Japan',
  'nur JP,',
  'nur JP und DE',
  'nur JP und FR oder alle',
  'JP',
  'nur JP,FR,AT,CH',
  'nur JP; dann senden',
  'nur Japan, ausser Tokio',
  'nur JP und FR und JP',
])('refuses partial or ambiguous commands: %s', (text) => {
  expect(requestedCountries(text, 'de', allowed)).toBeUndefined();
});
