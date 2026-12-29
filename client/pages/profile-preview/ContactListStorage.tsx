import { useId, useRef, useState } from 'react';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#components/ui/dialog';
import type {
  PersonalContactInput,
  PersonalContactPreview,
} from '../../c-contract.js';
import { privateContactStorageText } from '../../locales/private-contact-storage.js';

type Storage = NonNullable<PersonalContactPreview['storage']>;
type Rows = PersonalContactInput['rows'];

export function ContactListStorage({
  value,
  locale,
  retry,
  keep,
  smaller,
}: {
  value: Storage;
  locale: string;
  retry: () => void;
  keep: () => void;
  smaller?: (opener: HTMLButtonElement) => void;
}) {
  const id = useId();
  const copy = privateContactStorageText(locale);
  const t = copy.label;
  const bytes = new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'byte',
    unitDisplay: 'short',
  });
  const size = (num: number | null) =>
    num !== null && Number.isFinite(num) && num >= 0
      ? bytes.format(num)
      : t('notKnown');
  const measured = value.measuredAt ? new Date(value.measuredAt) : undefined;
  const date =
    measured && Number.isFinite(measured.getTime())
      ? new Intl.DateTimeFormat(locale, {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(measured)
      : undefined;
  const ready = value.status === 'ready';

  return (
    <section
      aria-labelledby={id}
      className='grid min-w-0 gap-3 rounded-lg border p-3 text-sm wrap-anywhere'
    >
      <h3 id={id} className='font-semibold'>
        {t('title')}
      </h3>
      <p role='status'>{t(value.status)}</p>
      <dl className='office-private-contact-capacity grid min-w-0 gap-2'>
        <div>
          <dt className='font-medium'>{t('required')}</dt>
          <dd>{size(value.required)}</dd>
        </div>
        <div>
          <dt className='font-medium'>{t('available')}</dt>
          <dd>
            {value.status === 'unknown' ? t('notKnown') : size(value.available)}
          </dd>
        </div>
        <div>
          <dt className='font-medium'>{t('measuredAt')}</dt>
          <dd>
            {date ? (
              <time dateTime={value.measuredAt ?? undefined}>{date}</time>
            ) : (
              t('notKnown')
            )}
          </dd>
        </div>
      </dl>
      {!!value.blocked.length && (
        <div>
          <h4 className='font-medium'>{t('reasons')}</h4>
          <ul className='list-disc ps-4'>
            {[...new Set(value.blocked)].map((reason) => (
              <li key={reason}>{t(reason)}</li>
            ))}
          </ul>
        </div>
      )}
      {!ready && (
        <div className='flex min-w-0 flex-wrap gap-2'>
          {smaller && (
            <Button
              type='button'
              variant='outline'
              onClick={(event) => smaller(event.currentTarget)}
            >
              {t('smaller')}
            </Button>
          )}
          <Button type='button' variant='outline' onClick={retry}>
            {t('retry')}
          </Button>
          <Button type='button' variant='outline' onClick={keep}>
            {t('keep')}
          </Button>
        </div>
      )}
    </section>
  );
}

export function SmallerContactBatch({
  rows,
  total,
  maximum = rows.length - 1,
  locale,
  dismiss,
  check,
}: {
  rows: Rows;
  total: number;
  maximum?: number;
  locale: string;
  dismiss: () => void;
  check: (rows: Rows) => void;
}) {
  const [picked, setPicked] = useState(new Set<string>());
  const cancel = useRef<HTMLButtonElement>(null);
  const copy = privateContactStorageText(locale);
  const t = copy.label;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogContent
        data-office-cluster='dialog'
        className='office-contact-dialog'
        initialFocus={cancel}
      >
        <DialogHeader className='office-contact-dialog-heading'>
          <DialogTitle>{t('smaller')}</DialogTitle>
          <DialogDescription>{t('smallerHint')}</DialogDescription>
        </DialogHeader>
        <div className='office-contact-dialog-reading'>
          <p role='status'>{copy.count(picked.size, total)}</p>
          <ul className='grid min-w-0 gap-2'>
            {rows.map((row) => (
              <li key={row.key} className='min-w-0'>
                <label className='office-contact-dialog-option flex min-w-0 items-start gap-2 rounded-md border p-2'>
                  <Checkbox
                    checked={picked.has(row.key)}
                    onCheckedChange={(checked) =>
                      setPicked((previous) => {
                        const next = new Set(previous);
                        if (checked) next.add(row.key);
                        else next.delete(row.key);
                        return next;
                      })
                    }
                  />
                  <span className='min-w-0 wrap-anywhere'>
                    {row.key} · {row.name} · {row.email}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
        <DialogFooter className='office-contact-dialog-actions'>
          <Button
            type='button'
            variant='outline'
            onClick={dismiss}
            ref={cancel}
          >
            {t('cancel')}
          </Button>
          <Button
            type='button'
            disabled={!picked.size || picked.size > maximum}
            onClick={() => check(rows.filter(({ key }) => picked.has(key)))}
          >
            {t('checkSubset')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
