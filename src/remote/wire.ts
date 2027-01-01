// Made by `npm run contracts` from contracts/openapi.json. Do not edit.

export interface Amount {
  coins: number;
  xp: number;
}

export interface AnswerForm {
  accept: boolean;
}

export interface AtDue {
  type: "at-due";
}

export interface Before {
  minutes: number;
  type: "before";
}

export interface Belongings {
  equipped: { [key: string]: string };
  inventory: Owned[];
  placed: string[];
  wallet: Amount;
}

export interface Brought {
  character: string | null;
  finished: number;
  /** Of the wallet, what was earned in spaces that stay behind. */
  fromElsewhere: Amount;
  items: number;
  lists: number;
  openTasks: number;
  /** Finished and skipped dates with text longer than a task may have, which is cut. */
  shortened: number;
  wallet: Amount;
}

export interface CalendarRule {
  end: Never | Until | Count;
  freq: "day" | "week" | "month" | "year";
  interval: number;
  kind: "calendar";
  month?: MonthDates | MonthOrdinal | null;
  shortMonth: "last-day" | "skip";
  start: string;
  weekdays?: ("MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU")[] | null;
}

export interface CameIn {
  /** Where they are a member now. Null after saying no. */
  space: string | null;
}

export interface Changes {
  /** Reminders that wait on this person. */
  due: string[];
  epoch: string;
  /** Goes up with every change to this person's own data. */
  me: number;
  now: number;
  /** Goes up with every change in the space. */
  spaces: { [key: string]: number };
  /** The date where this person is. */
  today: string;
}

export interface CharacterAnswer {
  appearance: { [key: string]: string };
  createdAt: number;
  looks: LookAnswer[];
  name: string;
  pronouns: string;
}

export interface CharacterForm {
  appearance: { [key: string]: string };
  name: string;
  pronouns: string;
}

export interface CoatForm {
  coat: string;
}

export interface CompletionRule {
  end: Never | Until | Count;
  interval: number;
  kind: "after-completion";
  start: string;
  unit: "day" | "week" | "month" | "year";
}

export interface Count {
  count: number;
  type: "count";
}

export interface DateAnswer {
  completions: number;
  doneSubtasks: string[];
  /** The moment an open date with a time is due. */
  dueAt: number | null;
  dueDate: string | null;
  dueTime: string | null;
  /** That moment on the viewer's own calendar, when their zone is another one. */
  here: Here | null;
  id: string;
  override: Override | null;
  position: number;
  record: Record | null;
  revision: number;
  scheduledDate: string | null;
  settledAt: number | null;
  settledBy: string | null;
  status: "open" | "done" | "skipped";
  successorId: string | null;
  taskId: string;
  version: number;
  workspaceId: string;
}

export interface Device {
  createdAt: number;
  device: string;
  here: boolean;
  id: string;
  lastSeenAt: number;
}

export interface Devices {
  devices: Device[];
  recoveredAt: number[];
}

export interface Done {
  ok?: boolean;
}

export interface DueReminder {
  dueAt: number;
  dueDate: string | null;
  dueTime: string | null;
  fireAt: number;
  id: string;
  taskId: string;
  title: string;
  workspaceId: string;
  workspaceName: string;
}

export interface Exact {
  date: string;
  time: string;
  type: "exact";
}

export interface ExpectedDate {
  id: string;
  version: number;
}

export interface ExpectedVersions {
  /** The open date the form was showing, or null when there was none. */
  occurrence: ExpectedDate | null;
  task: number;
}

export interface Finished {
  changed: boolean;
  next: DateAnswer | null;
  reward: Amount;
}

export interface Here {
  date: string;
  time: string;
}

export interface History {
  /** Send this to get the next page. Null when there is none. */
  before: string | null;
  occurrences: DateAnswer[];
  tasks: TaskAnswer[];
}

export type How = "ten-minutes" | "hour" | "tomorrow";

export interface Invitation {
  expiresAt: number;
  from: string;
  id: string;
  kind: string;
  space: string;
  spaceId: string;
}

export interface InviteForm {
  username: string;
}

export interface Invited {
  expiresAt: number;
  id: string;
  username: string;
}

export interface JoinForm {
  device: string;
  name: string;
  password: string;
  timezone: string;
  token: string;
  username: string;
}

export interface ListAnswer {
  color: string;
  icon: string;
  id: string;
  name: string;
  position: number;
  workspaceId: string;
}

export interface ListForm {
  color: string;
  icon: string;
  name: string;
}

export interface LookAnswer {
  id: string;
  items: { [key: string]: string };
  name: string;
}

export interface LookForm {
  items: { [key: string]: string | null };
  name: string;
}

export interface Me {
  admin: boolean;
  id: string;
  name: string;
  settings: { [key: string]: unknown };
  timezone: string;
  username: string;
}

export interface MeChange {
  name?: string;
  settings?: unknown;
  timezone?: string;
}

export interface Member {
  /** False while their account is turned off. */
  active?: boolean;
  name: string;
  role: string;
  shareCharacter: boolean;
  shareProgress: boolean;
  userId: string;
}

export interface MonthDates {
  days: number[];
  mode: "dates";
}

export interface MonthOrdinal {
  day: "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU" | "weekday" | "weekend";
  mode: "ordinal";
  ordinal: 1 | 2 | 3 | 4 | -1;
}

export interface Move {
  date: string | null;
  time: string | null;
  version: number;
}

export interface Never {
  type: "never";
}

export interface NewTask {
  draft: TaskDraft;
  id: string;
  shown: ShownForm;
}

export interface OneTimeLink {
  expiresAt: number;
  link: string;
}

export interface Outcome {
  /** What the request answered when it was saved. */
  answer: unknown;
  /** When false, it never will be. */
  saved: boolean;
}

export interface OutfitForm {
  items: { [key: string]: string | null };
}

export interface Override {
  assigneeId?: string | null;
  effort?: string;
  notes?: string;
  priority?: number;
  subtasks?: Step[];
  tags?: string[];
  title?: string;
}

export interface Owned {
  acquiredAt: number;
  /** What a companion wears now, for one that comes in several coats. */
  coat?: string | null;
  itemId: string;
  nickname: string | null;
}

export interface OwnerForm {
  person: string;
}

export interface PasswordForm {
  current: string;
  new: string;
}

export interface PersonChange {
  active?: boolean;
  admin?: boolean;
}

export interface PersonRow {
  active: boolean;
  admin: boolean;
  id: string;
  lastSignIn: string | null;
  name: string;
  username: string;
}

export interface PetForm {
  name: string;
}

export interface PlaceForm {
  placed: boolean;
}

export interface Purchase {
  itemId: string;
  use: boolean;
}

export interface Record {
  assigneeId: string | null;
  effort: string;
  listId: string | null;
  listName: string | null;
  notes: string;
  priority: number;
  settledByName: string;
  subtasks: Step[];
  tags: string[];
  timezone: string;
  title: string;
}

export interface RecoverForm {
  device: string;
  password: string;
  token: string;
}

export interface Reopened {
  returned: Amount;
}

export interface RoleForm {
  role: string;
}

export interface Saved {
  open: DateAnswer | null;
  task: TaskAnswer;
}

export interface Seen {
  version: number;
}

export interface SessionAnswer {
  csrf: string;
  /** Which data this is. Every change sends it back, and a restore makes a new one. */
  epoch: string;
  me: Me | null;
  /** The server's time. Every change says when it was first sent, by this clock. */
  now: number;
  /** Everything here is for trying things out and will be deleted. Every page says so. */
  trial: boolean;
}

export interface SettingsChange {
  allDayReminderTime?: string;
  browserNotifications?: boolean;
  game?: boolean;
  reduceMotion?: boolean;
  theme?: "system" | "light" | "dark";
}

export interface ShownForm {
  date: string | null;
  here: Here | null;
}

export interface SignInForm {
  device: string;
  password: string;
  username: string;
}

export interface Skipped {
  next: DateAnswer | null;
}

export interface Snooze {
  how: How;
}

export interface SpaceAnswer {
  createdAt: number;
  id: string;
  kind: string;
  name: string;
  plain: boolean;
}

export interface SpaceChange {
  name?: string | null;
  plain?: boolean | null;
}

export interface SpaceForm {
  kind: string;
  name: string;
  plain: boolean;
}

export interface SpaceRow {
  createdAt: number;
  dueToday: number;
  id: string;
  kind: string;
  name: string;
  plain: boolean;
  role: string;
}

export interface SpaceView {
  /** Invitations that wait for an answer. Empty for someone who may not invite. */
  invited: Invited[];
  lists: ListAnswer[];
  me: Member;
  members: Member[];
  /** Open dates, and those settled in the last 30 days. Older ones are in the history. */
  occurrences: DateAnswer[];
  space: SpaceAnswer;
  tasks: TaskAnswer[];
  zone: string;
}

export interface State {
  belongings: Belongings;
  changes: Changes;
  character: CharacterAnswer | null;
  invitations: Invitation[];
  me: Me;
  reminders: DueReminder[];
  space: SpaceView;
  spaces: SpaceRow[];
}

export interface StateChange {
  state: State;
}

export interface Step {
  id: string;
  title: string;
}

export interface StepChange {
  done: boolean;
}

export interface StepsDone {
  doneSubtasks: string[];
}

export interface TaskAnswer {
  archivedAt: number | null;
  assigneeId: string | null;
  createdAt: number;
  createdBy: string;
  deletedAt: number | null;
  dueDate: string | null;
  dueTime: string | null;
  effort: string;
  id: string;
  listId: string | null;
  notes: string;
  priority: number;
  recurrence: CalendarRule | CompletionRule | null;
  reminder: AtDue | Before | Exact | null;
  revision: number;
  subtasks: Step[];
  tags: string[];
  timezone: string;
  title: string;
  updatedAt: number;
  version: number;
  workspaceId: string;
}

export interface TaskChange {
  draft: TaskDraft;
  expect: ExpectedVersions;
  scope: "one" | "series";
  shown?: ShownForm | null;
}

export interface TaskDraft {
  assigneeId: string | null;
  dueDate: string | null;
  dueTime: string | null;
  effort: string;
  listId: string | null;
  notes: string;
  priority: number;
  recurrence: CalendarRule | CompletionRule | null;
  reminder: AtDue | Before | Exact | null;
  subtasks: Step[];
  tags: string[];
  timezone: string;
  title: string;
}

export interface Until {
  date: string;
  type: "until";
}

export interface Version {
  version: string;
}

export interface WearForm {
  /** Null takes off what is there. */
  itemId: string | null;
}

export interface WholeTask {
  dates: DateAnswer[];
  task: TaskAnswer;
}

export interface Worn {
  belongings: Belongings;
  /** What had to come off. */
  removed: string[];
}
