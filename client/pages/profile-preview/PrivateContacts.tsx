import {
  ApiClientError,
  createUuid,
  useSubmission,
} from '@nocobase/app-client';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { Button } from '#components/ui/button';
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '#components/ui/dialog';
import { Input } from '#components/ui/input';
import { usePageLeave } from '../../routing/route-leave-boundary.js';
import type {
  OfficeClient,
  PersonalContactsClient,
  PersonalContactInput,
  PersonalContactPreview,
  Profile,
  Catalog,
} from '../../c-contract.js';
import { privateText } from '../../locales/private-contacts.js';
import { privateContactStorageText } from '../../locales/private-contact-storage.js';
import { TransferSelect } from './TransferFields.js';
import { useTrialAccess } from '../settings/office-trial-access.js';
import { ContactIntent } from './ContactIntent.js';
import { ContactList, type ContactListIssue } from './ContactList.js';
import {
  ContactListStorage,
  SmallerContactBatch,
} from './ContactListStorage.js';

type PrivateContactsProps = {
  profile: Profile;
  api: OfficeClient & PersonalContactsClient;
  catalog: Catalog;
  done: (revision: number) => void;
};

export function PrivateContacts(props: PrivateContactsProps) {
  const { profile, catalog } = props;
  const { i18n } = useTranslation();
  const current = catalog.profiles.find(
    (item) =>
      item.id === profile.id &&
      item.revision === profile.revision &&
      item.scope === profile.scope,
  );
  if (
    !current?.personalOnly ||
    current.draft ||
    !catalog.writeScopes?.includes(current.scope) ||
    !catalog.canCreatePersonal
  ) {
    return <p role='alert'>{privateText(i18n.language)('failed')}</p>;
  }
  return (
    <PrivateContactDraft
      data-office-cluster='panel'
      key={JSON.stringify([profile.id, profile.scope, profile.revision])}
      {...props}
      profile={current}
    />
  );
}

function PrivateContactDraft({
  profile,
  api,
  catalog,
  done,
}: PrivateContactsProps) {
  const { i18n } = useTranslation();
  const locale = i18n.language;
  const t = privateText(locale);
  const storageText = privateContactStorageText(locale);
  const [mode, setMode] = useState<'intent' | 'single' | 'list'>('intent');
  const [intentDirty, setIntentDirty] = useState(false);
  const [listDirty, setListDirty] = useState(false);
  const [draft, setDraft] = useState<Profile['labels'][number]>();
  const [person, setPerson] = useState({
    key: '1',
    name: '',
    email: '',
    contactType: '',
  });
  const [proposal, setProposal] = useState<{
    scope: object;
    input: PersonalContactInput;
    preview: PersonalContactPreview;
    total: number;
  }>();
  const [listIssues, setListIssues] = useState<{
    scope: object;
    rows: ContactListIssue[];
  }>();
  const [smaller, setSmaller] = useState<PersonalContactPreview>();
  const subsetOpener = useRef<HTMLButtonElement>(null);
  const [uncertain, setUncertain] = useState<PersonalContactPreview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const alive = useRef(false);
  const lock = useRef(false);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const types = profile.labels.filter((l) => l.kind === 'contact');
  const active = types.filter((l) => l.active);
  const [accessEpoch, setAccessEpoch] = useState(0);
  const reviewScope = useMemo(() => ({ api, accessEpoch }), [api, accessEpoch]);
  const currentScope = useRef<typeof reviewScope>(null);
  useLayoutEffect(() => {
    currentScope.current = reviewScope;
    return () => {
      currentScope.current = null;
    };
  }, [reviewScope]);
  const withdrawReview = useCallback(() => {
    currentScope.current = null;
    setAccessEpoch((epoch) => epoch + 1);
    setProposal(undefined);
    setSmaller(undefined);
    setListIssues(undefined);
    setUncertain(undefined);
    setError(false);
  }, []);
  useTrialAccess(profile.id, withdrawReview);
  const plan = proposal?.scope === reviewScope ? proposal : undefined;
  const recovering = !!uncertain && uncertain === plan?.preview;
  const focusKey = recovering
    ? 'recover'
    : draft
      ? 'draft'
      : plan
        ? 'review:' + plan.preview.proof
        : mode;
  const previousFocus = useRef(focusKey);
  const focusTarget = useRef<HTMLElement>(null);
  function captureFocus(node: HTMLElement | null) {
    focusTarget.current = node;
  }
  useLayoutEffect(() => {
    if (busy || previousFocus.current === focusKey) return;
    const returningToList =
      focusKey === 'list' && previousFocus.current.startsWith('review:');
    previousFocus.current = focusKey;
    const target = focusTarget.current;
    const conflict = returningToList
      ? target?.querySelector<HTMLButtonElement>('[data-contact-conflict]')
      : undefined;
    (conflict ?? target)?.focus({ preventScroll: true });
    conflict?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [busy, focusKey]);
  const personReady = Boolean(
    person.name.trim() &&
    person.email.trim() &&
    active.some(({ id }) => id === person.contactType),
  );
  const hasNew = plan?.preview.checks.includes('new');
  const storage = hasNew ? plan?.preview.storage : undefined;
  const storageBlocked = !!storage && storage.status !== 'ready';
  const mixed = plan?.preview.checks.some(
    (status) => status === 'error' || status === 'unclear',
  );
  const canReviewSubset = mode === 'list' && mixed && hasNew && !recovering;
  const subsetRows =
    plan && canReviewSubset
      ? plan.input.rows.filter((_, index) =>
          ['new', 'identical'].includes(plan.preview.checks[index]),
        )
      : plan?.input.rows;
  const submission = useSubmission();
  const dirty = !!(
    draft ||
    plan ||
    (mode === 'intent' && intentDirty) ||
    (mode === 'list' && listDirty) ||
    (mode === 'single' && (person.name || person.email || person.contactType))
  );
  const leave = usePageLeave(dirty, busy || submission.submitting, undefined, {
    profileName: profile.name,
    save: draft
      ? async () => !!(await persist([...profile.labels, draft]))
      : undefined,
  });
  const people = catalog.contacts.filter(
    (p) => profile.contacts.includes(p.id) && p.scope === profile.scope,
  );
  async function perform(action: () => Promise<number | undefined>) {
    if (lock.current || currentScope.current !== reviewScope) return;
    lock.current = true;
    setBusy(true);
    setError(false);
    try {
      const revision = await action();
      if (currentScope.current !== reviewScope || !revision) return;
      leave.allow();
      done(revision);
    } catch {
      if (currentScope.current === reviewScope) setError(true);
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function persist(labels: Profile['labels']) {
    if (currentScope.current !== reviewScope) return undefined;
    return submission.run(
      { ...profile, labels },
      async (key, _signal, value) => {
        const saved = await api.save(value, key);
        if (saved.id !== value.id || saved.revision !== value.revision + 1)
          throw Error();
        return currentScope.current === reviewScope
          ? saved.revision
          : undefined;
      },
    );
  }
  function save(labels: Profile['labels']) {
    void perform(() => persist(labels));
  }
  function review(
    rows: PersonalContactInput['rows'],
    source?: string,
    total = rows.length,
  ) {
    const input = {
      profileId: profile.id,
      profileRevision: profile.revision,
      rows,
      ...(source && { source }),
    };
    void perform(async () => {
      const preview = await api.previewContacts(input);
      if (preview.checks.length !== rows.length) throw Error();
      if (currentScope.current === reviewScope) {
        setProposal({ scope: reviewScope, input, preview, total });
        if (source) {
          const checked = new Set(rows.map(({ key }) => key));
          setListIssues((prior) => ({
            scope: reviewScope,
            rows: [
              ...(prior?.scope === reviewScope
                ? prior.rows.filter(
                    (issue) =>
                      issue.source === source && !checked.has(issue.row.key),
                  )
                : []),
              ...rows.flatMap((row, index) => {
                const status = preview.checks[index];
                return status === 'error' || status === 'unclear'
                  ? [{ source, row, status }]
                  : [];
              }),
            ],
          }));
        }
      }
      return undefined;
    });
  }
  function chooseSmaller(
    opener: HTMLButtonElement,
    preview: PersonalContactPreview,
  ) {
    subsetOpener.current = opener;
    setSmaller(preview);
  }
  function dismissSmaller() {
    setSmaller(undefined);
    requestAnimationFrame(() => {
      const opener = subsetOpener.current;
      if (
        opener?.isConnected &&
        !opener.disabled &&
        !opener.closest('[hidden], [inert]')
      )
        opener.focus({ preventScroll: true });
    });
  }
  function keepDraft() {
    setSmaller(undefined);
    setUncertain(undefined);
    setProposal(undefined);
    setError(false);
  }
  return (
    <section
      data-office-cluster='panel'
      className='office-private-contact grid min-w-0 gap-4'
    >
      {leave.dialog}
      {(error || recovering) && (
        <p role='alert'>{t(recovering ? 'uncertain' : 'failed')}</p>
      )}
      <fieldset
        disabled={busy || submission.submitting}
        className='office-private-contact-fields grid min-w-0 gap-3'
      >
        {mode === 'intent' && !draft && (
          <>
            {types
              .filter((l) => !l.active)
              .map((l) => (
                <div
                  key={l.id}
                  className='office-private-contact-draft flex flex-wrap items-center gap-2'
                >
                  <span>
                    {l.name} · {t('inactive')}
                  </span>
                  <Button
                    type='button'
                    onClick={() =>
                      save(
                        profile.labels.map((item) =>
                          item.id === l.id ? { ...item, active: true } : item,
                        ),
                      )
                    }
                  >
                    {t('activate')} · {l.name}
                  </Button>
                </div>
              ))}
            <div ref={captureFocus} tabIndex={-1}>
              <ContactIntent
                profile={profile}
                canImport
                onDirtyChange={setIntentDirty}
                onAdopt={(name) =>
                  setDraft({
                    name,
                    id: createUuid(),
                    kind: 'contact',
                    icon: 'neutral',
                    color: profile.color,
                    active: false,
                    related: [],
                  })
                }
                onPeople={setMode}
                onExisting={(id) => {
                  setPerson({ ...person, contactType: id });
                  setMode('single');
                }}
              />
            </div>
          </>
        )}
        {draft && (
          <>
            <p ref={captureFocus} tabIndex={-1} className='wrap-anywhere'>
              {draft.name} · {t('pending')}
            </p>
            <div className='flex flex-wrap gap-2'>
              <Button
                type='button'
                onClick={() => save([...profile.labels, draft])}
              >
                {t('draft')}
              </Button>
              <Button
                type='button'
                variant='outline'
                onClick={() => setDraft(undefined)}
              >
                {t('clear')}
              </Button>
            </div>
          </>
        )}
        {mode !== 'intent' && (
          <>
            {!active.length ? (
              <p ref={captureFocus} tabIndex={-1} role='status'>
                {t('none')}
              </p>
            ) : (
              <div
                hidden={!!plan}
                ref={mode === 'list' && !plan ? captureFocus : undefined}
                tabIndex={mode === 'list' ? -1 : undefined}
              >
                {mode === 'list' ? (
                  <ContactList
                    profile={profile}
                    onDirtyChange={setListDirty}
                    onSourceChange={() => setListIssues(undefined)}
                    previousIssues={
                      listIssues?.scope === reviewScope
                        ? listIssues.rows
                        : undefined
                    }
                    onRows={(source, rows, total) =>
                      review(rows, source, total)
                    }
                  />
                ) : (
                  <form
                    className='office-private-contact-single grid min-w-0 gap-3'
                    noValidate
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (personReady && !plan) review([person]);
                    }}
                  >
                    <label>
                      {t('name')}
                      <Input
                        ref={!plan ? captureFocus : undefined}
                        maxLength={140}
                        value={person.name}
                        onChange={(e) =>
                          setPerson({ ...person, name: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      {t('email')}
                      <Input
                        type='email'
                        maxLength={320}
                        value={person.email}
                        onChange={(e) =>
                          setPerson({ ...person, email: e.target.value })
                        }
                      />
                    </label>
                    <TransferSelect
                      label={t('type')}
                      value={person.contactType}
                      placeholder={t('pick')}
                      options={active}
                      onChange={(contactType) =>
                        setPerson({ ...person, contactType })
                      }
                    />
                    <Button type='submit' disabled={!personReady}>
                      {t('review')}
                    </Button>
                  </form>
                )}
              </div>
            )}
            {plan && (
              <section className='office-private-contact-review grid min-w-0 gap-3'>
                <p
                  ref={recovering ? undefined : captureFocus}
                  tabIndex={-1}
                  className='wrap-anywhere'
                >
                  {t('scope')} {plan.input.source}
                </p>
                {plan.total > plan.input.rows.length && (
                  <p>{storageText.count(plan.input.rows.length, plan.total)}</p>
                )}
                {storage && (
                  <ContactListStorage
                    data-office-cluster='panel'
                    value={storage}
                    locale={locale}
                    retry={() =>
                      review(plan.input.rows, plan.input.source, plan.total)
                    }
                    keep={keepDraft}
                    smaller={
                      mode === 'list' && plan.input.rows.length > 1 && !mixed
                        ? (opener) => chooseSmaller(opener, plan.preview)
                        : undefined
                    }
                  />
                )}
                {canReviewSubset && (
                  <Button
                    type='button'
                    variant='outline'
                    onClick={(event) =>
                      chooseSmaller(event.currentTarget, plan.preview)
                    }
                  >
                    {t('reviewClearRows')}
                  </Button>
                )}
                {(storageBlocked || canReviewSubset) &&
                  subsetRows &&
                  smaller === plan.preview && (
                    <SmallerContactBatch
                      data-office-cluster='dialog'
                      rows={subsetRows}
                      total={plan.total}
                      maximum={plan.input.rows.length - 1}
                      locale={locale}
                      dismiss={dismissSmaller}
                      check={(rows) => {
                        setSmaller(undefined);
                        review(rows, plan.input.source, plan.total);
                      }}
                    />
                  )}
                <ol className='office-private-contact-review-rows grid min-w-0 gap-2'>
                  {plan.input.rows.map((r, i) => (
                    <li className='wrap-anywhere' key={r.key}>
                      {r.key} · {r.name} · {r.email} ·{' '}
                      {active.find((a) => a.id === r.contactType)?.name} ·{' '}
                      {t(plan.preview.checks[i])}
                    </li>
                  ))}
                </ol>
                {!storageBlocked && !recovering && (
                  <Button type='button' variant='outline' onClick={keepDraft}>
                    {t('change')}
                  </Button>
                )}
                {hasNew &&
                  !storageBlocked &&
                  plan.preview.checks.every(
                    (c) => c === 'new' || c === 'identical',
                  ) && (
                    <Button
                      ref={recovering ? captureFocus : undefined}
                      type='button'
                      onClick={() =>
                        void perform(async () => {
                          try {
                            const confirmed = await api.confirmContacts(
                              plan.input,
                              plan.preview.proof,
                            );
                            const count = plan.preview.checks.filter(
                              (status) => status === 'new',
                            ).length;
                            if (
                              confirmed.revision !== profile.revision + 1 ||
                              !Array.isArray(confirmed.created) ||
                              confirmed.created.length !== count ||
                              new Set(confirmed.created).size !== count ||
                              confirmed.created.some(
                                (id) =>
                                  typeof id !== 'string' ||
                                  !id ||
                                  id.trim() !== id ||
                                  profile.contacts.includes(id),
                              )
                            )
                              throw Error('Private contact receipt changed');
                            return confirmed.revision;
                          } catch (error) {
                            if (currentScope.current === reviewScope) {
                              const rejected =
                                error instanceof ApiClientError &&
                                error.status >= 400 &&
                                error.status < 500 &&
                                ![
                                  'OPERATION_EXPIRED',
                                  'OPERATION_CONFLICT',
                                  'REQUEST_TIMEOUT',
                                ].includes(error.reason ?? '');
                              if (!recovering && rejected) keepDraft();
                              else setUncertain(plan.preview);
                            }
                            throw error;
                          }
                        })
                      }
                    >
                      {recovering ? (
                        t('retryResult')
                      ) : (
                        <>
                          {t('confirm')} ·{' '}
                          {
                            plan.preview.checks.filter((c) => c === 'new')
                              .length
                          }
                        </>
                      )}
                    </Button>
                  )}
              </section>
            )}
            {!recovering && (
              <Button
                type='button'
                variant='outline'
                onClick={() => {
                  setMode('intent');
                  setListDirty(false);
                  setListIssues(undefined);
                  setIntentDirty(false);
                  keepDraft();
                  setPerson({ key: '1', name: '', email: '', contactType: '' });
                }}
              >
                {t('intent')}
              </Button>
            )}
          </>
        )}
      </fieldset>
      {!!people.length && (
        <div>
          <h3>
            {t('people')} · {people.length}
          </h3>
          <ul>
            {people.map((p) => (
              <li
                className='wrap-anywhere'
                key={JSON.stringify([
                  profile.id,
                  profile.scope,
                  profile.revision,
                  p.id,
                ])}
              >
                <Dialog>
                  <DialogTrigger
                    render={
                      <Button
                        type='button'
                        variant='ghost'
                        className='min-h-11 h-auto w-full justify-start whitespace-normal text-left wrap-anywhere'
                      />
                    }
                  >
                    {p.name} · {p.email}
                  </DialogTrigger>
                  <DialogContent className='wrap-anywhere'>
                    <DialogHeader>
                      <DialogTitle>{p.name}</DialogTitle>
                      <DialogDescription>{profile.name}</DialogDescription>
                    </DialogHeader>
                    <dl className='grid gap-3'>
                      <div>
                        <dt className='text-muted-foreground'>{t('email')}</dt>
                        <dd>{p.email}</dd>
                      </div>
                      {p.contactType &&
                        types.some((type) => type.id === p.contactType) && (
                          <div>
                            <dt className='text-muted-foreground'>
                              {t('type')}
                            </dt>
                            <dd>
                              {
                                types.find((type) => type.id === p.contactType)
                                  ?.name
                              }
                            </dd>
                          </div>
                        )}
                    </dl>
                  </DialogContent>
                </Dialog>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
