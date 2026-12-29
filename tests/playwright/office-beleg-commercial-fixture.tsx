/// <reference types="vite/client" />
import { createRoot } from 'react-dom/client';
import '../../client/styles.css';
import { PriceProposal } from '../../client/pages/settings/office-beleg-price-review.js';
import { commercialPrice } from '../fixtures/office-beleg-commercial.js';

createRoot(document.getElementById('root')!).render(
  <main className='mx-auto min-w-0 p-4'>
    <PriceProposal
      language='de-DE'
      item={{
        ...commercialPrice,
        deliverySources: commercialPrice.deliverySources?.map((entry) => ({
          ...entry,
          id: 'Teilbeleg-' + 'langeKennung'.repeat(12),
        })),
      }}
    />
  </main>,
);
