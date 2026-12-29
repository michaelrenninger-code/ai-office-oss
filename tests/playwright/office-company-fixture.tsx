import { createRoot } from 'react-dom/client';
import '../../client/styles.css';
import { CompanyChatEntry } from '../../client/components/crm/agent-chat/company-chat-entry.js';
import { FilterReview } from '../../client/pages/settings/office-filter-review.js';
import {
  fresh,
  sourceDefaults,
} from '../../client/pages/settings/office-draft.js';
const version = fresh('automation');
version.revision = 1;
version.sequence = 2;
version.definition.sourceSettings = {
  ...sourceDefaults,
  origin: 'Kunde',
  akView: '9',
  conditions: [],
  readTables: ['crm:crmCompanies'],
  parts: [],
  secondary: false,
};
createRoot(document.getElementById('root')!).render(
  <main className='max-w-md p-3 space-y-3'>
    <CompanyChatEntry
      companyId='company'
      name='Beispiel Vertrieb und Vertriebsgesellschaft mbH'
    />
    <FilterReview version={version} owner='owner' refresh={() => {}} />
  </main>,
);
