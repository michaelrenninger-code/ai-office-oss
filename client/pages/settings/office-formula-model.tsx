import {
  evaluateFormula,
  formula,
  formulaCurrencies,
  formulaInputUnit,
  type Formula,
} from '../../../server/providers/crm/office-formula.js';
import { compatibleUnits } from '../../../server/providers/crm/office-measure.js';
import type { officeFormulaText } from '../../locales/office-formula.js';
import type {
  Column,
  FieldOptions,
  NativeFormulaOperand,
} from './use-office-profile.js';

export const formulaUnits = ['scalar', ...compatibleUnits()] as const;
export const allFormulaUnits = [...formulaUnits, ...formulaCurrencies] as const;

export function formulaUnitName(
  unit: Formula['unit'],
  text: ReturnType<typeof officeFormulaText>,
) {
  return unit === 'scalar' || unit === 'piece' ? text(unit) : unit;
}

export const draftFormula: Formula = {
  version: 1,
  operator: 'add',
  left: '',
  right: '',
  result: 'decimal',
  unit: 'scalar',
  precision: 3,
  rounding: 'halfAwayFromZero',
};

export function formulaOptions(
  previous: FieldOptions | undefined,
  rule: Formula,
  role?: string,
): FieldOptions {
  return {
    fieldEN: previous?.fieldEN ?? '',
    visible: previous?.visible ?? [
      role === 'Eigentümer' ? 'Leitung' : 'Vertrieb',
    ],
    choices: '',
    currency: '',
    relation: '',
    mandatory: false,
    initial: '',
    recordValue: '',
    legacy: false,
    formula: rule,
  };
}

export function formulaOperand(field: Column): boolean {
  return (
    field.read &&
    !field.archived &&
    !field.protected &&
    (formulaInputUnit(field) !== undefined ||
      (field.type === 'Formel' &&
        !field.options?.currency &&
        formula.safeParse(field.options?.formula).success))
  );
}

export function readyFormula(
  field: Column,
  columns: readonly Column[],
  native: readonly NativeFormulaOperand[] = [],
) {
  const byId = new Map(columns.map((candidate) => [candidate.id, candidate]));
  const allowedNative = new Set<string>(native);
  const active = new Set<string>();
  const verified = new Set<string>();
  let requiredNative: string | undefined;
  function visit(id: string): boolean {
    if (allowedNative.has(id)) {
      if (requiredNative && requiredNative !== id) return false;
      requiredNative = id;
      return true;
    }
    if (verified.has(id)) return true;
    const candidate = byId.get(id);
    if (!candidate || !formulaOperand(candidate) || active.has(id))
      return false;
    const rule = candidate.options?.formula;
    if (rule) {
      active.add(id);
      if (!visit(rule.left) || !visit(rule.right)) return false;
      active.delete(id);
    }
    verified.add(id);
    return true;
  }
  if (!visit(field.id)) return false;
  const result = evaluateFormula(columns, field.id);
  return (
    result.ok ||
    result.error === 'missing' ||
    result.error === 'divisionByZero' ||
    (requiredNative !== undefined && result.error === 'unavailable')
  );
}
