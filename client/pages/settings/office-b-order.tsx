import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, CircleAlert, Clock3, ShieldCheck } from 'lucide-react';
import { Button } from '#components/ui/button';
import type {
  OfficeOrderAnswer,
  OfficeOrderCancellation,
  OfficeOrderConfirmation,
  OfficeOrderDocumentOutcome,
  OfficeOrderDocumentRequest,
  OfficeOrderOutcome,
} from '../../../server/providers/crm/office-b-order-contract.js';
import { useOfficeDialogText } from './office-b-editor.js';
import { OfficeQuestionFrame } from './office-b-question.js';
import { useTrialAccess } from './office-trial-access.js';
import {
  OfficeOrderPreview,
  OfficeOrderQuestion,
  OfficeOrderReceipt,
} from './office-b-order-views.js';

export type OrderReviewPort = {
  profileId: string;
  runId: string;
  inspect: (options?: {
    chooseTarget?: boolean;
  }) => Promise<OfficeOrderOutcome>;
  answer: (input: OfficeOrderAnswer) => Promise<OfficeOrderOutcome>;
  confirm: (input: OfficeOrderConfirmation) => Promise<OfficeOrderOutcome>;
  document?: (
    input: OfficeOrderDocumentRequest,
  ) => Promise<OfficeOrderDocumentOutcome>;
  cancel: (input: OfficeOrderCancellation) => Promise<OfficeOrderOutcome>;
};

type Preview = Extract<OfficeOrderOutcome, { status: 'preview' }>;
type Action =
  | { kind: 'read' | 'target' }
  | { kind: 'answer'; input: OfficeOrderAnswer }
  | { kind: 'confirm'; input: OfficeOrderConfirmation }
  | { kind: 'cancel'; input: OfficeOrderCancellation };
type ActionKind = Action['kind'];
type Recovery = { kind: ActionKind; cancelInput?: OfficeOrderCancellation };

export function OfficeOrderReview({ port }: { port: OrderReviewPort }) {
  return (
    <OrderReview
      key={JSON.stringify([port.profileId, port.runId])}
      port={port}
    />
  );
}

function OrderReview({ port }: { port: OrderReviewPort }) {
  const officeText = useOfficeDialogText();
  const [outcome, setOutcome] = useState<OfficeOrderOutcome>();
  const [busy, setBusy] = useState<ActionKind>();
  const [customerIssue, setCustomerIssue] = useState(false);
  const [receiptContext, setReceiptContext] = useState<{
    afterCancel: boolean;
    changed: boolean;
  }>();
  const pending = useRef<symbol | undefined>(undefined);
  const preview = useRef<Preview | undefined>(undefined);
  const [recovery, setRecovery] = useState<Recovery>();
  const clear = useCallback(() => {
    pending.current = undefined;
    preview.current = undefined;
    setRecovery(undefined);
    setOutcome({ status: 'blocked', reason: 'access' });
    setBusy(undefined);
    setCustomerIssue(false);
    setReceiptContext(undefined);
  }, []);
  const generation = useTrialAccess(port.profileId, clear);

  const run = useCallback(
    async (action: Action, previous?: Recovery) => {
      if (pending.current) return;
      const token = Symbol();
      pending.current = token;
      const scope = generation.current;
      const current = () =>
        pending.current === token && generation.current === scope;
      const kind =
        action.kind === 'read' ? (previous?.kind ?? 'read') : action.kind;
      const cancelInput =
        action.kind === 'cancel'
          ? action.input
          : action.kind === 'answer'
            ? { questionId: action.input.questionId }
            : preview.current
              ? { token: preview.current.token }
              : previous?.cancelInput;
      const unknown = () => {
        setRecovery({ kind, cancelInput });
        setOutcome({ status: 'uncertain', reason: 'readback' });
      };

      setBusy(action.kind);
      setCustomerIssue(false);
      try {
        let next: OfficeOrderOutcome;
        switch (action.kind) {
          case 'read':
            next = await port.inspect();
            break;
          case 'target':
            next = await port.inspect({ chooseTarget: true });
            break;
          case 'answer':
            next = await port.answer(action.input);
            break;
          case 'confirm':
            next = await port.confirm(action.input);
            break;
          case 'cancel':
            try {
              await port.cancel(action.input);
            } catch (error) {
              if (isAccessDenied(error)) throw error;
            }
            if (!current()) return;
            // Cancellation may race a completed write. Read the actual destination
            // and receipt through the same bound port before claiming an outcome.
            next = await port.inspect();
            break;
        }
        if (!current()) return;
        if (
          next.status === 'uncertain' ||
          ((kind === 'confirm' || kind === 'cancel') &&
            (next.status === 'preview' || next.status === 'question'))
        ) {
          unknown();
          return;
        }

        setRecovery(undefined);
        if (
          next.status === 'blocked' &&
          next.reason === 'customer' &&
          action.kind === 'answer'
        ) {
          setCustomerIssue(true);
          return;
        }
        if (next.status === 'archived') {
          const expected = preview.current;
          const actual = next.receipt;
          setReceiptContext({
            afterCancel: kind === 'cancel',
            changed:
              !!expected &&
              (expected.folderId !== actual.folderId ||
                expected.fileId !== actual.fileId ||
                expected.fileVersion !== actual.fileVersion ||
                expected.fileName !== actual.name),
          });
        }
        preview.current = next.status === 'preview' ? next : undefined;
        setOutcome(next);
      } catch (error) {
        if (!current()) return;
        if (isAccessDenied(error)) clear();
        else unknown();
      } finally {
        if (current()) {
          pending.current = undefined;
          setBusy(undefined);
        }
      }
    },
    [clear, generation, port],
  );

  useLayoutEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void run({ kind: 'read' });
    });
    return () => {
      active = false;
      pending.current = undefined;
    };
  }, [run]);

  const archiveLabel = officeText('Bestellung ablegen', 'File order');
  function chooseAnother() {
    void run({ kind: 'target' });
  }

  return (
    <div className='profile-desk guide-main guide-answer-card mx-auto max-w-3xl'>
      {outcome?.status === 'question' ? (
        <OfficeOrderQuestion
          key={outcome.questionId}
          question={outcome}
          error={customerIssue}
          busy={!!busy}
          answer={(input) => void run({ kind: 'answer', input })}
        />
      ) : outcome?.status === 'preview' ? (
        <OfficeOrderPreview
          key={outcome.token}
          preview={outcome}
          busy={!!busy}
          document={port.document}
          confirm={() =>
            void run({
              kind: 'confirm',
              input: { token: outcome.token, confirm: true },
            })
          }
          chooseAnother={chooseAnother}
          cancel={() =>
            void run({ kind: 'cancel', input: { token: outcome.token } })
          }
        />
      ) : outcome?.status === 'archived' ? (
        <OfficeOrderReceipt
          receipt={outcome.receipt}
          context={receiptContext}
        />
      ) : outcome ? (
        <OfficeQuestionFrame
          key={outcome.status}
          headingLabel={archiveLabel}
          prompt={
            {
              blocked: officeText(
                'Ablage derzeit nicht möglich',
                'Filing currently unavailable',
              ),
              deferred: officeText('Zur späteren Klärung', 'Deferred for review'),
              cancelled: officeText('Abbruch bestätigt', 'Cancellation confirmed'),
              conflict: officeText('Ablage erneut prüfen', 'Review filing again'),
              uncertain: officeText(
                'Ablagestand noch unklar',
                'Filing status is uncertain',
              ),
            }[outcome.status]
          }
          description={
            {
              blocked: officeText(
                'Für diese Ablage konnte keine aktuelle Freigabe bestätigt werden.',
                'A current authorization could not be verified for this filing.',
              ),
              deferred: officeText(
                'Die Kundenzuordnung bleibt zur Klärung offen.',
                'The customer assignment remains open for review.',
              ),
              cancelled: officeText(
                'Der Stand wurde abgeglichen. Dieser Vorgang hat keine Ablagequittung.',
                'The status was reconciled. This operation has no filing receipt.',
              ),
              conflict:
                outcome.status === 'conflict' &&
                outcome.reason === 'nameChanged'
                  ? officeText(
                      'Der Dateiname ist inzwischen belegt. Prüfe einen neuen Namen oder wähle ein anderes Ziel.',
                      'The file name is now in use. Review a new name or choose another destination.',
                    )
                  : officeText(
                      'Die Bindung an Datei oder Ziel hat sich geändert. Prüfe den aktuellen Stand.',
                      'The file or destination binding changed. Review the current state.',
                    ),
              uncertain: officeText(
                'Prüfe das tatsächliche Ziel und die Quittung, bevor du fortfährst.',
                'Check the actual destination and receipt before proceeding.',
              ),
            }[outcome.status]
          }
          busy={!!busy}
        >
          {['blocked', 'conflict', 'uncertain'].includes(outcome.status) && (
            <div className='office-decision-actions'>
              <Button
                type='button'
                variant='outline'
                disabled={!!busy}
                onClick={() => void run({ kind: 'read' }, recovery)}
              >
                <ShieldCheck aria-hidden='true' />
                {outcome.status === 'uncertain'
                  ? officeText('Ablagestand prüfen', 'Check filing status')
                  : officeText('Stand neu prüfen', 'Recheck status')}
              </Button>
              {outcome.status === 'conflict' && (
                <Button
                  type='button'
                  variant='outline'
                  disabled={!!busy}
                  onClick={chooseAnother}
                >
                  <ArrowLeft aria-hidden='true' />{' '}
                  {officeText('Ziel neu wählen', 'Choose another destination')}
                </Button>
              )}
              {outcome.status === 'uncertain' &&
                recovery?.kind === 'confirm' &&
                recovery.cancelInput && (
                  <Button
                    type='button'
                    variant='outline'
                    disabled={!!busy}
                    onClick={() => {
                      const input = recovery?.cancelInput;
                      if (input) void run({ kind: 'cancel', input });
                    }}
                  >
                    <CircleAlert aria-hidden='true' />
                    {officeText('Abbrechen und abgleichen', 'Cancel and reconcile')}
                  </Button>
                )}
            </div>
          )}
        </OfficeQuestionFrame>
      ) : null}
      {(busy || !outcome) && (
        <div className='office-decision-status' data-tone='pending'>
          <Clock3 aria-hidden='true' />
          <p role='status'>
            {busy === 'cancel'
              ? officeText(
                  'Tatsächliches Ziel und Quittung werden abgeglichen …',
                  'Reconciling the actual destination and receipt …',
                )
              : officeText('Ablagestand wird geprüft …', 'Checking filing status …')}
          </p>
        </div>
      )}
    </div>
  );
}

function isAccessDenied(error: unknown) {
  const status = (error as { status?: number } | null)?.status;
  return status === 401 || status === 403 || status === 404;
}
