import { useId, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CircleAlert,
  FileText,
  FolderOpen,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { RadioGroup, RadioGroupItem } from '#components/ui/radio-group';
import type {
  OfficeOrderAnswer,
  OfficeOrderDocumentOutcome,
  OfficeOrderDocumentRequest,
  OfficeOrderOutcome,
} from '../../../server/providers/crm/office-b-order-contract.js';
import { OfficeOrderDocument } from './office-b-order-document.js';
import { useOfficeDialogText } from './office-b-editor.js';
import {
  OfficeDirectOption,
  OfficeQuestionFrame,
} from './office-b-question.js';

type Question = Extract<OfficeOrderOutcome, { status: 'question' }>;
type Preview = Extract<OfficeOrderOutcome, { status: 'preview' }>;
type Receipt = Extract<OfficeOrderOutcome, { status: 'archived' }>['receipt'];

export function OfficeOrderQuestion({
  question,
  error,
  busy,
  answer,
}: {
  question: Question;
  error: boolean;
  busy: boolean;
  answer: (input: OfficeOrderAnswer) => void;
}) {
  const officeText = useOfficeDialogText();
  const field = useId();
  const issue = useId();
  const [view, setView] = useState<'options' | 'customer' | 'number'>(
    'options',
  );
  const [selected, setSelected] = useState('');
  const [number, setNumber] = useState('');
  const [edited, setEdited] = useState(false);
  const choices = question.choices.filter(
    (choice, _, all) => all.filter(({ id }) => id === choice.id).length === 1,
  );
  const valid =
    view === 'customer'
      ? choices.some(({ id }) => id === selected)
      : !!number.trim();
  const showError = error && !edited && view !== 'options';
  const actions = question.actions;
  const labels = {
    options: officeText('Kundennummer fehlt', 'Customer number missing'),
    customer: officeText('Kunden wählen', 'Choose customer'),
    number: officeText('Nummer ergänzen', 'Enter customer number'),
  };
  return (
    <OfficeQuestionFrame
      key={view}
      headingLabel={officeText('Bestellung ablegen', 'File order')}
      prompt={labels[view]}
      description={
        view === 'options'
          ? officeText(
              'Welcher Kunde gehört zu dieser Bestellung?',
              'Which customer does this order belong to?',
            )
          : officeText(
              'Bestätige die Zuordnung, um den Zielordner und den Dateinamen zu prüfen.',
              'Confirm the assignment to review the destination folder and file name.',
            )
      }
      busy={busy}
    >
      {view === 'options' ? (
        <div className='office-decision-options'>
          {actions.includes('chooseCustomer') && (
            <OfficeDirectOption
              label={labels.customer}
              detail={
                <span>
                  {choices.length
                    ? officeText(
                        'Einen freigegebenen Kunden aus der Liste auswählen.',
                        'Select an authorized customer from the list.',
                      )
                    : officeText(
                        'Derzeit steht kein freigegebener Kunde zur Auswahl.',
                        'No authorized customers are currently available.',
                      )}
                </span>
              }
              disabled={busy || !choices.length}
              choose={() => setView('customer')}
            />
          )}
          {actions.includes('enterNumber') && (
            <OfficeDirectOption
              label={labels.number}
              detail={
                <span>
                  {officeText(
                    'Eine bekannte Kundennummer eingeben und prüfen.',
                    'Enter and check a known customer number.',
                  )}
                </span>
              }
              disabled={busy}
              choose={() => setView('number')}
            />
          )}
          {actions.includes('later') && (
            <OfficeDirectOption
              label={officeText('Später klären', 'Resolve later')}
              detail={
                <span>
                  {officeText(
                    'Die Kundenzuordnung zur Klärung offen lassen.',
                    'Leave the customer assignment open for review.',
                  )}
                </span>
              }
              disabled={busy}
              choose={() =>
                answer({ action: 'later', questionId: question.questionId })
              }
            />
          )}
        </div>
      ) : (
        <form
          className='office-decision-form'
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid || busy) return;
            setEdited(false);
            answer(
              view === 'customer'
                ? {
                    action: 'chooseCustomer',
                    questionId: question.questionId,
                    choiceId: selected,
                  }
                : {
                    action: 'enterNumber',
                    questionId: question.questionId,
                    customerNumber: number.trim(),
                  },
            );
          }}
        >
          {view === 'customer' ? (
            <RadioGroup
              aria-label={labels.customer}
              value={selected}
              onValueChange={(id) => {
                if (typeof id !== 'string') return;
                setSelected(id);
                setEdited(true);
              }}
            >
              {choices.map(({ id, label }) => (
                <label
                  key={id}
                  className='office-decision-choice office-decision-pick'
                  data-selected={id === selected}
                  data-disabled={busy}
                >
                  <FolderOpen
                    aria-hidden='true'
                    className='office-decision-option-icon'
                  />
                  <span className='office-decision-option-copy'>
                    <strong>{label}</strong>
                  </span>
                  <RadioGroupItem value={id} disabled={busy} />
                </label>
              ))}
            </RadioGroup>
          ) : (
            <div className='office-decision-writing'>
              <label htmlFor={field}>
                {officeText('Kundennummer', 'Customer number')}
              </label>
              <Input
                id={field}
                value={number}
                aria-invalid={showError}
                aria-describedby={showError ? issue : undefined}
                autoComplete='off'
                maxLength={128}
                disabled={busy}
                onChange={(event) => {
                  setEdited(true);
                  setNumber(event.target.value);
                }}
              />
            </div>
          )}
          {showError && (
            <div
              id={issue}
              role='alert'
              className='office-decision-status'
              data-tone='attention'
            >
              <CircleAlert aria-hidden='true' />
              {officeText(
                'Für diese Angabe wurde kein freigegebener Kunde gefunden.',
                'No authorized customer matched this entry.',
              )}
            </div>
          )}
          <div className='office-decision-actions' data-office-region='actions'>
            <Button
              type='button'
              variant='outline'
              disabled={busy}
              onClick={() => setView('options')}
            >
              <ArrowLeft aria-hidden='true' /> {officeText('Zurück', 'Back')}
            </Button>
            <Button type='submit' disabled={!valid || busy}>
              {view === 'customer'
                ? officeText('Kunde bestätigen', 'Confirm customer')
                : officeText('Kundennummer prüfen', 'Check customer number')}
              <ArrowRight aria-hidden='true' />
            </Button>
          </div>
        </form>
      )}
    </OfficeQuestionFrame>
  );
}

export function OfficeOrderPreview({
  preview,
  busy,
  document,
  confirm,
  chooseAnother,
  cancel,
}: {
  preview: Preview;
  busy: boolean;
  document?: (
    input: OfficeOrderDocumentRequest,
  ) => Promise<OfficeOrderDocumentOutcome>;
  confirm: () => void;
  chooseAnother: () => void;
  cancel: () => void;
}) {
  const officeText = useOfficeDialogText();
  const duplicate = preview.conflict === 'duplicate';
  return (
    <OfficeQuestionFrame
      headingLabel={officeText('Bestellung ablegen', 'File order')}
      prompt={officeText(
        'Ziel und Datei prüfen',
        'Review destination and file',
      )}
      description={officeText(
        'Diese Vorschau gehört zu deiner bestätigten Kundenzuordnung.',
        'This preview is bound to the customer assignment you confirmed.',
      )}
      busy={busy}
    >
      <div
        className='office-decision-status min-w-0 wrap-anywhere'
        role='status'
        data-tone={preview.conflict === 'none' ? 'accepted' : 'attention'}
      >
        {preview.conflict === 'none' ? (
          <ShieldCheck aria-hidden='true' />
        ) : (
          <CircleAlert aria-hidden='true' />
        )}
        <div>
          <strong>{officeText('Namenskonflikt', 'Name conflict')}</strong>
          <p>
            {
              {
                none: officeText(
                  'Der Name ist im Ziel verfügbar.',
                  'The name is available at the destination.',
                ),
                renamed: officeText(
                  'Der Name ist belegt. Die Vorschau zeigt die nächste freie Nummer. Der Name wird bei der Bestätigung erneut geprüft.',
                  'The name is in use. The preview shows the next available number. The name is checked again on confirmation.',
                ),
                duplicate: officeText(
                  'Identischer Inhalt gefunden. Die bestehende Ablage kann anhand ihrer Quittung bestätigt werden.',
                  'Identical content found. The existing filing can be confirmed using its receipt.',
                ),
              }[preview.conflict]
            }
          </p>
        </div>
      </div>
      <div className='office-decision-results min-w-0 items-start'>
        <article className='guide-result'>
          <h4>
            <FolderOpen aria-hidden='true' />{' '}
            {officeText('Zielordner', 'Destination folder')}
          </h4>
          <OrderDetails
            fields={[[officeText('Ordner-ID', 'Folder ID'), preview.folderId]]}
          />
        </article>
        <article className='guide-result'>
          <h4>
            <FileText aria-hidden='true' />{' '}
            {officeText('Dateivorschau', 'File preview')}
          </h4>
          <OrderDetails
            fields={[
              [officeText('Quelldatei', 'Source file'), preview.originalName],
              [officeText('Datei-ID', 'File ID'), preview.fileId],
              [officeText('Dateifassung', 'File version'), preview.fileVersion],
              [
                officeText('Name im Ziel', 'Destination name'),
                preview.fileName,
              ],
            ]}
          />
          {document && (
            <OfficeOrderDocument
              preview={preview}
              load={document}
              disabled={busy}
            />
          )}
        </article>
      </div>
      <div className='office-decision-actions' data-office-region='actions'>
        <Button type='button' disabled={busy} onClick={confirm}>
          {duplicate
            ? officeText(
                'Vorhandene Ablage bestätigen',
                'Confirm existing filing',
              )
            : preview.conflict === 'renamed'
              ? officeText(
                  'Nummer bestätigen und ablegen',
                  'Confirm number and file',
                )
              : officeText('Ablage bestätigen', 'Confirm filing')}
          <ArrowRight aria-hidden='true' />
        </Button>
        <Button
          type='button'
          variant='outline'
          disabled={busy}
          onClick={chooseAnother}
        >
          <ArrowLeft aria-hidden='true' />{' '}
          {officeText('Ziel neu wählen', 'Choose another destination')}
        </Button>
        <Button type='button' variant='ghost' disabled={busy} onClick={cancel}>
          {officeText('Abbrechen und abgleichen', 'Cancel and reconcile')}
        </Button>
      </div>
    </OfficeQuestionFrame>
  );
}

export function OfficeOrderReceipt({
  receipt,
  context,
}: {
  receipt: Receipt;
  context?: { afterCancel: boolean; changed: boolean };
}) {
  const officeText = useOfficeDialogText();
  return (
    <OfficeQuestionFrame
      headingLabel={officeText('Bestellung ablegen', 'File order')}
      prompt={officeText('Ablage quittiert', 'Filing confirmed by receipt')}
      description={
        context?.afterCancel
          ? officeText(
              'Beim Abgleich nach dem Abbruch wurde eine vorhandene Ablage bestätigt.',
              'Reconciliation after cancellation confirmed an existing filing.',
            )
          : officeText(
              'Die Quittung belegt das tatsächliche Ziel und die abgelegte Fassung.',
              'The receipt verifies the actual destination and filed version.',
            )
      }
      busy={false}
    >
      {context?.changed && (
        <div
          role='alert'
          className='office-decision-status'
          data-tone='attention'
        >
          <CircleAlert aria-hidden='true' />
          {officeText(
            'Das protokollierte Ziel oder die Datei weicht von der Vorschau ab.',
            'The recorded destination or file differs from the preview.',
          )}
        </div>
      )}
      <article className='guide-result'>
        <h4 className='flex items-center gap-2 font-semibold'>
          <ShieldCheck aria-hidden='true' />{' '}
          {officeText('Ablagequittung', 'Filing receipt')}
        </h4>
        <OrderDetails
          fields={[
            [
              officeText('Tatsächliche Ordner-ID', 'Actual folder ID'),
              receipt.folderId,
            ],
            [officeText('Dateiname', 'File name'), receipt.name],
            [officeText('Datei-ID', 'File ID'), receipt.fileId],
            [officeText('Dateifassung', 'File version'), receipt.fileVersion],
            [officeText('Quittungs-ID', 'Receipt ID'), receipt.resultId],
          ]}
        />
      </article>
    </OfficeQuestionFrame>
  );
}

function OrderDetails({ fields }: { fields: [string, string][] }) {
  return (
    <dl className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3 text-sm wrap-anywhere'>
      {fields.map(([label, value]) => (
        <div key={label} className='min-w-0 border-t border-border pt-2'>
          <dt className='text-muted-foreground'>{label}</dt>
          <dd className='font-medium'>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
