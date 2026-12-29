import { useState } from 'react';
import { Checkbox } from '#components/ui/checkbox';
import { ruleText } from '../../locales/office-profile-rules.js';
import {
  previewRules,
  type ProfileRule,
} from '../../../server/providers/crm/office-profile-rules.js';

export function FlowRules({
  language,
  rules,
  ids = [],
  select,
}: {
  language: string;
  rules: ProfileRule[];
  ids?: string[];
  select: (ids: string[]) => void;
}) {
  const officeText = ruleText(language);
  const [day, setDay] = useState(() => new Date().toISOString().slice(0, 10));
  const active = previewRules(rules, null, day, true);
  const missing = ids.filter((id) => !active.some((r) => r.id === id));
  if (!active.length && !ids.length) return null;
  return (
    <fieldset
      onFocus={() => setDay(new Date().toISOString().slice(0, 10))}
      className='space-y-2'
    >
      <legend>{officeText('title')}</legend>
      <p className='text-muted-foreground'>{officeText('trial')}</p>
      {active.map((r) => (
        <label key={r.id} className='flex items-start gap-2'>
          <Checkbox
            checked={ids.includes(r.id)}
            onCheckedChange={(checked) =>
              select(
                checked === true
                  ? [...ids, r.id]
                  : ids.filter((id) => id !== r.id),
              )
            }
          />
          <span className='min-w-0 break-words'>
            {officeText(r.kind)} · {r.key} · {r.value}
          </span>
        </label>
      ))}
      {missing.map((id) => (
        <label key={id} className='flex gap-2'>
          <Checkbox
            checked
            onCheckedChange={() => select(ids.filter((x) => x !== id))}
          />
          {officeText('missingRule')} · {id.slice(0, 8)}
        </label>
      ))}
    </fieldset>
  );
}
export type RuleContext = { revision: number; rules: ProfileRule[] };
export function AppliedRules({
  context,
  language,
}: {
  context: RuleContext;
  language: string;
}) {
  const officeText = ruleText(language);
  return (
    <section className='space-y-2 rounded-md border p-3'>
      <strong>
        {officeText('title')} · {officeText('revision')} {context.revision}
      </strong>
      {context.rules.map((r) => (
        <div key={r.id} className='break-words'>
          <p>
            {officeText(r.kind)} · {r.key} · {r.value}
          </p>
          <p className='text-muted-foreground'>
            {officeText(r.scope)} · {officeText('source')} · {r.source}
          </p>
        </div>
      ))}
    </section>
  );
}
