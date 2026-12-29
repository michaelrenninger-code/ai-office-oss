import type { CheckId } from '../../../server/providers/crm/office-check-contract.js';
import type { OfficeOriginalAnchor } from './office-original-picker.js';
import { createPortal } from 'react-dom';
import {
  lazy,
  Suspense,
  useState,
  useCallback,
  useRef,
  type RefObject,
} from 'react';
import {
  Calculator,
  ChevronDown,
  FlaskConical,
  History,
  Play,
} from 'lucide-react';
import { Button } from '#components/ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
} from '#components/ui/dropdown-menu';
import { useCrmText, useEvidenceQuery } from '#components/crm/api';

import { businessReviewText } from '../../locales/office-business-review.js';
import {
  workplaceMenuText,
  workplaceTitle,
  type Workplace as WorkplaceName,
} from '../../locales/office-workplace.js';
import type { Version } from './office-draft.js';
import { calculationText } from '../../locales/office-calculation.js';
import {
  CalculationList,
  CalculationSetup,
} from './office-calculation-list.js';
import {
  calculationVersions,
  flowPath,
  workplaceVersions,
} from './office-start-options.js';

const Calculation = lazy(() =>
  import('./office-calculation.js').then((m) => ({ default: m.Calculation })),
);
const StartTrial = lazy(() =>
  import('./office-b-start-trial.js').then((m) => ({ default: m.StartTrial })),
);
const StartHistory = lazy(() =>
  import('./office-b-start-trial.js').then((m) => ({
    default: m.StartHistory,
  })),
);
export function Workplace({
  place,
  anchor,
  check,
  profileId,
}: {
  place: WorkplaceName;
  profileId?: string;
  anchor?: OfficeOriginalAnchor;
  check?: CheckId;
}) {
  const { language } = useCrmText();
  const flows = useEvidenceQuery<Version[]>(flowPath);
  if (
    flows.isError ||
    flows.isPaused ||
    flows.isPlaceholderData ||
    !flows.data ||
    !flows.accessScope
  )
    return null;
  const matches = (version: Version) =>
    (!anchor || !!version.definition.businessCheck) &&
    (!check || version.definition.businessCheck?.id === check);
  const versions = workplaceVersions(
    flows.data,
    place,
    profileId,
    anchor,
  ).filter(matches);
  const shortcuts =
    place === 'today'
      ? calculationVersions(flows.data, profileId).filter(matches)
      : [];
  if (!flows.accessRevision) return null;
  if (!versions.length && !shortcuts.length) {
    if (place === 'today') return <CalculationSetup />;
    return check ? (
      <p role='status'>{calculationText(language)('empty')}</p>
    ) : null;
  }
  return (
    <WorkplaceActions
      key={JSON.stringify([
        flows.accessScope,
        anchor,
        check,
        place,
        [...versions, ...shortcuts].map((v) => [
          v.definition.profileId,
          v.flowId,
          v.revision,
          v.sequence,
        ]),
      ])}
      anchor={anchor}
      place={place}
      shortcuts={shortcuts}
      versions={versions}
      revision={flows.accessRevision}
    />
  );
}

function WorkplaceActions({
  anchor,
  shortcuts,
  versions,
  place,
  revision,
}: {
  anchor?: OfficeOriginalAnchor;
  shortcuts: Version[];
  versions: Version[];
  place: WorkplaceName;
  revision: string;
}) {
  const { language } = useCrmText();
  const trigger = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLButtonElement | null>(null);
  const [chosen, setChosen] = useState<{
    flowId: string;
    action: WorkplaceAction;
  }>();
  const close = useCallback(() => {
    setChosen(undefined);
    const button = returnTo.current ?? trigger.current;
    returnTo.current = null;
    requestAnimationFrame(() => {
      if (button?.isConnected && document.activeElement === document.body)
        button.focus({ preventScroll: true });
    });
  }, []);
  const version = [...versions, ...shortcuts].find(
    (v) => v.flowId === chosen?.flowId,
  );
  const { label } = businessReviewText(language);
  const t = (de: string, en: string) => (language.startsWith('de') ? de : en);
  return (
    <>
      {shortcuts.length > 0 && (
        <CalculationList
          versions={shortcuts}
          language={language}
          select={(v, button) => {
            returnTo.current = button;
            setChosen({ flowId: v.flowId, action: 'calculate' });
          }}
        />
      )}
      {versions.length > 0 && (
        <WorkplaceMenu
          trigger={trigger}
          place={place}
          language={language}
          contextual={!!anchor}
          versions={versions}
          select={(flowId, action) => setChosen({ flowId, action })}
        />
      )}
      {/* Native toolbars and the editor have independent clipping and scroll
          containers. Keep dialogs in the same React access scope, outside both. */}
      {version &&
        createPortal(
          <Suspense fallback={<span role='status'>{label('title')}</span>}>
            {chosen?.action === 'calculate' &&
            version.definition.businessCheck ? (
              <Calculation
                anchor={anchor}
                key={version.flowId}
                version={version}
                revision={revision}
                close={close}
              />
            ) : chosen?.action === 'history' ? (
              <StartHistory version={version} close={close} t={t} />
            ) : (
              <StartTrial
                version={version}
                accessRevision={revision}
                close={close}
                t={t}
                onReceipt={() => {}}
              />
            )}
          </Suspense>,
          document.body,
        )}
    </>
  );
}

type WorkplaceAction = 'calculate' | 'run' | 'history';

function identify(id: string, alternatives: string[]) {
  const prefix = id.slice(0, 8);
  return alternatives.some((other) => other !== id && other.startsWith(prefix))
    ? id
    : prefix;
}

function WorkplaceMenu({
  trigger,
  place,
  language,
  contextual,
  versions,
  select,
}: {
  trigger: RefObject<HTMLButtonElement | null>;
  place: WorkplaceName;
  language: string;
  contextual: boolean;
  versions: Version[];
  select: (flowId: string, action: WorkplaceAction) => void;
}) {
  const title = workplaceTitle(language, place);
  const copy = workplaceMenuText(language);
  const { label } = businessReviewText(language);
  const calculateName = calculationText(language)('start');
  const menuName = versions.some((v) => v.definition.businessCheck)
    ? calculationText(language)('title')
    : label('title');
  const compact = contextual || place === 'inbox';
  const [recent, setRecent] = useState<string>();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type='button'
            size='sm'
            variant='outline'
            data-workplace={place}
            ref={trigger}
            className='h-auto min-h-11 max-w-full gap-2 whitespace-normal text-start md:min-h-8'
            aria-label={title + ' · ' + menuName}
          />
        }
      >
        <FlaskConical aria-hidden='true' />
        <span className='min-w-0 wrap-anywhere'>
          {place === 'documents' || place === 'calloffs' ? title : menuName}
        </span>
        <ChevronDown aria-hidden='true' className='text-muted-foreground' />
      </DropdownMenuTrigger>
      <DropdownMenuContent className='w-80 max-w-[calc(100vw-2rem)] space-y-1 p-2 motion-reduce:animate-none'>
        <div className='grid gap-0.5 border-b px-2 pt-1 pb-2 wrap-anywhere'>
          <p className='text-sm font-semibold'>{title}</p>
          {contextual && (
            <p className='text-xs text-muted-foreground'>
              {copy('sourceContext')}
            </p>
          )}
        </div>
        {versions.map(({ flowId, definition, revision }) => {
          const { name, profileName, profileId, businessCheck } = definition;
          const sameProfileNames = versions.filter(
            (v) => v.definition.profileName === profileName,
          );
          const differentProfiles = sameProfileNames.some(
            (v) => v.definition.profileId !== profileId,
          );
          const sameName = sameProfileNames.filter(
            (v) => v.definition.name === name,
          );
          const sameVersion = sameName.filter(
            (v) =>
              v.definition.profileId === profileId && v.revision === revision,
          );
          const profileCode = differentProfiles
            ? copy(
                'profileCode',
                identify(
                  profileId,
                  sameProfileNames.map((v) => v.definition.profileId),
                ),
              )
            : undefined;
          const flowCode =
            sameVersion.length > 1
              ? copy(
                  'flowCode',
                  identify(
                    flowId,
                    sameVersion.map((v) => v.flowId),
                  ),
                )
              : undefined;
          const profile = [profileName, profileCode]
            .filter(Boolean)
            .join(' · ');
          const caption = [
            profile,
            copy('revision', String(revision)),
            flowCode,
          ]
            .filter(Boolean)
            .join(' · ');
          const actionLabel = (label: string, includeVersion: boolean) =>
            [
              label,
              name,
              profile,
              includeVersion || sameName.length > 1
                ? 'V' + revision
                : undefined,
              flowCode,
            ]
              .filter(Boolean)
              .join(' · ');
          const opened = recent === flowId;
          const remember = (action: WorkplaceAction) => {
            setRecent(flowId);
            select(flowId, action);
          };
          const marker = opened && (
            <span className='text-xs font-medium text-muted-foreground'>
              {copy('lastOpened')}
            </span>
          );
          return (
            <DropdownMenuGroup
              key={flowId}
              className='min-w-0 rounded-lg border p-1'
            >
              {!compact && (
                <DropdownMenuLabel className='grid gap-1 px-2 py-2 wrap-anywhere'>
                  <bdi className='text-sm font-semibold text-foreground'>
                    {name}
                  </bdi>
                  <bdi className='font-normal'>{caption}</bdi>
                  {marker}
                </DropdownMenuLabel>
              )}
              {businessCheck && (
                <DropdownMenuItem
                  className='min-h-11 min-w-0 items-start gap-2 px-2 py-2 whitespace-normal'
                  data-calculate={flowId}
                  label={name + ' ' + profile}
                  aria-label={actionLabel(calculateName, false)}
                  onClick={() => remember('calculate')}
                >
                  <Calculator aria-hidden='true' className='mt-0.5' />
                  <span className='grid min-w-0 gap-0.5 wrap-anywhere'>
                    {compact && <bdi className='font-semibold'>{name}</bdi>}
                    {compact && (
                      <bdi className='text-xs text-muted-foreground'>
                        {caption}
                      </bdi>
                    )}
                    <span
                      className={
                        compact
                          ? 'text-xs text-muted-foreground'
                          : 'font-medium'
                      }
                    >
                      {calculateName}
                    </span>
                    {compact && marker}
                  </span>
                </DropdownMenuItem>
              )}
              {!compact && (
                <>
                  <DropdownMenuItem
                    className='min-h-11 min-w-0 gap-2 px-2 py-2 whitespace-normal md:min-h-9'
                    data-run={flowId}
                    label={label('start') + ' ' + name}
                    aria-label={actionLabel(label('start'), true)}
                    onClick={() => remember('run')}
                  >
                    <Play aria-hidden='true' />
                    <span className='min-w-0 wrap-anywhere'>
                      {label('start')}
                    </span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className='min-h-11 min-w-0 gap-2 px-2 py-2 whitespace-normal md:min-h-9'
                    data-history-for={flowId}
                    label={label('history') + ' ' + name}
                    aria-label={actionLabel(label('history'), true)}
                    onClick={() => remember('history')}
                  >
                    <History aria-hidden='true' />
                    <span className='min-w-0 wrap-anywhere'>
                      {label('history')}
                    </span>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuGroup>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
