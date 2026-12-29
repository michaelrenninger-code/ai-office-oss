import { useLayoutEffect, useRef } from 'react';
import { Button } from '#components/ui/button';
import type { officeAgentEditorText } from '../../locales/office-agent-editor.js';
import { agentComparison, type AgentConflict } from './office-agent-editor.js';

type Text = ReturnType<typeof officeAgentEditorText>;

const visibleFields = [
  'Name',
  'Aufgabe',
  'Modell',
  'Anweisung',
  'Skills',
  'Werkzeuge',
  'Aktionen',
  'Wissen',
  'Tabellen',
];

export function AgentConflictPanel({
  conflict,
  text,
  resume,
  saveAsNew,
  cancelArchive,
}: {
  conflict: AgentConflict;
  text: Text;
  resume: () => void;
  saveAsNew: () => void;
  cancelArchive: () => void;
}) {
  const {
    current,
    attempt: { command, base },
    copying,
  } = conflict;
  const notice = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => notice.current?.focus(), [conflict]);
  const previous = copying ? base.source : base.target;
  const { baseline, latest, mine } = agentComparison(conflict);
  const changed = visibleFields.filter(
    (field) =>
      baseline[field] !== latest[field] || mine[field] !== latest[field],
  );
  return (
    <section
      className='min-w-0 wrap-anywhere office-island office-settings space-y-3 rounded-lg border p-3'
      aria-label={text.comparing}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && command.action === 'archive') {
          event.stopPropagation();
          cancelArchive();
        }
      }}
    >
      <p ref={notice} tabIndex={-1} role='alert'>
        {text.conflict}
      </p>
      <p>
        {text.base} · {previous ? 'V' + previous.revision : text.missing}
        {' → '}
        {text.current} · {current ? 'V' + current.revision : text.missing}
        {current?.archived && ' · ' + text.archived}
      </p>
      {changed.length ? (
        <dl className='space-y-2'>
          {changed.map((field) => (
            <div key={field} className='break-words whitespace-pre-wrap'>
              <dt className='font-medium'>{field}</dt>
              <dd>
                {text.base} · {baseline[field] || '—'}
              </dd>
              <dd>
                {text.current} · {latest[field] || '—'}
              </dd>
              {command.action === 'save' && (
                <dd>
                  {text.mine} · {mine[field] || '—'}
                </dd>
              )}
            </div>
          ))}
        </dl>
      ) : (
        <p>{text.noFields}</p>
      )}
      {current &&
      !current.archived &&
      (command.action === 'archive' || copying || base.target) ? (
        <Button type='button' onClick={resume}>
          {command.action === 'archive' ? text.rebaseArchive : text.rebase}
        </Button>
      ) : (
        command.action === 'save' && (
          <Button type='button' onClick={saveAsNew}>
            {text.saveAsNew}
          </Button>
        )
      )}
      {command.action === 'archive' && (
        <Button type='button' variant='outline' onClick={cancelArchive}>
          {text.cancel}
        </Button>
      )}
    </section>
  );
}
