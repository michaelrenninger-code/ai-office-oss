import { moduleName } from '../../locales/office-modules.js';
import { OfficeDailySetup } from './office-daily-setup.js';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleTrigger,
  CollapsibleContent,
} from '#components/ui/collapsible';
import { ChevronRight as ExpandIcon } from 'lucide-react';
import { savedCategory, taskOf } from './office-task-types.js';
import { useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import {
  ArrowLeft,
  Route,
  ListChecks,
  MessageCircleQuestion,
  Split,
  Bot,
  Timer,
  Target,
  Copy,
  FolderOpen,
  Play,
  ChevronDown,
  Plus,
  Sparkles,
  History,
} from 'lucide-react';
import { Button } from '#components/ui/button';

import { kinds, type Kind, type Version } from './office-draft.js';
import { officeHover, useOfficeDialogText } from './office-b-editor.js';
import { OfficeState } from './office-state.js';
import { OfficeTrial } from './office-trial.js';
import { BlueprintEntry } from './office-blueprint-library.js';
import {
  blueprintModule,
  officeBlueprints,
  type OfficeBlueprint,
} from './office-blueprints.js';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '#components/ui/dropdown-menu';
import { TaskGroups, type TaskRow } from './office-task-groups.js';
import './office-saved-library.css';
import { savedFlows, savedVersionKey } from './office-saved.js';

// Older drafts keep a numbered description only. Never turn these labels into executable steps.
function displaySteps(text: string) {
  const rows = text
    .trim()
    .split(
      /\s+(?=\d+\. (?:Agent|Entscheidung|Rückfrage|Warten|Regel|Zielaktion) · )/u,
    );
  const steps = [];
  for (const raw of rows) {
    const match = raw.match(
      /^(\d+)\. (Agent|Entscheidung|Rückfrage|Warten|Regel|Zielaktion) · (.+)$/su,
    );
    if (!match || Number(match[1]) !== steps.length + 1) return [];
    steps.push({
      id: match[1],
      type: match[2],
      instruction: match[3],
      agent: '',
    });
  }
  return steps;
}
export function SavedWorkspace({
  target,
  savedKey,
  history,
  profileId,
  profileName,
  profile,
  kind,
  labels,
  choose,
  start,
  edit,
  refresh,
  close,
  notice,
  openHistory,
}: {
  target?: Version;
  savedKey?: string;
  history: Version[];
  profileId: string;
  profileName?: string;
  profile: ReactElement;
  kind: Kind;
  labels: Record<Kind, string>;
  choose: (kind: Kind) => void;
  start: (kind: Kind, blueprint?: OfficeBlueprint) => void;
  edit: (v: Version, mode?: 'copy' | 'try') => void;
  refresh: () => Promise<unknown>;
  close: () => void;
  notice: string;
  openHistory: () => void;
}) {
  const officeText = useOfficeDialogText();
  const rows = savedFlows(history, profileId, kind);
  const preferredKey = savedKey ?? (target && savedVersionKey(target));
  const currentEntry =
    preferredKey &&
    rows.some(
      ({ latest }) =>
        !latest.archived && savedVersionKey(latest) === preferredKey,
    )
      ? preferredKey
      : '';
  const [selection, setSelection] = useState({
    requested: currentEntry,
    expanded: currentEntry,
  });
  if (selection.requested !== currentEntry) {
    setSelection({
      requested: currentEntry,
      expanded: currentEntry || selection.expanded,
    });
  }
  const expanded = selection.expanded;
  const entry = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const followed = useRef('');
  // Activity reconnects layout effects when the library becomes visible again.
  useLayoutEffect(() => {
    const button = opener.current;
    opener.current = null;
    if (currentEntry && followed.current !== currentEntry) {
      followed.current = currentEntry;
      (entry.current ?? heading.current)?.focus();
    } else if (button) {
      (button.isConnected ? button : heading.current)?.focus();
    }
  }, [currentEntry]);
  const [test, setTest] = useState('');
  const titles = {
    automation: officeText('Automatisierungen', 'Automations'),
    workflow: officeText('Workflows mit Agenten', 'Agent workflows'),
    chat: officeText('Fachchats', 'Expert chats'),
  };
  const templates: TaskRow[] = officeBlueprints
    .filter((b) => b.kind === kind)
    .map((b) => ({
      id: 'template:' + b.id,
      task: taskOf(b.id),
      area: b.group,
      module: moduleName(blueprintModule(b), officeText),
      words: [
        b.title,
        b.source,
        b.target,
        b.intent,
        officeText('Vorlage', 'Template'),
      ].join(' '),
      active: false,
      render: (icon) => (
        <BlueprintEntry
          blueprint={b}
          icon={icon}
          onSelect={(item) => start(kind, item)}
        />
      ),
    }));
  return (
    <main
      className='office-island profile-desk saved-workspace'
      data-kind={kind}
      onClickCapture={(event) => {
        if (event.target instanceof Element)
          opener.current = event.target.closest('button');
      }}
      onPointerMove={(event) => {
        officeHover(event);
        if (event.pointerType !== 'mouse') return;
        const line = (event.target as Element).closest<HTMLElement>(
          '.task-line',
        );
        if (!line) return;
        const rect = line.getBoundingClientRect();
        line.style.setProperty('--mx', event.clientX - rect.left + 'px');
        line.style.setProperty('--my', event.clientY - rect.top + 'px');
      }}
    >
      <div className='task-wrap'>
        <header className='task-head'>
          <Button
            aria-label={officeText('Zurück zur Auswahl', 'Back to selection')}
            variant='ghost'
            size='icon'
            onClick={close}
          >
            <ArrowLeft />
          </Button>
          <span
            className='task-art'
            aria-hidden='true'
            style={{ backgroundPosition: kinds.indexOf(kind) * 50 + '% 0%' }}
          />
          <h1 ref={heading} tabIndex={-1}>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant='ghost' />}>
                {titles[kind]}
                <ChevronDown />
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {kinds.map((k) => (
                  <DropdownMenuItem key={k} onClick={() => choose(k)}>
                    {labels[k]}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </h1>
          {profile}
          <Button
            variant='ghost'
            size='icon'
            aria-label={officeText('Testverlauf', 'Test history')}
            title={officeText('Testverlauf', 'Test history')}
            onClick={openHistory}
          >
            <History />
          </Button>
        </header>
        <span className='sr-only' role='status'>
          {notice}
        </span>
        {profileName && profileId && profileId !== 'personal' && (
          <OfficeDailySetup
            data-office-cluster='panel'
            key={profileId}
            profileId={profileId}
            profileName={profileName}
            onSaved={() => {
              void refresh();
            }}
          />
        )}
        <TaskGroups
          key={JSON.stringify([profileId, kind])}
          searchLabel={officeText('Abläufe durchsuchen', 'Search flows')}
          empty={officeText('Keine passenden Einträge.', 'No matches.')}
          create={
            <Button
              variant='outline'
              data-library-ai=''
              aria-label={officeText('Neu anlegen', 'Create new')}
              onClick={() => start(kind)}
            >
              <Plus />
              <span>{officeText('Neu', 'New')}</span>
            </Button>
          }
          items={[
            ...rows.map<TaskRow>(({ latest: v, active: a }) => {
              const d = v.definition;
              const { area, task } = savedCategory(d);
              const identity = savedVersionKey(v);
              const open = expanded === identity;
              const visibleSteps = d.steps?.length
                ? d.steps
                : open
                  ? displaySteps(d.instructions)
                  : [];
              return {
                id: v.flowId,
                active: !!a,
                template: d.isTemplate,
                archived: !!v.archived,
                module: moduleName(d.moduleKey, officeText),
                activeModule:
                  a && moduleName(a.definition.moduleKey, officeText),
                area,
                task,
                words: [
                  d.name,
                  d.event,
                  a?.definition.name,
                  d.instructions,
                ].join(' '),
                render: (icon) => (
                  <>
                    <div className='task-line'>
                      {icon}
                      <div className='task-name'>
                        <h3>
                          <Button
                            variant='ghost'
                            ref={open ? entry : undefined}
                            aria-expanded={open}
                            onClick={() =>
                              setSelection({
                                requested: currentEntry,
                                expanded: open ? '' : identity,
                              })
                            }
                          >
                            {d.name}
                            <ChevronDown />
                          </Button>
                        </h3>
                        <p>
                          {[
                            d.isTemplate ? officeText('Vorlage', 'Template') : '',
                            moduleName(d.moduleKey, officeText),
                            area !== moduleName(d.moduleKey, officeText)
                              ? area
                              : '',
                            'V' + v.revision,
                            d.steps?.length
                              ? d.steps.length +
                                ' ' +
                                officeText('Schritte', 'steps')
                              : '',
                            v.archived
                              ? officeText('Archiviert', 'Archived')
                              : !a || a.revision !== v.revision
                                ? officeText('Entwurf', 'Draft')
                                : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {a && (
                          <div className='task-running'>
                            <span className='task-identity'>
                              <span>
                                {officeText(
                                  'Test aktiv im Profil',
                                  'Test active in profile',
                                )}
                              </span>
                              <strong>
                                {profileName || a.definition.profileName}
                              </strong>
                              <span>
                                {moduleName(a.definition.moduleKey, officeText)}
                              </span>
                            </span>
                            <p className='task-active'>
                              {officeText('Testfassung', 'Test version')} ·
                              V{a.revision}
                              {a.revision !== v.revision
                                ? ' · ' + a.definition.name
                                : ''}
                              {a.launchBlocked
                                ? ' · ' +
                                  officeText('Start gesperrt', 'Start blocked')
                                : ''}
                            </p>
                          </div>
                        )}
                      </div>
                      <OfficeState
                        others={history}
                        version={a ?? v}
                        refresh={refresh}
                        versionPage
                        compact
                      />
                      {!v.archived && (
                        <Button
                          variant='ghost'
                          size='icon'
                          aria-label={
                            officeText('Kopie erstellen', 'Create copy') +
                            ' · ' +
                            d.name
                          }
                          title={officeText(
                            'Als Kopie bearbeiten',
                            'Edit a copy',
                          )}
                          onClick={() => edit(v, 'copy')}
                        >
                          <Copy aria-hidden='true' />
                        </Button>
                      )}
                      {!v.archived && (
                        <Button
                          variant='ghost'
                          data-design=''
                          aria-label={officeText(
                            'Mit Agent bearbeiten',
                            'Edit with agent',
                          )}
                          onClick={() => edit(v)}
                        >
                          <Sparkles />
                          <span>{officeText('Bearbeiten', 'Edit')}</span>
                        </Button>
                      )}
                    </div>
                    {open && (
                      <div className='task-detail'>
                        {visibleSteps.length ? (
                          <ol className='saved-path'>
                            {visibleSteps.map((step, i) => {
                              const Icon =
                                (
                                  {
                                    Agent: Bot,
                                    Entscheidung: Split,
                                    Rückfrage: MessageCircleQuestion,
                                    Warten: Timer,
                                    Zielaktion: Target,
                                  } as Record<string, typeof Route>
                                )[step.type] ?? ListChecks;
                              return (
                                <li
                                  key={step.id}
                                  data-agent={step.type === 'Agent'}
                                >
                                  <span>
                                    <Icon aria-hidden='true' />
                                  </span>
                                  <div>
                                    <b>
                                      {i + 1} · {step.type}
                                    </b>
                                    {step.agent && (
                                      <small> · {step.agent}</small>
                                    )}
                                    <p>{step.instruction}</p>
                                  </div>
                                </li>
                              );
                            })}
                          </ol>
                        ) : (
                          d.instructions && (
                            <div className='saved-brief'>
                              <p>{d.instructions}</p>
                            </div>
                          )
                        )}
                        {d.steps?.length && d.instructions.trim() ? (
                          <Disclosure className='saved-brief'>
                            <CollapsibleTrigger
                              type='button'
                              className='brief-toggle'
                            >
                              <ExpandIcon aria-hidden='true' />
                              {officeText(
                                'Gesamten Auftrag lesen',
                                'Read full brief',
                              )}
                            </CollapsibleTrigger>
                            <CollapsibleContent>
                              <p>{d.instructions}</p>
                            </CollapsibleContent>
                          </Disclosure>
                        ) : null}
                        <div className='flex flex-wrap gap-2'>
                          <Button
                            variant='outline'
                            data-library-ai=''
                            onClick={() => edit(v, 'copy')}
                          >
                            <Copy />
                            {officeText('Als Kopie bearbeiten', 'Edit a copy')}
                          </Button>
                          {!v.archived && (
                            <Button
                              variant='outline'
                              aria-expanded={test === identity}
                              onClick={() =>
                                setTest(test === identity ? '' : identity)
                              }
                            >
                              <Play />
                              {officeText('Testen', 'Test')}
                            </Button>
                          )}
                          <Button
                            variant='outline'
                            onClick={() => edit(v, 'try')}
                          >
                            <FolderOpen />
                            {officeText(
                              'Details und Versionen',
                              'Details and versions',
                            )}
                          </Button>
                        </div>
                        {!v.archived && test === identity && (
                          <div className='office-settings r14-trial'>
                            <OfficeTrial
                              expanded
                              key={
                                v.flowId + ':' + v.revision + ':' + v.sequence
                              }
                              version={v}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </>
                ),
              };
            }),
            ...templates,
          ]}
        />
      </div>
    </main>
  );
}
