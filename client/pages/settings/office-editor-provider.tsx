import { Button } from '#components/ui/button';
import { OfficeSelect } from '#components/office/OfficeSelect';
import type { ModelServiceView } from '@nocobase/app-plugin-agents/shared/models';
import { useTranslation } from '@nocobase/i18n/client';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useCrmApi } from '../../components/crm/api.js';
import { officeModelReadinessText } from '../../locales/office-model-readiness.js';
import { officeProviderCopy } from '../../locales/office-editor-provider.js';
import { useTrialAccess, withdrawTrialAccess } from './office-trial-access.js';

type Selection = {
  modelService: string;
  models: { alias: string; model: string }[];
  tasks: string[];
};
type Response = {
  valid: boolean;
  available: boolean;
  revision: number;
  evidence?: string;
  bound?: boolean;
  bindingStatus?: 'unbound' | 'current' | 'unavailable' | 'revoked';
  selection?: Selection;
};
type Props = {
  values: Record<string, string>;
  profileId: string;
  slot: string;
};

export function ProviderProbe({ profileId, slot, values }: Props) {
  const { Modelle, Aufgaben, Freigabe } = values;
  return (
    <NativeBindingForm
      key={JSON.stringify([profileId, slot, Modelle, Aufgaben, Freigabe])}
      profileId={profileId}
      slot={slot}
      values={values}
    />
  );
}

function NativeBindingForm({ values, profileId, slot }: Props) {
  const api = useCrmApi();
  const { i18n } = useTranslation();
  const readiness = officeModelReadinessText(i18n.language ?? 'de');
  const copy = officeProviderCopy(i18n.language ?? 'de');
  const [services, setServices] = useState<readonly ModelServiceView[]>();
  const [service, setService] = useState('');
  const [models, setModels] = useState<Record<string, string>>({});
  const [state, setState] = useState<Response>();
  const [proof, setProof] = useState<{ evidence: string; revision: number }>();
  const [confirmWithdrawal, setConfirmWithdrawal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const opened = useRef(false);
  const generation = useRef(0);
  useLayoutEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  const aliases = (values.Modelle ?? '').split(/,\s*/u).filter(Boolean);
  const tasks = (values.Aufgaben ?? '').split(/,\s*/u).filter(Boolean);
  const options =
    services
      ?.find((entry) => entry.name === service)
      ?.models.filter((model) => model.kind === 'chat') ?? [];
  const enabled = values.Freigabe !== 'Gesperrt';
  const canCheck =
    enabled &&
    aliases.length > 0 &&
    tasks.length > 0 &&
    aliases.every((alias) =>
      options.some(({ value }) => value === models[alias]),
    );

  const request = useCallback(
    async (command: Record<string, unknown>) => {
      const { data } = await api<{ data: Response }>(
        'systemSettings/officeFlows/provider',
        'POST',
        { profileId, slot, ...command },
      );
      return data;
    },
    [api, profileId, slot],
  );

  const resetConfirmation = useCallback(() => {
    setProof(undefined);
    setConfirmWithdrawal(false);
    setMessage('');
  }, []);

  const load = useCallback(async () => {
    const attempt = ++generation.current;
    opened.current = true;
    resetConfirmation();
    setState(undefined);
    setBusy(true);
    const [current, directory] = await Promise.allSettled([
      request({ action: 'read' }),
      api<{ data: ModelServiceView[] }>('agents/services', 'GET'),
    ]);
    if (generation.current !== attempt) return;
    if (current.status === 'fulfilled') {
      const selection = current.value.selection;
      setState(current.value);
      setService(selection?.modelService ?? '');
      setModels(
        Object.fromEntries(
          selection?.models.map(({ alias, model }) => [alias, model]) ?? [],
        ),
      );
    }
    const eligible =
      directory.status === 'fulfilled'
        ? directory.value.data.filter(
            (entry) =>
              entry.enabled &&
              entry.models.some((model) => model.kind === 'chat'),
          )
        : [];
    setServices(eligible);
    setMessage(
      current.status === 'rejected' || directory.status === 'rejected'
        ? copy.unavailable
        : eligible.length || current.value.bound
          ? ''
          : copy.noModels,
    );
    setBusy(false);
  }, [api, copy, generation, request, resetConfirmation]);

  const clear = useCallback(() => {
    const invalidation = ++generation.current;
    setState(undefined);
    setServices(undefined);
    setService('');
    setModels({});
    resetConfirmation();
    setBusy(false);
    queueMicrotask(() => {
      if (
        opened.current &&
        generation.current === invalidation &&
        !document.hidden
      )
        void load();
    });
  }, [load, resetConfirmation]);
  const ownChange = useRef(false);
  const onAccessChange = useCallback(() => {
    if (!ownChange.current) clear();
  }, [clear]);
  useTrialAccess(profileId, onAccessChange);

  function announceChange() {
    ownChange.current = true;
    try {
      withdrawTrialAccess(profileId);
    } finally {
      ownChange.current = false;
    }
  }

  useEffect(() => {
    const reload = () => {
      if (opened.current && !document.hidden) void load();
    };
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [load]);

  async function check() {
    const attempt = ++generation.current;
    setBusy(true);
    try {
      const candidate = {
        kind: 'native',
        modelService: service,
        models: aliases.map((alias) => ({ alias, model: models[alias] })),
        tasks,
      };
      const current = await request(
        proof
          ? {
              action: 'replace',
              candidate,
              evidence: proof.evidence,
              expectedRevision: proof.revision,
            }
          : { action: 'check', candidate },
      );
      const currentAttempt = generation.current === attempt;
      if (proof) {
        announceChange();
        if (!currentAttempt) return;
        generation.current++;
        resetConfirmation();
        setState(current);
        setBusy(false);
      } else if (currentAttempt) {
        if (current.valid && current.evidence)
          setProof({ revision: current.revision, evidence: current.evidence });
        setMessage(
          current.valid && current.evidence ? copy.ready : copy.unavailable,
        );
      }
    } catch {
      if (generation.current !== attempt) return;
      resetConfirmation();
      if (proof) setState(undefined);
      setMessage(copy.retry);
    } finally {
      if (generation.current === attempt) setBusy(false);
    }
  }

  async function withdraw() {
    if (!state?.bound) return;
    if (!confirmWithdrawal) {
      resetConfirmation();
      setConfirmWithdrawal(true);
      return;
    }
    const attempt = ++generation.current;
    setBusy(true);
    try {
      const current = await request({
        action: 'revoke',
        expectedRevision: state.revision,
      });
      const currentAttempt = generation.current === attempt;
      announceChange();
      if (!currentAttempt) return;
      generation.current++;
      resetConfirmation();
      setState({ ...current, bindingStatus: 'revoked' });
      setBusy(false);
      setService('');
      setModels({});
    } catch {
      if (generation.current !== attempt) return;
      setState(undefined);
      setMessage(copy.retry);
    } finally {
      if (generation.current === attempt) {
        setConfirmWithdrawal(false);
        setBusy(false);
      }
    }
  }

  const bindingStatus =
    state?.bindingStatus ??
    (state?.bound ? (state.available ? 'current' : 'unavailable') : 'unbound');
  const statusText = {
    current: copy.bound,
    unavailable: copy.inactive,
    revoked: copy.withdrawn,
    unbound: copy.unbound,
  }[bindingStatus];

  return (
    <div className='flex flex-col items-start gap-2'>
      <Button
        variant='ghost'
        data-office-action=''
        type='button'
        disabled={busy}
        onClick={() => void load()}
      >
        {copy.load}
      </Button>
      <div role='status' aria-label={copy.bindingStatus}>
        {state && (
          <>
            {bindingStatus !== 'current' && (
              <>
                <strong>{readiness.disconnected}</strong>
                <p>{readiness.manual}</p>
              </>
            )}
            <p>{statusText}</p>
            {state.bound && state.selection && (
              <p className='break-all'>
                <span>{state.selection.modelService}</span>
                {' · '}
                {state.selection.models.map(({ model }) => model).join(', ')}
                {' · '}
                {state.selection.tasks.join(', ')}
              </p>
            )}
          </>
        )}
      </div>
      {state && !!services?.length && enabled && (
        <>
          <OfficeSelect
            label={copy.service}
            placeholder={copy.choose}
            value={service}
            disabled={busy}
            required
            className='w-full'
            options={services.map(({ name, title }) => ({
              id: name,
              name: title,
            }))}
            onChange={(value) => {
              setService(value);
              setModels({});
              resetConfirmation();
            }}
          />
          {options.length > 0 &&
            aliases.map((alias) => (
              <OfficeSelect
                key={alias}
                label={copy.model.replace('{{alias}}', alias)}
                placeholder={copy.choose}
                value={models[alias] ?? ''}
                disabled={busy}
                required
                className='w-full'
                options={options.map(({ value, label }) => ({
                  id: value,
                  name: label || value,
                }))}
                onChange={(value) => {
                  setModels({ ...models, [alias]: value });
                  resetConfirmation();
                }}
              />
            ))}
          <Button
            variant='ghost'
            data-office-action=''
            type='button'
            disabled={busy || !canCheck || confirmWithdrawal}
            onClick={() => void check()}
          >
            {proof ? copy.confirm : copy.check}
          </Button>
        </>
      )}
      {state?.bound && (
        <Button
          variant='ghost'
          data-office-action=''
          type='button'
          disabled={busy}
          onClick={() => void withdraw()}
        >
          {confirmWithdrawal ? copy.confirmWithdraw : copy.withdraw}
        </Button>
      )}
      <p role='status'>{message}</p>
    </div>
  );
}
