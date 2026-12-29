import { useLayoutEffect, useRef } from 'react';
import { ValidatedInput } from '#components/office/validated-input';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { triggerText } from '../../locales/office-trigger.js';
import type { TriggerFacts } from '../../../server/providers/crm/office-trigger.js';

export function TriggerTrialCheck({
  check,
  language,
}: {
  check?: { dueAt?: string; instant?: string; owner?: string };
  language: string;
}) {
  if (!check) return null;
  const text = triggerText(language);
  return (
    <>
      {check.dueAt && (
        <p className='min-w-0 wrap-anywhere'>
          {text('dueAt')} · <time dateTime={check.dueAt}>{check.dueAt}</time>
        </p>
      )}
      {check.instant && (
        <p className='min-w-0 wrap-anywhere'>
          {text('occurrence')} ·{' '}
          <time dateTime={check.instant}>{check.instant}</time>
        </p>
      )}
      {check.owner && (
        <p className='min-w-0 wrap-anywhere'>
          {text('owner')} · <bdi>{check.owner}</bdi>
        </p>
      )}
    </>
  );
}

export function TriggerTrial({
  facts,
  onChange,
  language,
}: {
  facts: TriggerFacts;
  onChange: (value: TriggerFacts) => void;
  language: string;
}) {
  const text = triggerText(language);
  function input(
    key: Parameters<typeof text>[0],
    value: string,
    change: (value: string) => void,
  ) {
    return (
      <label>
        {text(key)}
        <Input
          maxLength={140}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
      </label>
    );
  }
  const reply = facts.kind === 'wait' ? facts.reply : undefined;
  const replyKind = useRef<HTMLButtonElement>(null);
  const addedReply = useRef(false);
  useLayoutEffect(() => {
    if (!reply || !addedReply.current) return;
    addedReply.current = false;
    replyKind.current?.focus();
  }, [reply]);
  return (
    <section className='space-y-2' aria-label={text('scope')}>
      {input('tenantId', facts.tenantId ?? '', (tenantId) =>
        onChange({
          ...facts,
          tenantId: tenantId.trim() ? tenantId : undefined,
        }),
      )}
      {'sourceId' in facts &&
        input('sourceId', facts.sourceId, (sourceId) =>
          onChange({ ...facts, sourceId }),
        )}
      {input('owner', facts.owner ?? '', (owner) =>
        onChange(
          facts.kind === 'schedule' || facts.kind === 'wait'
            ? { ...facts, owner }
            : { ...facts, owner: owner.trim() ? owner : undefined },
        ),
      )}
      {'direction' in facts && (
        <OfficeSelect
          label={text('direction')}
          placeholder='—'
          value={facts.direction}
          options={(
            [
              ['in', text('incoming')],
              ['out', text('outgoing')],
            ] as const
          ).map(([id, name]) => ({ id, name }))}
          onChange={(id) =>
            onChange({ ...facts, direction: id === 'out' ? 'out' : 'in' })
          }
          required
        />
      )}
      {facts.kind === 'file' &&
        input('version', facts.version, (version) =>
          onChange({ ...facts, version }),
        )}
      {facts.kind === 'record' &&
        (['previous', 'revision'] as const).map((field) => (
          <label key={field}>
            {text(field)}
            <ValidatedInput
              type='number'
              mandatory
              lower={field === 'previous' ? 0 : 1}
              step={1}
              value={Number.isFinite(facts[field]) ? facts[field] : ''}
              onChange={(e) =>
                onChange({ ...facts, [field]: e.currentTarget.valueAsNumber })
              }
            />
          </label>
        ))}
      {facts.kind === 'schedule' &&
        input('instant', facts.instant, (instant) =>
          onChange({ ...facts, instant }),
        )}
      {facts.kind === 'wait' && (
        <>
          {(['threadId', 'messageId', 'sentAt', 'observedAt'] as const).map(
            (field) => (
              <div key={field}>
                {input(field, facts[field], (value) =>
                  onChange({ ...facts, [field]: value }),
                )}
              </div>
            ),
          )}
          {reply && (
            <>
              <OfficeSelect
                label={text('replyKind')}
                triggerRef={replyKind}
                placeholder='—'
                value={reply.kind}
                options={(
                  [
                    ['answer', text('answer')],
                    ['automatic', text('automatic')],
                  ] as const
                ).map(([id, name]) => ({ id, name }))}
                onChange={(id) =>
                  onChange({
                    ...facts,
                    reply: {
                      ...reply,
                      kind: id === 'answer' ? 'answer' : 'automatic',
                    },
                  })
                }
                required
              />
              <OfficeSelect
                label={text('replyDirection')}
                placeholder='—'
                value={reply.direction}
                options={(
                  [
                    ['in', text('incoming')],
                    ['out', text('outgoing')],
                  ] as const
                ).map(([id, name]) => ({ id, name }))}
                onChange={(id) =>
                  onChange({
                    ...facts,
                    reply: { ...reply, direction: id === 'out' ? 'out' : 'in' },
                  })
                }
                required
              />
              {input('replyTenantId', reply.tenantId ?? '', (tenantId) =>
                onChange({
                  ...facts,
                  reply: {
                    ...reply,
                    tenantId: tenantId.trim() ? tenantId : undefined,
                  },
                }),
              )}
              {input('replySource', reply.sourceId, (sourceId) =>
                onChange({ ...facts, reply: { ...reply, sourceId } }),
              )}
              {input('replyThread', reply.threadId, (threadId) =>
                onChange({ ...facts, reply: { ...reply, threadId } }),
              )}
              {input('inReplyTo', reply.inReplyTo, (inReplyTo) =>
                onChange({ ...facts, reply: { ...reply, inReplyTo } }),
              )}
              {input('replyAt', reply.at, (at) =>
                onChange({ ...facts, reply: { ...reply, at } }),
              )}
            </>
          )}
          <Button
            type='button'
            variant='outline'
            data-office-action=''
            onClick={() => {
              addedReply.current = !reply;
              onChange({
                ...facts,
                reply: reply
                  ? undefined
                  : {
                      tenantId: facts.tenantId,
                      sourceId: facts.sourceId,
                      threadId: facts.threadId,
                      inReplyTo: facts.messageId,
                      at: facts.observedAt,
                      kind: 'answer',
                      direction: 'in',
                    },
              });
            }}
          >
            {text(reply ? 'removeReply' : 'addReply')}
          </Button>
        </>
      )}
    </section>
  );
}
