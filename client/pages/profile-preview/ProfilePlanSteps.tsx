import { ProfileColumnSettings } from './ProfileColumnSettings.js';
import { OfficeSelect } from '#components/office/OfficeSelect';
import type { Profile, ProfileReview } from '../../c-contract.js';
import { profileDialogText } from './profile-dialog-text.js';

import { advanced, isPlanFieldType, types } from './ProfilePlanFieldTypes.js';

type Words = ReturnType<typeof profileDialogText>;
type Column = ProfileReview['columns'][number];
export function ProfilePlanFields({
  profile,
  columns,
  words,
  edit,
  setSettings,
  disabled,
}: {
  profile: Profile;
  columns: Column[];
  setSettings?: (id: string, settings: NonNullable<Column['settings']>) => void;
  words: Words;
  edit?: (id: string, type: string) => void;
  disabled: boolean;
}) {
  const name = (id: string) => profile.labels.find((l) => l.id === id)?.name;
  if (!columns.length) return null;
  return (
    <section
      className='grid min-w-0 gap-2 text-sm wrap-anywhere'
      aria-label={words('ownerFields')}
    >
      <strong>{words('ownerFields')}</strong>
      {columns.map((c) => {
        const path = [
          name(c.area) ?? words('chooseArea'),
          name(c.id) ?? c.id,
        ].join(' → ');
        const { currency, measure, items, fieldEN, relationId } =
          c.settings ?? {};
        const details = [
          currency,
          c.settings?.initial &&
            words('defaultOption') + ' · ' + c.settings.initial,
          fieldEN,
          relationId && name(relationId),
          measure &&
            [
              measure.original + ' → ' + measure.display,
              measure.precision + ' ' + words('decimalPlaces'),
            ].join(' · '),
          items
            ?.map(
              (item) =>
                item.label +
                (item.initial ? ' (' + words('defaultOption') + ')' : ''),
            )
            .join(', '),
        ]
          .filter(Boolean)
          .join(' · ');
        return edit ? (
          <div key={c.id} className='grid min-w-0 gap-1'>
            <OfficeSelect
              label={path}
              value={c.type}
              placeholder={words('chooseType')}
              required
              disabled={disabled}
              options={[...types, ...advanced].map((type) => ({
                id: type,
                name: words(type),
              }))}
              onChange={(type) => edit(c.id, type)}
            />
            {details && <p>{details}</p>}
            {c.settings && <p>{words('columnChange')}</p>}
            {setSettings && (
              <ProfileColumnSettings
                column={c}
                columns={columns}
                words={words}
                edit={(settings) => setSettings(c.id, settings)}
                disabled={disabled}
                profile={profile}
              />
            )}
          </div>
        ) : (
          <p key={c.id}>
            {path} · {isPlanFieldType(c.type) ? words(c.type) : c.type}
            {details && ' · ' + details}
          </p>
        );
      })}
    </section>
  );
}
