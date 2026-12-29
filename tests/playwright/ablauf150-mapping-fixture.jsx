import { useState } from 'react';
import { renderWithApp, answerApi } from '@nocobase/app-testing/client';
import de from '../../client/locales/de-DE.ts';
import '../../client/styles.css';
import '../../client/pages/settings/office-areas.css';
import '../../client/pages/settings/office-reference.css';
import { Mapping } from '../../client/pages/settings/office-mapping.js';
import { fresh } from '../../client/pages/settings/office-draft.js';
import { FieldLabels } from '../../client/components/crm/field-label-state.js';

const base = fresh('workflow').definition;
const ref = { table: 'stock', field: 'amount', type: 'Ganzzahl' };
const field = {
  id: ref.field,
  type: ref.type,
  read: true,
  write: true,
  name: 'Menge',
};
const alias = { revision: 1, label: 'Sparte', changedAt: '2026-12-26' };
export function Fixture() {
  const [renamed, setRenamed] = useState(false);
  const [changed, setChanged] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const [d, setD] = useState({
    ...base,
    mapping: [
      {
        source: 'Lager.Menge',
        table: 'Lager',
        field: 'Menge',
        binding: ref,
        sourceBinding: ref,
      },
    ],
  });
  const custom = [
    {
      id: ref.table,
      kind: 'Eigene Tabelle',
      name: 'Lager',
      fields: [
        {
          ...field,
          name: renamed ? 'Anzahl' : 'Menge',
          type: changed ? 'Text' : field.type,
          read: !revoked,
          write: !revoked,
        },
        { ...field, id: 'other', name: renamed ? 'Menge' : 'Artikel' },
      ],
    },
  ];
  return (
    <FieldLabels.Provider
      value={{
        user: 'reader',
        labels: { 'companies.industry': alias, 'companies.city': alias },
        busy: false,
        update: async () => {},
      }}
    >
      <div className='office-surface office-settings'>
        <div id='dev12'>
          <Mapping
            d={d}
            tables={[
              {
                entity: 'companies',
                name: 'crmCompanies',
                read: ['industry', 'city'],
                update: ['city'],
              },
            ]}
            custom={custom}
            proof={false}
            patch={(diff) => setD({ ...d, ...diff })}
          />
          <button type='button' onClick={() => setRenamed(true)}>
            Testfeld umbenennen
          </button>
          <button type='button' onClick={() => setChanged(true)}>
            Datentyp im Test ändern
          </button>
          <button type='button' onClick={() => setRevoked(true)}>
            Feldrecht im Test entziehen
          </button>
          <output hidden>{JSON.stringify(d.mapping)}</output>
        </div>
      </div>
    </FieldLabels.Provider>
  );
}
await renderWithApp(<Fixture />, {
  locale: 'de-DE',
  namespace: 'crm',
  application: { namespace: 'crm', resources: de },
  fetch: answerApi(({ method, path }) => {
    throw Error(method + ' ' + path);
  }),
});
