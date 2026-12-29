import { OfficeSelect } from '#components/office/OfficeSelect';
import { ReadingDisclosure } from './office-reading-disclosure.js';
import {
  currencyPrecision,
  evaluateFormula,
  formulaInputUnit,
  nativeOperands,
  type Formula,
  type FormulaResult,
} from '../../../server/providers/crm/office-formula.js';
import { officeFormulaText } from '../../locales/office-formula.js';
import {
  allFormulaUnits,
  draftFormula,
  formulaOperand,
  formulaUnitName,
  formulaUnits,
  readyFormula,
} from './office-formula-model.js';
import {
  FormulaCurrencyRate,
  FormulaCurrencyRates,
} from './office-formula-currency-rate.js';
import type { Column, NativeFormulaOperand } from './use-office-profile.js';

type Locale = string | undefined;
const operators = ['add', 'subtract', 'multiply', 'divide'] as const;

export function FormulaValue({
  result,
  locale,
}: {
  result: FormulaResult;
  locale: Locale;
}) {
  const text = officeFormulaText(locale);
  if (!result.ok) {
    return (
      <p
        role='status'
        className='min-w-0 rounded-md bg-muted/40 p-3 wrap-anywhere'
      >
        {text(result.error === 'unit' ? 'unitMismatch' : result.error)}
      </p>
    );
  }
  const decimal =
    currencyPrecision(result.unit) === undefined
      ? result.value.replace(/(\.\d*?[1-9])0+$|\.0+$/u, '$1')
      : result.value;
  const value = locale?.startsWith('de') ? decimal.replace('.', ',') : decimal;
  const unit =
    result.unit === 'scalar' ? '' : ' ' + formulaUnitName(result.unit, text);
  return (
    <>
      <output
        data-office-cluster='info'
        className='block min-w-0 font-semibold tabular-nums wrap-anywhere'
        aria-label={text('result')}
      >
        {result.rounded && '≈ '}
        {value}
        {unit}
      </output>
      {result.rounded && (
        <ReadingDisclosure data-office-cluster='info' label={text('exact')}>
          <p className='tabular-nums wrap-anywhere'>
            {result.numerator}/{result.denominator}
            {unit}
          </p>
        </ReadingDisclosure>
      )}
      {result.currencyRates && (
        <FormulaCurrencyRates
          data-office-cluster='panel'
          locale={locale}
          rates={result.currencyRates}
        />
      )}
    </>
  );
}

export function FormulaField({
  field,
  columns,
  locale,
  aliases,
  disabled,
  legacy,
  native = [],
  change,
}: {
  field: Column;
  columns: readonly Column[];
  locale: Locale;
  aliases?: Readonly<Record<string, string>>;
  disabled?: boolean;
  legacy?: boolean;
  native?: readonly NativeFormulaOperand[];
  change: (rule: Formula) => void;
}) {
  const text = officeFormulaText(locale);
  const supplied = field.options?.formula;
  const rule = supplied ?? draftFormula;
  const fixedPrecision = currencyPrecision(rule.unit);
  const operands = columns.filter(
    (column) => column.id !== field.id && formulaOperand(column),
  );
  const allowedNative = nativeOperands.filter((operand) =>
    native.includes(operand),
  );
  const choices = [
    ...operands.map((column) => ({
      id: column.id,
      name: aliases?.[column.id] ?? column.name,
    })),
    ...allowedNative.map((id) => ({ id, name: text(id) })),
  ];
  const boundUnits = new Set(
    operands.map(
      (column) => column.options?.formula?.unit ?? formulaInputUnit(column),
    ),
  );
  const canSetRate =
    rule.currencyRate ||
    allowedNative.length > 0 ||
    [...boundUnits].some(
      (unit) => unit && currencyPrecision(unit) !== undefined,
    );
  const units = allowedNative.length
    ? allFormulaUnits
    : allFormulaUnits.filter(
        (unit) =>
          unit === rule.unit ||
          boundUnits.has(unit) ||
          unit === rule.currencyRate?.to ||
          formulaUnits.some((base) => base === unit),
      );
  const result =
    rule.left && rule.right ? evaluateFormula(columns, field.id) : undefined;
  const needsOriginal =
    result &&
    !result.ok &&
    result.error === 'unavailable' &&
    readyFormula(field, columns, allowedNative);
  return (
    <fieldset
      disabled={disabled}
      className='grid min-w-0 gap-4 rounded-lg border border-transparent bg-muted/30 p-3 sm:p-4'
    >
      <legend className='px-1 font-semibold'>{text('title')}</legend>
      {legacy && !supplied && <p>{text('legacy')}</p>}
      <div
        className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3'
        data-office-cluster='field'
      >
        {(['left', 'right'] as const).map((side) => {
          const selected = rule[side];
          const unavailable = Boolean(
            selected && !choices.some(({ id }) => id === selected),
          );
          return (
            <OfficeSelect
              key={side}
              label={text(side)}
              placeholder={text('pick')}
              disabled={disabled}
              value={selected}
              onChange={(value) => change({ ...rule, [side]: value })}
              options={
                unavailable
                  ? [
                      ...choices,
                      {
                        id: selected,
                        name: text('unavailableOperand'),
                        disabled: true,
                      },
                    ]
                  : choices
              }
            />
          );
        })}
        <OfficeSelect
          label={text('operator')}
          placeholder={text('operator')}
          clearable={false}
          disabled={disabled}
          value={rule.operator}
          onChange={(value) => {
            const operator = operators.find((id) => id === value);
            if (operator) change({ ...rule, operator });
          }}
          options={operators.map((id) => ({ id, name: text(id) }))}
        />
        <OfficeSelect
          label={text('unit')}
          placeholder={text('unit')}
          clearable={false}
          disabled={disabled}
          value={rule.unit}
          onChange={(value) => {
            const unit = units.find((id) => id === value);
            if (unit)
              change({
                ...rule,
                unit,
                precision: currencyPrecision(unit) ?? rule.precision,
              });
          }}
          options={units.map((id) => ({ id, name: formulaUnitName(id, text) }))}
        />
        <OfficeSelect
          label={text('precision')}
          placeholder={text('precision')}
          clearable={false}
          disabled={disabled || fixedPrecision !== undefined}
          value={String(rule.precision)}
          onChange={(value) => change({ ...rule, precision: Number(value) })}
          options={Array.from({ length: 13 }, (_, index) => {
            const id = String(index);
            return { id, name: id };
          })}
        />
      </div>
      {canSetRate && (
        <FormulaCurrencyRate
          data-office-cluster='field'
          key={field.id}
          locale={locale}
          disabled={disabled}
          value={rule.currencyRate}
          change={(rate) => {
            if (
              !rate ||
              (rule.operator === 'divide' && rule.unit === 'scalar')
            ) {
              change({ ...rule, currencyRate: rate });
              return;
            }
            change({
              ...rule,
              currencyRate: rate,
              unit: rate.to,
              precision: currencyPrecision(rate.to)!,
            });
          }}
        />
      )}
      {needsOriginal ? (
        <p role='status' className='wrap-anywhere rounded-md bg-muted/40 p-3'>
          {text('nativePreview')}
        </p>
      ) : (
        result && (
          <div
            className='grid min-w-0 gap-2 border-t border-border pt-3'
            data-office-cluster='info'
          >
            <FormulaValue
              data-office-cluster='info'
              result={result}
              locale={locale}
            />
          </div>
        )
      )}
    </fieldset>
  );
}

export function FormulaResults({
  columns,
  results,
  aliases,
  locale,
}: {
  columns: readonly Column[];
  results?: Readonly<Record<string, FormulaResult>>;
  aliases?: Readonly<Record<string, string>>;
  locale: Locale;
}) {
  const text = officeFormulaText(locale);
  const checked = columns.flatMap((column) =>
    column.type === 'Formel' &&
    column.read &&
    !column.protected &&
    !column.archived &&
    results?.[column.id]
      ? [{ column, result: results[column.id] }]
      : [],
  );
  if (!checked.length) return null;
  return (
    <section
      aria-label={text('results')}
      className='grid min-w-0 gap-3 wrap-anywhere'
    >
      <h3 className='font-semibold'>{text('results')}</h3>
      <dl className='grid min-w-0 divide-y divide-border rounded-lg border border-border bg-card'>
        {checked.map(({ column, result }) => (
          <div
            key={column.id}
            className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] items-start gap-2 px-4 py-3'
            data-office-cluster='info'
          >
            <dt className='font-medium'>
              {aliases?.[column.id] ?? column.name}
            </dt>
            <dd className='grid min-w-0 gap-2'>
              <FormulaValue
                data-office-cluster='info'
                result={result}
                locale={locale}
              />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
