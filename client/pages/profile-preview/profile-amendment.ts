import type { Profile, ProfileReview } from '../../c-contract.js';

// Keep saved arrays and opaque references intact if a stale response arrives
// from another editor. Only reviewed field labels can be appended.
export function sameAmendmentBase(
  base: Profile,
  next: Profile,
  schema?: ProfileReview['schema'],
) {
  const creation = schema && 'tableCreation' in schema ? schema : undefined;
  const addedArea = creation ? next.labels[base.labels.length] : undefined;
  if (
    creation &&
    (!addedArea ||
      addedArea.id !== creation.tableId ||
      addedArea.name !== creation.table ||
      addedArea.kind !== 'area' ||
      !addedArea.active ||
      addedArea.icon !== 'neutral' ||
      addedArea.color !== 'copper' ||
      addedArea.related.length ||
      base.labels.some(({ id }) => id === creation.tableId))
  )
    return false;
  const additions = creation
    ? [
        ...creation.tableCreation.map((field) => ({
          ...field,
          table: creation.table,
          tableId: creation.tableId,
        })),
        ...(creation.linkedFields ?? []),
      ]
    : schema && 'addition' in schema
      ? [schema]
      : schema && 'additions' in schema
        ? schema.additions.map((field) => ({
            ...field,
            table: schema.table,
            tableId: schema.tableId,
          }))
        : schema && 'crossTableAdditions' in schema
          ? schema.crossTableAdditions
          : schema && 'mixedFields' in schema
            ? schema.mixedFields.additions
            : [];
  const appended = additions.length + Number(!!creation);
  const addedIds = new Set(additions.map(({ fieldId }) => fieldId));
  if (
    addedIds.size !== additions.length ||
    (creation && addedIds.has(creation.tableId))
  )
    return false;
  const undo =
    schema &&
    ('undoFieldBatch' in schema
      ? schema.undoFieldBatch
      : 'undoAcrossTables' in schema
        ? schema.undoAcrossTables
        : 'undoTableCreation' in schema
          ? schema.undoTableCreation
          : undefined);
  const linkedArchives =
    schema &&
    ('undoAcrossTables' in schema
      ? schema.undoAcrossTables.fields
      : 'undoTableCreation' in schema
        ? schema.undoTableCreation.links
        : undefined);
  if (linkedArchives) {
    for (const { id, tableId, table } of linkedArchives) {
      const area = base.labels.find((label) => label.id === tableId);
      if (
        area?.kind !== 'area' ||
        !area.active ||
        area.name !== table ||
        !base.labels.some(
          (label) =>
            label.id === id &&
            label.kind === 'field' &&
            label.active &&
            label.related.includes(tableId),
        )
      )
        return false;
    }
  }
  const lifecycle = new Map<
    string,
    { kind: 'field' | 'area'; active: boolean }
  >(
    schema && 'lifecycle' in schema
      ? [
          [
            schema.fieldId,
            { kind: 'field', active: schema.lifecycle.state === 'active' },
          ],
        ]
      : schema && 'tableLifecycle' in schema
        ? [
            [
              schema.tableId,
              {
                kind: 'area',
                active: schema.tableLifecycle.state === 'active',
              },
            ],
          ]
        : undo
          ? undo.fields.map(
              ({ id }) => [id, { kind: 'field', active: false }] as const,
            )
          : [],
  );
  if (schema && 'undoMixedFields' in schema) {
    for (const { fieldId, field, tableId, table } of schema.undoMixedFields
      .archives) {
      const area = base.labels.find(({ id }) => id === tableId);
      if (
        lifecycle.has(fieldId) ||
        area?.kind !== 'area' ||
        !area.active ||
        area.name !== table ||
        !base.labels.some(
          (label) =>
            label.id === fieldId &&
            label.kind === 'field' &&
            label.active &&
            label.name === field &&
            label.related.includes(tableId),
        )
      )
        return false;
      lifecycle.set(fieldId, { kind: 'field', active: false });
    }
  }
  if (schema && 'undoTableCreation' in schema) {
    const area = base.labels.find(({ id }) => id === schema.tableId);
    if (
      area?.kind !== 'area' ||
      !area.active ||
      area.name !== schema.table ||
      schema.undoTableCreation.fields.some(
        ({ id }) =>
          !base.labels.some(
            (label) =>
              label.id === id &&
              label.active &&
              label.kind === 'field' &&
              label.related.includes(schema.tableId),
          ),
      )
    )
      return false;
    lifecycle.set(schema.tableId, { kind: 'area', active: false });
    for (const { id } of schema.undoTableCreation.links ?? [])
      lifecycle.set(id, { kind: 'field', active: false });
  }
  const samePresentation =
    lifecycle.size ||
    appended ||
    Boolean(schema && 'fieldSettingsBatch' in schema);
  if (
    samePresentation &&
    (next.name !== base.name || next.subtitle !== base.subtitle)
  )
    return false;
  for (const [index, addition] of additions.entries()) {
    const field = next.labels[base.labels.length + Number(!!creation) + index];
    const area =
      addedArea?.id === addition.tableId
        ? addedArea
        : base.labels.find(({ id }) => id === addition.tableId);
    if (
      area?.kind !== 'area' ||
      !area.active ||
      area.name !== addition.table ||
      base.labels.some(({ id }) => id === addition.fieldId) ||
      field?.id !== addition.fieldId ||
      field.name !== addition.field ||
      field.kind !== 'field' ||
      field.icon !== 'neutral' ||
      field.color !== 'copper' ||
      !field.active ||
      field.related.length !== 1 ||
      field.related[0] !== area.id
    )
      return false;
  }
  return (
    base.id === next.id &&
    base.revision === next.revision &&
    base.scope === next.scope &&
    base.personalOnly === next.personalOnly &&
    base.draft === next.draft &&
    base.color === next.color &&
    base.icon === next.icon &&
    base.motif === next.motif &&
    base.logo?.id === next.logo?.id &&
    base.logo?.png === next.logo?.png &&
    base.logo?.hidden === next.logo?.hidden &&
    (
      [
        'accounts',
        'companies',
        'contacts',
        'tasks',
        'domains',
        'excluded',
      ] as const
    ).every((key) => JSON.stringify(base[key]) === JSON.stringify(next[key])) &&
    base.labels.length + appended === next.labels.length &&
    base.labels.every((item, i) => {
      const label = next.labels[i];
      const effect = lifecycle.get(item.id);
      return (
        (!samePresentation || item.name === label.name) &&
        item.id === label.id &&
        item.kind === label.kind &&
        item.color === label.color &&
        item.icon === label.icon &&
        (effect
          ? item.kind === effect.kind && label.active === effect.active
          : item.active === label.active) &&
        JSON.stringify(item.related) === JSON.stringify(label.related)
      );
    })
  );
}
