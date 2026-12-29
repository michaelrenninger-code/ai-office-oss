import { useState } from 'react';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import type { CaseRow } from '../../../server/providers/crm/office-fall-profile.js';
import { caseQuestionsText } from '../../locales/office-case-questions.js';
import { caseDayText } from '../../locales/office-case-day.js';
import { caseRehearsal, caseTools, type CaseTool } from './case-rehearsal.js';

export type CaseContext = {
  scope: CaseRow[];
  today: string;
  offered?: CaseRow[];
};
const identity = (row: CaseRow) =>
  JSON.stringify([
    row.id,
    row.version,
    row.source,
    row.copyDigest,
    row.section,
  ]);
export function CaseRehearsal({
  context,
  row,
  language,
}: {
  context: CaseContext;
  row: CaseRow;
  language: string;
}) {
  const text = caseQuestionsText(language);
  const labels = language.startsWith('de')
    ? caseDayText.de
    : language.startsWith('zh')
      ? caseDayText.zh
      : caseDayText.en;
  const [extra, setExtra] = useState<string[]>([]);
  const [tool, setTool] = useState<CaseTool>();
  // The host removes expired rows. Also recheck the clock at each selection.
  const [now, setNow] = useState(Date.now);
  const { scope, today } = context;
  const options = caseRehearsal(scope, row, today, now, 'pr-find', [
    row.id,
  ])?.available.filter(
    (candidate) =>
      !context.offered ||
      context.offered.some((item) => identity(item) === identity(candidate)),
  );
  if (!options) return null;
  const chosen = options.filter((candidate) =>
    extra.includes(identity(candidate)),
  );
  const result =
    tool && chosen.length === extra.length
      ? caseRehearsal(scope, row, today, now, tool, [
          row.id,
          ...chosen.map((candidate) => candidate.id),
        ])
      : undefined;
  return (
    <div className='grid min-w-0 gap-2 rounded-md border p-2'>
      <strong>{text('manualTrial')}</strong>
      <p>{text('trialScope')}</p>
      <p>
        {text('accountLabel')} ·{' '}
        {row.account === 'profile:' + row.profile
          ? text('profileFiles')
          : row.account}
      </p>
      <p>
        {text('source')} · {row.proof?.name} · {row.section}
      </p>
      {row.correspondent && (
        <p>
          {text('linkedContact')} · {row.correspondent}
          {row.participantRole && ' · ' + row.participantRole}
        </p>
      )}
      {options.length > 1 && (
        <fieldset className='grid min-w-0 gap-1'>
          <legend>{text('moreCopies')}</legend>
          {options
            .filter((candidate) => candidate.id !== row.id)
            .map((candidate) => {
              const key = identity(candidate);
              return (
                <label key={key} className='flex min-h-10 items-center gap-2'>
                  <Checkbox
                    checked={extra.includes(key)}
                    onCheckedChange={(checked) => {
                      setNow(Date.now());
                      setTool(undefined);
                      setExtra(
                        checked
                          ? [...extra, key]
                          : extra.filter((value) => value !== key),
                      );
                    }}
                  />
                  <span className='min-w-0 wrap-anywhere'>
                    {candidate.proof?.name} · {candidate.day} ·{' '}
                    {candidate.section} · {candidate.version}
                  </span>
                </label>
              );
            })}
        </fieldset>
      )}
      {extra.length !== chosen.length && (
        <Button
          type='button'
          variant='outline'
          onClick={() => {
            setTool(undefined);
            setExtra([]);
          }}
        >
          {text('resetTrial')}
        </Button>
      )}
      <div className='flex flex-wrap gap-2'>
        {caseTools.map((key) => (
          <Button
            type='button'
            key={key}
            aria-pressed={tool === key}
            variant={tool === key ? 'default' : 'outline'}
            size='sm'
            onClick={() => {
              setNow(Date.now());
              setTool(key);
            }}
          >
            {text(key)}
          </Button>
        ))}
      </div>
      {tool && (
        <section aria-label={text('trialResult')} aria-live='polite'>
          {!result?.source ? (
            <p>{text('narrowSelection')}</p>
          ) : (
            <ol className='grid gap-2'>
              {result.entries.map((entry) => (
                <li key={entry.id} className='border-s-2 ps-2'>
                  <strong>
                    {entry.day} · {entry.name}
                  </strong>
                  <p>
                    {entry.source} · {entry.section} · {text('revision')}{' '}
                    {entry.version}
                  </p>
                  {entry.statement && <p>{labels[entry.statement]}</p>}
                  {entry.task && (
                    <p>
                      {text('reviewTask')} · {entry.task}
                    </p>
                  )}
                  {entry.role && (
                    <p>
                      {text('linkedRole')} · {entry.role}
                    </p>
                  )}
                  {entry.check && <strong>{text('trialConflict')}</strong>}
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </div>
  );
}
