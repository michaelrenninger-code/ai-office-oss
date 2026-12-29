import '../../client/styles.css';
import '../../client/pages/settings/office-reference.css';
import '../../client/pages/settings/office-areas.css';
import '../../client/pages/settings/flow-workspace.css';
import { useState } from 'react';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { OfficeSteps } from '../../client/pages/settings/office-steps.js';
import { fresh, step } from '../../client/pages/settings/office-draft.js';
import de from '../../client/locales/de-DE.ts';

const definition = fresh('workflow').definition;
const agent = {
  ...step('Agent', 'Abgleich', 'Prüfer'),
  action: 'Lesen',
  agentSlot: 'aa11aa11aa11',
};
const decision = {
  ...step('Entscheidung', 'Anzahl'),
  no: 'Weiter',
  many: 'Weiter',
  unknown: 'Rückfrage',
  scope: ['Wert', 'Mailtext', 'Anhang', 'Beleg'],
};
const wait = step('Warten', 'Frist');
const ask = step('Rückfrage', 'Beleg');
const finish = step(
  'Zielaktion',
  'SehrLangeFachlicheZielbezeichnung'.repeat(7),
);
const designer = new URLSearchParams(location.search).has('designer');

export function Fixture() {
  const [steps, setSteps] = useState([agent, decision, wait, ask, finish]);
  const editor = (
    <OfficeSteps
      d={{ ...definition, steps }}
      designer={designer}
      agents={['Prüfer']}
      update={setSteps}
    />
  );
  return (
    <div className='office-surface pointer' data-workspace>
      {designer ? (
        <div id='dev12' className='p-3'>
          <div className='r-studio min-w-0'>{editor}</div>
        </div>
      ) : (
        <div id='f7' data-page8='flow' data-flow-editor>
          <div className='workspace7'>
            <div id='sheet7'>{editor}</div>
          </div>
        </div>
      )}
    </div>
  );
}

await renderWithApp(<Fixture />, {
  locale: 'de-DE',
  namespace: 'crm',
  application: { namespace: 'crm', resources: de },
  fetch: answerApi(({ method, path }) => {
    throw Error('Unexpected request: ' + method + ' ' + path);
  }),
});
