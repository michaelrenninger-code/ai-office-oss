import {test} from 'vitest';
import assert from 'node:assert/strict';
import {
  INDUSTRIAL_INDUSTRY_CODES, INDUSTRIAL_INDUSTRIES,
  ARCHIVED_INDUSTRY, industrialIndustry, industrialIndustryLabel, researchIndustry,
  activeResearchIndustries, currentResearchIndustry,
} from '../../server/providers/crm/industry-catalog.ts';

const expected = [
  'Automotive','Hydraulik','Verbindungstechnik','Metallverarbeitung',
  'Kunststofftechnik & Luftfahrt','Pneumatik & Automation','Pumpen & Armaturen',
  'Heizung & Klima','Werkzeug & Montage','Bau- & Landmaschinen',
  'Maschinen- & Anlagenbau','Motoren & Antriebe','Energietechnik','Bau & Beschläge',
  'Schaltschränke & Gehäuse','Schienen- & Spezialfahrzeuge','Branche zu klären',
];
test('all Google V15 industry labels are represented exactly once', () => {
  assert.deepEqual(INDUSTRIAL_INDUSTRIES.map(x => x.de), expected);
  assert.equal(new Set(INDUSTRIAL_INDUSTRY_CODES).size, expected.length);
  for (const industry of INDUSTRIAL_INDUSTRIES) {
    assert.equal(industrialIndustry(industry.de)?.code, industry.code);
    assert.equal(industrialIndustry(industry.sourceCode)?.code, industry.code);
    assert.equal(researchIndustry(industry.code), industry.de);
    assert.equal(industrialIndustryLabel(industry.code, 'de-DE'), industry.de);
  }
  assert.equal(industrialIndustry('Verbindungselemente')?.code,'fastenerTechnology');
});
test('empty sectors are visible; archive is explicitly not an active industry', () => {
  const labels = activeResearchIndustries([{industry:'hydraulics'},{industry:'Hydraulik'},
    {industry:'customIndustry'},{industry:ARCHIVED_INDUSTRY}]);
  assert.equal(labels.filter(x=>x==='Hydraulik').length,1);
  assert.ok(expected.every(x=>labels.includes(x)));
  assert.ok(labels.includes('customIndustry'));
  assert.ok(!labels.includes(ARCHIVED_INDUSTRY));
  assert.equal(industrialIndustry(ARCHIVED_INDUSTRY),undefined);
});
test('unknown or native general industries are not silently reclassified', () => {
  assert.equal(industrialIndustry('manufacturing'),undefined);
  assert.equal(researchIndustry('manufacturing'),'manufacturing');
  assert.equal(researchIndustry(''),'Branche zu klären');
});

test('current CRM industry drives active research while archive and source evidence remain distinct', () => {
  const industry = (native, source) => currentResearchIndustry(native, source, ['manufacturing']);
  assert.equal(industry('hydraulics', 'Verbindungstechnik'), 'Hydraulik');
  assert.equal(industry('', 'Hydraulik'), 'Branche zu klären');
  assert.equal(industry('', 'manufacturing'), 'Branche zu klären');
  assert.equal(industry('', 'Special source'), 'Special source');
  assert.equal(industry('hydraulics', ARCHIVED_INDUSTRY), ARCHIVED_INDUSTRY);
});
