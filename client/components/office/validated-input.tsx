import {
  useId,
  useState,
  useRef,
  useLayoutEffect,
  type ComponentProps,
} from 'react';
import { Input } from '#components/ui/input';
import { FieldError } from '#components/ui/field';
import { useCrmText } from '#components/crm/api';
type Rules = {
  mandatory?: boolean;
  lower?: number | string;
  upper?: number | string;
};
function inputIssue(
  value: string,
  { mandatory, lower, upper }: Rules,
  requiredMessage: string,
) {
  if (!value.trim()) return mandatory ? requiredMessage : '';
  if (lower !== undefined && Number(value) < Number(lower)) return '≥ ' + lower;
  if (upper !== undefined && Number(value) > Number(upper)) return '≤ ' + upper;
  return '';
}
export function ValidatedInput({
  mandatory,
  lower,
  upper,
  onBlur,
  onChange,
  ...props
}: ComponentProps<'input'> & Rules) {
  const { text } = useCrmText(),
    id = useId(),
    ref = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState('');
  const validate = (input: HTMLInputElement) => {
    const issue = inputIssue(
      input.value,
      { mandatory, lower, upper },
      text('requiredField'),
    );
    setMessage(issue);
    return !issue;
  };
  useLayoutEffect(() => {
    const node = ref.current,
      form = node?.form;
    if (!node || !form) return;
    const check = (event: Event) => {
      if (!node.matches(':disabled') && !validate(node)) {
        event.preventDefault();
        event.stopPropagation();
        node.focus();
      }
    };
    form.addEventListener('submit', check, true);
    return () => form.removeEventListener('submit', check, true);
  });
  return (
    <>
      <Input
        {...props}
        ref={ref}
        aria-required={mandatory}
        aria-invalid={message ? true : props['aria-invalid']}
        aria-describedby={message ? id : props['aria-describedby']}
        onBlur={(e) => {
          validate(e.currentTarget);
          onBlur?.(e);
        }}
        onChange={(e) => {
          if (message) validate(e.currentTarget);
          onChange?.(e);
        }}
      />
      {message && <FieldError id={id}>{message}</FieldError>}
    </>
  );
}
