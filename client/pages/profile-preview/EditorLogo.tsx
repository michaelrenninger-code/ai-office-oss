import { ImagePlus } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import type { ProfileLogo } from '../../c-contract.js';
import type { EditorText } from '../../locales/c-editor.js';

import { prepareLogo, sourceTypes } from './profile-logo.js';

export function EditorLogo({
  value,
  saved,
  removing,
  change,
  loading,
  setLoading,
  disabled,
  t: officeText,
}: {
  value?: ProfileLogo;
  saved?: ProfileLogo;
  removing?: boolean;
  change: (logo?: ProfileLogo, removeLogoId?: string) => void;
  loading: boolean;
  setLoading: (active: boolean) => void;
  disabled: boolean;
  t: EditorText;
}) {
  const id = useId();
  const [error, setError] = useState(false);
  const pending = useRef(false);

  async function select(file: File) {
    if (pending.current || disabled) return;
    pending.current = true;
    setLoading(true);
    setError(false);
    try {
      change(await prepareLogo(file));
    } catch {
      setError(true);
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }

  return (
    <div className='relative grid min-w-0 gap-2'>
      <Label className='profile-logo-pick' htmlFor={id}>
        <ImagePlus aria-hidden='true' />
        {officeText('logo')}
      </Label>
      <Input
        id={id}
        className='sr-only inset-s-0 max-w-px'
        type='file'
        accept={sourceTypes.join(',')}
        aria-describedby={id + '-hint'}
        aria-invalid={error}
        disabled={disabled || loading}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void select(file);
        }}
      />
      <p className='text-xs text-muted-foreground' id={id + '-hint'}>
        {officeText('logoHint')}
      </p>
      {loading && <p role='status'>{officeText('logoLoading')}</p>}
      {error && (
        <p role='alert' className='text-sm text-destructive'>
          {officeText('logoError')}
        </p>
      )}
      {saved?.id && (removing || value?.hidden) && (
        <div className='flex min-w-0 flex-wrap items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            className='min-h-11 max-w-full whitespace-normal'
            disabled={disabled || loading}
            onClick={() =>
              removing ? change(saved) : change(undefined, saved.id)
            }
          >
            {officeText(removing ? 'logoUndoDelete' : 'logoDelete')}
          </Button>
          {removing && (
            <p role='status' className='text-sm text-muted-foreground'>
              {officeText('logoPendingDelete')}
            </p>
          )}
        </div>
      )}
      {value && (
        <Button
          type='button'
          variant='outline'
          className='min-h-11 w-fit max-w-full whitespace-normal'
          disabled={disabled || loading}
          onClick={() => {
            setError(false);
            change(
              value.hidden
                ? { ...value, hidden: false }
                : saved
                  ? { ...saved, hidden: true }
                  : undefined,
            );
          }}
        >
          {officeText(
            value.hidden ? 'logoRestore' : saved ? 'logoHide' : 'logoRemove',
          )}
        </Button>
      )}
    </div>
  );
}
