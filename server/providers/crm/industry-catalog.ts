/** Shared industrial taxonomy, aligned to DEMOMETAL NEXT V15 BRANCHEN/FIRMEN D.
 * Native CRM identifiers are stable. Existing broad industries remain valid.
 * This module is shared by the existing CRM select and the acquisition view.
 * No table, database constraint, stored value or lifecycle is altered. */
export const INDUSTRIAL_INDUSTRIES = [
  { code: 'automotive', sourceCode: 'BR01', de: 'Automotive', en: 'Automotive', zh: '汽车', group: 'Mobilität' },
  { code: 'hydraulics', sourceCode: 'BR02', de: 'Hydraulik', en: 'Hydraulics', zh: '液压技术', group: 'Fluidtechnik' },
  { code: 'fastenerTechnology', sourceCode: 'BR04', de: 'Verbindungstechnik', en: 'Fastening technology', zh: '紧固与连接技术', group: 'Fertigung' },
  { code: 'metalworking', sourceCode: 'BR05', de: 'Metallverarbeitung', en: 'Metalworking', zh: '金属加工', group: 'Fertigung' },
  { code: 'plasticsAndAerospace', sourceCode: 'BR06', de: 'Kunststofftechnik & Luftfahrt', en: 'Plastics engineering & aerospace', zh: '塑料工程与航空航天', group: 'Fertigung' },
  { code: 'pneumaticsAndAutomation', sourceCode: 'BR07', de: 'Pneumatik & Automation', en: 'Pneumatics & automation', zh: '气动与自动化', group: 'Fluidtechnik' },
  { code: 'pumpsAndValves', sourceCode: 'BR08', de: 'Pumpen & Armaturen', en: 'Pumps & valves', zh: '泵与阀门', group: 'Fluidtechnik' },
  { code: 'heatingAndClimate', sourceCode: 'BR09', de: 'Heizung & Klima', en: 'Heating & climate control', zh: '供暖与空调', group: 'Energie & Gebäude' },
  { code: 'toolsAndAssembly', sourceCode: 'BR10', de: 'Werkzeug & Montage', en: 'Tools & assembly', zh: '工具与装配', group: 'Fertigung' },
  { code: 'constructionAndAgriculturalMachinery', sourceCode: 'BR11', de: 'Bau- & Landmaschinen', en: 'Construction & agricultural machinery', zh: '工程与农业机械', group: 'Mobilität' },
  { code: 'mechanicalAndPlantEngineering', sourceCode: 'BR12', de: 'Maschinen- & Anlagenbau', en: 'Mechanical & plant engineering', zh: '机械与成套设备工程', group: 'Fertigung' },
  { code: 'motorsAndDrives', sourceCode: 'BR13', de: 'Motoren & Antriebe', en: 'Motors & drives', zh: '电机与传动', group: 'Fertigung' },
  { code: 'energyTechnology', sourceCode: 'BR14', de: 'Energietechnik', en: 'Energy technology', zh: '能源技术', group: 'Energie & Gebäude' },
  { code: 'buildingAndFittings', sourceCode: 'BR15', de: 'Bau & Beschläge', en: 'Building & hardware', zh: '建筑与五金配件', group: 'Energie & Gebäude' },
  { code: 'switchgearAndEnclosures', sourceCode: 'BR16', de: 'Schaltschränke & Gehäuse', en: 'Switch cabinets & enclosures', zh: '开关柜与外壳', group: 'Energie & Gebäude' },
  { code: 'railAndSpecialVehicles', sourceCode: 'BR17', de: 'Schienen- & Spezialfahrzeuge', en: 'Rail & special vehicles', zh: '轨道与特种车辆', group: 'Mobilität' },
  { code: 'industryToClarify', sourceCode: 'BR20', de: 'Branche zu klären', en: 'Industry to clarify', zh: '行业待核实', group: 'Prüfung' },
] as const;

export const ARCHIVED_INDUSTRY = 'Archiviert';
export const INDUSTRIAL_INDUSTRY_CODES = INDUSTRIAL_INDUSTRIES.map(({ code }) => code);
type IndustryEntry = (typeof INDUSTRIAL_INDUSTRIES)[number];

const normalized = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase('de');
export function industrialIndustry(value: string): IndustryEntry | undefined {
  const key = normalized(value);
  // One documented alias only; do not infer an industry from a description.
  if (key === 'verbindungselemente') return INDUSTRIAL_INDUSTRIES[2];
  return INDUSTRIAL_INDUSTRIES.find((entry) =>
    [entry.code, entry.sourceCode, entry.de].some((candidate) => normalized(candidate) === key),
  );
}
export function industrialIndustryLabel(value: string, language = 'de'): string | undefined {
  const entry = industrialIndustry(value);
  if (!entry) return undefined;
  return language.startsWith('de') ? entry.de : language.startsWith('zh') ? entry.zh : entry.en;
}
/** Native options and source labels converge on the same research grouping. */
export function researchIndustry(value: string): string {
  return industrialIndustry(value)?.de ?? (value.trim() || 'Branche zu klären');
}
/** Only the archive marker is a source-state, not a native industry. */
export function activeResearchIndustries(rows: readonly { industry: string }[]): string[] {
  return [...new Set([
    ...INDUSTRIAL_INDUSTRIES.map((entry) => entry.de),
    ...rows.map((row) => researchIndustry(row.industry)).filter((industry) => industry !== ARCHIVED_INDUSTRY),
  ])].sort((a, b) => a.localeCompare(b, 'de'));
}

/** A mandate stores immutable source evidence. Do not resurrect a cleared
 * native field. Preserve archive state and non-native source categories. */
export function currentResearchIndustry(
  native: string,
  source: string,
  nativeOptions: readonly string[],
): string {
  if (source === ARCHIVED_INDUSTRY) return source;
  if (native.trim()) return researchIndustry(native);
  const mapped = industrialIndustry(source) || nativeOptions.includes(source);
  return researchIndustry(mapped ? '' : source);
}
