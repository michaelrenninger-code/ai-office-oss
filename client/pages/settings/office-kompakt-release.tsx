import { useTranslation } from '@nocobase/i18n/client';
import { guidedText } from '../../locales/office-guided-editor.js';
import { dependents, reopen, validChoice } from './office-guided-state.js';
import { Button } from '#components/ui/button';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { ValidatedInput } from '#components/office/validated-input';
import { Textarea } from '#components/ui/textarea';
import { DecisionLabel } from './office-decision.js';
import { TimeChoices } from './office-calendar.js';
import { useRef, useState, useLayoutEffect } from 'react';
import { Check, Mic, Pencil, ShieldCheck, Sparkles } from 'lucide-react';

export type Choice = {
  id: string;
  basis?: string;
  testCase?: string;
  group: string;
  label: string;
  note?: string;
  before?: string;
  proposal: string;
  options?: string[];
  multiple?: boolean;
  editable?: 'text' | 'number' | 'time';
  depends?: string[];
  inspect?: () => void;
  severity?: 'Hinweis' | 'Konflikt';
};
export type Vote = {
  value: string;
  decision: 'confirmed' | 'rejected' | 'pending';
};
export type Submission = {
  agent: 'Auditor' | 'Entwickler';
  extra: string;
  language?: string;
  basis?: Record<string, string>;
  votes: Record<string, Vote>;
};
export type Problems = Record<string, string>;
type Props = {
  agent: Submission['agent'];
  rows: Choice[];
  revision?: string | number;
  disabled?: boolean;
  review: (s: Submission) => Problems | Promise<Problems>;
  apply: (s: Submission) => void;
  check?: (row: Choice, value: string) => string;
};
export function Release(props: Props) {
  const [epoch, setEpoch] = useState(0);
  const key = JSON.stringify([
    epoch,
    props.agent,
    props.disabled,
    props.revision,
    props.rows.map((row) => ({ ...row, inspect: !!row.inspect })),
  ]);
  return (
    <Session
      key={key}
      {...props}
      cancel={() => setEpoch(epoch + 1)}
      cancelled={epoch > 0}
    />
  );
}
function Session({
  cancel,
  cancelled,
  revision,
  agent,
  rows,
  disabled,
  review,
  apply,
  check,
}: Props & { cancel: () => void; cancelled: boolean }) {
  const { i18n } = useTranslation();
  const language = i18n?.language;
  const officeText = guidedText(language);
  // Versioned drafts and manual findings always require a separate human decision.
  const staged =
    revision !== undefined ||
    rows.some((row) => row.basis !== undefined || row.inspect);
  const [checked, setChecked] = useState(false);
  const [cursor, setCursor] = useState<number | null>(
    staged && rows.length ? 0 : null,
  );
  const [typing, setTyping] = useState(false);
  const current = cursor === null ? undefined : rows[cursor];
  function move(index: number | null) {
    setTyping(false);
    setOnly(false);
    setCursor(index);
  }
  const [votes, setVotes] = useState<Record<string, Vote>>({});
  const [errors, setErrors] = useState<Problems>({});
  const [retry, setRetry] = useState(false);
  const [only, setOnly] = useState(false);
  const [extra, setExtra] = useState('');
  const [dictate, setDictate] = useState(false);
  const [message, setMessage] = useState<string>(
    cancelled ? officeText('cancelled') : '',
  );
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const active = useRef(false),
    lock = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const resolved = (id: string) =>
    votes[id]?.decision === 'confirmed' && !errors[id];
  const count = rows.filter((r) => !resolved(r.id)).length;
  const changes = rows.filter(
    (row) =>
      votes[row.id]?.decision === 'confirmed' &&
      votes[row.id].value !==
        (row.before ?? (row.inspect ? undefined : row.proposal)),
  );
  function question(row: Choice) {
    if (
      row.id === 'name' ||
      row.id === 'time' ||
      row.id === 'logic' ||
      row.id === 'test' ||
      (row.id === 'result' && row.options)
    )
      return officeText(row.id);
    if (row.id.startsWith('step') && row.options) return officeText('agent');
    if (row.id.startsWith('step') && row.editable === 'number')
      return officeText('days');
    return officeText(row.options || row.editable ? 'question' : 'fixed').replace(
      '{field}',
      () => row.label,
    );
  }
  function effect(row: Choice) {
    const value = votes[row.id]?.value ?? row.proposal;
    if (row.id === 'logic')
      return value === 'Alle'
        ? officeText('every')
        : value === 'Mindestens eine'
          ? officeText('any')
          : '';
    if (row.id === 'time') return officeText('timing');
    if (row.id === 'result' && value !== row.proposal) return officeText('output');
    if (row.id.startsWith('step') && row.options && value !== row.proposal)
      return officeText('model');
    return row.testCase;
  }
  const visible = current
    ? [current]
    : rows.filter(
        (r) =>
          !only || (!resolved(r.id) && (!retry || !r.inspect || !!votes[r.id])),
      );
  function change(row: Choice, value: string, decision: Vote['decision']) {
    if (lock.current || disabled || complete) return;
    setChecked(false);
    const next = { ...votes, [row.id]: { value, decision } };
    const issues = { ...errors };
    delete issues[row.id];
    delete issues.extra;
    if (decision !== 'confirmed') {
      const affected = dependents(rows, [row.id]);
      affected.delete(row.id);
      for (const id of affected) delete issues[id];
      setVotes(reopen(next, affected));
    } else {
      setVotes(next);
      if (current) {
        const index = rows.findIndex(
          (r, i) => i > Number(cursor) && !resolved(r.id),
        );
        move(index < 0 ? null : index);
      }
    }
    setErrors(issues);
    setMessage('');
  }
  async function release() {
    if (lock.current || disabled || complete) return;
    const pending = rows.filter(
      (r) =>
        (!r.inspect && !votes[r.id]) || votes[r.id]?.decision === 'pending',
    );
    if (pending.length) {
      move(null);
      setOnly(true);
      setMessage(officeText('pending'));
      return;
    }
    if (!rows.some((r) => votes[r.id]?.decision === 'confirmed')) {
      setMessage(officeText('missing'));
      return;
    }
    lock.current = true;
    setBusy(true);
    setMessage('');
    const submission = {
      agent,
      extra: extra.trim(),
      votes: structuredClone(votes),
      basis: Object.fromEntries(
        rows.flatMap((row) =>
          row.basis === undefined ? [] : [[row.id, row.basis]],
        ),
      ),
      language,
    };
    try {
      const problems = { ...(await review(structuredClone(submission))) };
      if (!active.current) return;
      for (const r of rows) {
        const vote = votes[r.id];
        if (!vote && r.inspect) continue;
        if (vote.decision === 'rejected') problems[r.id] ??= officeText('unresolved');
        else {
          const issue = check?.(r, vote.value);
          if (!validChoice(r, vote.value) || issue)
            problems[r.id] ??= issue || officeText('unavailable');
        }
      }
      move(null);
      setErrors(problems);
      if (Object.keys(problems).length) {
        setChecked(false);
        setVotes(reopen(votes, dependents(rows, Object.keys(problems))));
        setRetry(true);
        setOnly(true);
        setMessage(problems.extra || officeText('retry'));
        return;
      }
      if (staged && !checked) {
        setChecked(true);
        setRetry(false);
        setMessage(officeText('ready'));
        return;
      }
      setChecked(false);
      apply(submission);
      setRetry(false);
      setOnly(true);
      setComplete(true);

      setMessage(officeText('done'));
    } catch {
      if (active.current) {
        setChecked(false);
        setMessage(officeText('failed'));
      }
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }
  return (
    <section
      className='office-release'
      data-release={agent}
      aria-label={agent + ' · ' + officeText('guide')}
      aria-busy={busy}
    >
      <div className='kr-head'>
        <strong aria-live='polite'>
          {agent === 'Auditor' ? <ShieldCheck /> : <Sparkles />}
          {officeText('open')} · {count} / {rows.length}
        </strong>
        {!complete && (
          <>
            <Button
              type='button'
              variant='ghost'
              data-office-action=''
              disabled={busy || disabled}
              onClick={() =>
                move(
                  current
                    ? null
                    : Math.max(
                        0,
                        rows.findIndex((row) => !resolved(row.id)),
                      ),
                )
              }
            >
              {current ? officeText('overview') : officeText('guide')}
            </Button>
            {!current && (
              <Button
                variant='ghost'
                data-office-action=''
                type='button'
                disabled={busy || disabled}
                onClick={() => {
                  setRetry(false);
                  setOnly(!only);
                }}
              >
                {only ? officeText('all') : officeText('only')}
              </Button>
            )}
            <Button
              variant='ghost'
              data-office-action=''
              type='button'
              onClick={cancel}
            >
              {officeText('cancel')}
            </Button>
          </>
        )}
      </div>
      <small>
        {officeText('local')} {agent === 'Auditor' && officeText('audit')}
      </small>
      {disabled && <p role='alert'>{officeText('blocked')}</p>}
      {current && cursor !== null && (
        <div className='grid gap-2 rounded-lg border bg-muted/40 p-3'>
          <div className='kr-head'>
            <Button
              type='button'
              data-office-action=''
              variant='ghost'
              disabled={busy || cursor === 0}
              onClick={() => move(cursor - 1)}
            >
              {officeText('back')}
            </Button>
            <b>
              {cursor + 1} / {rows.length}
            </b>
            <Button
              type='button'
              data-office-action=''
              variant='ghost'
              disabled={busy || disabled}
              onClick={() => move(cursor + 1 < rows.length ? cursor + 1 : null)}
            >
              {officeText('next')}
            </Button>
          </div>
          <div aria-live='polite'>
            <b>{question(current)}</b>
            {effect(current) && <small>{effect(current)}</small>}
            {!current.options && !current.editable && (
              <small>{officeText('correct')}</small>
            )}
            {current.before !== undefined && (
              <small>
                {officeText('before')} · {current.before}
              </small>
            )}
            {rows.some((row) => row.depends?.includes(current.id)) && (
              <small>
                {officeText('downstream')} ·{' '}
                {rows
                  .filter((r) => r.depends?.includes(current.id))
                  .map((r) => r.label)
                  .join(' · ') || officeText('review')}
              </small>
            )}
          </div>
          {current.options?.length === 0 && !current.editable && (
            <p role='alert'>
              {officeText('unavailable')} {officeText('correct')}
            </p>
          )}
          {current.options?.length &&
          !current.multiple &&
          !current.editable &&
          !resolved(current.id) ? (
            <Button
              type='button'
              data-office-action=''
              variant='outline'
              disabled={busy || disabled}
              onClick={() => setTyping(!typing)}
            >
              {typing ? officeText('choose') : officeText('type')}
            </Button>
          ) : null}
        </div>
      )}
      <fieldset
        disabled={disabled || busy || complete}
        className='kr-track min-w-0'
      >
        {visible.map((row, i) => {
          const vote = votes[row.id],
            value = vote?.value ?? row.proposal,
            done = resolved(row.id);
          const selected = (opt: string) =>
            row.multiple
              ? !!vote && value.split(', ').includes(opt)
              : opt === value;
          const bad = (opt: string) =>
            opt === row.before || (!!errors[row.id] && selected(opt));
          const issue =
            errors[row.id] ||
            (vote?.decision === 'rejected'
              ? officeText('unresolved')
              : vote?.decision === 'pending'
                ? check?.(row, value) ||
                  (validChoice(row, value) ? '' : officeText('invalid'))
                : '');
          const groupStart = row.group !== visible[i - 1]?.group;
          return (
            <div
              key={row.id}
              className='kr-line'
              data-row={row.id}
              data-confirmed={done}
            >
              <div className='kr-group'>
                {groupStart && (
                  <>
                    <b>
                      {[...new Set(rows.map((r) => r.group))].indexOf(
                        row.group,
                      ) + 1}
                    </b>
                    {row.group}
                  </>
                )}
              </div>
              <div className='kr-cell'>
                <div>
                  <strong>
                    {row.before &&
                    row.options &&
                    !row.options.includes(row.before) ? (
                      <span
                        className='kr-current'
                        title={officeText('conflict')}
                        data-tone='bad'
                      >
                        {row.before}
                      </span>
                    ) : (
                      row.severity && (
                        <span className='kr-severity' data-level={row.severity}>
                          {row.severity}
                        </span>
                      )
                    )}
                    {row.label}
                  </strong>
                  {row.note && !issue && (
                    <Disclosure className='kr-note'>
                      <CollapsibleTrigger title={row.note}>
                        {row.note.length > 90
                          ? row.note.slice(0, 89)
                          : row.note}
                      </CollapsibleTrigger>
                      <CollapsibleContent keepMounted>
                        {row.note.length > 90 && (
                          <span>{row.note.slice(89)}</span>
                        )}
                      </CollapsibleContent>
                    </Disclosure>
                  )}
                  {issue && (
                    <small className='kr-warning' role='status' title={issue}>
                      {issue}
                    </small>
                  )}
                </div>
                <div className='kr-values'>
                  {done ? (
                    <strong>
                      <Check />
                      {value}
                    </strong>
                  ) : (
                    <>
                      {row.inspect && !row.options && !row.editable && (
                        <Button
                          variant='ghost'
                          data-office-action=''
                          type='button'
                          onClick={row.inspect}
                        >
                          {officeText('details')}
                        </Button>
                      )}
                      {current && typing ? (
                        <ValidatedInput
                          aria-label={officeText('type')}
                          value={value}
                          onChange={(event) =>
                            change(row, event.target.value, 'pending')
                          }
                        />
                      ) : (
                        row.options?.map((opt) => (
                          <Button
                            variant='ghost'
                            data-office-action=''
                            type='button'
                            key={opt}
                            disabled={busy || disabled}
                            aria-pressed={selected(opt)}
                            title={
                              bad(opt)
                                ? officeText('conflict')
                                : opt === row.proposal
                                  ? officeText('proposal')
                                  : selected(opt)
                                    ? officeText('open')
                                    : officeText('alternative')
                            }
                            data-tone={
                              bad(opt)
                                ? 'bad'
                                : selected(opt) && opt !== row.proposal
                                  ? 'wait'
                                  : opt === row.proposal
                                    ? 'good'
                                    : 'other'
                            }
                            onClick={() =>
                              change(
                                row,
                                row.multiple
                                  ? (row.options ?? [])
                                      .filter((o) =>
                                        o === opt ? !selected(o) : selected(o),
                                      )
                                      .join(', ')
                                  : opt,
                                'pending',
                              )
                            }
                          >
                            <DecisionLabel
                              compact
                              label={opt}
                              state={
                                bad(opt)
                                  ? 'conflict'
                                  : selected(opt) && vote
                                    ? 'chosen'
                                    : opt === row.proposal
                                      ? 'recommended'
                                      : 'alternative'
                              }
                            />
                          </Button>
                        ))
                      )}
                      {row.editable === 'time' && !busy && (
                        <TimeChoices
                          value={value}
                          change={(v) => change(row, v, 'pending')}
                        />
                      )}
                      {row.editable ? (
                        <ValidatedInput
                          type={row.editable}
                          lower={row.editable === 'number' ? 1 : undefined}
                          aria-label={row.label}
                          value={value}
                          disabled={busy || disabled}
                          maxLength={140}
                          onChange={(e) =>
                            change(row, e.target.value, 'pending')
                          }
                        />
                      ) : (
                        !row.options && !row.inspect && <span>{value}</span>
                      )}
                    </>
                  )}
                </div>
                <div className='kr-actions'>
                  {row.inspect && (row.options || row.editable) && (
                    <Button
                      variant='ghost'
                      data-office-action=''
                      type='button'
                      disabled={busy || disabled}
                      onClick={row.inspect}
                    >
                      {officeText('details')}
                    </Button>
                  )}
                  {row.inspect && !row.options && !row.editable ? (
                    <small>{officeText('open')}</small>
                  ) : done ? (
                    <Button
                      variant='ghost'
                      data-office-action=''
                      type='button'
                      disabled={busy || disabled}
                      onClick={() => change(row, value, 'pending')}
                    >
                      <Pencil />
                      {officeText('edit')}
                    </Button>
                  ) : (
                    <>
                      <Button
                        variant='ghost'
                        data-office-action=''
                        type='button'
                        disabled={busy || disabled}
                        onClick={() => change(row, value, 'rejected')}
                      >
                        {officeText('reject')}
                      </Button>
                      <Button
                        variant='ghost'
                        data-office-action=''
                        type='button'
                        className={
                          row.inspect ? 'kr-flow-confirm' : 'kr-primary'
                        }
                        disabled={
                          busy ||
                          !validChoice(row, value) ||
                          (!!row.multiple && !vote) ||
                          !!check?.(row, value)
                        }
                        onClick={() => change(row, value, 'confirmed')}
                      >
                        {officeText('confirm')}
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </fieldset>
      {!complete && ((!current && !only) || checked) && staged && (
        <div
          className='grid gap-2 rounded-lg border p-3'
          aria-label={officeText('changed')}
        >
          <strong>
            {officeText('changed')} · {changes.length}
          </strong>
          {!changes.length && <small>{officeText('same')}</small>}
          {changes.map((row) => (
            <div key={row.id} className='grid gap-1 border-t pt-2'>
              <b>
                {row.group} · {row.label}
              </b>
              <span className='text-muted-foreground'>
                {officeText('before')} ·{' '}
                {row.before ?? (row.inspect ? officeText('unknown') : row.proposal)}
              </span>
              <span>
                {officeText('after')} · {votes[row.id].value}
              </span>
              {effect(row) && <small>{effect(row)}</small>}
            </div>
          ))}
          {extra.trim() && (
            <p className='whitespace-pre-wrap'>
              {officeText('extra')} · {extra.trim()}
            </p>
          )}
          <small>
            {officeText('impact')} {agent === 'Auditor' && officeText('scope')}
          </small>
        </div>
      )}
      <div className='kr-bottom'>
        {message && <p role='status'>{message}</p>}
        {!complete && (
          <>
            <div className='kr-prompt'>
              <Sparkles />
              <Textarea
                ref={input}
                rows={1}
                maxLength={2000}
                value={extra}
                disabled={busy || disabled}
                aria-label={officeText('extra')}
                placeholder={officeText('extra')}
                onChange={(e) => {
                  setExtra(e.target.value);
                  setChecked(false);
                  setErrors({});
                  if (staged && Object.keys(votes).length) {
                    setVotes(reopen(votes, new Set(Object.keys(votes))));
                    setMessage(officeText('reset'));
                  } else setMessage('');
                }}
              />
              <Button
                variant='ghost'
                data-office-action=''
                type='button'
                aria-pressed={dictate}
                disabled={busy || disabled}
                onClick={() => {
                  setDictate(!dictate);
                  input.current?.focus();
                }}
              >
                <Mic />
                {officeText('dictate')}
              </Button>
              <Button
                variant='ghost'
                data-office-action=''
                type='button'
                className='kr-primary'
                disabled={disabled || busy}
                data-reviewed={checked ? 'true' : 'false'}
                data-final-release={agent}
                onClick={() => void release()}
              >
                {busy
                  ? officeText('busy')
                  : checked
                    ? officeText('human')
                    : staged
                      ? officeText('review')
                      : officeText('legacy')}
              </Button>
            </div>
            <small>
              {dictate && officeText('keyboard')}{' '}
              {agent === 'Auditor' ? officeText('verifyNote') : officeText('note')}
            </small>
          </>
        )}
      </div>
    </section>
  );
}
