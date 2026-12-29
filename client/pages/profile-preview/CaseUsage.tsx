import { CaseRehearsal, type CaseContext } from './CaseRehearsal.js';
import { useId, useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import type { CaseRow } from '../../../server/providers/crm/office-fall-profile.js';
import { caseQuestionsText } from '../../locales/office-case-questions.js';

// Keep navigation local to the authorized binding. Other cases may reference
// the same bytes without granting the reader access to their metadata.
export function CaseUsage({
  context,
  row,
  language,
}: {
  context?: CaseContext;
  row: CaseRow;
  language: string;
}) {
  const text = caseQuestionsText(language);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const binding = row.binding;
  if (!binding) return null;
  function back() {
    setOpen(false);
    trigger.current?.focus();
  }
  return (
    <div
      className='min-w-0 wrap-anywhere'
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          back();
        }
      }}
    >
      <Button
        type='button'
        ref={trigger}
        variant='outline'
        size='sm'
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {text('usage')}
      </Button>
      {open && (
        <section
          id={id}
          aria-label={text('usage')}
          className='my-2 grid min-w-0 gap-1 border-s-2 ps-3'
        >
          <strong>
            {binding.catalog} · {binding.destination} · {row.purpose}
          </strong>
          <p>
            {row.type} · {row.section} ·{' '}
            {binding.views
              .map((view) => 'V' + String(view).padStart(2, '0'))
              .join(', ')}
          </p>
          <p>
            {text('source')} · {row.source} · {text('revision')} {row.version}
          </p>
          <p>
            {row.evidenceIssue
              ? text('reviewSource')
              : row.proof
                ? text('checkedCopy')
                : text('manualSource')}
          </p>
          {context && (
            <CaseRehearsal context={context} row={row} language={language} />
          )}
          <div>
            <Button type='button' variant='outline' size='sm' onClick={back}>
              {text('returnSource')}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
