import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { useCrmApi } from '../../components/crm/api.js';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { Field, FieldError, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import { Disclosure } from '#components/office/disclosure';
import { PendingButton } from '#components/pending-button';
import { OfficeSelect } from '#components/office/OfficeSelect';
import {
  commercialSelection,
  type commercialReview,
  type CommercialSelection,
} from '../../../server/providers/crm/office-commercial-review.js';
import { useTrialAccess } from './office-trial-access.js';
import {
  CommercialResults,
  type OpenCommercialOrigin,
} from './office-commercial-results.js';
import { commercialText } from './office-commercial-text.js';

type Policy = CommercialSelection['policy'];
type Result = ReturnType<typeof commercialReview>;
type Draft = Record<keyof Policy, string>;
type Errors = Partial<Draft>;

const initialDraft: Draft = {
  invoiceDays: '',
  deliveryToleranceDays: '',
  reportStartDay: '',
  reportEndDay: '',
  reportFreshMinutes: '',
  timeZone: '',
};
const policyKeys = Object.keys(initialDraft) as (keyof Draft)[];

export function CommercialPolicyFields({
  language,
  value,
  errors,
  change,
}: {
  language: string;
  value: Draft;
  errors: Errors;
  change: (key: keyof Draft, value: string) => void;
}) {
  const id = useId();
  const t = commercialText(language);
  return (
    <div className='grid min-w-0 gap-3 sm:grid-cols-2'>
      {policyKeys.map((key) => (
        <Field key={key} data-invalid={Boolean(errors[key]) || undefined}>
          <FieldLabel htmlFor={id + key}>
            {t.fields[key]}{' '}
            <span aria-hidden='true' className='text-destructive'>
              *
            </span>
          </FieldLabel>
          <Input
            id={id + key}
            value={value[key]}
            type={key === 'timeZone' ? 'text' : 'number'}
            inputMode={key === 'timeZone' ? 'text' : 'numeric'}
            aria-required='true'
            aria-invalid={Boolean(errors[key]) || undefined}
            aria-describedby={errors[key] ? id + key + '-error' : undefined}
            onChange={(event) => change(key, event.currentTarget.value)}
          />
          {errors[key] && (
            <FieldError id={id + key + '-error'}>{errors[key]}</FieldError>
          )}
        </Field>
      ))}
    </div>
  );
}

export function CommercialPolicyReview({
  profileId,
  relationshipId,
  orders,
  sourceVersion,
  language,
  disabled,
  openOriginal,
}: {
  profileId: string;
  relationshipId: string;
  orders: ReadonlyMap<string, ReadonlySet<string>>;
  sourceVersion?: string;
  language: string;
  disabled: boolean;
  openOriginal?: OpenCommercialOrigin;
}) {
  const api = useCrmApi();
  const t = commercialText(language);
  const [draft, setDraft] = useState(initialDraft);
  const [orderId, setOrderId] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [result, setResult] = useState<Result>();
  const [readError, setReadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const invalidate = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    setResult(undefined);
    setReadError(false);
    setBusy(false);
  }, []);
  const access = useTrialAccess(profileId, invalidate);
  useLayoutEffect(() => () => pending.current?.abort(), []);

  const allowedLines = orders.get(orderId);
  async function check() {
    if (!allowedLines || disabled || pending.current) return;
    invalidate();
    const selection = commercialSelection.safeParse({
      orderId,
      policy: Object.fromEntries(
        policyKeys.map((key) => [
          key,
          key === 'timeZone'
            ? draft[key].trim()
            : draft[key].trim()
              ? Number(draft[key])
              : undefined,
        ]),
      ),
    });
    if (!selection.success) {
      setErrors(
        Object.fromEntries(
          selection.error.issues.flatMap(({ path }) => {
            const key = path[1] as keyof Draft | undefined;
            return key ? [[key, t.validation[key]]] : [];
          }),
        ),
      );
      return;
    }
    setErrors({});
    const controller = new AbortController();
    const generation = access.current;
    pending.current = controller;
    setBusy(true);
    try {
      const { data } = await api<{
        data: { version?: string; commercial?: Result };
      }>(
        'systemSettings/officeEvidence',
        'POST',
        {
          action: 'view',
          profileId,
          relationshipId,
          filter: { phrase: '', party: '', commercial: selection.data },
        },
        undefined,
        controller.signal,
      );
      if (controller.signal.aborted || access.current !== generation) return;
      const readback = data.commercial;
      if (
        data.version !== sourceVersion ||
        !readback ||
        readback.orderId !== orderId ||
        policyKeys.some(
          (key) => readback.policy[key] !== selection.data.policy[key],
        ) ||
        readback.lines.some((line) => !allowedLines.has(line.lineId)) ||
        readback.report.lines.some((line) => !allowedLines.has(line.lineId))
      ) {
        setReadError(true);
        return;
      }
      setResult(readback);
    } catch {
      if (!controller.signal.aborted && access.current === generation)
        setReadError(true);
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <Disclosure>
      <CollapsibleTrigger>{t.title}</CollapsibleTrigger>
      <CollapsibleContent keepMounted className='min-w-0 space-y-3'>
        <OfficeSelect
          label={t.order}
          placeholder={t.chooseOrder}
          value={allowedLines ? orderId : ''}
          onChange={(next) => {
            invalidate();
            if (!next || orders.has(next)) setOrderId(next);
          }}
          disabled={disabled}
          options={[...orders.keys()].map((id) => ({ id, name: id }))}
        />
        <CommercialPolicyFields
          language={language}
          value={draft}
          errors={errors}
          change={(key, value) => {
            invalidate();
            setDraft((current) => ({ ...current, [key]: value }));
            setErrors({});
          }}
        />
        <PendingButton
          type='button'
          variant='outline'
          busy={busy}
          pendingLabel={t.pending}
          disabled={!allowedLines || disabled}
          onClick={() => void check()}
        >
          {t.check}
        </PendingButton>
        {readError && <p role='alert'>{t.readError}</p>}
        {result && allowedLines && (
          <CommercialResults
            result={result}
            language={language}
            openOriginal={openOriginal}
            disabled={disabled}
          />
        )}
      </CollapsibleContent>
    </Disclosure>
  );
}
