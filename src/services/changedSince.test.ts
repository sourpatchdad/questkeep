import { expect, it } from 'vitest';
import { changedSince } from './changedSince.ts';
import { emptyDraft } from './tasks.ts';

const was = emptyDraft('America/Chicago');
it.each([
  [{}, ''], [{ notes: 'Gate code' }, 'notes'], [{ title: 'Swim', assigneeId: 'sam' }, 'name and who it is assigned to'],
  [{ dueDate: '2027-01-08', dueTime: '08:00', tags: ['a'] }, 'due date, time and tags'],
])('names what is different: %o', (change, said) => { expect(changedSince(was, { ...was, ...change })).toBe(said); });
