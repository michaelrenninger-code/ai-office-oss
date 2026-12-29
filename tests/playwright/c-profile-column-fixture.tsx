import '../../client/styles.css';
import { createRoot } from 'react-dom/client';
import type { OfficeClient } from '../../client/c-contract.js';
import Editor from '../../client/pages/profile-preview/Editor.js';

declare global {
  interface Window {
    columnReview: (body: unknown) => Promise<unknown>;
  }
}
const call = async <T,>(body: unknown) =>
  (await window.columnReview(body)) as T;
const unused = async () => {
  throw Error('Unexpected profile action');
};
const api: OfficeClient = {
  catalog: () => call({ action: 'catalog' }),
  developProfile: (scope, goal) =>
    call({
      action: 'reviewProfilePlan',
      scope,
      proposal: {
        name: goal,
        labels: [
          { key: 'stocks', kind: 'area', name: 'Bestand' },
          {
            key: 'mass',
            kind: 'field',
            name: 'Gewicht',
            related: ['stocks'],
            type: 'Ganzzahl',
            settings: {
              fieldEN: 'Weight',
              measure: {
                version: 1,
                original: 'kg',
                display: 't',
                precision: 3,
              },
            },
          },
          {
            key: 'stage',
            kind: 'field',
            name: 'Phase',
            related: ['stocks'],
            type: 'Auswahlliste',
            settings: {
              labels: ['Eingang', 'Geprüft'],
              initialLabels: ['Eingang'],
            },
          },
        ],
      },
    }),
  recheckProfile: (profile, context, columns) =>
    call({ action: 'recheckProfilePlan', profile, context, columns }),
  save: (profile, _operation, _origin, review) =>
    call({ action: 'save', profile, review }),
  list: unused,
  detail: unused,
  preview: unused,
  confirm: unused,
  undo: unused,
  later: unused,
  history: unused,
};
createRoot(document.getElementById('root')!).render(
  <Editor api={api} onDone={() => {}} />,
);
