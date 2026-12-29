import type { Data, Metadata } from './api.js';

// Only presentation gestures for transitions already available in the
// native approval dialog. The server remains the authority for each save.
export type ApprovalDecision = 'submit' | 'withdraw' | 'approve' | 'reject';
export function approvalDecisions(
  approval: Data,
  meta: Pick<Metadata, 'userId' | 'approve'> | undefined,
): ApprovalDecision[] {
  if (!meta) return [];
  const own = approval.ownerId === meta.userId;
  const status = approval.status;
  const result: ApprovalDecision[] = [];
  if (own && (status === 'draft' || status === 'withdrawn')) result.push('submit');
  if (own && status === 'pending') result.push('withdraw');
  if (meta.approve && approval.approverId === meta.userId && status === 'pending') {
    result.push('approve', 'reject');
  }
  return result;
}
const APPROVAL_DESTINATIONS: Readonly<Record<ApprovalDecision, string>> = {
  submit: 'pending', withdraw: 'withdrawn', approve: 'approved', reject: 'rejected',
};
export function approvalDropDecision(
  approval: Data,
  meta: Pick<Metadata, 'userId' | 'approve'> | undefined,
  target: string,
): ApprovalDecision | undefined {
  return approvalDecisions(approval, meta).find(
    (decision) => APPROVAL_DESTINATIONS[decision] === target,
  );
}

// The task checkbox and the existing edit path allow edits to own tasks or
// all tasks with the respective update grant. For a drop also check the
// particular field, and never invent a transition from a cancelled task.
export function taskBoardCanEdit(
  task: Data,
  meta: Pick<Metadata, 'userId' | 'permissions'> | undefined,
  field: 'status' | 'dueAt',
): boolean {
  const update = meta?.permissions.tasks?.update;
  return Boolean(meta && update && (update.all || task.ownerId === meta.userId)
    && (update.fields === '*' || update.fields.includes(field)));
}
export function taskBoardDropAllowed(
  task: Data,
  meta: Pick<Metadata, 'userId' | 'permissions'> | undefined,
  source: string,
  target: string,
  dueGroup: string,
): boolean {
  const groups = ['overdue', 'today', 'tomorrow', 'thisWeek', 'noTime', 'later', 'closed'];
  if (!groups.includes(source) || !groups.includes(target) || source === target || task.status === 'cancelled') return false;
  if (target === 'closed') return task.status === 'open' && taskBoardCanEdit(task, meta, 'status');
  if (source === 'closed') return task.status === 'completed'
    && taskBoardCanEdit(task, meta, 'status')
    && (target === dueGroup || taskBoardCanEdit(task, meta, 'dueAt'));
  return task.status === 'open' && taskBoardCanEdit(task, meta, 'dueAt');
}
