import { useState } from 'react';
import { format, parseISO, isValid } from 'date-fns';
import { DatePicker } from '#components/date-picker';
import { FieldError } from '#components/ui/field';
import { DateTimeInput } from '#components/crm/datetime-input';
import { dateLocale } from '#components/crm/date-locale';
import { useCrmText } from '#components/crm/api';
type DateProps = {
  value?: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  mandatory?: boolean;
  lower?: string;
  upper?: string;
  'aria-label'?: string;
};
export function OfficeDate({
  value,
  onChange,
  mandatory,
  lower,
  upper,
  ...props
}: DateProps) {
  const { text, language } = useCrmText();
  const [error, setError] = useState('');
  const date = value ? parseISO(value) : undefined;
  function change(day?: Date) {
    const next = day ? format(day, 'yyyy-MM-dd') : '';
    const message =
      !next && mandatory
        ? text('requiredField')
        : next && lower && next < lower
          ? '≥ ' + lower
          : next && upper && next > upper
            ? '≤ ' + upper
            : '';
    setError(message);
    if (!message) onChange(next);
  }
  return (
    <>
      <DatePicker
        {...props}
        value={date && isValid(date) ? date : undefined}
        locale={dateLocale(language)}
        placeholder='YYYY-MM-DD'
        onChange={change}
        onClear={mandatory ? undefined : () => change()}
        clearLabel={text('desk_reset')}
      />
      {error && <FieldError>{error}</FieldError>}
    </>
  );
}
export function OfficeTime({ value, onChange }: DateProps) {
  const { text } = useCrmText();
  return (
    <DateTimeInput
      label={text('fields.dueAt')}
      value={value}
      onChange={(v) =>
        onChange(v ? format(parseISO(v), "yyyy-MM-dd'T'HH:mm") : '')
      }
    />
  );
}
