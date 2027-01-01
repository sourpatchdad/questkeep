import { sameRule } from '../domain/recurrence.ts';
import type { TaskDraft } from '../domain/types.ts';

const NAMES: [keyof TaskDraft, string][] = [
  ['title', 'name'], ['recurrence', 'repeats'], ['dueDate', 'due date'], ['dueTime', 'time'], ['timezone', 'time zone'], ['reminder', 'reminder'], ['listId', 'list'],
  ['assigneeId', 'who it is assigned to'], ['subtasks', 'steps'], ['priority', 'priority'], ['effort', 'effort'], ['tags', 'tags'], ['notes', 'notes'],
];
const same = (f: keyof TaskDraft, a: TaskDraft, b: TaskDraft) => (f === 'recurrence' ? sameRule(a.recurrence, b.recurrence) : JSON.stringify(a[f]) === JSON.stringify(b[f]));

/** What someone else changed between two looks at a task, in words that go into a sentence. Empty when it was none of these, such as a finished step. */
export function changedSince(before: TaskDraft, now: TaskDraft): string {
  const names = NAMES.filter(([f]) => !same(f, before, now)).map(([, name]) => name);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '';
}
