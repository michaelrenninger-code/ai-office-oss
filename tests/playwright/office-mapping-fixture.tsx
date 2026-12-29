import { useState } from 'react';
import { createRoot } from 'react-dom/client';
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
  } as typeof base);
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
            Rename fixture field
          </button>
          <button type='button' onClick={() => setChanged(true)}>
            Change fixture field type
          </button>
          <button type='button' onClick={() => setRevoked(true)}>
            Revoke fixture field permissions
          </button>
          <output hidden>{JSON.stringify(d.mapping)}</output>
        </div>
      </div>
    </FieldLabels.Provider>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
