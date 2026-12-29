import { allowsCountrySelection } from './office-b-editor.js';
import { ArrowRight, CheckCircle2, CircleMinus } from 'lucide-react';
import { CountryCost } from './office-country-cost.js';
import { requestedCountries } from './office-country-request.js';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { createUuid, useSubmission } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { useCallback, useState } from 'react';
import type { z } from 'zod';
import type {
  editorChangeResult,
  editorChangeCommand,
  editorCountrySuggestionInput,
  editorCountrySuggestionResult,
} from '../../../server/providers/crm/office-editor-change.js';
import { useCrmApi, useCrmQuery } from '../../components/crm/api.js';
import { CountryChoice, CountryLabel } from '../../components/crm/geography.js';
import { filterText } from '../../locales/office-filter-review.js';
import type { Version } from './office-draft.js';
import { useTrialAccess } from './office-trial-access.js';
type Result = z.infer<typeof editorChangeResult>;
type Command = z.infer<typeof editorChangeCommand>;
type CountryRequest = z.infer<typeof editorCountrySuggestionInput>['request'];
type CountryOutcome = z.infer<typeof editorCountrySuggestionResult>;
type Submission =
  Command | { action: 'suggestCountry'; request: CountryRequest };
type Props = {
  version: Version;
  owner: string;
  refresh: () => void;
  initialCountrySelection?: string[];
  onSaved?: (revision: number) => void;
  close?: () => void;
};
type Draft =
  | {
      kind: 'filter' | 'exclusion' | 'countries' | 'developer';
      value: string;
    }
  | { kind: 'selection'; countries: string[] };
export function FilterReview(props: Props) {
  const { owner, version: v } = props;
  return (
    <RevisionReview
      key={JSON.stringify([
        owner,
        v.flowId,
        v.revision,
        v.sequence,
        v.definition.profileId,
      ])}
      {...props}
    />
  );
}
function RevisionReview({
  version: v,
  owner,
  refresh,
  initialCountrySelection,
  onSaved,
  close,
}: Props) {
  const [cost, setCost] = useState<{
    subject: ReturnType<typeof revisionTarget>;
    countries: string[];
  }>();
  const [mandateId, setMandateId] = useState<string>();
  const { i18n } = useTranslation();
  const officeText = filterText(i18n.language);
  const api = useCrmApi();
  const d = v.definition;
  const [draft, setDraft] = useState<Draft | undefined>(() =>
    initialCountrySelection
      ? { kind: 'selection', countries: initialCountrySelection }
      : undefined,
  );
  const [result, setResult] = useState<Result>();
  const [retry, setRetry] = useState<Submission>();
  const [suggestionIssue, setSuggestionIssue] =
    useState<Exclude<CountryOutcome['status'], 'review'>>();
  const [suggestionSource, setSuggestionSource] =
    useState<Extract<CountryOutcome, { status: 'review' }>['source']>();
  const submission = useSubmission({
    scope: JSON.stringify([
      'filter-edit',
      owner,
      v.flowId,
      v.revision,
      v.sequence,
    ]),
  });
  const reset = useCallback(() => {
    setCost(undefined);
    setMandateId(undefined);
    setResult(undefined);
    setRetry(undefined);
    setSuggestionIssue(undefined);
    setSuggestionSource(undefined);
    setDraft(undefined);
  }, []);
  const epoch = useTrialAccess(d.profileId, reset);
  const { data: countryOptions } = useCrmQuery<string[]>(
    'systemSettings/officeFlows/manual/filterCountryOptions',
    !v.archived && !!d.sourceSettings?.readTables.includes('crm:crmCompanies'),
  );
  if (
    v.archived ||
    !d.sourceSettings ||
    !['manual', 'dialog', 'both'].includes(d.start)
  )
    return null;
  const busy = submission.submitting;
  const source = d.sourceSettings;
  const currentCountries: readonly string[] | undefined =
    source.companyCountries;
  const developer = draft?.kind === 'developer';
  const selection = draft?.kind === 'selection' ? draft.countries : undefined;
  const countries = developer || draft?.kind === 'countries' || !!selection;
  const exclusion = draft?.kind === 'exclusion';
  const before = countries ? '' : exclusion ? source.except : source.filter;
  const next = draft && 'value' in draft ? draft.value.trim() : '';
  const previous = before.toLocaleLowerCase('de');
  const normalized = next.toLocaleLowerCase('de');
  const selectionNarrows = selection
    ? selection.length > 0 &&
      selection.length <
        (currentCountries?.length ?? countryOptions?.length ?? 0)
    : countries ||
      (!!next &&
        (exclusion
          ? !before
          : normalized !== previous && normalized.includes(previous)));
  const canAddCountries = allowsCountrySelection(d);
  const canCheck =
    selectionNarrows &&
    (!initialCountrySelection ||
      (canAddCountries &&
        selection?.every((code) =>
          (currentCountries ?? countryOptions ?? []).includes(code),
        )));
  const canSelectCountries =
    canAddCountries &&
    (countryOptions?.length ?? 0) > 1 &&
    (!currentCountries || currentCountries.length > 1);
  const parsedCountries =
    developer &&
    canSelectCountries &&
    normalized !== officeText('developerPhrase').toLocaleLowerCase('de')
      ? requestedCountries(
          next,
          i18n.language,
          currentCountries ?? countryOptions ?? [],
        )
      : undefined;
  const title = selection
    ? 'selectCountries'
    : developer
      ? 'openDeveloper'
      : countries
        ? 'openCountries'
        : exclusion
          ? 'openExclusion'
          : 'open';
  function revisionTarget() {
    return {
      operationId: createUuid(),
      flowId: v.flowId,
      profileId: d.profileId,
      baseRevision: v.revision,
      sequence: v.sequence ?? 0,
      start: d.start === 'dialog' ? ('dialog' as const) : ('manual' as const),
    };
  }
  async function send(command: Submission) {
    if (busy) return;
    const stamp = epoch.current;
    try {
      const response = await submission.run(
        { owner, command, ...(mandateId ? { mandateId } : {}) },
        async (key, signal, input) => {
          if (input.command.action === 'suggestCountry')
            return api<{ data: CountryOutcome }>(
              'systemSettings/officeFlows/manual/filterSuggestion',
              'POST',
              { owner: input.owner, request: input.command.request },
              key,
              signal,
            );
          const response = await api<{ data: Result }>(
            'systemSettings/officeFlows/manual/filterChange',
            'POST',
            input,
            key,
            signal,
          );
          return {
            data: {
              status: 'review' as const,
              result: response.data,
              source: undefined,
            },
          };
        },
      );
      if (!response || epoch.current !== stamp) return;
      const outcome = response.data;
      if (outcome.status !== 'review') {
        setRetry(undefined);
        setSuggestionIssue(outcome.status);
        return;
      }
      const data = outcome.result;
      const operationId =
        command.action === 'suggestCountry'
          ? command.request.operationId
          : command.operationId;
      if (
        data.operationId !== operationId ||
        data.flowId !== v.flowId ||
        data.profileId !== d.profileId ||
        data.baseRevision !== v.revision ||
        data.changeType !==
          (countries
            ? 'companyCountries'
            : exclusion
              ? 'sourceExclusion'
              : undefined) ||
        (countries && !data.countryReach) ||
        (selection &&
          (data.countrySelection?.length !== selection.length ||
            !selection.every((code) =>
              data.countrySelection?.includes(code),
            ))) ||
        (exclusion && !data.reach) ||
        (command.action === 'suggestCountry' && !outcome.source)
      )
        throw Error();
      setRetry(undefined);
      setSuggestionIssue(undefined);
      if (outcome.source) setSuggestionSource(outcome.source);
      setResult(data);
      if (data.status === 'completed') {
        if (data.receipt) onSaved?.(data.receipt.revision);
        refresh();
      }
      if (data.status === 'cancelled') {
        setMandateId(undefined);
        setSuggestionSource(undefined);
        setDraft(undefined);
        close?.();
      }
    } catch {
      if (epoch.current === stamp) setRetry(command);
    }
  }
  if (cost)
    return (
      <CountryCost
        owner={owner}
        subject={cost.subject}
        countries={cost.countries}
        onCancel={() => setCost(undefined)}
        onReview={(id, review) => {
          setCost(undefined);
          setMandateId(id);
          setDraft({ kind: 'selection', countries: cost.countries });
          setSuggestionIssue(undefined);
          setSuggestionSource('configured');
          setResult(review);
        }}
      />
    );
  const modelCountries =
    selection && canCheck
      ? selection
      : developer && normalized === officeText('developerPhrase').toLocaleLowerCase('de')
        ? ['DE', 'AT']
        : undefined;
  if (!draft && initialCountrySelection) return null;
  if (!draft)
    return (
      <div>
        {result?.status === 'cancelled' && (
          <p role='status'>{officeText('cancelled')}</p>
        )}
        {currentCountries && (
          <p className='text-sm'>
            {officeText('countryRule')} · <CountryList codes={currentCountries} />
          </p>
        )}
        <div className='flex flex-wrap gap-2'>
          {!currentCountries && (
            <Button
              type='button'
              variant='outline'
              onClick={() => {
                setResult(undefined);
                setDraft({ kind: 'filter', value: before });
              }}
            >
              {officeText('open')}
            </Button>
          )}
          {!currentCountries && !source.except && (
            <Button
              type='button'
              variant='outline'
              onClick={() => {
                setResult(undefined);
                setDraft({ kind: 'exclusion', value: '' });
              }}
            >
              {officeText('openExclusion')}
            </Button>
          )}
          {!currentCountries && canAddCountries && (
            <Button
              type='button'
              variant='outline'
              onClick={() => {
                setResult(undefined);
                setDraft({ kind: 'countries', value: '' });
              }}
            >
              {officeText('openCountries')}
            </Button>
          )}
          {!currentCountries && canAddCountries && (
            <Button
              type='button'
              variant='outline'
              onClick={() => {
                setResult(undefined);
                setDraft({ kind: 'developer', value: '' });
              }}
            >
              {officeText('openDeveloper')}
            </Button>
          )}
          {canSelectCountries && (
            <Button
              type='button'
              variant='outline'
              onClick={() => {
                setResult(undefined);
                setDraft({ kind: 'selection', countries: [] });
              }}
            >
              {officeText('selectCountries')}
            </Button>
          )}
        </div>
      </div>
    );
  const decision = result && {
    operationId: result.operationId,
    revision: result.revision,
  };
  return (
    <section
      className={
        initialCountrySelection
          ? 'guide-review'
          : 'space-y-3 rounded-lg border bg-card p-3'
      }
    >
      {!initialCountrySelection && (
        <>
          <h4 className='font-medium'>{officeText(title)}</h4>
          <p className='text-sm text-muted-foreground'>
            {officeText(
              selection
                ? 'selectionHelp'
                : developer
                  ? 'developerHelp'
                  : countries
                    ? 'countryHelp'
                    : exclusion
                      ? 'exclusionHelp'
                      : 'help',
            )}
          </p>
        </>
      )}
      {selection ? (
        <div className='space-y-2 text-sm'>
          <p>
            {officeText('before')} ·{' '}
            {currentCountries ? (
              <CountryList codes={currentCountries} />
            ) : (
              officeText('noCountryLimit')
            )}
          </p>
          <p>
            {officeText('withChange')} ·{' '}
            {selection.length ? (
              <CountryList codes={selection} />
            ) : (
              officeText('noSelection')
            )}
          </p>
          {!initialCountrySelection?.length && !busy && !result && !retry && (
            // The body-ported list needs to sit above the office dialog (z-61).
            <div className='space-y-2 [body:has(&_input[aria-expanded=true])_div:has(>[data-slot=combobox-content][data-open])]:z-[62]'>
              <CountryChoice
                label={officeText('addCountry')}
                value=''
                codes={(currentCountries ?? countryOptions ?? []).filter(
                  (code) => !selection.includes(code),
                )}
                onChange={(code) => {
                  if (!code || selection.includes(code)) return;
                  setSuggestionIssue(undefined);
                  setDraft({
                    kind: 'selection',
                    countries: [...selection, code],
                  });
                }}
              />
              <div className='flex flex-wrap gap-2'>
                {selection.map((code) => (
                  <Button
                    key={code}
                    type='button'
                    variant='outline'
                    size='sm'
                    onClick={() => {
                      setSuggestionIssue(undefined);
                      setDraft({
                        kind: 'selection',
                        countries: selection.filter((value) => value !== code),
                      });
                    }}
                  >
                    {officeText('removeCountry')} · <CountryLabel code={code} />
                  </Button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : developer && !result ? (
        <label className='grid gap-1'>
          {officeText('developerRequest')}
          <Input
            value={draft.value}
            placeholder={officeText('developerPhrase')}
            maxLength={100}
            disabled={busy || !!retry || !!suggestionIssue}
            onChange={(event) => {
              if (!suggestionIssue)
                setDraft({ ...draft, value: event.target.value });
            }}
          />
        </label>
      ) : countries ? (
        <div className='text-sm'>
          <div>{officeText('countryRule')}</div>
          {developer && (
            <div>
              {officeText('before')} · {officeText('noCountryLimit')}
            </div>
          )}
          <div>
            {developer && <>{officeText('withChange')} · </>}
            {officeText('countryList')}
          </div>
        </div>
      ) : (
        <>
          <p className='break-words'>
            {officeText('before')} · {(result?.before ?? before) || '—'}
          </p>
          <label className='grid gap-1'>
            {officeText(exclusion ? 'exclusionText' : 'after')}
            <Input
              value={result?.after ?? ('value' in draft ? draft.value : '')}
              maxLength={140}
              disabled={busy || !!result || !!retry}
              onChange={(event) => {
                if ('value' in draft)
                  setDraft({ ...draft, value: event.target.value });
              }}
            />
          </label>
        </>
      )}
      {suggestionSource && <p className='text-sm'>{officeText(suggestionSource)}</p>}
      {suggestionIssue && <p role='status'>{officeText(suggestionIssue)}</p>}
      {result && (
        <p role='status'>
          {officeText(result.status)}
          {result.receipt && ' · V' + result.receipt.revision}
        </p>
      )}
      {result?.reach && (
        <dl className='space-y-2 text-sm'>
          <dt className='font-medium'>{officeText('reach')}</dt>
          {Object.entries(result.reach).map(([key, test]) => (
            <dd key={key} className='break-words'>
              <div>{test.source}</div>
              <div className='text-muted-foreground'>
                {officeText('before')} · {officeText(test.before ? 'passes' : 'excluded')}
                {' → '}
                {officeText('withChange')} · {officeText(test.after ? 'passes' : 'excluded')}
              </div>
            </dd>
          ))}
        </dl>
      )}
      {result?.countryReach && initialCountrySelection && (
        <dl className='guide-results'>
          <dt className='font-medium'>{officeText('countryReach')}</dt>
          {result.countryReach.map((test) => (
            <dd key={test.country ?? 'missing'}>
              <b>
                {test.country === null ? (
                  officeText('missing')
                ) : (
                  <CountryLabel code={test.country} />
                )}
              </b>
              <span data-included={test.before}>
                {test.before ? <CheckCircle2 /> : <CircleMinus />}
                {officeText(test.before ? 'included' : 'excluded')}
              </span>
              <ArrowRight aria-hidden='true' />
              <span data-included={test.after}>
                {test.after ? <CheckCircle2 /> : <CircleMinus />}
                {officeText(test.after ? 'included' : 'excluded')}
              </span>
            </dd>
          ))}
        </dl>
      )}
      {result?.countryReach && !initialCountrySelection && (
        <dl className='space-y-2 text-sm'>
          <dt className='font-medium'>{officeText('countryReach')}</dt>
          {result.countryReach.map((test) => (
            <dd key={test.country ?? 'missing'}>
              {test.country === null ? (
                officeText('missing')
              ) : test.country === 'DE' ||
                test.country === 'AT' ||
                test.country === 'CH' ? (
                officeText(test.country)
              ) : (
                <CountryLabel code={test.country} />
              )}{' '}
              · {officeText('before')} · {officeText(test.before ? 'passes' : 'excluded')}
              {' → '}
              {officeText('withChange')} · {officeText(test.after ? 'passes' : 'excluded')}
            </dd>
          ))}
        </dl>
      )}
      {result?.modelCost && (
        <p className='text-sm'>
          {officeText('modelMaximum')} · {result.modelCost.maximum} · {officeText('modelCharged')}{' '}
          · {result.modelCost.charged}
        </p>
      )}
      {retry && <p role='alert'>{officeText('failed')}</p>}
      <div className='flex flex-wrap gap-2'>
        {retry ? (
          <Button
            type='button'
            disabled={busy}
            onClick={() => void send(retry)}
          >
            {officeText('retry')}
          </Button>
        ) : (
          <>
            {!initialCountrySelection && !result && modelCountries && (
              <Button
                type='button'
                variant='outline'
                disabled={busy}
                onClick={() =>
                  setCost({
                    subject: revisionTarget(),
                    countries: modelCountries,
                  })
                }
              >
                {officeText('modelPreview')}
              </Button>
            )}
            {!result && developer && parsedCountries && !suggestionIssue && (
              <Button
                type='button'
                disabled={busy}
                onClick={() =>
                  setDraft({ kind: 'selection', countries: parsedCountries })
                }
              >
                {officeText('reviewCountries')}
              </Button>
            )}
            {!result && developer && !parsedCountries && (
              <Button
                type='button'
                disabled={
                  busy ||
                  normalized !== officeText('developerPhrase').toLocaleLowerCase('de') ||
                  suggestionIssue === 'pending' ||
                  suggestionIssue === 'replay'
                }
                onClick={() =>
                  void send({
                    action: 'suggestCountry',
                    request: {
                      ...revisionTarget(),
                      intent: 'restrictCompanyCountriesDEAT',
                    },
                  })
                }
              >
                {officeText('requestSuggestion')}
              </Button>
            )}
            {!initialCountrySelection &&
              !result &&
              selection &&
              !suggestionIssue && (
                <Button
                  type='button'
                  variant='outline'
                  disabled={busy || !canCheck}
                  onClick={() =>
                    void send({
                      action: 'suggestCountry',
                      request: {
                        ...revisionTarget(),
                        intent: 'restrictCompanyCountrySelection',
                        countries: selection,
                      },
                    })
                  }
                >
                  {officeText('requestSuggestion')}
                </Button>
              )}
            {suggestionIssue && !selection && (
              <Button
                type='button'
                variant='outline'
                disabled={busy}
                onClick={() => {
                  setSuggestionIssue(undefined);
                  setDraft({ kind: 'countries', value: '' });
                }}
              >
                {officeText('openCountries')}
              </Button>
            )}
            {!result && !developer && (
              <Button
                type='button'
                disabled={busy || !canCheck}
                onClick={() =>
                  void send({
                    action: 'check',
                    ...revisionTarget(),
                    patch: selection
                      ? { countrySelection: selection }
                      : countries
                        ? { companyCountries: ['DE', 'AT'] }
                        : exclusion
                          ? { sourceExclusion: next }
                          : { sourceFilter: next },
                  })
                }
              >
                {officeText('check')}
              </Button>
            )}
            {decision &&
              result?.status === 'checked' &&
              result.audit.passed && (
                <Button
                  type='button'
                  disabled={busy}
                  onClick={() =>
                    void send({ ...decision, action: 'confirm', confirm: true })
                  }
                >
                  {officeText('confirm')}
                </Button>
              )}
            {decision && result?.status === 'confirmed' && (
              <Button
                type='button'
                disabled={busy}
                onClick={() => void send({ ...decision, action: 'execute' })}
              >
                {officeText('execute')}
              </Button>
            )}
          </>
        )}
        {result?.status !== 'completed' && (!retry || !submission.pending) && (
          <Button
            type='button'
            variant='outline'
            disabled={busy}
            onClick={() =>
              decision
                ? void send({ ...decision, action: 'cancel' })
                : (close ?? reset)()
            }
          >
            {officeText('cancel')}
          </Button>
        )}
      </div>
    </section>
  );
}

function CountryList({ codes }: { codes: readonly string[] }) {
  return codes.map((code, index) => (
    <span key={code}>
      {index > 0 && ', '}
      <CountryLabel code={code} />
    </span>
  ));
}
