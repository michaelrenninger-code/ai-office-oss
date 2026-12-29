import '../../client/styles.css';
import { useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { renderWithApp, answerApi } from '@nocobase/app-testing/client';
import { FormulaField } from '../../client/pages/settings/office-formula-field.js';
import { FormulaReport } from '../../client/pages/settings/office-formula-report.js';
import { MeasureOptions } from '../../client/pages/settings/office-measurement.js';
import { Button } from '../../client/components/ui/button.js';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '../../client/components/ui/dialog.js';
import de from '../../client/locales/de-DE.ts';

const id = (number) =>
  '7f564b70-bb2f-4dc5-9dba-' + String(number).padStart(12, '0');
const [profileId, tableId, fieldId, recordId, weightId, additionId, zeroId] = [
  1, 2, 3, 4, 5, 6, 7,
].map(id);
const weight = {
  id: weightId,
  name: 'Liefergewicht',
  type: 'Dezimalzahl',
  read: true,
  options: {
    recordValue: '399,9',
    initial: '',
    measure: { version: 1, original: 'kg', display: 'kg', precision: 3 },
  },
};
const extra = {
  ...weight,
  id: additionId,
  name: 'Ergänzung',
  options: {
    ...weight.options,
    recordValue: '0,6',
    measure: { ...weight.options.measure, original: 't', display: 't' },
  },
};
const zero = {
  ...weight,
  id: zeroId,
  name: 'Leeres Gewicht',
  options: { ...weight.options, recordValue: '0' },
};
const initial = {
  version: 1,
  left: weightId,
  right: additionId,
  operator: 'add',
  unit: 't',
  result: 'decimal',
  rounding: 'halfAwayFromZero',
  precision: 3,
};
export function Fixture() {
  const { search } = useLocation();
  const [formula, setFormula] = useState(initial);
  const [measure, setMeasure] = useState(weight.options);
  const generation = useRef(0);
  const [position, setPosition] = useState();
  const field = {
    id: fieldId,
    name: 'Gesamtgewicht',
    type: 'Formel',
    read: true,
    options: { formula },
  };
  return (
    <div className='mx-auto grid max-w-6xl min-w-0 gap-4 p-4'>
      <h1 className='text-lg font-semibold'>Synthetische Mengen</h1>
      {search === '?record' ? (
        <section aria-label='Lieferung A'>
          <h2>Lieferung A</h2>
          <Link to='/formeln'>Zurück zum Bericht</Link>
        </section>
      ) : (
        <>
          <Dialog>
            <DialogTrigger
              render={
                <Button
                  type='button'
                  variant='outline'
                  className='min-h-11 justify-self-start'
                />
              }
            >
              Formel bearbeiten
            </DialogTrigger>
            <DialogContent
              className='max-h-[90dvh] w-[calc(100%-1rem)] overflow-auto sm:max-w-4xl'
              data-office-region='formula-editor'
            >
              <DialogTitle>Gesamtgewicht</DialogTitle>
              <FormulaField
                field={field}
                columns={[weight, extra, zero, field]}
                locale='de-DE'
                change={setFormula}
              />
              <fieldset className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3'>
                <legend>Maßeinheiten</legend>
                <MeasureOptions
                  type='Dezimalzahl'
                  options={measure}
                  originalLocked
                  change={setMeasure}
                />
              </fieldset>
            </DialogContent>
          </Dialog>
          <FormulaReport
            standalone
            tableId={tableId}
            profileId={profileId}
            locale='de-DE'
            accessGeneration={generation}
            records={{
              allowedTables: [tableId],
              revision: 1,
              applied: position,
              remember: setPosition,
              recordLink: () => '?record',
            }}
          />
        </>
      )}
    </div>
  );
}

let unavailableOnReturn = false;
await renderWithApp(<Fixture />, {
  route: location.pathname,
  locale: 'de-DE',
  namespace: 'crm',
  application: { namespace: 'crm', resources: de },
  fetch: answerApi(({ method, path, query }) => {
    if (
      method !== 'GET' ||
      path !== 'systemSettings/officeProfile/formulaResults'
    )
      throw Error(method + ' ' + path);
    if (query?.search === 'Rechte entzogen')
      return Response.json(
        { error: { message: 'Synthetic access withdrawn' } },
        { status: 403 },
      );
    const row = {
      tableId,
      fieldId,
      recordId,
      recordRevision: 1,
      tableName: 'Lieferübersicht',
      fieldName: 'Gesamtgewicht',
      recordName: 'Lieferung A',
      result: {
        ok: true,
        value: '1.000',
        unit: 't',
        rounded: true,
        numerator: '9999',
        denominator: '10000',
      },
    };
    const rows =
      query?.search === 'Kein Treffer' ||
      (query?.search === 'Entfallen' && unavailableOnReturn)
        ? []
        : [row];
    if (query?.search === 'Entfallen') unavailableOnReturn = true;
    return {
      data: {
        profileId,
        revision: 1,
        canExport: false,
        count: rows.length,
        groups: rows.length ? [{ unit: 't', count: 1 }] : [],
        rows,
      },
    };
  }),
});
