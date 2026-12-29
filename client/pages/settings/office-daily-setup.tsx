import { dailyLibraryName } from '../../../shared/office-flow-modules.js';
import { useSubmission } from '@nocobase/app-client';
import { useCallback, useState } from 'react';
import { BookOpenCheck } from 'lucide-react';
import { useCrmApi, useCrmText, useSessionUserId } from '#components/crm/api';
import { Button } from '#components/ui/button';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { moduleName } from '../../locales/office-modules.js';
import { useOfficeDialogText } from './office-b-editor.js';
import { dailyText } from '../../locales/office-daily-setup.js';
import { useTrialAccess } from './office-trial-access.js';
import type { DailyCatalog } from '../../../server/providers/crm/office-daily-setup.js';
import type { FlowProposalResult, Version } from './office-draft.js';

type Props = { profileId: string; profileName: string; onSaved: () => void };
type Plan = DailyCatalog['plans'][number];
const path = 'systemSettings/officeFlows/proposal';

export function OfficeDailySetup(props: Props) {
  const user = useSessionUserId();
  if (!user || !props.profileId || !dailyLibraryName(props.profileName))
    return null;
  return (
    <DailyPickerPanel
      key={JSON.stringify([user, props.profileId, props.profileName])}
      {...props}
      user={user}
    />
  );
}
function DailyPickerPanel({
  user,
  profileId,
  profileName,
  onSaved,
}: Props & { user: string }) {
  const api = useCrmApi();
  const officeText = useOfficeDialogText();
  const t = dailyText(useCrmText().language);
  const [catalog, setCatalog] = useState<DailyCatalog>();
  const [filter, setFilter] = useState('');
  const [id, setId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  const clear = useCallback(() => {
    setCatalog(undefined);
    setError(false);
    setSaved(false);
    setLoading(false);
    setFilter('');
    setId('');
  }, [setSaved, setId]);
  const generation = useTrialAccess(profileId, clear);
  async function load() {
    const stamp = generation.current;
    setLoading(true);
    setError(false);
    setSaved(false);
    try {
      const { data } = await api<{ data: DailyCatalog }>(
        path + '/daily?' + new URLSearchParams({ profileId }).toString(),
      );
      if (generation.current !== stamp) return;
      if (
        data.profileId !== profileId ||
        data.profileName !== profileName ||
        !data.plans.length
      )
        throw Error('Profile mismatch');
      setCatalog(data);
    } catch {
      if (generation.current === stamp) setError(true);
    } finally {
      if (generation.current === stamp) setLoading(false);
    }
  }
  if (!catalog)
    return (
      <div className='flex flex-wrap items-center gap-2'>
        <Button
          type='button'
          variant='outline'
          disabled={loading}
          onClick={() => void load()}
        >
          <BookOpenCheck aria-hidden='true' />
          {loading ? t('pending') : t('open')}
        </Button>
        {error && (
          <span role='alert' className='text-sm text-destructive'>
            {t('unavailable')}
          </span>
        )}
        {saved && (
          <span role='status' className='text-sm text-muted-foreground'>
            {t('saved')}
          </span>
        )}
      </div>
    );
  const modules = [...new Set(catalog.plans.map((p) => p.moduleKey))];
  const segment = filter || modules[0];
  const plans = catalog.plans.filter((p) => p.moduleKey === segment);
  const plan = plans.find((p) => p.flowId === id);
  return (
    <section
      data-office-cluster='panel'
      aria-label={t('open')}
      className='grid min-w-0 gap-4 rounded-xl border bg-card p-4 text-card-foreground'
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <strong>
          {t('open')} · {profileName}
        </strong>
        <Button type='button' variant='ghost' size='sm' onClick={clear}>
          {t('close')}
        </Button>
      </div>
      <div className='flex flex-wrap gap-3'>
        <OfficeSelect
          required
          className='flex-1 basis-44'
          label={t('module')}
          placeholder={t('choose')}
          value={segment}
          options={modules.map((m) => ({
            id: m,
            name:
              moduleName(m, officeText) +
              ' · ' +
              catalog.plans.filter((p) => p.moduleKey === m).length,
          }))}
          onChange={(v) => {
            setFilter(v);
            setId('');
          }}
        />
        <OfficeSelect
          required
          className='flex-1 basis-64'
          label={t('template')}
          placeholder={t('choose')}
          value={id}
          options={plans.map((p) => ({
            id: p.flowId,
            name: p.name + ' · ' + (p.existing ? t('exists') : t(p.kind)),
            disabled: p.existing,
          }))}
          onChange={setId}
        />
      </div>
      {plan && !plan.existing && (
        <DailyInstallPanel
          key={plan.flowId}
          plan={plan}
          user={user}
          profileId={profileId}
          onSaved={() => {
            clear();
            setSaved(true);
            onSaved();
          }}
        />
      )}
    </section>
  );
}

function DailyInstallPanel({
  plan,
  user,
  profileId,
  onSaved,
}: {
  plan: Plan;
  user: string;
  profileId: string;
  onSaved: () => void;
}) {
  const t = dailyText(useCrmText().language);
  const api = useCrmApi();
  const [chosen, setChosen] = useState(plan.choices.length === 1 ? '0' : '');
  const selection = chosen ? plan.choices[Number(chosen)] : undefined;
  const [proof, setProof] = useState<string>();
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const clear = useCallback(() => {
    setProof(undefined);
    setWorking(false);
    setFailed(false);
  }, []);
  const generation = useTrialAccess(profileId, clear);
  const submit = useSubmission({
    scope: JSON.stringify([user, 'office.daily', profileId, plan.flowId]),
  });
  async function apply() {
    if (!selection || working) return;
    const input = selection.input;
    if (
      input.definition.profileId !== profileId ||
      input.flowId !== plan.flowId
    )
      return;
    const stamp = generation.current;
    setWorking(true);
    setFailed(false);
    try {
      if (!proof) {
        const { data } = await api<{ data: FlowProposalResult }>(
          path,
          'POST',
          input,
        );
        if (stamp !== generation.current) return;
        if (
          !data.proof ||
          !data.preview.ok ||
          data.definition.profileId !== profileId ||
          data.definition.name !== plan.name ||
          data.definition.moduleKey !== plan.moduleKey
        )
          throw Error('Review failed');
        setProof(data.proof);
        return;
      }
      const done = await submit.run(
        { ...input, proof, confirm: true },
        async (key, signal, snapshot) => {
          const { data } = await api<{ data: Version }>(
            path + '/save',
            'POST',
            snapshot,
            key,
            signal,
          );
          if (
            signal.aborted ||
            data.flowId !== plan.flowId ||
            data.revision !== 1 ||
            data.definition.profileId !== profileId ||
            data.active
          )
            throw Error('Unconfirmed save');
          return true;
        },
      );
      if (done && stamp === generation.current) onSaved();
    } catch {
      if (stamp === generation.current) setFailed(true);
    } finally {
      if (stamp === generation.current) setWorking(false);
    }
  }
  const uncertain = submit.pending && !submit.submitting;
  return (
    <div className='grid gap-3 border-t pt-3'>
      <p className='text-sm leading-relaxed wrap-anywhere'>
        {plan.instructions}
      </p>
      {plan.skill && (
        <div className='grid gap-1'>
          <strong className='text-sm'>{plan.skill}</strong>
          {!plan.choices.length ? (
            <p className='text-sm text-muted-foreground'>{t('missing')}</p>
          ) : (
            <OfficeSelect
              required
              label={t('agent')}
              disabled={working || submit.pending}
              placeholder={t('choose')}
              options={plan.choices.map((c, i) => ({
                id: String(i),
                name: c.agent,
              }))}
              value={chosen}
              onChange={(v) => {
                clear();
                setChosen(v);
              }}
            />
          )}
        </div>
      )}
      {selection && (
        <div className='flex flex-wrap items-center justify-between gap-2'>
          {failed || uncertain ? (
            <p role='alert' className='text-sm text-destructive'>
              {t(uncertain ? 'uncertain' : 'failed')}
            </p>
          ) : proof ? (
            <p role='status' className='text-sm text-muted-foreground'>
              {t('ready')}
            </p>
          ) : null}
          <Button
            type='button'
            disabled={working || submit.submitting}
            onClick={() => void apply()}
          >
            {t(
              working
                ? 'pending'
                : !proof
                  ? 'review'
                  : uncertain
                    ? 'retry'
                    : 'save',
            )}
          </Button>
        </div>
      )}
    </div>
  );
}
