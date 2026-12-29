import { z } from 'zod';

// Immutable semantic keys survive a renamed draft. These bindings only
// restrict an O1 calculation. They never authorize access to a source.
export const checkBindings = {
  'demometal-employer': ['automation', '9', 'Kunde'],
  'demometal-project': ['workflow', '5', 'E-Mail'],
  'demometal-follow-up': ['chat', '9', 'Kunde'],
  'demometal-potenzial': ['workflow', '9', 'Kunde'],
  'akquise-ruecklauf': ['workflow', '5', 'E-Mail'],
  'np-calloff': ['automation', '17', 'Tabelle'],
  'np-visit-change': ['workflow', '12', 'Termin'],
  'np-batch': ['chat', '18', 'Dokument'],
  'np-antwort': ['workflow', '5', 'E-Mail'],
} as const;
export type CheckId = keyof typeof checkBindings;
export const checkId = z.enum(
  Object.keys(checkBindings) as [CheckId, ...CheckId[]],
);
export const checkSettings = z.strictObject({
  requireReleaseDate: z
    .boolean()
    .describe(
      'Require an evidenced release date before returning the open project quantity.',
    ),
});
export function editableCheckSettings(binding?: {
  id: string;
  requireReleaseDate?: boolean;
}) {
  return binding?.id === 'demometal-project'
    ? { requireReleaseDate: binding.requireReleaseDate === true }
    : undefined;
}
export const checkBinding = z
  .strictObject({
    id: checkId,
    version: z.literal(1),
    requireReleaseDate: checkSettings.shape.requireReleaseDate.optional(),
  })
  .refine(
    (v) => v.requireReleaseDate === undefined || !!editableCheckSettings(v),
  );
export type CheckBinding = z.infer<typeof checkBinding>;
export function templateCheck(id: string) {
  const key = checkId.safeParse(id);
  return key.success
    ? { businessCheck: { id: key.data, version: 1 as const } }
    : {};
}
export function fitsCheck(d: {
  businessCheck?: CheckBinding;
  kind: string;
  start: string;
  goals: string[];
  sourceSettings?: { akView: string; origin: string };
}) {
  if (d.businessCheck === undefined) return true;
  if (!checkBinding.safeParse(d.businessCheck).success) return false;
  const [kind, view, origin] = checkBindings[d.businessCheck.id];
  return (
    d.kind === kind &&
    d.start === (kind === 'chat' ? 'dialog' : 'manual') &&
    d.goals.length === 1 &&
    d.goals[0] === 'O1' &&
    d.sourceSettings?.akView === view &&
    d.sourceSettings.origin === origin
  );
}
