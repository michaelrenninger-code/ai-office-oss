import { describe, expect, it } from 'vitest';
import { approvalDropDecision, taskBoardDropAllowed } from '../../client/components/crm/board-transitions.js';
import type { Metadata } from '../../client/components/crm/api.js';

describe('board gestures reuse authorized transitions', () => {
  const applicant = { userId: 'owner', approve: false };
  const approver = { userId: 'approver', approve: true };
  const pending = { status: 'pending', ownerId: 'owner', approverId: 'approver' };
  it('only offers the native approval actions', () => {
    expect(approvalDropDecision({ ...pending, status: 'draft' }, applicant, 'pending')).toBe('submit');
    expect(approvalDropDecision(pending, applicant, 'withdrawn')).toBe('withdraw');
    expect(approvalDropDecision(pending, approver, 'approved')).toBe('approve');
    expect(approvalDropDecision(pending, approver, 'rejected')).toBe('reject');
    expect(approvalDropDecision(pending, applicant, 'approved')).toBeUndefined();
    expect(approvalDropDecision({ ...pending, status: 'approved' }, approver, 'pending')).toBeUndefined();
  });
  const taskMeta = { userId: 'owner', permissions: { tasks: { update: { fields: ['status', 'dueAt'] } } } } as unknown as Metadata;
  const task = { status: 'open', ownerId: 'owner' };
  it('offers actual date edits, completion and reopening, but no cancelled-task rewrite', () => {
    expect(taskBoardDropAllowed(task, taskMeta, 'today', 'tomorrow', 'today')).toBe(true);
    expect(taskBoardDropAllowed(task, taskMeta, 'today', 'closed', 'today')).toBe(true);
    expect(taskBoardDropAllowed({ ...task, status: 'completed' }, taskMeta, 'closed', 'tomorrow', 'today')).toBe(true);
    expect(taskBoardDropAllowed({ ...task, status: 'cancelled' }, taskMeta, 'closed', 'tomorrow', 'today')).toBe(false);
    expect(taskBoardDropAllowed(task, taskMeta, 'today', 'today', 'today')).toBe(false);
    expect(taskBoardDropAllowed({ ...task, ownerId: 'other' }, taskMeta, 'today', 'closed', 'today')).toBe(false);
  });
  it('respects field-restricted updates', () => {
    const statusOnly = { userId: 'owner', permissions: { tasks: { update: { fields: ['status'] } } } } as unknown as Metadata;
    expect(taskBoardDropAllowed(task, statusOnly, 'today', 'tomorrow', 'today')).toBe(false);
    expect(taskBoardDropAllowed(task, statusOnly, 'today', 'closed', 'today')).toBe(true);
    expect(taskBoardDropAllowed({ ...task, status: 'completed' }, statusOnly, 'closed', 'tomorrow', 'today')).toBe(false);
    expect(taskBoardDropAllowed({ ...task, status: 'completed' }, statusOnly, 'closed', 'today', 'today')).toBe(true);
  });
});
