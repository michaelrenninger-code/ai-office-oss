import {
  assignmentChoices,
  filedContacts,
  filedContactSelection,
} from './assignment-plan.js';
import { cn } from 'cn';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { useLocale } from '@nocobase/i18n/client';
import {
  ArrowLeft,
  SlidersHorizontal,
  ArrowRight,
  Check,
  Mail,
  Plus,
  Sparkles,
} from 'lucide-react';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from 'react';

import { StatusBadge } from '#components/status-badge';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { Input } from '#components/ui/input';
import { Switch } from '#components/ui/switch';

import type {
  Catalog,
  Choice,
  Decision,
  MailDetail,
  MailRow,
  Profile,
  Selection,
} from '../../c-contract.js';
import type { InboxText } from '../../locales/c-inbox.js';

import { editorText } from '../../locales/c-editor.js';
import { ProfileMark, ProfileTile } from '../profile-preview/EditorDesign.js';

export function ProfileTargets({
  profiles,
  profileNames,
  detail,
  catalog,
  dropTarget,
  disabled,
  choose,
  check,
  t: officeText,
}: {
  profiles: Profile[];
  profileNames: ReadonlyMap<string, string>;
  detail?: MailDetail;
  catalog?: Catalog;
  dropTarget?: string;
  disabled: boolean;
  choose: (profile: Profile, opener: HTMLButtonElement) => void;
  check?: (profileId: string, opener: HTMLButtonElement) => void;
  t: InboxText;
}) {
  const { locale } = useLocale();
  const designText = editorText(locale);
  const [all, setAll] = useState(false);
  const [search, setSearch] = useState('');
  const [ignored, setIgnored] = useState(false);
  const [explain, setExplain] = useState(false);
  const matches = ignored
    ? []
    : (detail?.matches ?? []).filter(({ profileId }) =>
        profiles.some(({ id }) => id === profileId),
      );
  const reasons = new Map(matches.map((item) => [item.profileId, item.reason]));
  const scopes = new Map(catalog?.scopes.map(({ id, name }) => [id, name]));
  const query = search.trim().toLocaleLowerCase();
  const matchingIds = new Set(matches.map(({ profileId }) => profileId));
  const ordered = [
    ...profiles.filter(({ id }) => matchingIds.has(id)),
    ...profiles.filter(({ id }) => !matchingIds.has(id)),
  ];
  const visible = all
    ? ordered.filter(({ id, name, scope, companies }) =>
        [
          profileNames.get(id) ?? name,
          scopes.get(scope) ?? scope,
          ...(catalog?.companies
            .filter(
              (item) => item.scope === scope && companies.includes(item.id),
            )
            .map((item) => item.name) ?? []),
        ].some((value) => value.toLocaleLowerCase().includes(query)),
      )
    : ordered.slice(0, 6);

  return (
    <div className='@container min-w-0 space-y-3'>
      <div className='flex min-w-0 flex-wrap items-center gap-2'>
        <h3 className='sr-only'>{officeText('question')}</h3>
        {profiles.length > 6 && (
          <Button
            variant='outline'
            className='h-auto min-h-(--office-touch-target) max-w-full text-start whitespace-normal'
            onClick={() => setAll(!all)}
            aria-expanded={all}
            disabled={disabled}
          >
            {officeText('allProfiles')} <Plus aria-hidden='true' />
          </Button>
        )}
      </div>
      {all && (
        <Input
          className='min-h-(--office-touch-target)'
          aria-label={officeText('profileSearch')}
          placeholder={officeText('profileSearch')}
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
          disabled={disabled}
        />
      )}
      {detail && (
        <p
          className='text-sm text-muted-foreground wrap-anywhere'
          aria-live='polite'
        >
          {matches.length > 1
            ? officeText('matchMultiple')
            : matches.length === 0
              ? officeText('matchNone')
              : officeText('localMatch')}
        </p>
      )}
      <div
        data-inbox-target-scroll
        className='grid max-h-[58dvh] min-w-0 content-start gap-3 overflow-y-auto px-1 pt-1 pb-3 scroll-py-3 @min-[26rem]:grid-cols-2'
      >
        {visible.map((profile) => {
          const reason = reasons.get(profile.id);
          const context = scopes.get(profile.scope) ?? profile.scope;
          const label = profileNames.get(profile.id) ?? profile.name;
          const name =
            label.length > 65 && label !== profile.name
              ? profile.name + ' · ' + profile.id
              : label;
          return (
            <div
              key={profile.id}
              className={cn(
                'grid min-w-0 content-start gap-1',
                reason && '@min-[26rem]:col-span-2',
              )}
            >
              <Button
                variant='outline'
                data-inbox-drop={profile.id}
                data-match={!!reason}
                data-drag-active={dropTarget === profile.id}
                disabled={disabled}
                onClick={(event) => choose(profile, event.currentTarget)}
                className={cn(
                  'h-auto min-h-14 min-w-0 flex-col items-stretch justify-start gap-2 rounded-2xl p-0 text-start whitespace-normal hover:bg-gradient-to-r hover:from-primary/10 hover:to-muted data-[drag-active=true]:border-primary data-[drag-active=true]:bg-primary/10 motion-reduce:transition-none',
                  reason && 'border-primary/50 bg-primary/5',
                )}
              >
                <ProfileTile
                  profile={
                    name === profile.name ? profile : { ...profile, name }
                  }
                  scope={context}
                  t={designText}
                  compact
                />
                {reason && (
                  <span className='flex flex-wrap items-center gap-1 px-3 pb-2 text-xs text-primary'>
                    <Sparkles
                      className='me-1 inline size-3'
                      aria-hidden='true'
                    />
                    {officeText(
                      reason === 'address' ? 'matchAddress' : 'matchDomain',
                    )}
                    <span className='desk-take ms-auto inline-flex items-center gap-2 rounded-xl bg-primary px-3 py-2 text-primary-foreground'>
                      {officeText('pickSuggestion')}
                      <ArrowRight aria-hidden='true' />
                    </span>
                  </span>
                )}
              </Button>
              {check && (
                <Button
                  type='button'
                  variant='ghost'
                  className='h-auto min-h-(--office-touch-target) max-w-full whitespace-normal wrap-anywhere'
                  disabled={disabled}
                  onClick={(e) => check(profile.id, e.currentTarget)}
                >
                  {officeText('checkTarget').replace('{name}', () => name)}
                </Button>
              )}
            </div>
          );
        })}
      </div>
      {visible.length === 0 && (
        <p className='text-sm text-muted-foreground'>
          {officeText(profiles.length ? 'emptyQuery' : 'noProfiles')}
        </p>
      )}
      {matches.length > 0 && (
        <div className='flex flex-wrap items-center gap-2'>
          <Button
            variant='ghost'
            aria-expanded={explain}
            onClick={() => setExplain(!explain)}
            disabled={disabled}
          >
            {officeText('why')}
          </Button>
          {matches.length === 1 && (
            <Button
              variant='outline'
              onClick={(event) => {
                const profile = profiles.find(
                  ({ id }) => id === matches[0].profileId,
                );
                if (profile) choose(profile, event.currentTarget);
              }}
              disabled={disabled}
            >
              {officeText('take')}
            </Button>
          )}
          <Button
            variant='ghost'
            onClick={() => setIgnored(true)}
            disabled={disabled}
          >
            {officeText('dismiss')}
          </Button>
        </div>
      )}
      {explain && !ignored && (
        <ul className='space-y-2 wrap-anywhere text-sm text-muted-foreground'>
          {matches.map(({ profileId, reason }) => (
            <li key={profileId}>
              {profileNames.get(profileId)} ·{' '}
              {officeText(
                reason === 'address' ? 'matchAddress' : 'matchDomain',
              )}{' '}
              · {detail?.address}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RecordSelect({
  label,
  value,
  options,
  onChange,
  triggerRef,
  t: officeText,
}: {
  label: string;
  value?: string;
  options: Choice[];
  onChange: (value?: string) => void;
  triggerRef?: Ref<HTMLButtonElement>;
  t: InboxText;
}) {
  return (
    <OfficeSelect
      label={label}
      triggerRef={triggerRef}
      placeholder={officeText('keepField')}
      value={value ?? ''}
      options={options.map(({ id, name }) => ({
        id,
        name: `${name} · ${id.slice(0, 8)}`,
      }))}
      onChange={(id) => onChange(id || undefined)}
    />
  );
}

type InboxDecisionProps = {
  profile: Profile;
  mail: MailDetail;
  catalog?: Catalog;
  draft: Selection;
  change: (patch: Partial<Selection>) => void;
  ready: boolean;
  decision?: Decision;
  pending: boolean;
  preview: (selection: Selection) => void;
  confirm: () => void;
  back: () => void;
  later: (opener: HTMLButtonElement) => void;
  more?: { rows: MailRow[]; cursor?: string; busy: boolean; error?: boolean };
  onMore: () => void;
  onNext: () => void;
  t: InboxText;
  date: (value: string) => string;
};

export function InboxDecision(props: InboxDecisionProps) {
  if (props.draft.afterAssignment) {
    const choices = filedContacts(props.mail, props.profile, props.catalog);
    if (choices.hasMatch || props.draft.contactId)
      return (
        <FiledPersonDecision
          {...props}
          choices={choices}
          data-office-cluster='panel'
        />
      );
  }
  return <AssignmentDecision {...props} data-office-cluster='panel' />;
}

function FiledPersonDecision({
  profile,
  mail,
  draft,
  change,
  ready,
  decision,
  pending,
  preview,
  confirm,
  back,
  t: officeText,
  choices,
}: InboxDecisionProps & { choices: ReturnType<typeof filedContacts> }) {
  const selected = choices.options.find(
    ({ contact }) => contact.id === draft.contactId,
  );
  const selection = filedContactSelection(draft, selected, choices.types);
  const type = choices.types.find(({ id }) => id === selection?.contactType);
  const primary = useRef<HTMLButtonElement>(null);
  const contactTrigger = useRef<HTMLButtonElement>(null);
  const typeTrigger = useRef<HTMLButtonElement>(null);
  const restoreChoice = useRef<'person' | 'type' | undefined>(undefined);
  useEffect(() => {
    if (decision) primary.current?.focus();
  }, [decision]);
  useLayoutEffect(() => {
    const field = restoreChoice.current;
    restoreChoice.current = undefined;
    if (field) {
      const control =
        field === 'type' ? typeTrigger.current : contactTrigger.current;
      control?.focus({ preventScroll: true });
    }
  }, [draft.contactType]);
  return (
    <div className='grid min-w-0 gap-4' data-office-cluster='panel'>
      <h3 tabIndex={-1} data-inbox-review className='text-base font-semibold'>
        {officeText('chooseFiledPerson')}
      </h3>
      <p className='wrap-anywhere'>
        {profile.name} · {mail.address}
      </p>
      <p className='text-sm text-muted-foreground'>
        {officeText(
          choices.options.length ? 'filedPersonHint' : 'filedPersonUnavailable',
        )}
      </p>
      {!decision && choices.options.length > 0 && (
        // Refresh both controls together after the dependency changes. A
        // closed picker can otherwise retain its collapsed layout.
        <fieldset
          key={draft.contactType ?? ''}
          disabled={pending || !ready}
          className='grid min-w-0 gap-3'
        >
          <OfficeSelect
            label={officeText('person')}
            triggerRef={contactTrigger}
            aria-label={officeText('person')}
            placeholder={officeText('filedPersonNone')}
            value={selected?.contact.id ?? ''}
            options={choices.options.map(({ contact, company }) => ({
              id: contact.id,
              name: [contact.name, company?.name, contact.id.slice(0, 8)]
                .filter(Boolean)
                .join(' · '),
            }))}
            onChange={(id) => {
              const next = choices.options.find(
                ({ contact }) => contact.id === id,
              );
              if (next?.type?.id !== draft.contactType)
                restoreChoice.current = 'person';
              change({
                contactId: next?.contact.id,
                contactType: next?.type?.id,
                companyId: next?.company?.id,
              });
            }}
          />
          {selected && !selected.type && (
            <RecordSelect
              label={officeText('personType')}
              options={choices.types}
              value={type?.id}
              triggerRef={typeTrigger}
              onChange={(contactType) => {
                if (contactType !== draft.contactType)
                  restoreChoice.current = 'type';
                change({ contactType });
              }}
              t={officeText}
            />
          )}
        </fieldset>
      )}
      {selected && type && (
        <p role='status' className='wrap-anywhere text-sm'>
          {[
            selected.contact.name,
            type.name,
            selected.company?.name ??
              officeText(
                selected.contact.companyId
                  ? 'filedPersonNoCompany'
                  : 'withoutCompany',
              ),
            officeText('onlyThis'),
          ].join(' · ')}
        </p>
      )}
      <div className='flex flex-wrap gap-2'>
        {choices.options.length > 0 && (
          <Button
            type='button'
            ref={primary}
            className='min-h-11 max-w-full whitespace-normal'
            disabled={pending || !ready || !selection}
            onClick={() => {
              if (decision) confirm();
              else if (selection) preview(selection);
            }}
          >
            {officeText(decision ? 'filedPersonBind' : 'checkPerson')}
          </Button>
        )}
        {decision && (
          <Button
            type='button'
            variant='outline'
            disabled={pending}
            onClick={() => change({})}
          >
            {officeText('back')}
          </Button>
        )}
        <Button
          type='button'
          variant='outline'
          disabled={pending}
          onClick={back}
        >
          {officeText('filedPersonCancel')}
        </Button>
      </div>
    </div>
  );
}

function AssignmentDecision({
  profile,
  mail,
  catalog,
  draft,
  change,
  ready,
  decision,
  pending,
  preview,
  confirm,
  back,
  later,
  more,
  onMore,
  onNext,
  t: officeText,
  date,
}: InboxDecisionProps) {
  const { locale } = useLocale();
  const designText = editorText(locale);
  const [search, setSearch] = useState('');
  const priorDraft = useRef<Selection | undefined>(undefined);
  const [mailOnly, setMailOnly] = useState(false);
  const [pickedContactType, setPickedContactType] = useState<string>();
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (decision) primary.current?.focus();
  }, [decision]);
  const scopeId = useId();
  const roles = profile.labels.filter(
    (item) => item.active && item.kind === 'role',
  );
  const role = roles.find(({ id }) => id === draft.roleId);
  const contacts = draft.afterAssignment
    ? []
    : (catalog?.contacts.filter(
        ({ scope, id }) =>
          scope === profile.scope && profile.contacts.includes(id),
      ) ?? []);
  const companies =
    catalog?.companies.filter(
      ({ scope, id }) =>
        scope === profile.scope && profile.companies.includes(id),
    ) ?? [];
  const canCreate = Boolean(
    catalog?.writeScopes?.includes(profile.scope) && mail.address,
  );
  const allowsContactWithoutCompany =
    canCreate &&
    catalog?.accounts.some(({ id, team }) => id === mail.account && !team);
  const allowFuture = Boolean(
    !mail.manualOnly &&
    mail.alias &&
    mail.address &&
    (!mail.replyTo ||
      mail.replyTo.toLowerCase() === mail.address.toLowerCase()),
  );
  const newContact = draft.newContact?.trim();
  const newCompany = draft.newCompany?.trim();
  const hasCompany = Boolean(draft.companyId || newCompany);
  const withoutCompany = Boolean(
    allowsContactWithoutCompany && newContact && !hasCompany,
  );
  const selection = withoutCompany
    ? {
        ...draft,
        companyType: undefined,
        address: undefined,
        website: undefined,
      }
    : draft;
  const typed = Boolean(draft.contactType || draft.companyType);
  const { contacts: contactTypes, companies: companyTypes } = assignmentChoices(
    profile,
    draft,
  );
  const selectedContactType = contactTypes.find(
    ({ id }) => id === draft.contactType,
  );
  const contactTypeConfirmed =
    !!selectedContactType && selectedContactType.id === pickedContactType;
  const canReview =
    (!newContact &&
      !newCompany &&
      !draft.phone &&
      !draft.jobTitle &&
      !draft.address &&
      !draft.website &&
      (!typed || !canCreate || draft.contactId)) ||
    (canCreate &&
      newContact &&
      (hasCompany || (withoutCompany && contactTypeConfirmed)));
  const chosenContact = contacts.find(({ id }) => id === draft.contactId);
  const allowedCompanies = chosenContact?.companyId
    ? companies.filter(({ id }) => id === chosenContact.companyId)
    : companies;
  const needsContact = !!contactTypes.length && !draft.contactType;
  const needsExplicitContact = withoutCompany && !contactTypeConfirmed;
  const needsCompany =
    !withoutCompany && !!companyTypes.length && !draft.companyType;
  const roleReady = !roles.length || !!role;
  const canProceed = mailOnly || (roleReady && !needsContact && !needsCompany);
  const showDetails =
    !mailOnly &&
    (canProceed ||
      (roleReady && allowsContactWithoutCompany && !needsContact)) &&
    (role || typed);
  const openQuestion =
    !mailOnly &&
    ((!role && roles.length > 1) ||
      needsContact ||
      needsExplicitContact ||
      needsCompany);
  const knownCompany =
    newCompany &&
    catalog?.companies.some(
      (c) =>
        c.scope === profile.scope &&
        c.name.trim().toLowerCase() === newCompany.toLowerCase(),
    );
  const contactId = useId();
  const companyId = useId();
  const checked = decision?.selection ?? selection;
  const details = [
    checked.roleId && roles.find(({ id }) => id === checked.roleId)?.name,
    checked.contactId &&
      contacts.find(({ id }) => id === checked.contactId)?.name,
    checked.newContact && `${officeText('personNew')}: ${checked.newContact}`,
    checked.contactType &&
      (!withoutCompany || contactTypeConfirmed) &&
      contactTypes.find(({ id }) => id === checked.contactType)?.name,
    withoutCompany && officeText('withoutCompany'),
    checked.companyId &&
      companies.find(({ id }) => id === checked.companyId)?.name,
    ...(['phone', 'jobTitle', 'address', 'website'] as const).map(
      (field) =>
        checked[field] &&
        officeText(
          field === 'phone'
            ? 'telephone'
            : field === 'jobTitle'
              ? 'function'
              : field,
        ) +
          ' · ' +
          checked[field],
    ),
    checked.newCompany && `${officeText('companyNew')}: ${checked.newCompany}`,
    checked.companyType &&
      companyTypes.find(({ id }) => id === checked.companyType)?.name,
  ].filter(Boolean);
  return (
    <div className='space-y-4' data-office-cluster='panel'>
      <div className='desk-choice'>
        <Button type='button' variant='ghost' onClick={back} disabled={pending}>
          <ArrowLeft aria-hidden='true' />
          {officeText('other')}
        </Button>
        <h3 tabIndex={-1} data-inbox-review className='text-base font-semibold'>
          <ProfileTile
            compact
            profile={profile}
            scope={
              catalog?.scopes.find((s) => s.id === profile.scope)?.name ??
              profile.scope
            }
            t={designText}
          />
        </h3>
        <p className='relative flex items-center gap-2 text-sm text-muted-foreground'>
          <Mail className='size-4 shrink-0' aria-hidden='true' />
          <span className='truncate'>
            {mail.subject || officeText('noSubject')}
          </span>
        </p>
      </div>
      {!decision && (
        <fieldset disabled={pending} className='min-w-0 space-y-4'>
          <legend className='mb-2 w-full font-semibold'>
            {officeText(roles.length > 1 && !role ? 'role' : 'details')}
            <span className='float-end max-w-full truncate text-xs font-normal text-muted-foreground'>
              {mail.sender || mail.address}
            </span>
          </legend>
          {roles.length > 6 && (
            <Input
              aria-label={officeText('roleSearch')}
              placeholder={officeText('roleSearch')}
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
            />
          )}

          <div className='desk-roles grid gap-2 grid-cols-2 sm:grid-cols-4'>
            {roles
              .filter(({ name }) =>
                name.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
              )
              .map((item) => (
                <Button
                  key={item.id}
                  variant='outline'
                  aria-pressed={draft.roleId === item.id}
                  className='h-auto min-h-11 justify-start whitespace-normal wrap-anywhere text-start aria-pressed:border-primary aria-pressed:bg-primary/10'
                  onClick={() => {
                    setMailOnly(false);
                    if (item.id !== draft.roleId)
                      setPickedContactType(undefined);
                    const next = {
                      roleId: item.id,
                      contactType: undefined as string | undefined,
                      companyType: undefined as string | undefined,
                    };
                    const choices = assignmentChoices(profile, next);
                    if (choices.contacts.length === 1)
                      next.contactType = choices.contacts[0].id;
                    const available = assignmentChoices(
                      profile,
                      next,
                    ).companies;
                    if (available.length === 1)
                      next.companyType = available[0].id;
                    change({ ...(mailOnly && priorDraft.current), ...next });
                  }}
                >
                  <ProfileMark item={item} t={designText} />
                  {draft.roleId === item.id && <Check aria-hidden='true' />}
                </Button>
              ))}
            {!draft.afterAssignment && (
              <Button
                variant='outline'
                aria-pressed={mailOnly}
                className='min-h-11 whitespace-normal aria-pressed:border-primary aria-pressed:bg-primary/10'
                onClick={() => {
                  if (mailOnly && priorDraft.current) {
                    setMailOnly(false);
                    change(priorDraft.current);
                    return;
                  }
                  priorDraft.current = draft;
                  setMailOnly(true);
                  change({
                    roleId: undefined,
                    contactId: undefined,
                    companyId: undefined,
                    contactType: undefined,
                    companyType: undefined,
                    phone: undefined,
                    jobTitle: undefined,
                    newContact: undefined,
                    website: undefined,
                    address: undefined,
                    newCompany: undefined,
                  });
                }}
              >
                <Mail aria-hidden='true' />
                {officeText('mailOnly')}
              </Button>
            )}
          </div>
          {!mailOnly &&
            (!roles.length || role) &&
            (contactTypes.length > 0 ||
              (!withoutCompany && companyTypes.length > 0)) && (
              <div
                data-assignment-questions
                aria-live='polite'
                className={cn(
                  'grid min-w-0 gap-3 rounded-xl border p-3',
                  openQuestion
                    ? 'border-primary/40 bg-primary/5'
                    : 'bg-muted/30',
                )}
              >
                {(['contact', 'company'] as const).map((kind) => {
                  if (kind === 'company' && (needsContact || withoutCompany))
                    return null;
                  const options =
                    kind === 'contact' ? contactTypes : companyTypes;
                  const current =
                    kind === 'contact'
                      ? needsExplicitContact
                        ? undefined
                        : draft.contactType
                      : draft.companyType;
                  if (!options.length) return null;
                  return (
                    <fieldset key={kind} className='min-w-0 space-y-2'>
                      <legend
                        className={cn(
                          'text-sm font-semibold',
                          !current && 'text-primary',
                        )}
                      >
                        {current ? (
                          officeText(
                            kind === 'contact' ? 'personType' : 'companyType',
                          )
                        ) : (
                          <span className='inline-flex items-center gap-2'>
                            <Sparkles aria-hidden='true' className='size-4' />
                            {officeText(
                              kind === 'contact' ? 'askContact' : 'askCompany',
                            )}
                          </span>
                        )}
                      </legend>
                      <div className='flex max-h-52 flex-wrap gap-2 overflow-y-auto p-1'>
                        {options.map((option) => (
                          <Button
                            type='button'
                            key={option.id}
                            variant='outline'
                            className='h-auto min-h-11 max-w-full whitespace-normal wrap-anywhere aria-pressed:bg-primary/10 aria-pressed:border-primary'
                            aria-pressed={option.id === current}
                            onClick={() => {
                              if (kind === 'company')
                                change({ companyType: option.id });
                              else {
                                setPickedContactType(option.id);
                                const companies = assignmentChoices(profile, {
                                  ...draft,
                                  contactType: option.id,
                                }).companies;
                                change({
                                  contactType: option.id,
                                  companyType:
                                    companies.length === 1
                                      ? companies[0].id
                                      : undefined,
                                });
                              }
                            }}
                          >
                            <ProfileMark item={option} t={designText} />
                            {option.id === current && (
                              <Check aria-hidden='true' />
                            )}
                          </Button>
                        ))}
                      </div>
                    </fieldset>
                  );
                })}
              </div>
            )}
          {showDetails && (
            <Collapsible
              defaultOpen={true}
              className='space-y-3 rounded-xl border p-3'
            >
              <CollapsibleTrigger className='font-medium'>
                {officeText('details')}
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className='grid min-w-0 gap-3'>
                  {canCreate && (
                    <p className='text-sm text-muted-foreground'>
                      {officeText('verifyFields')}
                    </p>
                  )}
                  {withoutCompany && !contactTypes.length && (
                    <p className='text-sm text-muted-foreground'>
                      {officeText('contactTypeMissing')}
                    </p>
                  )}
                  {knownCompany && (
                    <p role='alert' className='text-sm text-destructive'>
                      {officeText('duplicateCompany')}
                    </p>
                  )}
                  <RecordSelect
                    label={officeText('person')}
                    options={contacts}
                    value={draft.contactId}
                    onChange={(id) => {
                      const contact = contacts.find((item) => item.id === id);
                      change({
                        contactId: id,
                        phone: undefined,
                        jobTitle: undefined,
                        newContact: undefined,
                        companyId:
                          contact?.companyId &&
                          companies.some(
                            (item) => item.id === contact.companyId,
                          )
                            ? contact.companyId
                            : undefined,
                        website: undefined,
                        address: undefined,
                        newCompany: undefined,
                      });
                    }}
                    t={officeText}
                  />
                  {canCreate && !draft.contactId && (
                    <label htmlFor={contactId} className='grid gap-1 text-sm'>
                      {officeText('personNew')}
                      <Input
                        id={contactId}
                        maxLength={160}
                        placeholder={officeText('newName')}
                        value={draft.newContact ?? ''}
                        onChange={(event) =>
                          change({
                            newContact: event.currentTarget.value || undefined,
                          })
                        }
                      />
                    </label>
                  )}

                  {!profile.personalOnly && (
                    <RecordSelect
                      label={officeText(
                        allowsContactWithoutCompany && !draft.contactId
                          ? 'companyOptional'
                          : 'company',
                      )}
                      options={allowedCompanies}
                      value={draft.companyId}
                      onChange={(id) =>
                        change({
                          companyId: id,
                          newCompany: undefined,
                          website: undefined,
                          address: undefined,
                        })
                      }
                      t={officeText}
                    />
                  )}
                  {!profile.personalOnly &&
                    canCreate &&
                    !draft.contactId &&
                    !draft.companyId && (
                      <label htmlFor={companyId} className='grid gap-1 text-sm'>
                        {officeText('companyNew')}
                        <Input
                          id={companyId}
                          maxLength={160}
                          placeholder={officeText('newName')}
                          value={draft.newCompany ?? ''}
                          onChange={(event) => {
                            const value = event.currentTarget.value;
                            change(
                              value.trim()
                                ? { newCompany: value }
                                : {
                                    newCompany: value || undefined,
                                    address: undefined,
                                    website: undefined,
                                  },
                            );
                          }}
                        />
                      </label>
                    )}
                  {canCreate &&
                    (['phone', 'jobTitle', 'address', 'website'] as const).map(
                      (field) => {
                        const company =
                          field === 'address' || field === 'website';
                        if (
                          draft.contactId ||
                          (company &&
                            (draft.companyId ||
                              (allowsContactWithoutCompany && !newCompany)))
                        )
                          return null;
                        return (
                          <label key={field} className='grid gap-1 text-sm'>
                            {officeText(
                              field === 'phone'
                                ? 'telephone'
                                : field === 'jobTitle'
                                  ? 'function'
                                  : field,
                            )}
                            <Input
                              maxLength={company ? 300 : 160}
                              value={draft[field] ?? ''}
                              onChange={(event) =>
                                change({
                                  [field]:
                                    event.currentTarget.value || undefined,
                                })
                              }
                            />
                          </label>
                        );
                      },
                    )}
                </div>
              </CollapsibleContent>
            </Collapsible>
          )}
          {!draft.afterAssignment && (
            <Collapsible className='space-y-3 rounded-xl border p-3'>
              <CollapsibleTrigger className='desk-scope flex w-full flex-wrap items-center gap-2 font-medium'>
                <SlidersHorizontal
                  aria-hidden='true'
                  className='size-5 text-primary'
                />
                {officeText('scope')} ·{' '}
                {draft.more?.length
                  ? `${officeText('extrasCount')}: ${draft.more.length}`
                  : officeText('onlyThis')}
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className='flex min-h-11 items-center gap-3'>
                  <Switch
                    id={scopeId}
                    disabled={!allowFuture}
                    checked={draft.future ?? false}
                    onCheckedChange={(value) =>
                      change({ future: value || undefined })
                    }
                  />
                  <label
                    htmlFor={scopeId}
                    className='min-w-0 wrap-anywhere text-sm'
                  >
                    {officeText('future')}
                    <span className='block text-xs text-muted-foreground'>
                      {mail.address} · {mail.account} · {mail.alias}
                    </span>
                  </label>
                </div>
                {!more || more.error ? (
                  <Button variant='outline' onClick={onMore}>
                    {officeText(more?.error ? 'retry' : 'extras')}
                  </Button>
                ) : (
                  <>
                    <ul className='space-y-2'>
                      {more.rows.map((row) => (
                        <li key={row.id}>
                          <label className='flex min-h-11 min-w-0 items-center gap-3 rounded-lg border p-2 text-sm'>
                            <Checkbox
                              checked={draft.more?.includes(row.id) ?? false}
                              disabled={
                                !draft.more?.includes(row.id) &&
                                (draft.more?.length ?? 0) >= 30
                              }
                              onCheckedChange={(checked) =>
                                change({
                                  more: checked
                                    ? [...(draft.more ?? []), row.id]
                                    : draft.more?.filter((id) => id !== row.id),
                                })
                              }
                            />
                            <span className='min-w-0 wrap-anywhere'>
                              {row.subject || officeText('noSubject')}
                              <span className='block text-xs text-muted-foreground'>
                                {date(row.received)} · {row.account} ·{' '}
                                {row.alias}
                              </span>
                            </span>
                            {row.ambiguous && (
                              <StatusBadge tone='warning'>
                                {officeText('ambiguous')}
                              </StatusBadge>
                            )}
                          </label>
                        </li>
                      ))}
                    </ul>
                    {more.busy && <p role='status'>{officeText('loading')}</p>}
                    {!more.busy && !more.rows.length && (
                      <p className='text-sm text-muted-foreground'>
                        {officeText('extrasEmpty')}
                      </p>
                    )}
                    {more.cursor && (
                      <Button
                        variant='outline'
                        onClick={onNext}
                        disabled={more.busy}
                      >
                        {officeText('loadMore')}
                      </Button>
                    )}
                  </>
                )}
              </CollapsibleContent>
            </Collapsible>
          )}
        </fieldset>
      )}
      <div className='sticky bottom-0 space-y-2 border-t bg-card py-3'>
        <div className='space-y-1 wrap-anywhere text-sm' aria-live='polite'>
          {decision && <p className='font-semibold'>{officeText('review')}</p>}
          <p>
            {checked.more?.length
              ? `${officeText('extrasCount')}: ${checked.more.length}`
              : officeText('onlyThis')}{' '}
            · {profile.name}
          </p>
          {checked.future && (
            <p>
              {officeText('future')} · {mail.address} · {mail.account} ·{' '}
              {mail.alias}
            </p>
          )}
          <p className='text-muted-foreground'>
            {details.length
              ? `${officeText('impact')} ${details.join(' · ')}`
              : officeText('noChanges')}
          </p>
        </div>
        <div className='flex flex-wrap gap-2'>
          <Button
            ref={primary}
            className='h-auto min-h-11 max-w-full whitespace-normal'
            onClick={decision ? confirm : () => preview(selection)}
            disabled={
              pending ||
              Boolean(knownCompany) ||
              !ready ||
              !!(
                draft.afterAssignment &&
                (!newContact || !draft.contactType)
              ) ||
              !canReview ||
              !canProceed ||
              (!mailOnly && !draft.roleId && !typed)
            }
          >
            {officeText(
              pending
                ? 'processing'
                : draft.afterAssignment
                  ? decision
                    ? 'savePerson'
                    : 'checkPerson'
                  : decision
                    ? 'assign'
                    : 'review',
            )}
            <ArrowRight className='shrink-0' aria-hidden='true' />
          </Button>
          <Button
            variant='outline'
            className='h-auto min-h-11 max-w-full whitespace-normal'
            onClick={(event) =>
              decision ? change({}) : later(event.currentTarget)
            }
            disabled={pending}
          >
            {officeText(decision ? 'back' : 'later')}
          </Button>
        </div>
      </div>
    </div>
  );
}
