import { describe, expect, it } from 'vitest';
import { parseQuickAdd } from './quickAdd.ts';
import { describeRule, previewDates } from './recurrence.ts';

const TODAY = '2027-01-05'; // a Tuesday
const read = (s: string) => {
  const r = parseQuickAdd(s, TODAY);
  return { title: r.title, due: r.dueDate, time: r.dueTime, rule: r.recurrence ? describeRule(r.recurrence) : null };
};

describe('quick add', () => {
  it.each([
    ['Replace air filter every 3 months on the first Saturday', 'Replace air filter', 'Every 3 months on the first Saturday', '2027-04-03'],
    ['Water plants every Monday, Wednesday and Friday', 'Water plants', 'Every Monday, Wednesday, and Friday', '2027-01-06'],
    ['Review finances every third Tuesday, quarterly', 'Review finances', 'Every 3 months on the third Tuesday', '2027-01-19'],
    ['Submit report on the last weekday of every month', 'Submit report', 'Every month on the last weekday', '2027-01-29'],
    ['Call customer 14 days after completion', 'Call customer', '14 days after it is done', '2027-01-05'],
    ['Stretch daily', 'Stretch', 'Every day', '2027-01-05'],
    ['Standup every weekday at 9:15am', 'Standup', 'Every weekday', '2027-01-05'],
    ['Pay rent every month on the 1st', 'Pay rent', 'Every month on the 1st', '2027-02-01'],
    ['Mow lawn every 2 weeks on Sat', 'Mow lawn', 'Every 2 weeks on Saturday', '2027-01-09'],
    ['Mop every other Thursday', 'Mop', 'Every 2 weeks on Thursday', '2027-01-07'],
  ])('reads "%s"', (input, title, rule, due) => {
    expect(read(input)).toMatchObject({ title, rule, due });
  });

  it.each([
    ['Call mom tomorrow at 2pm', 'Call mom', '2027-01-06', '14:00'],
    ['Return books on Friday', 'Return books', '2027-01-08', null],
    ['Team lunch next Tuesday', 'Team lunch', '2027-01-12', null],
    ['File taxes by April 15', 'File taxes', '2027-04-15', null],
    ['Gift on Jan 2', 'Gift', '2028-01-02', null],
    ['Check oven in 3 days', 'Check oven', '2027-01-08', null],
  ])('reads "%s"', (input, title, due, time) => {
    expect(read(input)).toMatchObject({ title, due, time, rule: null });
  });

  it.each(['Buy 3 lemons', 'Read The Second Sunday', 'Watch every episode', 'Order part #', 'Meet the Friday crew', 'Email about the 2027 plan', 'Marry me', 'Fix monitor'])('leaves "%s" alone', (input) => {
    const r = parseQuickAdd(input, TODAY);
    expect(r).toMatchObject({ title: input, dueDate: null, recurrence: null, understood: false });
  });

  it('collects tags and priority', () => {
    expect(parseQuickAdd('Renew plates #car #Errands !high', TODAY)).toMatchObject({ title: 'Renew plates', tags: ['car', 'errands'], priority: 3 });
  });
  it('starts a repeating task on the date given', () => {
    expect(previewDates(parseQuickAdd('Backup every week on Monday starting', TODAY).recurrence!, 1)).toEqual(['2027-01-11']);
  });
  it('refuses a date that does not exist', () => {
    expect(parseQuickAdd('Party on Feb 30', TODAY)).toMatchObject({ title: 'Party on Feb 30', dueDate: null });
  });
});

describe('reading the calendar', () => {
  it.each([
    ['Lunch this Tuesday', '2027-01-05'], ['Lunch next Tuesday', '2027-01-12'], ['Lunch on Tuesday', '2027-01-12'], ['Lunch this Friday', '2027-01-08'], ['Lunch next Friday', '2027-01-08'],
    ['Party on Feb 29', '2028-02-29'], ['Party on Feb 28 2027', '2027-02-28'],
  ])('"%s" is %s', (input, due) => expect(parseQuickAdd(input, TODAY).dueDate).toBe(due));
  it('counts quarters from the start date given', () => {
    expect(previewDates(parseQuickAdd('Taxes every 3 months on the 15th starting on April 15', TODAY).recurrence!, 3)).toEqual(['2027-04-15', '2027-07-15', '2027-10-15']);
  });
  it('keeps numbers that are not tags or times', () => {
    expect(parseQuickAdd('Fix issue #42 in room 9', TODAY)).toMatchObject({ title: 'Fix issue #42 in room 9', tags: [], understood: false });
  });
});

describe('words it understands but cannot use', () => {
  it('says what is wrong and still reads the rest', () => {
    expect(parseQuickAdd('Call dentist at 13pm tomorrow #health', TODAY)).toMatchObject({
      title: 'Call dentist at 13pm', dueDate: '2027-01-06', dueTime: null, tags: ['health'], problems: [{ phrase: 'at 13pm', why: 'That is not a time of day.' }],
    });
  });
  it.each(['Call dentist at 13pm', 'Call dentist at 0am', 'Stretch every 0 days', 'Water plants in 0 days', 'Pay rent every month on the 45th', 'Call at 25:10', 'Call at 9:75am', 'Party on Feb 30', 'Party on Feb 29 2027', 'Mop every 2 months on Friday', 'Call 0 days after completion'])('keeps "%s" as typed', (input) => {
    expect(parseQuickAdd(input, TODAY)).toMatchObject({ title: input, dueDate: null, dueTime: null, recurrence: null });
  });
});
