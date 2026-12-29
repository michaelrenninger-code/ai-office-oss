import { Button } from '#components/ui/button';
import { useLayoutEffect, useRef } from 'react';
import type { officeAgentEditorText } from '../../locales/office-agent-editor.js';
import type { AgentImpact } from './office-agent-editor.js';

type Text = ReturnType<typeof officeAgentEditorText>;

export function AgentUses({
  uses,
  text,
}: {
  uses: AgentImpact['uses'];
  text: Text;
}) {
  if (!uses.length) return <p>{text.noUses}</p>;
  return (
    <ul className='space-y-1'>
      {uses.map((use) => (
        <li
          key={use.flowId + ':' + use.revision}
          data-r9-part='flowRef13'
          title={use.flowId}
        >
          <b>{use.name}</b>
          {' · V' +
            use.revision +
            ' · ' +
            text.kinds[use.kind] +
            ' · ' +
            text.states[use.state]}
        </li>
      ))}
    </ul>
  );
}

export function AgentImpactReview({
  impact,
  agentName,
  text,
  archive,
  busy,
  changed,
  confirm,
  cancel,
}: {
  impact: AgentImpact;
  agentName?: string;
  text: Text;
  archive: boolean;
  busy: boolean;
  changed: boolean;
  confirm: () => void;
  cancel: () => void;
}) {
  const review = useRef<HTMLElement>(null);
  useLayoutEffect(() => review.current?.focus(), [impact.stamp]);
  return (
    <section
      ref={review}
      tabIndex={-1}
      className='office-island office-settings min-w-0 space-y-3 rounded-lg border p-3 wrap-anywhere'
      aria-label={text.usesTitle}
    >
      <h3 className='font-medium'>{text.usesTitle}</h3>
      {agentName && <p>{agentName}</p>}
      {changed && <p role='alert'>{text.impactChanged}</p>}
      <AgentUses uses={impact.uses} text={text} />
      {impact.uses.some((use) => use.state === 'active') && (
        <p>{text.impactNotice}</p>
      )}
      <div className='flex flex-wrap gap-2'>
        <Button
          className='h-auto min-h-8 whitespace-normal max-sm:min-h-[var(--office-touch-target,44px)]'
          type='button'
          disabled={busy}
          onClick={confirm}
        >
          {archive ? text.confirmArchive : text.confirmChange}
        </Button>
        <Button
          type='button'
          variant='outline'
          disabled={busy}
          onClick={cancel}
        >
          {text.cancel}
        </Button>
      </div>
    </section>
  );
}
