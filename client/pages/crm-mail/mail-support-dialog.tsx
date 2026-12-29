import { ApiClientError, useSubmission } from '@nocobase/app-client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogFooter,
} from '#components/ui/dialog';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { mailChoiceTrigger } from '#components/crm/mail-choice-dialog';
import { Textarea } from '#components/ui/textarea';
import { useCrmApi, useCrmText } from '../../components/crm/api.js';
import type { Catalog } from '../../c-contract.js';
import { useTrialAccess } from '../settings/office-trial-access.js';
import { mailPlanLabel } from '../../locales/crm/mail-plan.js';
import {
  mailDraft,
  exactStudioVersions,
  mailProfiles,
  identifiedSupportDraft,
  matchingSupport,
  type MailStudioVersion,
  type MailProfile,
} from './mail-support.js';

const path = 'systemSettings/officeFlows';
const titles = ['de', 'en', 'zh'].map((language) =>
  mailPlanLabel(language, 'generic'),
);
type Snapshot = { profiles: MailProfile[]; versions: MailStudioVersion[] };

function sameProfile(before: MailProfile | undefined, after: MailProfile) {
  return (
    before?.id === after.id &&
    before.revision === after.revision &&
    before.name === after.name &&
    before.scope === after.scope
  );
}

export function MailSupport({
  account,
  session,
}: {
  account: string;
  session: string;
}) {
  const page = useCan({
    resource: { type: 'settings', id: 'crm' },
    action: 'manage',
  });
  const business = useCan({
    resource: { type: 'crm', id: 'settings' },
    action: 'manage',
  });
  const schedules = useCan({
    resource: { type: 'settings', id: 'scheduler.schedules' },
    action: 'read',
  });
  const home = useCan({
    resource: { type: 'page', id: 'home' },
    action: 'access',
  });
  if (
    ![page, business, schedules, home].every(
      (result) => result.can && !result.isPending && !result.error,
    )
  )
    return null;
  return (
    <MailSupportEntry
      key={JSON.stringify([session, account])}
      account={account}
      session={session}
    />
  );
}

function MailSupportEntry({
  account,
  session,
}: {
  account: string;
  session: string;
}) {
  const { language } = useCrmText();
  const copy = (key: Parameters<typeof mailPlanLabel>[1]) =>
    mailPlanLabel(language, key);
  const api = useCrmApi();
  const trigger = useRef<HTMLButtonElement>(null);
  const keepEditing = useRef<HTMLButtonElement>(null);
  const instruction = useRef<HTMLTextAreaElement>(null);
  const savedNotice = useRef<HTMLParagraphElement>(null);
  const controller = useRef<AbortController>(undefined);
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [selected, setSelected] = useState('');
  const [task, setTask] = useState<string>(copy('brief'));
  const [discard, setDiscard] = useState(false);
  const [saved, setSaved] = useState<MailStudioVersion>();
  const [problem, setProblem] = useState<'stale' | 'failedSupport'>();
  const [busy, setBusy] = useState(false);
  const submission = useSubmission({
    scope: JSON.stringify(['mail.studio', session, account, selected]),
  });
  const [pending, setPending] = useState<{
    input: ReturnType<typeof mailDraft>;
    profile: Snapshot['profiles'][number];
  }>();
  useLayoutEffect(() => () => controller.current?.abort(), []);
  useLayoutEffect(() => {
    if (discard) keepEditing.current?.focus();
  }, [discard]);
  useLayoutEffect(() => {
    const target = saved ? savedNotice.current : undefined;
    if (target?.ownerDocument.activeElement === target?.ownerDocument.body)
      target?.focus({ preventScroll: true });
  }, [saved]);
  const defaultTask = copy('brief');
  const withdraw = useCallback(() => {
    controller.current?.abort();
    setOpen(false);
    setSnapshot(undefined);
    setSelected('');
    setTask(defaultTask);
    setPending(undefined);
    setSaved(undefined);
    setBusy(false);
    setDiscard(false);
  }, [defaultTask]);
  useTrialAccess(selected || null, withdraw);
  const profile = snapshot?.profiles.find((p) => p.id === selected);
  const existing =
    profile && snapshot
      ? matchingSupport(snapshot.versions, profile.id, titles).filter(
          ({ flowId }) => flowId !== pending?.input.flowId,
        )
      : [];
  async function read(signal: AbortSignal) {
    const readProfiles = async () =>
      mailProfiles(
        (
          await api<{ data: Catalog }>(
            'workspace/profileDesk',
            'POST',
            { action: 'catalog' },
            undefined,
            signal,
          )
        ).data,
        account,
      );
    const before = await readProfiles();
    if (!before.length) return { profiles: [], versions: [] };
    const { data: versions } = await api<{ data: MailStudioVersion[] }>(
      path,
      'GET',
      undefined,
      undefined,
      signal,
    );
    signal.throwIfAborted();
    const previous = new Map(before.map((profile) => [profile.id, profile]));
    const profiles = (await readProfiles()).filter((profile) =>
      sameProfile(previous.get(profile.id), profile),
    );
    const permitted = new Set(profiles.map(({ id }) => id));
    return {
      profiles,
      versions: exactStudioVersions(
        versions.filter(({ definition }) =>
          permitted.has(definition.profileId),
        ),
      ),
    };
  }
  async function start() {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setOpen(true);
    setProblem(undefined);
    setDiscard(false);
    setSaved(undefined);
    setSnapshot(undefined);
    setSelected('');
    setTask(copy('brief'));
    try {
      const result = await read(request.signal);
      if (request.signal.aborted) return;
      setSnapshot(result);
      if (pending) {
        const retryProfile = result.profiles.find(
          ({ id }) => id === pending.profile.id,
        );
        if (!retryProfile || !sameProfile(retryProfile, pending.profile)) {
          setProblem('stale');
          return;
        }
        setSelected(retryProfile.id);
        setTask(pending.input.definition.instructions);
      } else if (result.profiles.length === 1)
        setSelected(result.profiles[0].id);
    } catch {
      if (!request.signal.aborted) setProblem('failedSupport');
    }
  }
  function close(force = false) {
    if (busy) return;
    if (!force && discard) {
      resumeEditing();
      return;
    }
    if (!force && !saved && !pending && task !== copy('brief')) {
      setDiscard(true);
      return;
    }
    controller.current?.abort();
    setOpen(false);
    setDiscard(false);
    setSnapshot(undefined);
    requestAnimationFrame(() => trigger.current?.focus());
  }
  function resumeEditing() {
    setDiscard(false);
    requestAnimationFrame(() => instruction.current?.focus());
  }
  async function save() {
    const request = controller.current;
    if (
      !profile ||
      !task.trim() ||
      busy ||
      saved ||
      existing.length ||
      !request ||
      request.signal.aborted
    )
      return;
    setBusy(true);
    setProblem(undefined);
    try {
      const latest = await read(request.signal);
      if (request.signal.aborted) return;
      const current = latest.profiles.find((p) => p.id === profile.id);
      if (!sameProfile(current, profile)) {
        setProblem('stale');
        return;
      }
      const input =
        pending?.input ?? mailDraft(profile, copy('generic'), task.trim());
      // A lost response must never create a second draft or a second version.
      if (latest.versions.some((version) => version.flowId === input.flowId)) {
        const prior = identifiedSupportDraft(latest.versions, input);
        if (prior) {
          if (submission.pending) submission.acknowledgeOutcome('committed');
          setSaved(prior);
          setPending(undefined);
        } else setProblem('stale');
        return;
      }
      if (
        matchingSupport(latest.versions, profile.id, titles).some(
          (entry) => entry.flowId !== input.flowId,
        )
      ) {
        setProblem('stale');
        return;
      }
      setPending({ input, profile });
      const response = await submission.run(input, (key, signal, body) =>
        api<{ data: MailStudioVersion }>(
          path,
          'POST',
          body,
          key,
          AbortSignal.any([signal, request.signal]),
        ),
      );
      if (request.signal.aborted || !response) return;
      const verified = await read(request.signal);
      if (request.signal.aborted) return;
      const found = identifiedSupportDraft(verified.versions, input);
      if (
        !found ||
        found.revision !== response.data.revision ||
        !verified.profiles.some((current) => sameProfile(current, profile))
      ) {
        setProblem('stale');
        return;
      }
      setSaved(found);
      setPending(undefined);
    } catch (reason) {
      if (!request.signal.aborted) {
        if (
          !submission.pending &&
          reason instanceof ApiClientError &&
          reason.status >= 400 &&
          reason.status < 500 &&
          ![
            'OPERATION_EXPIRED',
            'OPERATION_CONFLICT',
            'REQUEST_TIMEOUT',
          ].includes(reason.reason ?? '')
        )
          setPending(undefined);
        setProblem('failedSupport');
      }
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }
  return (
    <>
      <Button
        type='button'
        ref={trigger}
        className='h-auto min-h-11 max-w-full whitespace-normal text-start md:min-h-8'
        size='sm'
        variant='outline'
        onClick={() => void start()}
      >
        {copy('design')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!value) close();
        }}
      >
        <DialogContent
          showCloseButton={false}
          className='max-h-[90dvh] min-w-0 overflow-y-auto'
          finalFocus={trigger}
        >
          <DialogHeader>
            <DialogTitle>{copy('studio')}</DialogTitle>
            <DialogDescription>{copy('privacy')}</DialogDescription>
          </DialogHeader>
          {problem && <p role='alert'>{copy(problem)}</p>}
          {!snapshot && !problem && (
            <p role='status'>{copy('checkingSupport')}</p>
          )}
          {snapshot && !snapshot.profiles.length && (
            <p role='status'>{copy('noProfile')}</p>
          )}
          {snapshot && snapshot.profiles.length > 0 && (
            <OfficeSelect
              label={copy('profile')}
              triggerClassName={mailChoiceTrigger}
              placeholder={copy('chooseProfile')}
              options={snapshot.profiles}
              disabled={
                busy ||
                !!saved ||
                !!pending ||
                discard ||
                task !== copy('brief')
              }
              value={selected}
              onChange={(next) => {
                setSelected(next);
                setTask(copy('brief'));
                setProblem(undefined);
              }}
            />
          )}
          {saved ? (
            <p ref={savedNotice} role='status' tabIndex={-1}>
              {copy('savedSupport')} · {saved.definition.name} · V
              {saved.revision}
            </p>
          ) : existing.length ? (
            existing.map((entry) => (
              <p key={entry.flowId}>
                {copy(
                  entry.active
                    ? entry.launchBlocked
                      ? 'blockedSupport'
                      : 'configured'
                    : 'draftExists',
                )}{' '}
                · {entry.definition.name} · V{entry.revision}
                <span className='block whitespace-pre-wrap wrap-anywhere'>
                  {entry.definition.instructions}
                </span>
              </p>
            ))
          ) : (
            profile && (
              <>
                <strong>{copy('generic')}</strong>
                <label>
                  {copy('instruction')}
                  <Textarea
                    ref={instruction}
                    rows={5}
                    value={task}
                    maxLength={8000}
                    disabled={busy || !!pending || discard}
                    onChange={(event) => setTask(event.target.value)}
                  />
                </label>
              </>
            )
          )}
          <DialogFooter>
            {discard ? (
              <>
                <Button
                  ref={keepEditing}
                  variant='outline'
                  onClick={resumeEditing}
                >
                  {copy('keepEditing')}
                </Button>
                <Button variant='destructive' onClick={() => close(true)}>
                  {copy('discardSupport')}
                </Button>
              </>
            ) : (
              <>
                <Button
                  type='button'
                  variant='outline'
                  disabled={busy}
                  onClick={() => close()}
                >
                  {copy('backMail')}
                </Button>
                {!snapshot && problem === 'failedSupport' && (
                  <Button type='button' onClick={() => void start()}>
                    {copy('retry')}
                  </Button>
                )}
                {profile && !existing.length && !saved && (
                  <Button
                    type='button'
                    disabled={busy || !task.trim() || problem === 'stale'}
                    onClick={() => void save()}
                  >
                    {copy(pending ? 'retry' : 'saveSupport')}
                  </Button>
                )}
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
