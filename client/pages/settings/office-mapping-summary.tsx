import {mappingOptions} from './office-mapping-options.js';
import {auditorText} from '../../locales/office-auditor.js';
import { useCrmText } from '../../components/crm/api.js';
import { boundFields } from './office-bound-fields.js';
import type { Version } from './office-draft.js';
import type { TableChoice } from './office-flows.js';
import { mappingLabel } from './office-mapping-label.js';
import type { Table } from './use-office-profile.js';

export function MappingSummary({
  version,
  tables,
  custom,
}: {
  version: Version;
  tables: TableChoice[];
  custom: Table[];
}) {
  const { text,language } = useCrmText();const menu=mappingOptions(tables,custom,false);const officeText=auditorText(language);
  return (
    <>
      {boundFields(version.definition, custom).map((m, index) => {
        // Profile IDs win even if a CRM table has exactly the same display name.
        const source = m.sourceBinding
          ? m.source
          : mappingLabel(tables, text, 'source', m.source, m.table);
        const reference = m.table + '.' + m.field;
        const target = m.binding
          ? reference
          : mappingLabel(tables, text, 'field', m.field, m.table, reference);
        const label=(side:'source'|'field',fallback:string)=>{
          const state=menu.bindingState(side,m);
          if(state?.status==='typeChanged')return state.label+' · '+officeText('typeChanged');
          return state?.status==='unavailable'?text('fieldUnavailable'):state?.label||fallback||text('fieldUnavailable');
        }
        // Positions are stable within each immutable version.
        const key = JSON.stringify([version.flowId, version.revision, index]);
        return (
          <p key={key}>
            {label('source',source)} →{' '}
            {label('field',m.table && m.field ? target : '')}
          </p>
        );
      })}
    </>
  );
}
