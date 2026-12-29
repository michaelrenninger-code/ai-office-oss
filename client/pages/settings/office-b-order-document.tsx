import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, FileText } from 'lucide-react';
import { OfficeDialog } from '#components/office/office-dialog';
import { Button } from '#components/ui/button';
import type {
  OfficeOrderDocumentOutcome,
  OfficeOrderDocumentRequest,
  OfficeOrderPreview,
} from '../../../server/providers/crm/office-b-order-contract.js';
import { useOfficeDialogText } from './office-b-editor.js';
import { OfficeQuestionFrame } from './office-b-question.js';

export function OfficeOrderDocument({
  preview,
  disabled,
  load,
}: {
  preview: OfficeOrderPreview;
  disabled: boolean;
  load: (
    input: OfficeOrderDocumentRequest,
  ) => Promise<OfficeOrderDocumentOutcome>;
}) {
  const officeText = useOfficeDialogText();
  const [open, setOpen] = useState(false);
  const [document, setDocument] = useState<OfficeOrderDocumentOutcome>();
  const request = useRef<symbol | undefined>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);

  useLayoutEffect(
    () => () => {
      request.current = undefined;
    },
    [],
  );

  async function show() {
    if (request.current || disabled || open) return;
    const pending = Symbol();
    request.current = pending;
    setOpen(true);
    setDocument(undefined);
    try {
      const result = await load({
        token: preview.token,
        fileId: preview.fileId,
        fileVersion: preview.fileVersion,
      });
      if (request.current === pending) setDocument(result);
    } catch (error) {
      if (request.current !== pending) return;
      const status = (error as { status?: number } | null)?.status;
      setDocument(
        status === 401 || status === 403 || status === 404
          ? { status: 'blocked' }
          : { status: 'unavailable' },
      );
    } finally {
      if (request.current === pending) request.current = undefined;
    }
  }

  function close() {
    request.current = undefined;
    setDocument(undefined);
    setOpen(false);
    queueMicrotask(() => trigger.current?.focus());
  }

  const title = officeText('Dokumentvorschau', 'Document preview');
  return (
    <>
      <Button
        ref={trigger}
        type='button'
        variant='outline'
        className='mt-3 h-auto min-h-11 max-w-full whitespace-normal wrap-anywhere'
        disabled={disabled}
        aria-haspopup='dialog'
        onClick={() => void show()}
      >
        <FileText aria-hidden='true' />
        {officeText('Dokumentvorschau öffnen', 'Open document preview')}
      </Button>
      {open && (
        <OfficeDialog aria-label={title} close={close} className='profile-desk'>
          <OfficeQuestionFrame
            headingLabel={title}
            prompt={preview.originalName}
            description={officeText(
              'Textansicht des gebundenen Originals',
              'Text view of the bound original',
            )}
            busy={!document}
          >
            {!document ? (
              <p role='status'>
                {officeText(
                  'Originalinhalt wird geprüft …',
                  'Checking original content …',
                )}
              </p>
            ) : document.status === 'ready' ? (
              <div className='grid min-w-0 gap-4'>
                {Array.from(document.pages.entries()).map(
                  ([index, content]) => (
                    <section
                      key={document.format + '-' + (index + 1)}
                      className='guide-result min-w-0'
                    >
                      <h4 className='mb-2 border-b border-border pb-2'>
                        {document.format === 'pdf'
                          ? officeText('Seite', 'Page')
                          : officeText('Abschnitt', 'Section')}{' '}
                        {index + 1}
                      </h4>
                      <pre className='whitespace-pre-wrap [overflow-wrap:anywhere] text-sm'>
                        {content}
                      </pre>
                    </section>
                  ),
                )}
                {document.truncated && (
                  <p>
                    {officeText(
                      'Die Vorschau zeigt einen Textauszug.',
                      'The preview shows a text excerpt.',
                    )}
                  </p>
                )}
              </div>
            ) : (
              <p role='alert'>
                {document.status === 'blocked'
                  ? officeText(
                      'Der Zugriff auf diese Originalfassung ist nicht bestätigt.',
                      'Access to this original version could not be verified.',
                    )
                  : officeText(
                      'Für dieses Original ist keine sichere Textvorschau verfügbar.',
                      'A safe text preview is unavailable for this original.',
                    )}
              </p>
            )}
            <div
              className='office-decision-actions'
              data-office-region='actions'
            >
              <Button type='button' variant='outline' onClick={close}>
                <ArrowLeft aria-hidden='true' />{' '}
                {officeText('Zurück zur Ablage', 'Back to filing')}
              </Button>
            </div>
          </OfficeQuestionFrame>
        </OfficeDialog>
      )}
    </>
  );
}
