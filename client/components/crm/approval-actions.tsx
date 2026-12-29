import { useState, type ReactElement } from 'react';
import { Send, ShieldCheck, ShieldX, Trash2, Undo2 } from 'lucide-react';
import { Button } from '../ui/button.js';
import { Textarea } from '../ui/textarea.js';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog.js';
import {
  toText,
  useCrmApi,
  fieldLabelKey,
  useCrmText,
  useMetadata,
  useRefresh,
  type Data,
} from './api.js';
import { ErrorNotice } from './common.js';
import { ConfirmDialog } from '../../pages/crm-detail.js';

import { approvalDecisions, type ApprovalDecision as Decision } from './board-transitions.js';

// The steps an approval can take, offered to whoever may take them and
// confirmed in a dialog: the applicant submits, withdraws or deletes their
// own request while it is theirs to change; the approver decides a pending
// one, with a comment. Used on the approval page and on an opportunity's
// approvals tab, so both behave the same.
export function ApprovalActions({
  approval,
  names,
  withDelete = false,
  onDeleted,
  initialDecision,
  dialogOnly = false,
  onClose,
}: {
  approval: Data;
  names: Record<string, string>;
  // The approval page deletes through its own flow (it must leave the page).
  withDelete?: boolean;
  onDeleted?: () => void;
  initialDecision?: Decision;
  dialogOnly?: boolean;
  onClose?: () => void;
}): ReactElement | null {
  const { text } = useCrmText();
  const { data: meta } = useMetadata();
  const api = useCrmApi();
  const refresh = useRefresh();
  const [decision, setDecision] = useState<Decision | ''>(initialDecision ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  if (!meta) return null;
  const allowed = approvalDecisions(approval, meta);
  const canSubmit = allowed.includes('submit');
  const canWithdraw = allowed.includes('withdraw');
  const canDecide = allowed.includes('approve');
  // An administrator may delete an approval in any state.
  const canDelete =
    withDelete &&
    (canSubmit || meta.settingsAccess) &&
    Boolean(meta.permissions.approvals.delete);
  if (!canSubmit && !canWithdraw && !canDecide && !canDelete) return null;
  const closeDecision = (): void => {
    setDecision('');
    onClose?.();
  };
  const run = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      setDecision('');
      setConfirmDelete(false);
      setComment('');
      await refresh();
      onClose?.();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {!dialogOnly && <div className='flex flex-wrap gap-2'>
        {canDelete && (
          <Button
            size='sm'
            variant='outline'
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 />
            {text('deleteRecord', { entity: text('entity.approvals') })}
          </Button>
        )}
        {canSubmit && (
          <Button
            size='sm'
            variant='contrast'
            onClick={() => setDecision('submit')}
          >
            <Send />
            {text('submit')}
          </Button>
        )}
        {canWithdraw && (
          <Button
            size='sm'
            variant='contrast'
            onClick={() => setDecision('withdraw')}
          >
            <Undo2 />
            {text('withdraw')}
          </Button>
        )}
        {canDecide && (
          <>
            <Button
              size='sm'
              variant='contrast'
              onClick={() => setDecision('approve')}
            >
              <ShieldCheck />
              {text('approve')}
            </Button>
            <Button
              size='sm'
              variant='destructive'
              onClick={() => setDecision('reject')}
            >
              <ShieldX />
              {text('reject')}
            </Button>
          </>
        )}
      </div>}
      {decision && allowed.includes(decision) && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v && !busy) closeDecision();
          }}
        >
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>
                {text(`decisionTitle.${decision}`, {
                  name: toText(approval.name),
                })}
              </DialogTitle>
              <DialogDescription>
                {text(`decisionHint.${decision}`, {
                  // The approver by name, from the CRM's users: `names`
                  // holds the titles of records the page links to, not
                  // people. The bare word only for someone not listed.
                  approver:
                    meta.users.find((u) => u.id === approval.approverId)
                      ?.name ??
                    names[toText(approval.approverId)] ??
                    text(fieldLabelKey('approvals', 'approverId', text, 'fields.approverId')),
                })}
              </DialogDescription>
            </DialogHeader>
            <ErrorNotice error={error} />
            {(decision === 'approve' || decision === 'reject') && (
              <Textarea
                aria-label={text('comment')}
                placeholder={text('comment')}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            )}
            <DialogFooter>
              <Button
                variant='outline'
                disabled={busy}
                onClick={closeDecision}
              >
                {text('cancel')}
              </Button>
              <Button
                disabled={busy || !allowed.includes(decision)}
                variant={decision === 'reject' ? 'destructive' : 'default'}
                onClick={() =>
                  void run(async () => {
                    await api(
                      `approvals/${toText(approval.id)}/${decision}`,
                      'POST',
                      { comment },
                    );
                  })
                }
              >
                {busy ? text('saving') : text('confirm')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {confirmDelete && (
        <ConfirmDialog
          title={text('deleteRecordTitle', {
            entity: text('entity.approvals'),
            name: toText(approval.name),
          })}
          description={text(
            canSubmit ? 'deleteApprovalHint' : 'deleteDecidedApprovalHint',
          )}
          busy={busy}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() =>
            void run(async () => {
              await api(`approvals/${toText(approval.id)}`, 'DELETE');
              onDeleted?.();
            })
          }
        />
      )}
    </>
  );
}
