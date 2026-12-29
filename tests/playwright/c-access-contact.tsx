import '../../client/styles.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import Assignment from '../../client/pages/assignment-preview/index.js';
document.documentElement.lang = 'de-DE';
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient()}>
    <Assignment />
  </QueryClientProvider>,
);
