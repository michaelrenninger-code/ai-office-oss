import {
  useId,
  useImperativeHandle,
  type Ref,
  type KeyboardEventHandler,
  useRef,
  type ReactNode,
} from 'react';
import { cn } from 'cn';
import { Field, FieldLabel } from '#components/ui/field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#components/ui/select';
import type { Choice } from '../../c-contract.js';
export function OfficeSelect({
  label,
  id: suppliedId,
  name,
  className,
  triggerClassName,
  triggerRef,
  onKeyDown,
  hideLabel,
  'aria-label': ariaLabel,
  value,
  options,
  placeholder,
  onChange,
  disabled = false,
  required = false,
  clearable = !required,
  'aria-invalid': invalid,
  'aria-describedby': description,
  ...data
}: {
  label: ReactNode;
  id?: string;
  name?: string;
  className?: string;
  triggerClassName?: string;
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>;
  triggerRef?: Ref<HTMLButtonElement>;
  hideLabel?: boolean;
  'aria-label'?: string;
  [key: `data-${string}`]: string | boolean | number | undefined;
  value: string;
  options: readonly (Choice & { disabled?: boolean })[];
  placeholder: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
  clearable?: boolean;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}) {
  const generated = useId();
  const id = suppliedId ?? generated;
  const labelId = `${id}-label`;
  const trigger = useRef<HTMLButtonElement>(null);
  useImperativeHandle(triggerRef, () => trigger.current!, []);
  const selected = options.find((option) => option.id === value);
  const unavailable = disabled || options.length === 0;
  return (
    <Field data-office-select='' className={cn('min-w-0', className)}>
      {hideLabel ? (
        <span id={labelId} hidden>
          {label}
        </span>
      ) : (
        <FieldLabel id={labelId} htmlFor={id}>
          {label}
        </FieldLabel>
      )}
      <Select
        name={name}
        value={selected?.id ?? null}
        disabled={unavailable}
        required={required}
        onOpenChangeComplete={(open) => {
          // Returning focus alone can leave a moved trigger outside a nested
          // scroll area after the selected value changes the surrounding form.
          const node = trigger.current;
          if (!open && node && node.ownerDocument.activeElement === node)
            node.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        }}
        onValueChange={(next) => {
          // A portalled menu can outlive a transition to a disabled fieldset.
          if (
            next === null ||
            unavailable ||
            !trigger.current ||
            trigger.current.matches(':disabled')
          )
            return;
          const allowed =
            next === ''
              ? clearable
              : options.some(({ id, disabled }) => id === next && !disabled);
          if (allowed) onChange(next);
        }}
      >
        <SelectTrigger
          {...data}
          data-value={selected?.id ?? ''}
          ref={trigger}
          onKeyDown={onKeyDown}
          id={id}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabel ? undefined : labelId}
          aria-invalid={invalid}
          aria-describedby={description}
          title={selected?.name}
          className={cn(
            'min-h-[var(--office-touch-target,2.75rem)] w-full min-w-0 enabled:hover:bg-hover data-popup-open:bg-hover',
            // Touch users cannot hover the title to distinguish two long
            // values which only differ at the end of the label.
            'max-sm:data-[size=default]:h-auto max-sm:whitespace-normal',
            triggerClassName,
          )}
        >
          <SelectValue>
            <span dir='auto' className='min-w-0 wrap-anywhere sm:truncate'>
              {selected?.name ?? placeholder}
            </span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent
          data-office-choice=''
          align='start'
          alignItemWithTrigger={false}
          className='min-w-0 max-w-(--available-width)'
        >
          {clearable && (
            <SelectItem
              data-value=''
              value=''
              className='text-muted-foreground'
            >
              <span className='min-w-0 wrap-anywhere'>{placeholder}</span>
            </SelectItem>
          )}
          {options.map((option) => (
            <SelectItem
              key={option.id}
              data-value={option.id}
              value={option.id}
              disabled={option.disabled}
            >
              <span dir='auto' className='min-w-0 wrap-anywhere'>
                {option.name}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
