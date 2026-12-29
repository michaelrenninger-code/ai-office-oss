import { Card, CardContent, CardHeader, CardTitle } from '#components/ui/card';
import { useTranslation } from '@nocobase/i18n/client';
import type { reviewOfficeInstructions } from '../../../server/providers/crm/office-instruction-review.js';
import { instructionReviewText } from '../../locales/office-instruction-review.js';
import { AppliedRules } from './office-flow-rules.js';
import {
  instructionAmountText,
  type InstructionAmount,
} from './office-instruction-display.js';

type Result = Awaited<ReturnType<typeof reviewOfficeInstructions>>;
type Selection = Pick<
  Extract<Result, { status: 'ready' }>,
  | 'companyId'
  | 'profileId'
  | 'flowId'
  | 'revision'
  | 'sequence'
  | 'runId'
  | 'runRevision'
>;
type Props = {
  result: Result;
  selection: Selection;
  amounts?: { key: string; label: string; value: InstructionAmount }[];
};

export function OfficeInstructionReview({ result, selection, amounts }: Props) {
  const { i18n } = useTranslation();
  const officeText = instructionReviewText(i18n.language);
  const current =
    result.status === 'ready' &&
    result.companyId === selection.companyId &&
    result.profileId === selection.profileId &&
    result.flowId === selection.flowId &&
    result.revision === selection.revision &&
    result.sequence === selection.sequence &&
    result.runId === selection.runId &&
    result.runRevision === selection.runRevision;
  if (!current)
    return (
      <p role='status'>
        {officeText(result.status === 'blocked' ? result.reason : 'stale')}
      </p>
    );

  return (
    <Card>
      <CardHeader>
        <CardTitle>{officeText('instruction')}</CardTitle>
        <p className='text-muted-foreground'>
          {officeText('flow')} {result.revision}
        </p>
      </CardHeader>
      <CardContent className='space-y-3'>
        <p className='wrap-anywhere whitespace-pre-wrap'>
          {result.instruction}
        </p>
        {amounts?.length ? (
          <dl className='space-y-2'>
            {amounts.map(({ key, label, value }) => {
              const display = instructionAmountText(
                value,
                result.rules,
                i18n.language,
                key,
              );
              return display ? (
                <div className='wrap-anywhere' key={key}>
                  <dt>{label}</dt>
                  <dd>{display}</dd>
                </div>
              ) : null;
            })}
          </dl>
        ) : null}
        {result.rules.length > 0 && (
          <AppliedRules
            context={{ revision: result.profileRevision, rules: result.rules }}
            language={i18n.language}
          />
        )}
      </CardContent>
    </Card>
  );
}
