import {
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '@nocobase/i18n/client';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { Button } from '#components/ui/button';
import { developmentText } from '../../locales/office-development.js';
import { flowProposalText } from '../../locales/office-flow-proposal.js';
import { PlanTarget } from './office-plan-target.js';
import { Differences } from './office-preview-check.js';
import type { FlowDifference } from './office-flow-changes.js';
import type { FlowProposalResult } from './office-draft.js';

const stages = [
  'intentStage',
  'inputStage',
  'processStage',
  'outputStage',
] as const;
function area(path: string[]) {
  const key = path[0];
  if (['start', 'event', 'sourceSettings'].includes(key)) return 1;
  if (
    [
      'steps',
      'stepOrder',
      'agent',
      'agentSlot',
      'documentSkill',
      'ruleIds',
      'businessCheck',
    ].includes(key)
  )
    return 2;
  if (['goals', 'mapping', 'outputSettings'].includes(key)) return 3;
  return 0;
}

// A stage is a view of one server-reviewed version. Never apply partial
// patches between pages or re-send the user's goal just to reveal a section.
export function DeveloperStages({
  recheck,
  goals,
  review,
  goal,
  diff,
  busy,
  children,
}: {
  recheck: (next: () => void) => void;
  goals: { id: string; label: string }[];
  review: FlowProposalResult;
  goal: string;
  diff: FlowDifference[];
  busy: boolean;
  children: ReactNode;
}) {
  const { i18n } = useTranslation();
  const officeText = developmentText(i18n.language);
  const copy = flowProposalText(i18n.language);
  const target = useContext(PlanTarget);
  const track = target?.track;
  const [current, setCurrent] = useState(0);
  const parts = stages
    .map((label, i) => ({
      label,
      section: i,
      items: diff.filter((d) => area(d.path) === i),
    }))
    .filter((p) => p.items.length);
  const page = parts[current];
  const stageTitle = useId();
  const stageHeading = useRef<HTMLHeadingElement>(null);
  const warning = useRef<HTMLParagraphElement>(null);
  const rejected = !review.preview.ok || !review.proof;
  useLayoutEffect(() => {
    (warning.current ?? stageHeading.current)?.focus();
  }, [current, rejected]);
  const d = review.definition;
  const assignments =
    d.steps?.flatMap((step, index) =>
      step.type === 'Agent' && step.agent
        ? [{ ...step, position: index + 1 }]
        : [],
    ) ?? [];
  const last = current >= parts.length - 1;
  const summary = [
    d.name,
    d.event || d.sourceSettings?.origin || officeText('manualStart'),
    d.steps?.map((step) => step.type).join(' → ') || d.agent || d.instructions,
    d.goals
      .map((id) => goals.find((g) => g.id === id)?.label ?? id)
      .join(' · '),
  ];
  useLayoutEffect(() => {
    track?.(true);
    return () => track?.(false);
  }, [track]);
  const plan = (
    <nav
      aria-label={officeText('progressDraft')}
      className='office-review-progress grid min-w-0 gap-2 rounded-lg border border-border bg-card p-3 wrap-anywhere'
      data-office-cluster='panel'
    >
      <h3 className='font-semibold'>{officeText('progressDraft')}</h3>
      <p className='text-sm'>{goal}</p>
      <p className='text-xs text-muted-foreground'>
        {d.profileName} · {officeText('previewOnly')}
      </p>
      <ol className='grid min-w-0 gap-1'>
        {parts.map(({ label, section }, index) => (
          <li key={label} className='min-w-0'>
            <Button
              type='button'
              className='h-auto min-h-11 w-full items-start justify-start whitespace-normal text-start'
              variant={current === index ? 'secondary' : 'ghost'}
              disabled={busy || index > current}
              aria-current={index === current ? 'step' : undefined}
              onClick={() => setCurrent(index)}
            >
              {index < current ? (
                <Check aria-hidden='true' />
              ) : (
                <span>{index + 1}</span>
              )}
              <span className='grid min-w-0 gap-1'>
                {officeText(label)}
                {index <= current && (
                  <small className='font-normal wrap-anywhere'>
                    {summary[section]}
                  </small>
                )}
              </span>
            </Button>
          </li>
        ))}
      </ol>
    </nav>
  );
  return (
    <div
      className='grid w-full min-w-0 grid-cols-1 gap-4 text-start'
      data-office-cluster='assistant'
    >
      {target?.host ? createPortal(plan, target.host) : plan}
      {rejected && (
        <p
          role='alert'
          tabIndex={-1}
          ref={warning}
          className='rounded-md border border-border bg-muted/40 p-3 wrap-anywhere'
        >
          {review.preview.reason || copy.text('recheck')}
        </p>
      )}
      {page && (
        <section
          aria-labelledby={stageTitle}
          className='grid min-w-0 gap-3 wrap-anywhere'
        >
          <h3
            id={stageTitle}
            ref={stageHeading}
            tabIndex={-1}
            className='font-semibold focus-visible:outline-2 focus-visible:outline-ring'
          >
            {current + 1} / {parts.length} · {officeText(page.label)}
          </h3>
          <p className='text-sm text-muted-foreground'>
            {officeText(
              (
                [
                  'intentCheck',
                  'inputCheck',
                  'processCheck',
                  'outputCheck',
                ] as const
              )[page.section],
            )}
          </p>
          {page.section === 2 && assignments.length > 0 && (
            <ol
              aria-label={officeText('agentAssignments')}
              className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3 wrap-anywhere'
            >
              {assignments.map((s) => (
                <li
                  key={s.id}
                  className='min-w-0 rounded-md border border-border bg-card p-3'
                >
                  <strong>
                    {s.position} · {s.agent}
                    {s.agentSlot &&
                      assignments.some(
                        (other) =>
                          other.agent === s.agent &&
                          other.agentSlot !== s.agentSlot,
                      ) &&
                      ' · ' + s.agentSlot}
                  </strong>
                  <p className='mt-1 whitespace-pre-wrap text-sm'>
                    {s.instruction}
                  </p>
                </li>
              ))}
            </ol>
          )}
          <Differences
            label={copy.text('changes')}
            differences={page.items}
            sources={review.sources}
            copy={copy}
            labels={['before', 'after']}
          />
        </section>
      )}
      <div
        className='flex flex-wrap items-start'
        data-office-region='actions'
        data-office-cluster='toolbar'
      >
        {current > 0 && (
          <Button
            type='button'
            variant='outline'
            className='min-h-11'
            disabled={busy}
            onClick={() => setCurrent(current - 1)}
          >
            <ArrowLeft aria-hidden='true' />
            {officeText('priorStage')}
          </Button>
        )}
        {last || rejected ? (
          children
        ) : (
          <Button
            type='button'
            className='min-h-11'
            disabled={busy}
            onClick={() => recheck(() => setCurrent(current + 1))}
          >
            {officeText('nextStage')}
            <ArrowRight aria-hidden='true' />
          </Button>
        )}
      </div>
    </div>
  );
}
