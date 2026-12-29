import { Button } from '#components/ui/button';
import { Pencil } from 'lucide-react';
import type { ComponentProps } from 'react';
export function EditableValue({
  edit,
  children,
  className,
  ...props
}: ComponentProps<'div'> & { edit?: () => void }) {
  return (
    <div className={'group/edit relative ' + className} onDoubleClick={edit}>
      {children}
      {edit && (
        <Button
          type='button'
          size='icon-xs'
          variant='ghost'
          aria-label={props['aria-label']}
          className='absolute end-0 top-0 bg-card md:opacity-0 group-hover/edit:opacity-100 focus-visible:opacity-100'
          onClick={edit}
          onKeyDown={(event) => {
            if (event.key === 'F2') {
              event.preventDefault();
              edit();
            }
          }}
        >
          <Pencil />
        </Button>
      )}
    </div>
  );
}
