import {Button} from '#components/ui/button';
import {Input} from '#components/ui/input';
import { useState } from 'react';
import { Panel } from './office-recipe-sources.js';
import { fields } from './office-templates.js';
import type { Kind } from './office-draft.js';
import type { Recipe, inspect } from './office-recipe.js';

export function RecipeProbe({
  draft,
  kind,
  apply,
  probe,
  correct,
}: {
  draft: Recipe;
  kind: Kind;
  apply: (v: Recipe['values']) => void;
  probe?: ReturnType<typeof inspect>;
  correct: (key: string) => void;
}) {
  const [panel, setPanel] = useState<'data' | 'trace'>();
  const [example, setExample] = useState('custom');
  const [input, setInput] = useState<Record<string, string>>({});
  const v = draft.values;
  const close = () => setPanel(undefined);
  const mail = kind !== 'chat' && v.startKind === 'E-Mail';
  const keys =
    kind === 'chat'
      ? ['questionText']
      : mail
        ? ['from', 'mailSubject', 'fileName', 'sampleCustomer']
        : v.startKind === 'Texteingabe'
          ? ['paste']
          : v.startKind === 'Zeitplan'
            ? ['date', 'time']
            : ['before', 'after'];
  const choices: Record<string, [string, Record<string, string>]> = {
    good: [
      'Passendes Muster',
      Object.fromEntries(keys.map((k) => [k, String(fields[k].def)])),
    ],
    ...(mail
      ? {
          wrongSender: ['Fremder Absender', { from: 'fremd@example.org' }] as [
            string,
            Record<string, string>,
          ],
          noPdf: ['Andere Datei', { fileName: 'Angebot.docx' }] as [
            string,
            Record<string, string>,
          ],
        }
      : {}),
    custom: [
      'Eigene Testdaten',
      Object.fromEntries(keys.map((k) => [k, String(v[k])])),
    ],
  };
  function select(id: string) {
    setExample(id);
    setInput({ ...choices.good[1], ...choices[id][1] });
  }
  return (
    <>
      <Button variant='ghost' data-office-action=''
        type='button'
        data-control-id='data'
        onClick={() => {
          select('custom');
          setPanel('data');
        }}
      >
        Testdaten
      </Button>
      <Button variant='ghost' data-office-action=''
        type='button'
        data-control-id='trace'
        disabled={!probe}
        onClick={() => setPanel('trace')}
      >
        Prüfspur
      </Button>
      {panel === 'data' && (
        <Panel title='Testdaten' close={close}>
          {Object.entries(choices).map(([id, [label]]) => (
            <Button variant='ghost' data-office-action=''
              type='button'
              key={id}
              data-control-id='case'
              data-id={id}
              aria-pressed={id === example}
              onClick={() => select(id)}
            >
              {label}
            </Button>
          ))}
          {keys.map((k) => (
            <label key={k}>
              {fields[k].label}
              <Input
                maxLength={2000}
                value={input[k]}
                readOnly={example !== 'custom'}
                onChange={(e) => setInput({ ...input, [k]: e.target.value })}
              />
            </label>
          ))}
          <Button variant='ghost' data-office-action=''
            type='button'
            onClick={() => {
              apply(input);
              close();
            }}
          >
            Testdaten übernehmen
          </Button>
        </Panel>
      )}
      {panel === 'trace' && probe && (
        <Panel title='Prüfspur' close={close}>
          <p>{probe.message}</p>
          {probe.trace.map(({ field, text }) => (
            <Button variant='ghost' data-office-action=''
              key={field}
              type='button'
              data-control-id='traceField'
              data-id={field}
              onClick={() => {
                close();
                correct(field);
              }}
            >
              {fields[field].label} · {text}
            </Button>
          ))}
        </Panel>
      )}
    </>
  );
}
