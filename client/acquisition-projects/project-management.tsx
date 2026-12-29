import './project-management.css';
import { useTranslation } from '@nocobase/i18n/client';
import { useId, useState } from 'react';
import { Button } from '#components/ui/button';
import { Field, FieldLabel } from '#components/ui/field';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '#components/ui/combobox';
import { useEvidenceQuery } from '#components/crm/api';
import { acquisitionProjectText } from './project-text.js';
import { ProjectEditor } from './project-editor.js';
import {
  projectEndpoint,
  type Option,
  type ProjectCatalog,
  type ProjectCommand,
} from './project-definition.js';

type Copy = ReturnType<typeof acquisitionProjectText>;
const newId = ':new';
export function ProjectManagement({
  initialProfile,
  initialProject,
  via,
  close,
  returnToAcquisition,
}: {
  initialProfile?: string;
  initialProject?: string;
  via: ProjectCommand['via'];
  close: () => void;
  returnToAcquisition?: () => void;
}) {
  const { i18n } = useTranslation();
  const text = acquisitionProjectText(i18n.language);
  const exitLabel = via === 'editor' ? text.close : text.flowDeveloper;
  const scope = useId();
  const catalog = useEvidenceQuery<ProjectCatalog>(
    projectEndpoint,
    true,
    undefined,
    scope,
  );
  const profiles = catalog.data?.profiles ?? [];
  const [pickedProfile, setPickedProfile] = useState(initialProfile);
  const [pickedProject, setPickedProject] = useState(initialProject);
  const [saved, setSaved] = useState<{ id: string; revision: number }>();
  const [refreshing, setRefreshing] = useState(false);
  const [denied, setDenied] = useState(false);
  const canEdit =
    via === 'editor' ? catalog.data?.canManage : catalog.data?.canDevelop;
  const profile =
    profiles.find(({ id }) => id === pickedProfile) ??
    (pickedProfile ? undefined : profiles[0]);
  const profileRoute = profile
    ? projectEndpoint +
      '?' +
      new URLSearchParams({ profileId: profile.id }).toString()
    : projectEndpoint;
  const details = useEvidenceQuery<ProjectCatalog>(
    profileRoute,
    Boolean(profile && canEdit),
    undefined,
    scope + '-profile',
  );
  const profileAllowed =
    via === 'editor' ? details.data?.canManage : details.data?.canDevelop;
  const projects = (details.data?.projects ?? []).filter(
    ({ profileId }) => profileId === profile?.id,
  );
  const project = projects.find(({ id }) => id === pickedProject);
  const projectChoices = projects.map((entry) => ({
    id: entry.id,
    name:
      entry.name + (entry.status === 'archived' ? ' · ' + text.archived : ''),
  }));
  function reload() {
    setDenied(false);
    void catalog.refetch();
    if (profile) void details.refetch();
  }
  function navigation(guard: (next: () => void) => void, disabled = false) {
    return (
      <div className='flex flex-wrap items-end gap-2'>
        <CatalogPicker
          label={text.profile}
          placeholder={text.chooseProfile}
          text={text}
          options={profiles}
          value={profile ?? null}
          disabled={disabled}
          select={(id) =>
            guard(() => {
              if (id === profile?.id) return;
              setPickedProfile(id);
              setPickedProject(undefined);
              setSaved(undefined);
            })
          }
        />
        {profileAllowed && (
          <>
            <CatalogPicker
              label={text.project}
              placeholder={text.chooseProject}
              text={text}
              options={projectChoices}
              value={
                projectChoices.find(({ id }) => id === pickedProject) ?? null
              }
              disabled={disabled}
              select={(id) =>
                guard(() => {
                  if (id === pickedProject) return;
                  setPickedProject(id);
                  setSaved(undefined);
                })
              }
            />
            <Button
              type='button'
              variant='outline'
              disabled={disabled}
              onClick={() =>
                guard(() => {
                  setPickedProject(newId);
                  setSaved(undefined);
                })
              }
            >
              {text.newProject}
            </Button>
          </>
        )}
        {returnToAcquisition && (
          <Button
            type='button'
            variant='outline'
            disabled={disabled}
            onClick={() => guard(returnToAcquisition)}
          >
            {text.return}
          </Button>
        )}
        <Button
          type='button'
          variant='outline'
          data-project-close=''
          disabled={disabled}
          onClick={() => guard(close)}
        >
          {exitLabel}
        </Button>
      </div>
    );
  }
  function saveSuccess(id: string, revision: number) {
    setSaved({ id, revision });
    setPickedProject(id);
    setRefreshing(true);
    void details.refetch().finally(() => setRefreshing(false));
  }
  const busy =
    refreshing ||
    catalog.isPending ||
    Boolean(profile && canEdit && details.isPending);
  const failure =
    catalog.isError || Boolean(profile && canEdit && details.isError);
  const accessDenied =
    denied || (catalog.data && !canEdit) || (details.data && !profileAllowed);
  const editorOpen =
    profileAllowed && profile && (project || pickedProject === newId);
  const visible = !busy && !failure && !accessDenied;
  return (
    <div className='grid min-w-0 gap-4 p-1' data-office-desk=''>
      {!visible ? (
        <>
          <div className='flex flex-wrap gap-2'>
            {returnToAcquisition && (
              <Button
                type='button'
                variant='outline'
                onClick={returnToAcquisition}
              >
                {text.return}
              </Button>
            )}
            <Button
              type='button'
              variant='outline'
              data-project-close=''
              onClick={close}
            >
              {exitLabel}
            </Button>
          </div>
          {accessDenied ? (
            <p role='alert'>{text.forbidden}</p>
          ) : failure ? (
            <div role='alert'>
              <p>{text.failed}</p>
              <Button type='button' variant='outline' onClick={reload}>
                {text.retry}
              </Button>
            </div>
          ) : (
            <p role='status'>{text.loading}</p>
          )}
        </>
      ) : editorOpen ? (
        <>
          {saved &&
            project &&
            project.id === saved.id &&
            project.revision >= saved.revision && (
              <p role='status'>{text.done}</p>
            )}
          <ProjectEditor
            key={JSON.stringify([
              details.accessScope,
              profile.id,
              pickedProject,
              saved?.revision,
            ])}
            project={project}
            projects={projects}
            profileId={profile.id}
            options={details.data?.options ?? {}}
            via={via}
            onReload={reload}
            onSaved={saveSuccess}
            onDenied={() => {
              setDenied(true);
              void catalog.refetch();
              void details.refetch();
            }}
            navigation={navigation}
          />
        </>
      ) : (
        <>
          {navigation((next) => next())}
          {!profile ? (
            <p>{text.profileUnavailable}</p>
          ) : pickedProject ? (
            <p role='alert'>{text.projectUnavailable}</p>
          ) : !projects.length ? (
            <p>{text.emptyProjects}</p>
          ) : null}
        </>
      )}
    </div>
  );
}

function CatalogPicker({
  label,
  placeholder,
  options,
  value,
  select,
  disabled,
  text,
}: {
  label: string;
  placeholder: string;
  options: Option[];
  value: Option | null;
  select: (id: string) => void;
  disabled: boolean;
  text: Copy;
}) {
  const id = useId();
  return (
    <Field className='min-w-0 basis-52'>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Combobox<Option>
        items={options}
        value={value}
        disabled={disabled}
        itemToStringLabel={(item) => item.name}
        isItemEqualToValue={(item, chosen) => item.id === chosen.id}
        onValueChange={(item) => item && select(item.id)}
      >
        <ComboboxInput
          className='w-full'
          id={id}
          placeholder={placeholder}
          showClear={false}
        />
        <ComboboxContent data-acquisition-project-picker=''>
          <ComboboxEmpty className='px-3 py-2 text-sm'>
            {text.noMatches}
          </ComboboxEmpty>
          <ComboboxList>
            {(item: Option) => (
              <ComboboxItem key={item.id} value={item}>
                {item.name}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Field>
  );
}
