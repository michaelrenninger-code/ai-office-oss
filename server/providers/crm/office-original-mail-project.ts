import {
  drawingNumber,
  evidenceLines,
  labelledValue,
} from './office-original-mail-evidence.js';

const revisionLabel =
  /^(?:Zeichnungs[ -]?(?:index|revision|rev\.?|stand)|Änderungs[ -]?(?:index|stand)|(?:Drawing|Dwg\.?)\s+(?:revision|rev\.?|index)|Index|Revision|Rev\.?)\s*[:：=]/iu;
const revisionValue = /^[a-z\d][a-z\d._-]{0,19}$/iu;
export function projectRequest(text: string, companyId: string, ref: string) {
  const lines = evidenceLines(text);
  const number = drawingNumber(lines);
  const revision = labelledValue(lines, revisionLabel, revisionValue);
  if (number && revision)
    return { companyId, drawingNumber: number, revision, ref };
}
