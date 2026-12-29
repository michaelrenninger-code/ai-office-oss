import {
  samplePaths,
  sampleTimes,
} from '../../../server/providers/crm/office-file-rule.js';
import { Button } from '#components/ui/button';
import { Disclosure } from '#components/office/disclosure';
import { CollapsibleContent } from '#components/ui/collapsible';
import { CollapsibleTrigger } from '#components/ui/collapsible';
import { useState } from 'react';
import { useCrmText } from '#components/crm/api';
import { fileRuleText } from '../../locales/office-file-rule.js';
export function Pattern({
  value,
  change,
  folder,
  values,
  history,
  undo,
}: {
  value: string;
  change: (v: string) => void;
  folder: string;
  values: Record<string, string | string[]>;
  history: string[];
  undo: () => void;
}) {
  const { language } = useCrmText();
  const text = fileRuleText(language);
  const parts = value.match(/\{[^{}]+\}|[^{}_-]+|./gu) ?? [];
  const path = samplePaths(
    { ...values, folder, pattern: value },
    String(values.fileName ?? ''),
    String(values.sampleCustomer ?? ''),
    sampleTimes,
  )?.join(' · ');
  const [rejectedFor, setRejectedFor] = useState<string>();
  function apply(next: string) {
    if (next.length > 140) {
      setRejectedFor(value);
      return;
    }
    setRejectedFor(undefined);
    change(next);
  }
  function shift(i: number, by: number) {
    const next = [...parts];
    next.splice(i + by, 0, ...next.splice(i, 1));
    apply(next.join(''));
  }
  return (
    <>
      <div className='recipe-picks'>
        {['{datei}', '{datum}_{datei}', '{kunde}_{datum}_{datei}'].map(
          (t, i) => (
            <Button
              variant='ghost'
              type='button'
              data-office-action=''
              key={t}
              data-control-id='pattern'
              data-id={t}
              onClick={() => apply(t)}
            >
              {text((['original', 'dateAndOriginal', 'custom'] as const)[i])}
            </Button>
          ),
        )}
      </div>
      <div className='recipe-picks'>
        {['{kunde}', '{datum}', '{datei}', '{stamm}', '_', '-'].map((t) => (
          <Button
            variant='ghost'
            type='button'
            data-office-action=''
            key={t}
            data-control-id='token'
            data-id={t}
            onClick={() => apply(value + t)}
          >
            {t}
          </Button>
        ))}
        <Button
          variant='ghost'
          type='button'
          data-office-action=''
          data-control-id='move'
          disabled={parts.length < 2}
          onClick={() => shift(0, parts.length - 1)}
        >
          {text('moveFirst')}
        </Button>
      </div>
      <div role='status'>
        <p className='text-sm text-muted-foreground'>{text('preview')}</p>
        <p data-preview-path='' className='break-words'>
          {rejectedFor === value ? text('maxLength') : path || text('invalid')}
        </p>
      </div>
      <Button
        variant='ghost'
        type='button'
        data-office-action=''
        data-control-id='undoPattern'
        disabled={!history.length}
        onClick={() => {
          setRejectedFor(undefined);
          undo();
        }}
      >
        {text('undo')}
      </Button>
      <Disclosure>
        <CollapsibleTrigger>{text('editTokens')}</CollapsibleTrigger>
        <CollapsibleContent keepMounted>
          {parts.map((t, i) => (
            <div className='recipe-picks' key={parts.slice(0, i + 1).join('')}>
              <span>{t}</span>
              {i > 0 && (
                <Button
                  variant='ghost'
                  type='button'
                  data-office-action=''
                  data-control-id='shift'
                  aria-label={text('left')}
                  onClick={() => shift(i, -1)}
                >
                  ←
                </Button>
              )}
              {i < parts.length - 1 && (
                <Button
                  variant='ghost'
                  type='button'
                  data-office-action=''
                  data-control-id='shift'
                  aria-label={text('right')}
                  onClick={() => shift(i, 1)}
                >
                  →
                </Button>
              )}
              <Button
                variant='ghost'
                type='button'
                data-office-action=''
                data-control-id='dropToken'
                onClick={() => apply(parts.filter((_, j) => i !== j).join(''))}
              >
                {text('remove')}
              </Button>
            </div>
          ))}
        </CollapsibleContent>
      </Disclosure>
    </>
  );
}
