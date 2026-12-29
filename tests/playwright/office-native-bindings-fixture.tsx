import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FlowRules } from '../../client/pages/settings/office-flow-rules.js';
import { Sources } from '../../client/pages/settings/office-recipe-sources.js';
import { begin } from '../../client/pages/settings/office-recipe.js';
import { templates } from '../../client/pages/settings/office-templates.js';
import type { ProfileRule } from '../../server/providers/crm/office-profile-rules.js';
import type { Definition } from '../../client/pages/settings/office-draft.js';
import '../../client/styles.css';

declare global {
  interface Window {
    nativeCase: {
      definition: Definition;
      rules: ProfileRule[];
      revision: number;
    };
    saveNative: (
      d: Definition,
      revision: number,
    ) => Promise<{ definition: Definition; revision: number }>;
  }
}
export function Fixture() {
  const [state, setState] = useState(window.nativeCase);
  const { revision, definition } = state;
  const draft = definition.recipe ?? begin(templates[0].groups[1].entries[0]);
  return (
    <main className='grid gap-3 p-3'>
      <FlowRules
        language='de-DE'
        ids={definition.ruleIds}
        rules={state.rules}
        select={(ids) =>
          setState({
            ...state,
            definition: {
              ...definition,
              ruleIds: ids.length ? ids : undefined,
              ruleStamp: undefined,
            },
          })
        }
      />
      <Sources
        draft={draft}
        update={(recipe) =>
          setState({ ...state, definition: { ...definition, recipe } })
        }
      />
      <button
        type='button'
        onClick={async () =>
          setState({
            ...state,
            ...(await window.saveNative(
              { ...definition, recipe: draft },
              revision,
            )),
          })
        }
      >
        Save V{revision + 1}
      </button>
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
