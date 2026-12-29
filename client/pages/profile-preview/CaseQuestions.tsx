import { useState } from 'react';
import { CaseSource, type ReadOriginal } from './CaseSource.js';

import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { caseQuestionsText } from '../../locales/office-case-questions.js';
import { caseDayText } from '../../locales/office-case-day.js';
import { ClaimDetails } from '../settings/office-claim-details.js';
import type { CaseRow } from '../../../server/providers/crm/office-fall-profile.js';
import { TransferSelect } from './TransferFields.js';
import {
  caseAnswer,
  caseKey,
  topics,
  topicOf,
  type Question,
} from './case-questions.js';

export function CaseQuestions({
  language,
  now,
  scope,
  today,
  question,
  readOriginal,
  ask,
}: {
  language: string;
  now: number;
  scope: CaseRow[];
  today: string;
  question?: Question;
  readOriginal?: ReadOriginal;
  ask: (question: Question) => void;
}) {
  const officeText = caseQuestionsText(language);
  const labels = language.startsWith('zh')
    ? caseDayText.zh
    : language.startsWith('de')
      ? caseDayText.de
      : caseDayText.en;
  const [draft, setDraft] = useState('');
  function sourceAmount(row: CaseRow) {
    const value = row.finance;
    if (!value || row.evidenceIssue || value.minor === undefined)
      return officeText('noAmount');
    const format = new Intl.NumberFormat(language, {
      style: 'currency',
      currency: value.currency,
      currencyDisplay: 'code',
    });
    const scale = 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2);
    return value.minor <= Number.MAX_SAFE_INTEGER / 2
      ? format.format(value.minor / scale)
      : [value.minor, value.currency, labels.minor].join(' ');
  }
  function evidence(
    rows: CaseRow[],
    showAmounts = false,
    showDates: boolean | 'review' = false,
  ) {
    return (
      <ul className='grid gap-2 text-sm'>
        {rows.map((row, index) => (
          <li
            key={JSON.stringify([row.id, row.source, row.version, index])}
            className='border-s-2 ps-3 wrap-anywhere'
          >
            <strong>
              <time dateTime={row.day}>{row.day}</time> · {row.type}
            </strong>
            {showDates &&
              !row.evidenceIssue &&
              (row.deadline?.day || row.finance?.dueDay) && (
                <p>
                  {labels.due} · {row.deadline?.day ?? row.finance?.dueDay}{' '}
                  {showDates === 'review'
                    ? labels.review
                    : row.deadline?.state && labels[row.deadline.state]}
                </p>
              )}
            {row.deadline && !row.evidenceIssue && (
              <p>
                {[
                  row.deadline.origin && labels[row.deadline.origin],
                  row.deadline.gap && labels[row.deadline.gap],
                  row.deadline.zone,
                  row.deadline.basis &&
                    labels.basis + ' · ' + row.deadline.basis,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
            {showAmounts && row.finance && (
              <p>
                {labels[row.finance.kind]} · {sourceAmount(row)}
              </p>
            )}
            {row.correspondent && !row.evidenceIssue && (
              <p>
                {row.correspondent}
                {row.participantRole && ' · ' + row.participantRole}
              </p>
            )}
            {row.hint && !row.evidenceIssue && (
              <p>
                {labels[row.statement ?? 'statement']} · {row.hint}
              </p>
            )}
            <p>
              {row.proof?.name ? row.proof.name + ' · ' : ''}
              {officeText('source')} · {row.source} · {labels.details} ·{' '}
              {row.section} · {labels.version} {row.version}
            </p>
            {!!row.proof?.pages.length && (
              <p>
                {labels.pages} {row.proof.pages.join(', ')}
              </p>
            )}
            {row.position && (
              <p>
                {officeText('reference')} · {row.position.document} ·{' '}
                {row.position.line}
              </p>
            )}
            {row.evidenceIssue ? (
              <p>
                {
                  labels[
                    row.evidenceIssue === 'missing'
                      ? 'absent'
                      : row.evidenceIssue
                  ]
                }
              </p>
            ) : (
              !row.proof && <p>{labels.manual}</p>
            )}
            <ClaimDetails
              row={row}
              language={language}
              data-office-cluster='info'
            />
            <CaseSource
              context={{ scope, today, offered: rows }}
              read={readOriginal}
              row={row}
              language={language}
            />
          </li>
        ))}
      </ul>
    );
  }
  function answer(q: Question) {
    if (q.topic === 'clarify') return <p>{officeText('clarify')}</p>;
    const {
      options,
      selected,
      sources,
      required,
      gaps,
      pending,
      changes,
      mentioned,
      fulfillment,
      amounts,
    } = caseAnswer(scope, caseKey(scope[0]), today, now, q);
    if (q.topic === 'amounts') {
      if (!amounts.length) return <p>{officeText('noEvidence')}</p>;
      return (
        <>
          <p>{officeText('individual')}</p>
          {amounts.map((item) => (
            <div key={item.key}>
              <strong>
                {item.id} · {item.scenario}
              </strong>
              {item.review && (
                <p>{item.differing ? officeText('compare') : labels.check}</p>
              )}
              {evidence(item.rows, true)}
            </div>
          ))}
        </>
      );
    }
    if (q.topic === 'changes') {
      if (!options.length) return <p>{officeText('noEvidence')}</p>;
      return (
        <>
          <TransferSelect
            label={officeText('fromDay')}
            placeholder={officeText('choose')}
            options={options}
            value={selected ? q.target! : ''}
            onChange={(target) => ask({ topic: 'changes', target })}
          />
          {selected && !changes.length && <p>{officeText('noEvidence')}</p>}
          {changes.map((item) => (
            <div key={item.key}>
              <strong>
                {item.id} · {labels[item.status]}
              </strong>
              {item.reason && <p>{labels[item.reason]}</p>}
              <p>{officeText('before')}</p>
              {evidence(
                item.before,
                true,
                item.status === 'review' ? 'review' : true,
              )}
              <p>{officeText('after')}</p>
              {evidence(
                item.later,
                true,
                item.status === 'review' ? 'review' : true,
              )}
            </div>
          ))}
        </>
      );
    }
    if (q.topic === 'mentioned')
      return mentioned.length ? (
        <>
          {mentioned.map((item) => (
            <div key={item.key}>
              <strong>
                {item.id} · {labels[item.status]}
              </strong>
              {item.reason && <p>{labels[item.reason]}</p>}
              {evidence(
                item.rows,
                false,
                item.status !== 'review' ||
                  (item.reason === 'urgentReview' && 'review'),
              )}
            </div>
          ))}
        </>
      ) : (
        <p>{officeText('noEvidence')}</p>
      );
    if (['contact', 'writer', 'locate', 'invoices'].includes(q.topic)) {
      if (!options.length) return <p>{officeText('noEvidence')}</p>;
      return (
        <>
          <TransferSelect
            label={officeText(
              q.topic === 'contact' || q.topic === 'writer'
                ? 'person'
                : 'document',
            )}
            placeholder={officeText('choose')}
            options={options}
            value={selected ? q.target! : ''}
            onChange={(target) => ask({ topic: q.topic, target })}
          />
          {selected && q.topic === 'writer' && <p>{officeText('summary')}</p>}
          {selected && q.topic === 'contact' && (
            <p>{officeText('matchAddress')}</p>
          )}
          {selected &&
            (sources.length ? (
              evidence(sources)
            ) : (
              <p>{officeText('noEvidence')}</p>
            ))}
        </>
      );
    }
    if (q.topic === 'history' || q.topic === 'participants')
      return sources.length ? (
        evidence(sources)
      ) : (
        <p>{officeText('noEvidence')}</p>
      );
    return (
      <>
        {q.topic !== 'deadlines' && (
          <div className='grid gap-2'>
            <strong>{labels.missing}</strong>
            {!required.length ? (
              <>
                <p>{officeText('noEvidence')}</p>
                <p>{officeText('noList')}</p>
              </>
            ) : gaps.length ? (
              gaps.map((gap) => (
                <div key={gap.type}>
                  <p>
                    {gap.type} · {officeText('requiredBy')}
                  </p>
                  {evidence(gap.sources)}
                </div>
              ))
            ) : (
              <>
                <p>{officeText('complete')}</p>
                {evidence(fulfillment)}
              </>
            )}
          </div>
        )}
        {q.topic !== 'documents' && (
          <div className='grid gap-2'>
            <strong>{labels.deadline}</strong>
            {!pending.length ? (
              <p>{officeText('noDate')}</p>
            ) : (
              pending.map((item) => (
                <div key={item.key}>
                  <p>
                    {item.id} · {labels[item.status]}{' '}
                    {item.due && <time dateTime={item.due}>{item.due}</time>}
                  </p>
                  {item.reason && <p>{labels[item.reason]}</p>}
                  {evidence(
                    item.rows,
                    false,
                    item.reason === 'urgentReview' && 'review',
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </>
    );
  }
  return (
    <section
      aria-label={officeText('title')}
      className='grid min-w-0 gap-2 rounded-lg border p-3'
    >
      <strong>{officeText('title')}</strong>
      <p className='text-sm text-muted-foreground'>{officeText('scope')}</p>
      <TransferSelect
        label={officeText('suggested')}
        placeholder={officeText('choose')}
        options={topics.map((id) => ({ id, name: officeText(id) }))}
        value=''
        onChange={(topic) => {
          const key = topics.find((id) => id === topic);
          if (key) ask({ topic: key });
        }}
      />
      <div className='flex flex-wrap gap-2'>
        <Input
          aria-label={officeText('title')}
          className='min-w-0 flex-1'
          maxLength={300}
          value={draft}
          placeholder={officeText('history')}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (draft.trim()) ask({ topic: topicOf(draft, officeText) });
            }
          }}
        />
        <Button
          type='button'
          disabled={!draft.trim()}
          onClick={() => ask({ topic: topicOf(draft, officeText) })}
        >
          {officeText('ask')}
        </Button>
      </div>
      {question && (
        <section
          aria-label={officeText('answer')}
          aria-live='polite'
          className='grid max-h-96 min-w-0 gap-3 overflow-auto wrap-anywhere'
        >
          {question.topic !== 'clarify' && (
            <strong>{officeText(question.topic)}</strong>
          )}
          {answer(question)}
        </section>
      )}
    </section>
  );
}

export type { ReadOriginal } from './CaseSource.js';
