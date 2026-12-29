import { useState } from 'react';
import type { OfficeClient, Profile, ProfileReview } from '../../c-contract.js';
type Checked = { profile: Profile; review: ProfileReview };
type Column = ProfileReview['columns'][number];
type Settings = NonNullable<Column['settings']>;
export type ColumnEdits = {
  types: Record<string, string>;
  settings: Record<string, Settings>;
};
function compatible(type: string, value?: Settings) {
  if (!value) return;
  const select = ['Auswahlliste', 'Mehrfachauswahl'].includes(type);
  const settings = {
    fieldEN: value.fieldEN || undefined,
    currency: type === 'Währung' ? value.currency : undefined,
    measure: ['Zahl', 'Ganzzahl', 'Dezimalzahl'].includes(type)
      ? value.measure
      : undefined,
    items: select ? value.items : undefined,
    relationId: type === 'Beziehung' ? value.relationId : undefined,
    initial:
      !select && type !== 'Beziehung' ? value.initial || undefined : undefined,
  };
  return Object.values(settings).some((v) => v !== undefined)
    ? settings
    : undefined;
}
export function usePlanSteps(
  profile: Profile,
  check: OfficeClient['recheckProfile'],
  edits: ColumnEdits,
) {
  const [plan, setPlan] = useState<ProfileReview>();
  const [audit, setAudit] = useState<{ key: string; result: Checked }>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const areas = profile.labels.filter((l) => l.active && l.kind === 'area');
  const columns: Column[] = plan
    ? profile.labels
        .filter((l) => l.active && l.kind === 'field')
        .map((field) => {
          const linked = areas.filter(
            (a) => a.related.includes(field.id) || field.related.includes(a.id),
          );
          const area =
            linked.length === 1
              ? linked[0]
              : !linked.length && areas.length === 1
                ? areas[0]
                : undefined;
          const source = plan.columns.find((c) => c.id === field.id);
          const type = edits.types[field.id] ?? source?.type ?? 'Text';
          const settings = compatible(
            type,
            edits.settings[field.id] ?? source?.settings,
          );
          return {
            id: field.id,
            type,
            area: area?.id ?? '',
            ...(settings && { settings }),
          };
        })
    : [];
  const key = plan ? JSON.stringify([profile, plan.context, columns]) : '';
  const current = audit?.key === key ? audit.result : undefined;
  async function validate() {
    if (!plan || busy || !check || columns.some((c) => !c.area)) return false;
    if (current) return true;
    setBusy(true);
    setFailed('');
    try {
      // Keep spaces while typing. Compare the same trimmed values the API reviews.
      const submitted: Column[] = columns.map(({ settings, ...column }) => {
        if (!settings) return column;
        const clean = compatible(column.type, {
          ...settings,
          fieldEN: settings.fieldEN?.trim(),
          currency: settings.currency?.trim().toUpperCase(),
          initial: settings.initial?.trim(),
          items: settings.items?.map(({ id, label, initial }) => ({
            id,
            label: label.trim(),
            initial,
          })),
        });
        return { ...column, ...(clean && { settings: clean }) };
      });
      const result = await check(
        { ...profile, draft: true },
        plan.context,
        submitted,
      );
      if (
        !result.profile.draft ||
        result.profile.id ||
        result.profile.scope !== profile.scope ||
        result.review.context !== plan.context ||
        result.review.columns.length !== columns.length ||
        result.review.columns.some(
          ({ id, type, area, settings }, i) =>
            JSON.stringify(compatible(type, settings)) !==
              JSON.stringify(submitted[i].settings) ||
            id !== columns[i].id ||
            type !== columns[i].type ||
            area !== columns[i].area,
        )
      )
        throw Error();
      setAudit({ key, result });
      return true;
    } catch {
      setFailed(key);
      return false;
    } finally {
      setBusy(false);
    }
  }
  function start(review?: ProfileReview) {
    setPlan(review);
    setFailed('');
    setAudit(undefined);
  }
  return {
    plan,
    start,
    current,
    busy,
    validate,
    columns,
    failed: !!key && failed === key,
  };
}
