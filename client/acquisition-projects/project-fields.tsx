import { useId, type ReactNode } from 'react';
import { Field, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
  useComboboxAnchor,
} from '#components/ui/combobox';
import {
  emptyProcess,
  filterFields,
  projectFields,
  resourceGroups,
  type Option,
  type ProjectDefinition,
  type ProjectOptions,
} from './project-definition.js';
import { ProjectLogoField } from './project-logo-field.js';
import {
  ProjectProcessFields,
  ProjectSection,
} from './project-process-fields.js';
import type { acquisitionProjectText } from './project-text.js';

type Copy = ReturnType<typeof acquisitionProjectText>;

export function ProjectFields({
  definition,
  options,
  edit,
  text,
  disabled,
  onLogoLoading,
  transfer,
}: {
  definition: ProjectDefinition;
  options: ProjectOptions;
  edit: (definition: ProjectDefinition) => void;
  text: Copy;
  disabled: boolean;
  onLogoLoading?: (loading: boolean) => void;
  transfer?: ReactNode;
}) {
  const id = useId();
  const groupLabels = [
    [text.selected, text.selectionHint],
    [text.excluded, text.exclusionsHint],
    [text.linked, text.linksHint],
    [text.rulesAccess, text.rulesAccessHint],
  ];
  return (
    <div className='grid min-w-0 gap-4'>
      <fieldset
        disabled={disabled}
        className='grid min-w-0 gap-3 sm:grid-cols-2'
      >
        <legend className='mb-2 font-semibold'>{text.details}</legend>
        {projectFields.map((field) => {
          const ProjectInputControl = field === 'name' ? Input : Textarea;
          return (
            <Field
              key={field}
              className={field === 'name' ? 'sm:col-span-2' : undefined}
            >
              <FieldLabel htmlFor={id + field}>
                {text[field]}
                {field === 'name' && (
                  <span aria-hidden className='text-destructive'>
                    *
                  </span>
                )}
              </FieldLabel>
              <ProjectInputControl
                id={id + field}
                name={field}
                aria-required={field === 'name' ? true : undefined}
                value={definition[field]}
                onChange={(event) =>
                  edit({ ...definition, [field]: event.currentTarget.value })
                }
              />
            </Field>
          );
        })}
      </fieldset>
      {(!disabled || definition.logo) && (
        <ProjectLogoField
          logo={definition.logo ?? ''}
          change={(logo) => edit({ ...definition, logo })}
          disabled={disabled}
          onLoading={onLogoLoading}
          text={text}
        />
      )}
      <ProjectProcessFields
        process={definition.process ?? emptyProcess()}
        change={(process) => edit({ ...definition, process })}
        transfer={transfer}
        disabled={disabled}
        text={text}
      />
      <fieldset
        disabled={disabled}
        className='grid min-w-0 gap-3 sm:grid-cols-3'
      >
        <legend className='mb-2 font-semibold'>{text.dynamic}</legend>
        {filterFields.map((filter) => (
          <Field key={filter}>
            <FieldLabel htmlFor={id + filter}>{text[filter]}</FieldLabel>
            <Input
              id={id + filter}
              name={filter}
              value={definition.filter[filter]}
              onChange={(event) =>
                edit({
                  ...definition,
                  filter: {
                    ...definition.filter,
                    [filter]: event.currentTarget.value,
                  },
                })
              }
            />
          </Field>
        ))}
      </fieldset>
      <div className='grid min-w-0 gap-2'>
        {resourceGroups.map((group, index) => (
          <ProjectSection
            key={group[0]}
            label={groupLabels[index][0]}
            hint={groupLabels[index][1]}
            count={group.reduce<number>(
              (total, resource) => total + definition[resource].length,
              0,
            )}
            defaultOpen={index === 0}
          >
            <fieldset
              disabled={disabled}
              className='grid min-w-0 gap-3 sm:grid-cols-2'
            >
              {group.map((resource) => (
                <ProjectResources
                  key={resource}
                  label={text[resource]}
                  options={options[resource] ?? []}
                  selected={definition[resource]}
                  onChange={(ids) => edit({ ...definition, [resource]: ids })}
                  disabled={disabled}
                  text={text}
                />
              ))}
            </fieldset>
          </ProjectSection>
        ))}
      </div>
    </div>
  );
}

function ProjectResources({
  label,
  options,
  selected,
  onChange,
  disabled,
  text,
}: {
  label: string;
  options: Option[];
  selected: string[];
  onChange: (ids: string[]) => void;
  disabled: boolean;
  text: Copy;
}) {
  const id = useId();
  const anchor = useComboboxAnchor();
  const value = selected.map(
    (selectedId) =>
      options.find((option) => option.id === selectedId) ?? {
        id: selectedId,
        name: text.unavailableResource,
      },
  );
  return (
    <Field className='min-w-0'>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Combobox<Option, true>
        multiple
        disabled={disabled}
        items={options}
        value={value}
        onValueChange={(next) => onChange(next.map(({ id }) => id))}
        itemToStringLabel={(item) => item.name}
        isItemEqualToValue={(item, chosen) => item.id === chosen.id}
      >
        <ComboboxChips ref={anchor} className='w-full'>
          <ComboboxValue>
            {(chosen: Option[]) => (
              <>
                {chosen.map((item) => (
                  <ComboboxChip key={item.id} aria-label={item.name}>
                    <span className='max-w-40 truncate' title={item.name}>
                      {item.name}
                    </span>
                  </ComboboxChip>
                ))}
                <ComboboxChipsInput
                  id={id}
                  placeholder={chosen.length ? undefined : text.findResource}
                  className='min-w-24 flex-1 bg-transparent outline-none'
                />
              </>
            )}
          </ComboboxValue>
        </ComboboxChips>
        <ComboboxContent anchor={anchor} data-acquisition-project-picker=''>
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
