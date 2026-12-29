/// <reference types="vite/client" />
import { createRoot } from 'react-dom/client';
import '../../client/styles.css';
import '../../client/pages/settings/office-reference.css';
import { EvidenceReview } from '../../client/pages/settings/office-beleg-review.js';
import type { Version } from '../../client/pages/settings/office-draft.js';

const query = new URLSearchParams(location.search);
const version = {
  flowId: query.get('flow'),
  sequence: 1,
  revision: 1,
  definition: { profileId: query.get('profile'), goals: ['O3'] },
} as Version;
createRoot(document.getElementById('root')!).render(
  <main className='office-surface mx-auto max-w-[70rem] p-3'>
    <div className='office-island office-settings r14-trial'>
      <EvidenceReview version={version} />
    </div>
  </main>,
);
