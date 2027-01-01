import type { Appearance } from '../art/character/compose.ts';
import type { RecoveryCopy } from '../data/db.ts';
import type { Clock } from '../domain/clock.ts';
import type { ISODate, ISOTime } from '../domain/dates.ts';
import type { Character, EquipSlot, Id, Membership, Role, SavedLook, SpaceKind, Task, TaskDraft, TaskList, TaskOccurrence, UserSettings, Wallet, Workspace } from '../domain/types.ts';
import type { BackupPreview } from './backupFile.ts';
import type { Loaded } from './load.ts';
import type { DeliveryChannel, DueReminder, Snooze } from './reminders.ts';
import type { CompletionResult, Expected } from './tasks.ts';

/**
 * What the screens may ask for, wherever the data lives. Browser storage
 * answers these calls today. The household server will answer the same ones.
 *
 * A write is safe to send twice when it names what should be true ("this step
 * is done"), or carries an id or the version the person was looking at. The
 * calls that make something new without an id are not: `duplicate`,
 * `createSpace`, `saveLook`, and `saveList` for a new list. A server call pairs
 * those with a one-time key.
 *
 * `actor` is who the browser build acts as. A server ignores it and uses the
 * signed-in person.
 */
export interface SharedServices {
  clock: Clock;
  session: {
    /** Everything the screen needs, read at one moment. */
    load(space: Id | null): Promise<Loaded>;
  };
  tasks: {
    /** The caller picks `id`, so a retry adds one task. `shown` is for a server that worked out other dates, once the person has seen them. `sent` is told the id of the request as soon as the change is written down on this device, which only a server needs. */
    create(actor: Id, workspaceId: Id, input: TaskDraft, id?: Id, shown?: Expected['shown'], sent?: (request: string) => void): Promise<Task>;
    update(actor: Id, taskId: Id, input: TaskDraft, how?: { scope?: 'one' | 'series'; expect?: Expected; sent?: (request: string) => void }): Promise<{ task: Task; open: TaskOccurrence | null }>;
    complete(actor: Id, occurrenceId: Id, version?: number): Promise<CompletionResult>;
    reopen(actor: Id, occurrenceId: Id): Promise<{ returned: { coins: number; xp: number } }>;
    skip(actor: Id, occurrenceId: Id, version?: number): Promise<TaskOccurrence | null>;
    reschedule(actor: Id, occurrenceId: Id, date: ISODate | null, time?: ISOTime | null, version?: number): Promise<void>;
    claim(actor: Id, occurrenceId: Id, take: boolean): Promise<void>;
    setStep(actor: Id, occurrenceId: Id, subtaskId: Id, done: boolean): Promise<void>;
    duplicate(actor: Id, taskId: Id): Promise<Task>;
    setState(actor: Id, taskId: Id, state: 'active' | 'archived' | 'deleted'): Promise<void>;
    /** Settled dates, latest first, a page at a time. Only where `load` leaves older ones out. */
    history?(workspaceId: Id, which?: { before?: string; query?: string; list?: Id }): Promise<{ dates: TaskOccurrence[]; tasks: Task[]; before: string | null }>;
  };
  people: {
    updateSettings(actor: Id, patch: Partial<UserSettings> & { timezone?: string; name?: string }): Promise<void>;
    saveCharacter(actor: Id, input: { name: string; pronouns: string; appearance: Appearance }): Promise<Character>;
    saveLook(actor: Id, name: string, items: SavedLook['items']): Promise<void>;
    removeLook(actor: Id, lookId: Id): Promise<void>;
    createSpace(actor: Id, input: { name: string; kind: Exclude<SpaceKind, 'personal'>; plain: boolean }): Promise<Workspace>;
    updateSpace(actor: Id, workspaceId: Id, patch: { name?: string; plain?: boolean }): Promise<void>;
    setRole(actor: Id, workspaceId: Id, userId: Id, role: Exclude<Role, 'owner'>): Promise<void>;
    removeMember(actor: Id, workspaceId: Id, userId: Id): Promise<void>;
    updateSharing(actor: Id, workspaceId: Id, patch: Partial<Pick<Membership, 'shareCharacter' | 'shareProgress'>>): Promise<void>;
    saveList(actor: Id, workspaceId: Id, input: Pick<TaskList, 'name' | 'color' | 'icon'> & { id?: Id }): Promise<TaskList>;
    removeList(actor: Id, listId: Id): Promise<void>;
  };
  shop: {
    /** The same `requestId` buys once. */
    buy(actor: Id, itemId: Id, requestId: Id, opts?: { use?: boolean }): Promise<{ replayed: boolean; wallet: Wallet }>;
    equip(actor: Id, itemId: Id, slot: EquipSlot): Promise<Id[]>;
    unequip(actor: Id, slot: EquipSlot): Promise<void>;
    wearLook(actor: Id, items: Partial<Record<EquipSlot, Id | null>>): Promise<void>;
    setPlaced(actor: Id, itemId: Id, on: boolean): Promise<void>;
    namePet(actor: Id, itemId: Id, name: string): Promise<void>;
    chooseCoat(actor: Id, itemId: Id, coat: string): Promise<void>;
  };
  reminders: {
    due(actor: Id): Promise<DueReminder[]>;
    snooze(actor: Id, id: Id, how: Snooze): Promise<void>;
    dismiss(actor: Id, id: Id): Promise<void>;
  };
}

/**
 * What only makes sense when the data lives in this browser: the demo and its
 * people, copies set aside on the device, and notifications while a tab is
 * open. A server has accounts, invitations, and push in their place.
 */
export interface DeviceServices {
  session: {
    startDemo(timezone: string, opts?: { replace?: boolean }): Promise<void>;
    startOwn(timezone: string, opts?: { replace?: boolean; settings?: Partial<UserSettings> }): Promise<void>;
    setAside(): Promise<void>;
    actAs(userId: Id): Promise<void>;
    demoPeople(): Promise<{ id: Id; name: string }[]>;
  };
  people: {
    addable(actor: Id, workspaceId: Id): Promise<{ id: Id; name: string }[]>;
    addMember(actor: Id, workspaceId: Id, userId: Id): Promise<void>;
  };
  reminders: { deliver(actor: Id, channel: DeliveryChannel): Promise<{ shown: number; failed: number }> };
  backup: {
    exportAll(): Promise<string>;
    inspect(text: string): BackupPreview;
    importAll(text: string, opts?: { copy?: 'own' | 'any' }): Promise<BackupPreview>;
    copies(): Promise<Omit<RecoveryCopy, 'text'>[]>;
    copyText(id: RecoveryCopy['id']): Promise<string>;
    dropCopy(id: RecoveryCopy['id']): Promise<void>;
  };
}

/** What the browser build provides, and what the screens are written against. */
export type Services = SharedServices & DeviceServices;
