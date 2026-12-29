import { ChevronDown } from 'lucide-react';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { calculationText } from '../../locales/office-calculation.js';
export function FindingText({
  value,
  language,
  germanSummary = false,
  fold = false,
}: {
  value: string;
  language: string;
  germanSummary?: boolean;
  fold?: boolean;
}) {
  const translated = germanSummary && !language.startsWith('de');
  const body = (
    <p
      lang={germanSummary ? 'de' : undefined}
      className='whitespace-pre-wrap wrap-anywhere'
    >
      {value}
    </p>
  );
  if (
    !fold &&
    !translated &&
    value.length <= 280 &&
    value.split('\n').length <= 4
  )
    return body;
  return (
    <Disclosure>
      <CollapsibleTrigger className='group flex w-full min-h-11 items-center justify-between gap-2 rounded-md px-2 text-start hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring'>
        {calculationText(language)(translated ? 'germanReason' : 'reason')}
        <ChevronDown className='size-4 group-aria-expanded:rotate-180' />
      </CollapsibleTrigger>
      <CollapsibleContent>{body}</CollapsibleContent>
    </Disclosure>
  );
}
