import type { Id, Role } from './types.ts';

/**
 * Who may do what to a task in a space they belong to. Services enforce these
 * and the interface hides what they refuse, both from this one place. The full
 * table, with reasons, is in docs/PERMISSIONS.md.
 */
export type TaskAction = 'finish' | 'claim' | 'release' | 'edit' | 'reopen';

export interface Standing {
  me: Id;
  role: Role;
  /** Who the date is assigned to, with any one-date change applied. */
  assigneeId: Id | null;
  createdBy: Id;
  settledBy?: Id | null;
}

/**
 * Whose permission counts for changing a whole task. Holding one date of
 * someone else's series does not hand over the series. A series assigned to
 * nobody goes by who holds its open date.
 */
export const holderOf = (task: { assigneeId: Id | null }, openAssigneeId: Id | null): Id | null => task.assigneeId ?? openAssigneeId;

/** Null when allowed, otherwise the reason in words a person can act on. */
export function refusal(action: TaskAction, w: Standing): string | null {
  const manages = w.role !== 'member';
  switch (action) {
    // Finishing, skipping, and checking off steps. Rewards go to whoever does the work, so nobody does these for someone else.
    case 'finish': return w.assigneeId && w.assigneeId !== w.me ? 'This task is assigned to someone else.' : null;
    case 'claim': return w.assigneeId && w.assigneeId !== w.me ? 'Someone else already took this one.' : null;
    case 'release': return w.assigneeId === w.me ? null : 'Only the person it is assigned to can hand this back.';
    // Changing, moving, reassigning, archiving, deleting, and restoring.
    case 'edit': return !w.assigneeId || w.assigneeId === w.me || w.createdBy === w.me || manages ? null : 'Only its assignee, the person who added it, or an admin can change this task.';
    case 'reopen': return w.settledBy === w.me || manages ? null : 'Only the person who finished it or an admin can reopen this.';
  }
}
