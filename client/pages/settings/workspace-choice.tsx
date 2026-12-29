import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '#components/ui/combobox';
import { InputGroupAddon } from '#components/ui/input-group';
import { useCrmText } from '#components/crm/api';
type Choice = { value: string; label: string };
export function WorkspaceChoice({
  label,
  value,
  options,
  change,
  compact = false,
  logos,
}: {
  label: string;
  value: string;
  options: readonly (readonly [string, string])[];
  change: (value: string) => void;
  compact?: boolean;
  logos?: ReadonlyMap<string, string>;
}) {
  const { text } = useCrmText();
  const items = options.map(([value, label]) => ({ value, label }));
  function logo(id: string) {
    const src = logos?.get(id);
    return src && /^data:image\/png;base64,[a-z0-9+/]+={0,2}$/iu.test(src) ? (
      <img
        src={src}
        alt=''
        className='size-5 shrink-0 rounded-sm object-contain'
      />
    ) : null;
  }
  const activeLogo = logo(value);
  return (
    <div className='workspace-choice'>
      {!compact && <span>{label}</span>}
      <Combobox
        items={items}
        value={items.find((o) => o.value === value) ?? null}
        onValueChange={(item: Choice | null) => {
          if (item) change(item.value);
        }}
        itemToStringLabel={(item: Choice) => item.label}
        isItemEqualToValue={(a: Choice, b: Choice) => a.value === b.value}
      >
        <ComboboxInput
          aria-label={label}
          placeholder={label}
          className='w-full min-w-0'
          title={items.find((item) => item.value === value)?.label}
        >
          {activeLogo && (
            <InputGroupAddon align='inline-start'>{activeLogo}</InputGroupAddon>
          )}
        </ComboboxInput>
        <ComboboxContent className='min-w-[min(19rem,88vw)]'>
          <ComboboxEmpty>{text('noChoiceMatch')}</ComboboxEmpty>
          <ComboboxList>
            {(item: Choice) => (
              <ComboboxItem key={item.value} value={item}>
                {logo(item.value)}
                <span className='min-w-0 wrap-anywhere'>{item.label}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}
