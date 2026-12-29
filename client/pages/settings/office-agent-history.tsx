import { Button } from '#components/ui/button';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { Disclosure } from '#components/office/disclosure';
import { useLayoutEffect, useRef, useState } from 'react';
import type { officeAgentEditorText } from '../../locales/office-agent-editor.js';
import {
  agentVersions,
  type AgentRestoration,
  type AgentSnapshot,
  type AgentVersion,
} from './office-agent-editor.js';

type Text = ReturnType<typeof officeAgentEditorText>;
const fields = ['Name', 'Aufgabe', 'Anweisung'] as const;

export function AgentSourceComparison({
  version,
  current,
  text,
  conflict,
  confirm,
  back,
}: {
  version: AgentVersion;
  current?: AgentSnapshot;
  text: Text;
  conflict?: boolean;
  confirm: () => void;
  back?: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => heading.current?.focus(), [version.stamp, conflict]);
  const available =
    current &&
    agentVersions(current).find(
      (source) =>
        source.revision === version.revision && source.stamp === version.stamp,
    );
  return (
    <section
      className='office-island office-settings min-w-0 space-y-3 rounded-lg border p-3 wrap-anywhere'
      aria-label={text.sourceComparison}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && back) {
          event.stopPropagation();
          back();
        }
      }}
    >
      <h3 ref={heading} tabIndex={-1} className='font-medium'>
        {text.sourceComparison}
      </h3>
      {conflict && <p role='alert'>{text.restoreConflict}</p>}
      <p>
        {text.sourceRevision} · V{version.revision}
        {' → '}
        {text.current} · {current ? 'V' + current.revision : text.missing}
      </p>
      {available && (
        <dl className='space-y-2'>
          {fields.map((field) => (
            <div key={field} className='break-words whitespace-pre-wrap'>
              <dt className='font-medium'>{field}</dt>
              <dd>
                {text.sourceRevision} · {available.value[field] || '—'}
              </dd>
              <dd>
                {text.current} · {current?.value[field] || '—'}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <div className='flex flex-wrap gap-2'>
        {available ? (
          <Button
            className='h-auto min-h-8 whitespace-normal max-sm:min-h-[var(--office-touch-target,44px)]'
            type='button'
            onClick={confirm}
          >
            {conflict ? text.restoreAgain : text.restoreDraft}
          </Button>
        ) : (
          <p role='alert'>{text.restoreMissing}</p>
        )}
        {back && (
          <Button
            className='max-sm:min-h-[var(--office-touch-target,44px)]'
            type='button'
            variant='outline'
            onClick={back}
          >
            {text.backToVersions}
          </Button>
        )}
      </div>
    </section>
  );
}

export function AgentHistory({
  agents,
  text,
  restore,
}: {
  agents: AgentSnapshot[];
  text: Text;
  restore: (selection: AgentRestoration) => void;
}) {
  const [picked, setPicked] = useState<{
    slot: string;
    revision: number;
    stamp: string;
  }>();
  const historyTrigger = useRef<HTMLButtonElement>(null);
  const versionTrigger = useRef<HTMLButtonElement>(null);
  const current = agents.find((agent) => agent.slot === picked?.slot);
  const selected =
    current &&
    agentVersions(current).find(
      (version) =>
        version.revision === picked?.revision && version.stamp === picked.stamp,
    );
  function back() {
    setPicked(undefined);
    const trigger = versionTrigger.current;
    if (trigger?.isConnected) trigger.focus();
    else historyTrigger.current?.focus();
  }
  const versions = agents.flatMap((agent) =>
    agentVersions(agent).map((version) => ({ agent, version })),
  );
  return (
    <Disclosure className='office-island office-settings space-y-2 rounded-lg border p-3'>
      <CollapsibleTrigger
        ref={historyTrigger}
        render={<Button type='button' variant='outline' />}
      >
        {text.versions}
      </CollapsibleTrigger>
      <CollapsibleContent className='space-y-2'>
        {versions.length ? (
          <ul className='space-y-1'>
            {versions.map(({ agent, version }) => (
              <li
                key={agent.slot + ':' + version.revision + ':' + version.stamp}
              >
                <Button
                  type='button'
                  variant='ghost'
                  aria-pressed={
                    picked?.slot === agent.slot &&
                    picked.stamp === version.stamp
                  }
                  className='h-auto min-h-8 max-w-full justify-start whitespace-normal text-start wrap-anywhere max-sm:min-h-[var(--office-touch-target,44px)]'
                  onClick={(event) => {
                    versionTrigger.current = event.currentTarget;
                    setPicked({
                      slot: agent.slot,
                      revision: version.revision,
                      stamp: version.stamp,
                    });
                  }}
                >
                  {version.value.Name || text.unnamedVersion} · V
                  {version.revision}
                  {agent.archived &&
                    version.stamp === agent.stamp &&
                    ' · ' + text.archived}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p>{text.emptyHistory}</p>
        )}
        {picked && (
          <AgentSourceComparison
            version={selected ?? { ...picked, value: {} }}
            current={current}
            text={text}
            back={back}
            confirm={() => {
              if (current && selected)
                restore({
                  slot: current.slot,
                  headStamp: current.stamp,
                  version: selected,
                });
            }}
          />
        )}
      </CollapsibleContent>
    </Disclosure>
  );
}
