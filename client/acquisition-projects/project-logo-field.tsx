import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ImageIcon, Trash2Icon } from 'lucide-react';
import { Button } from '#components/ui/button';
import { Field, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import {
  isProjectLogo,
  projectLogoMimeTypes,
  rasterProjectLogo,
} from './project-logo.js';
import type { acquisitionProjectText } from './project-text.js';

export function ProjectLogoField({
  logo,
  change,
  disabled,
  onLoading,
  text,
}: {
  logo: string;
  change: (logo: string) => void;
  disabled: boolean;
  onLoading?: (loading: boolean) => void;
  text: ReturnType<typeof acquisitionProjectText>;
}) {
  const id = useId();
  const upload = useRef<symbol>(undefined);
  const onChange = useRef(change);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    onChange.current = change;
  }, [change]);
  useLayoutEffect(
    () => () => {
      upload.current = undefined;
      onLoading?.(false);
    },
    [disabled, onLoading],
  );

  async function select(file: File) {
    const attempt = Symbol();
    upload.current = attempt;
    setBusy(true);
    onLoading?.(true);
    setFailed(false);
    try {
      const result = await rasterProjectLogo(file);
      if (upload.current === attempt) onChange.current(result);
    } catch {
      if (upload.current === attempt) setFailed(true);
    } finally {
      if (upload.current === attempt) {
        setBusy(false);
        onLoading?.(false);
      }
    }
  }

  return (
    <div className='flex min-w-0 flex-wrap items-center gap-3'>
      <div className='grid size-16 shrink-0 place-items-center rounded-lg border bg-muted/40 text-muted-foreground'>
        {logo && isProjectLogo(logo) ? (
          <img
            alt={text.logoPreview}
            src={logo}
            className='aspect-square size-full object-contain'
          />
        ) : (
          <ImageIcon className='size-5' aria-hidden />
        )}
      </div>
      {(!disabled || logo) && (
        <Field className='min-w-0 flex-1 gap-1'>
          <FieldLabel htmlFor={disabled ? undefined : id}>
            {text.logo}
          </FieldLabel>
          {!disabled && (
            <>
              <Input
                id={id}
                type='file'
                accept={projectLogoMimeTypes.join(',')}
                aria-describedby={id + 'hint'}
                disabled={busy}
                onChange={(event) => {
                  const input = event.currentTarget;
                  const file = input.files?.[0];
                  input.value = '';
                  if (file) void select(file);
                }}
              />
              <p id={id + 'hint'} className='text-xs text-muted-foreground'>
                {text.logoHint}
              </p>
            </>
          )}
          {failed && (
            <p role='alert' className='text-sm text-destructive'>
              {text.logoError}
            </p>
          )}
        </Field>
      )}
      {!disabled && logo && (
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={() => {
            upload.current = undefined;
            setBusy(false);
            onLoading?.(false);
            setFailed(false);
            change('');
          }}
        >
          <Trash2Icon aria-hidden />
          {text.removeLogo}
        </Button>
      )}
    </div>
  );
}
