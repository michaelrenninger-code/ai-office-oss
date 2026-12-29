import { Button } from '#components/ui/button';
import { belegText } from '../../locales/office-beleg.js';
import { evidenceText } from '../../locales/office-evidence.js';

export type PositionEvidence = {
  fileId: string;
  version: string;
  messageId: string;
  digest: string;
  orderId: string;
  pagination: 'pages' | 'sections';
  lines: {
    lineId: string;
    revision: number;
    fields: Record<
      string,
      { raw: string; page: number; line: number; column: number }
    >;
  }[];
};

export function BelegOrigin({
  evidence,
  language,
  open,
}: {
  evidence: PositionEvidence;
  language: string;
  open: (id: string, button: HTMLButtonElement) => void;
}) {
  const t = belegText(language);
  const position = evidenceText(language);
  return (
    <section aria-label={t.source} className='space-y-3 rounded-md border p-3'>
      <h3 className='font-medium'>{t.source}</h3>
      <p className='break-words text-muted-foreground'>
        {t.order} {evidence.orderId} · {evidence.fileId} · {position.version}{' '}
        {evidence.version}
      </p>
      <p className='break-all text-muted-foreground'>
        {t.checksum} {evidence.digest}
      </p>
      {evidence.lines.map((line) => (
        <div key={line.lineId}>
          <h4 className='font-medium'>
            {t.position} {line.lineId} · {position.version} {line.revision}
          </h4>
          <dl className='divide-y'>
            {Object.entries(line.fields).map(([field, spot]) => (
              <div
                key={field}
                className='grid gap-y-1 py-1 sm:grid-cols-3 sm:gap-x-3'
              >
                <dt>
                  {t.fieldNames[field as keyof typeof t.fieldNames] ?? field}
                </dt>
                <dd className='break-all tabular-nums'>{spot.raw}</dd>
                <dd className='text-muted-foreground'>
                  {evidence.pagination === 'sections'
                    ? t.section
                    : position.page}{' '}
                  {spot.page} · {position.line} {spot.line} · {position.column}{' '}
                  {spot.column}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
      <Button
        type='button'
        variant='outline'
        onClick={(event) => open(evidence.messageId, event.currentTarget)}
      >
        {t.sourceMessage}
      </Button>
    </section>
  );
}
