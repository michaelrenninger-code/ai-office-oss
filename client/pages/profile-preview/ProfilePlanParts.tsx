import { ChevronDown } from 'lucide-react';

import { Button } from '#components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import type { Label, Profile, ProfileReview } from '../../c-contract.js';
import { ProfilePlanFields } from './ProfilePlanSteps.js';
import type { profileDialogText } from './profile-dialog-text.js';

type Column = ProfileReview['columns'][number];
type Words = ReturnType<typeof profileDialogText>;
export type CheckedPlanPart = {
  area: Label;
  fields: { label: Label; column: Column }[];
};

export function ProfilePlanParts({
  profile,
  parts,
  fieldCount,
  firstCount,
  missingCount,
  missingAreas,
  valid,
  checked,
  disabled,
  confirm,
  words,
}: {
  profile: Profile;
  parts: CheckedPlanPart[];
  fieldCount: number;
  firstCount: number;
  missingCount: number;
  missingAreas: number;
  valid: boolean;
  checked: boolean;
  disabled: boolean;
  confirm: () => void;
  words: Words;
}) {
  const count = (amount: number) =>
    `${amount} ${words(amount === 1 ? 'planField' : 'planFields')}`;
  return (
    <section
      className='grid min-w-0 gap-3 rounded-xl border p-3 text-sm wrap-anywhere'
      aria-label={words('multipartPlan')}
    >
      <h4 className='font-semibold'>{words('multipartPlan')}</h4>
      <dl className='grid min-w-0 gap-2 sm:grid-cols-3'>
        <div>
          <dt className='font-medium'>{words('completeScope')}</dt>
          <dd>{count(fieldCount)}</dd>
        </div>
        <div>
          <dt className='font-medium'>{words('firstPreview')}</dt>
          <dd>{count(firstCount)}</dd>
        </div>
        <div>
          <dt className='font-medium'>{words('remainingScope')}</dt>
          <dd>{count(fieldCount - firstCount)}</dd>
        </div>
      </dl>
      {valid ? (
        <div className='grid min-w-0 gap-2'>
          {parts.map(({ area, fields }, index) => (
            <Collapsible
              key={JSON.stringify([area.id, fields[0]?.label.id])}
              className='min-w-0 rounded-lg border'
            >
              <CollapsibleTrigger
                render={<Button type='button' variant='ghost' />}
                className='h-auto min-h-11 w-full justify-start text-start whitespace-normal wrap-anywhere'
              >
                <ChevronDown aria-hidden='true' className='shrink-0' />
                <span>
                  {words('planPart')} {index + 1} · {area.name} ·{' '}
                  {count(fields.length)}
                </span>
              </CollapsibleTrigger>
              <CollapsibleContent className='grid min-w-0 gap-1 px-2 pb-2'>
                {fields.length === 0 && <p>{words('emptyPlanArea')}</p>}
                {fields.map(({ label, column }) => (
                  <Collapsible key={label.id} className='min-w-0'>
                    <CollapsibleTrigger
                      render={<Button type='button' variant='outline' />}
                      className='h-auto min-h-11 w-full justify-start text-start whitespace-normal wrap-anywhere'
                    >
                      <ChevronDown aria-hidden='true' className='shrink-0' />
                      {label.name}
                    </CollapsibleTrigger>
                    <CollapsibleContent className='min-w-0 p-2'>
                      <ProfilePlanFields
                        profile={profile}
                        columns={[column]}
                        words={words}
                        disabled={disabled}
                      />
                    </CollapsibleContent>
                  </Collapsible>
                ))}
              </CollapsibleContent>
            </Collapsible>
          ))}
        </div>
      ) : (
        <div role='alert'>
          <p>{words('invalidParts')}</p>
          {missingCount > 0 && (
            <p>
              {words('missingPlanFields')} · {missingCount}
            </p>
          )}
          {missingAreas > 0 && (
            <p>
              {words('missingPlanAreas')} · {missingAreas}
            </p>
          )}
        </div>
      )}
      {checked ? (
        <p role='status'>{words('completeChecked')}</p>
      ) : (
        <Button
          type='button'
          variant='outline'
          className='h-auto justify-self-start whitespace-normal'
          disabled={disabled || !valid}
          onClick={confirm}
        >
          {words('checkComplete')}
        </Button>
      )}
    </section>
  );
}
