import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { formatWithYear } from '../domain/dates.ts';
import { DomainError } from '../domain/errors.ts';
import { Icon } from '../ui/components/Icon.tsx';
import { Dialog, Field, Menu } from '../ui/components/kit.tsx';
import { BackupPicker } from '../ui/components/Restore.tsx';
import { PageHead } from '../ui/components/Shell.tsx';
import { DisplaySettings, KeyboardHelp, useSettings } from '../ui/pages/SharedPages.tsx';
import { saveFile } from '../ui/files.ts';
import { href } from '../ui/router.ts';
import { useApp } from '../ui/state.tsx';
import { Password, PASSWORD_HINT, WHO_CAN_SEE } from './Door.tsx';
import type { Request } from './http.ts';
import { pack, type Packed } from './moving.ts';
import type { Server, Status } from './server.ts';
import type { Typed } from './typed.ts';
import type * as wire from './wire.ts';

export const ServerContext = createContext<{ server: Server; status: Status; session: wire.SessionAnswer & { me: wire.Me }; typed: Typed; /** Go to the sign-in page. */ left: () => void } | null>(null);
const useServer = () => useContext(ServerContext)!;

/** Account requests are the person's to repeat, so one without an answer says so. `nothing` says what that means here. */
function useAsk() {
  const { server, left } = useServer();
  return useCallback(async <T,>(method: string, path: string, how: Request | undefined, nothing: string): Promise<T> => {
    const r = await server.ask<T>(method, path, how);
    if (r.got === 'answer') return r.value;
    if (r.got === 'refusal' && r.code === 'signed-out') left();
    throw new DomainError(r.got === 'refusal' ? r.code : 'offline', r.got === 'refusal' ? r.message : nothing);
  }, [server, left]);
}

/** A list from the server, read when the page opens and again on request. */
function useRead<T>(path: string) {
  const ask = useAsk();
  const [found, setFound] = useState<T | null>(null);
  const [problem, setProblem] = useState('');
  const read = useCallback(() => ask<T>('GET', path, undefined, 'The server did not answer.').then((v) => { setFound(v); setProblem(''); }, (e: Error) => setProblem(e.message)), [ask, path]);
  useEffect(() => { void read(); }, [read]);
  return { found, problem, read };
}

export function SettingsPage() {
  const { user } = useApp();
  const { session } = useServer();
  const { st, set } = useSettings();
  return (
    <>
      <PageHead title="Settings" />
      <div className="settings">
        <DisplaySettings />
        <section id="set-reminders">
          <h2>Reminders</h2>
          <p className="hint">Reminders appear under the bell while Questkeep is open in a tab. Nothing is sent once you close it.</p>
          <Field label="All-day tasks remind at"><input type="time" value={st.allDayReminderTime} onChange={(e) => e.target.value && set({ allDayReminderTime: e.target.value })} /></Field>
        </section>
        <section>
          <h2>Your account</h2>
          <p className="hint">Signed in as {user.name} ({session.me.username}). Your name, password, and the devices you are signed in on.</p>
          <div className="actions">
            <a className="button" href={href('account')}><Icon name="lock" size={18} />Your account</a>
            {session.me.admin && <a className="button" href={href('people')}><Icon name="people" size={18} />People on this server</a>}
            <SignOut />
          </div>
        </section>
        <TakeOut />
        <BringOver />
        <KeyboardHelp />
      </div>
    </>
  );
}

/** Large files take a slow server a while. */
const LONG = 180_000;

function TakeOut() {
  const { s, attempt } = useApp();
  const ask = useAsk();
  const [busy, setBusy] = useState(false);
  const save = () => void attempt(async () => {
    setBusy(true);
    try {
      saveFile(JSON.stringify(await ask('GET', '/me/export', { within: LONG }, 'The server did not answer, so there is no file. Try again in a moment.')), 'backup', s.clock.now());
    } finally { setBusy(false); }
  });
  return (
    <section>
      <h2>Your data</h2>
      <p className="hint">Save your personal space, your character, and your coins as a file. The version of Questkeep that runs without an account can open it. Anyone who has the file can read it.</p>
      <div className="actions"><button type="button" className="button" disabled={busy} onClick={save}>Save a backup</button></div>
    </section>
  );
}

/** Only for an account with nothing in it yet, because two sets of tasks are never mixed. */
function BringOver() {
  const { space, belongings } = useApp();
  const [text, setText] = useState<string | null>(null);
  const empty = !space.tasks.some((t) => !t.deletedAt) && !belongings.wallet.coins && !belongings.wallet.xp && !belongings.inventory.length;
  if (!empty && text === null) return null;
  return (
    <section>
      <h2>Bring your tasks over</h2>
      <p className="hint">If you used Questkeep in a browser without an account, save a backup there under Your data in Settings, and choose that file here. This works while your account is empty.</p>
      <div className="actions"><BackupPicker label="Choose a backup" onPick={setText} /></div>
      {text !== null && <BringDialog text={text} onClose={() => setText(null)} />}
    </section>
  );
}

function BringDialog({ text, onClose }: { text: string; onClose: () => void }) {
  const { server } = useServer();
  const { s, character, toast } = useApp();
  const ask = useAsk();
  const [found, setFound] = useState<{ packed: Packed; will: wire.Brought } | null>(null);
  const [problem, setProblem] = useState<{ words: string; again: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  // One press and its repeats are one request, so the server does it once.
  const [request] = useState(() => ({ 'Idempotency-Key': crypto.randomUUID(), 'Questkeep-Epoch': server.epoch(), 'Questkeep-First-Sent': String(s.clock.now()) }));
  // Only once for a file. Looking again when the connection changes would put its answer in the place of how the import went.
  const asking = useRef(ask);
  useEffect(() => {
    let gone = false;
    const look = async () => {
      const packed = pack(text);
      const will = await asking.current<wire.Brought>('POST', '/me/import/preview', { body: packed.body, within: LONG }, 'The server did not answer. Nothing was changed. Close this and try again in a moment.');
      if (!gone) setFound({ packed, will });
    };
    look().catch((e: unknown) => {
      if (!(e instanceof DomainError)) console.error(e);
      if (!gone) setProblem({ words: e instanceof DomainError ? e.message : 'That did not work. Nothing was changed.', again: false });
    });
    return () => { gone = true; };
  }, [text]);
  const bring = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await ask('POST', '/me/import', { body: found!.packed.body, headers: request, within: LONG }, 'The server did not answer, so your tasks may or may not be here. Try again. They are never brought over twice.');
      onClose();
      toast('Your tasks are here.');
    } catch (e) {
      if (!(e instanceof DomainError)) console.error(e);
      setProblem({ words: e instanceof DomainError ? e.message : 'That did not work.', again: e instanceof DomainError && (e.code === 'offline' || e.code === 'slow-down') });
      setBusy(false);
    }
    void server.poll();
  };
  const n = (count: number, one: string) => `${count.toLocaleString('en-US')} ${count === 1 ? one : `${one}s`}`;
  const { packed, will } = found ?? {};
  return (
    <Dialog title="Bring your tasks over" onClose={() => { if (!busy) onClose(); }}>
      <div className="stack">
        {/* Always here, so that a screen reader says each change. */}
        <p role="status" className={found && !busy ? 'sr' : undefined}>{busy ? 'Bringing your tasks over…' : will && !problem ? `The backup is ready. It brings ${n(will.openTasks, 'open task')} and ${n(will.finished, 'finished task')}.` : problem ? '' : 'Reading the backup…'}</p>
        {packed && will && (
          <>
            <dl className="facts">
              <div><dt>Saved</dt><dd>{packed.savedAt ? new Date(packed.savedAt).toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' }) : 'Date unknown'}</dd></div>
              <div><dt>Brings</dt><dd>{n(will.openTasks, 'open task')}, {n(will.finished, 'finished task')}, {n(will.lists, 'list')}, {n(will.items, 'item')}</dd></div>
              <div><dt>Balance</dt><dd>{n(will.wallet.coins, 'coin')}, {will.wallet.xp.toLocaleString('en-US')} XP</dd></div>
              {packed.left.length > 0 && <div><dt>Stays behind</dt><dd>{packed.left.join(', ')}</dd></div>}
            </dl>
            {packed.left.length > 0 && <p>Only your personal space comes over. Coins and XP you earned in other spaces are part of the balance.</p>}
            {character && will.character && <p>{will.character} takes the place of {character.name}, the character you have here.</p>}
            {will.shortened > 0 && <p>{n(will.shortened, 'finished task')} had very long text. The end of it is cut off.</p>}
            {packed.warnings.map((w) => <p key={w} className="hint">{w}</p>)}
            <p>Your settings come over too. The tasks in the other browser stay there. After this, changes in one place do not show in the other.</p>
          </>
        )}
        {problem && <p className="problem" role="alert">{problem.words}</p>}
        <div className="actions">
          <button type="button" className="button" disabled={busy} onClick={onClose}>{problem ? 'Close' : 'Cancel'}</button>
          {found && (!problem || problem.again) && <button type="button" className="button primary" disabled={busy} onClick={() => void bring()}>{problem ? 'Try again' : 'Bring them over'}</button>}
        </div>
      </div>
    </Dialog>
  );
}

function SignOut() {
  const { server, typed, left } = useServer();
  const { attempt, me } = useApp();
  /** What would be lost, once someone presses the button. */
  const [sure, setSure] = useState<{ changes: { key: string; words: string }[]; typed: boolean } | null>(null);
  const loose = sure?.changes.length ?? 0;
  const out = (keys: string[]) => void attempt(async () => {
    typed.agreed(keys);
    const r = await server.ask('DELETE', '/session');
    if (r.got === 'refusal' && r.code !== 'signed-out') { typed.stays(); throw new DomainError(r.code, r.message); }
    if (r.got === 'nothing') {
      // It may have worked all the same, so ask.
      const now = await server.ask<wire.SessionAnswer>('GET', '/session');
      if (now.got !== 'answer') { void server.poll(); throw new DomainError('offline', 'The server did not answer, so you may or may not be signed out. Try again in a moment.'); }
      if (now.value.me?.id === me) typed.stays();
      if (now.value.me?.id === me) throw new DomainError('offline', 'That did not work, and you are still signed in. Try again.');
    }
    server.leave(keys);
    // This removes the typed text from when they pressed, and nothing typed since.
    left();
  });
  return (
    <>
      <button type="button" className="button" onClick={() => { const next = { changes: server.saver.all(), typed: typed.any() }; if (next.changes.length || next.typed) setSure(next); else out([]); }}>Sign out</button>
      {sure && (
        <Dialog title="Sign out?" onClose={() => setSure(null)}>
          <div className="stack">
            <p>{loose ? `${loose === 1 ? 'One change is' : `${loose} changes are`} not settled yet. Signing out removes ${loose === 1 ? 'it' : 'them'} from this device, so ${loose === 1 ? 'it' : 'they'} may never be saved.` : 'Some of what you typed here is not saved. Signing out removes it from this device.'}</p>
            {loose > 0 && <ul>{sure.changes.map((w) => <li key={w.key}>{w.words}</li>)}</ul>}
            {loose > 0 && sure.typed && <p>What you typed here and have not saved goes too.</p>}
            <div className="actions"><button type="button" className="button" onClick={() => setSure(null)}>Stay signed in</button><button type="button" className="button danger" onClick={() => { setSure(null); out(sure.changes.map((w) => w.key)); }}>Sign out and remove</button></div>
          </div>
        </Dialog>
      )}
    </>
  );
}

const when = (ms: number, timeZone: string) => new Date(ms).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone });

export function AccountPage() {
  const { user, s, me, attempt, toast } = useApp();
  const { session } = useServer();
  const ask = useAsk();
  const { found, problem, read } = useRead<wire.Devices>('/me/sessions');
  const [name, setName] = useState(user.name);
  const [current, setCurrent] = useState('');
  const [fresh, setFresh] = useState('');
  const [trouble, setTrouble] = useState('');
  const changePassword = async () => {
    setTrouble('');
    try {
      await ask('PUT', '/me/password', { body: { current, new: fresh } }, 'The server did not answer, so your password may or may not have changed. If you are asked to sign in, try the new one first.');
      setCurrent(''); setFresh('');
      toast('Password changed. Your other devices are signed out.');
      void read();
    } catch (e) { setTrouble((e as Error).message); }
  };
  return (
    <>
      <PageHead title="Your account" sub={`You sign in as ${session.me.username}`} />
      <div className="settings">
        <section>
          <h2>Name</h2>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void attempt(async () => { await s.people.updateSettings(me, { name }); toast('Name saved.'); }); }}>
            <Field label="Your name" hint="What other people here see."><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required /></Field>
            <div className="actions"><button type="submit" className="button" disabled={!name.trim() || name.trim() === user.name}>Save name</button></div>
          </form>
        </section>
        <section>
          <h2>Password</h2>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void changePassword(); }}>
            {/* For password managers, which want to know whose password this is. */}
            <span className="sr" aria-hidden="true"><input type="text" tabIndex={-1} autoComplete="username" value={session.me.username} readOnly /></span>
            <Password label="Current password" value={current} onChange={setCurrent} />
            <Password label="New password" value={fresh} onChange={setFresh} fresh hint={PASSWORD_HINT} />
            {trouble && <p className="problem" role="alert">{trouble}</p>}
            <div className="actions"><button type="submit" className="button" disabled={!current || !fresh}>Change password</button></div>
          </form>
        </section>
        <section>
          <h2>Where you are signed in</h2>
          {problem && <p className="problem" role="alert">{problem}</p>}
          <ul className="copies">
            {found?.devices.map((d) => (
              <li key={d.id}>
                <span>{d.device || 'A device'}{d.here && ' (this one)'}<small className="hint">Signed in {when(d.createdAt, user.timezone)}. Last used {when(d.lastSeenAt, user.timezone)}.</small></span>
                {!d.here && <button type="button" className="button small" aria-label={`Sign out ${d.device || 'a device'}`} onClick={() => void attempt(async () => { await ask('DELETE', `/me/sessions/${d.id}`, undefined, 'The server did not answer. Look at the list again in a moment.').finally(() => void read()); toast('That device is signed out.'); })}>Sign out</button>}
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h2>Who can see what you keep here</h2>
          <p>{WHO_CAN_SEE} If they reset your password, you will see the date here.</p>
          {found && (found.recoveredAt.length ? <ul>{found.recoveredAt.map((at) => <li key={at}>Your password was reset with a link on {when(at, user.timezone)}.</li>)}</ul> : <p className="hint">Your password has never been reset with a link.</p>)}
        </section>
      </div>
    </>
  );
}

/** For the people who look after the server. It shows accounts and nothing that anyone keeps in them. */
export function PeoplePage() {
  const { me, attempt, toast, user } = useApp();
  const ask = useAsk();
  const { found, problem, read } = useRead<wire.PersonRow[]>('/admin/people');
  const [link, setLink] = useState<{ title: string; text: string; link: wire.OneTimeLink } | null>(null);
  const [off, setOff] = useState<wire.PersonRow | null>(null);
  const change = (p: wire.PersonRow, body: wire.PersonChange, done: string) => void attempt(async () => {
    await ask('PATCH', `/admin/people/${p.id}`, { body }, 'The server did not answer. Look at the list again before you repeat this.').finally(() => void read());
    toast(done);
  });
  const make = (path: string, title: string, text: string) => void attempt(async () => setLink({ title, text, link: await ask<wire.OneTimeLink>('POST', path, undefined, 'The server did not answer. Ask for another link. One you never saw is of no use to anybody.') }));
  const admins = found?.filter((p) => p.admin && p.active).length ?? 0;
  return (
    <>
      <PageHead title="People" sub="Everyone with an account on this server" />
      <div className="settings"><section>
      {/* First, because what loads after the page would push it down under a finger. */}
      <button type="button" className="button" onClick={() => make('/admin/invitations', 'An invitation', 'Give this to one person. It lets them make their own account.')}><Icon name="plus" size={18} />Invite someone</button>
      {problem && <p className="problem" role="alert">{problem}</p>}
      <ul className="copies">
        {found?.map((p) => (
          <li key={p.id}>
            <span>
              {p.name}{p.id === me && ' (you)'}
              <small className="hint">Signs in as {p.username}. {p.active ? p.lastSignIn ? `Last signed in ${formatWithYear(p.lastSignIn)}.` : 'Never signed in.' : 'Turned off.'}{p.admin && ' Looks after the server.'}</small>
            </span>
            <Menu label={`Manage ${p.name}`} items={[
              ...(p.active ? [{ label: 'Make a link for a new password', onSelect: () => make(`/admin/people/${p.id}/recovery`, `A link for ${p.name}`, `Give this to ${p.name}. It lets them choose a new password. They will see on their account page that it was reset.`) }] : []),
              ...(p.active ? [{ label: p.admin ? 'Stop looking after the server' : 'Let them look after the server', onSelect: () => change(p, { admin: !p.admin }, p.admin ? `${p.name} no longer looks after the server.` : `${p.name} can look after the server.`) }] : []),
              { label: p.active ? 'Turn this account off' : 'Turn this account on', danger: p.active, onSelect: () => (p.active ? setOff(p) : change(p, { active: true }, `${p.name} can sign in again.`)) },
            ]}><Icon name="more" /></Menu>
          </li>
        ))}
      </ul>
      {found && admins === 1 && <p className="hint">Only one person looks after this server. A second one can help when the first is away or forgets a password.</p>}
      </section></div>
      {link && (
        <Dialog title={link.title} onClose={() => setLink(null)}>
          <div className="stack">
            <p>{link.text} It works once, until {when(link.link.expiresAt, user.timezone)}. It is shown only now.</p>
            <Field label="Link"><input value={link.link.link} readOnly onFocus={(e) => e.target.select()} /></Field>
            <div className="actions">
              <button type="button" className="button" onClick={() => setLink(null)}>Done</button>
              <button type="button" className="button primary" onClick={() => void navigator.clipboard.writeText(link.link.link).then(() => toast('Link copied.'), () => toast('Copying did not work. Select the link and copy it.', { tone: 'error' }))}>Copy link</button>
            </div>
          </div>
        </Dialog>
      )}
      {off && (
        <Dialog title={`Turn off ${off.name}’s account?`} onClose={() => setOff(null)}>
          <div className="stack">
            <p>{off.id === me ? 'You will be signed out everywhere, and only someone else who looks after the server can turn it on again.' : `${off.name} is signed out everywhere and cannot sign in. Nothing they keep here is erased, and you can turn the account on again.`}</p>
            <div className="actions"><button type="button" className="button" onClick={() => setOff(null)}>Cancel</button><button type="button" className="button danger" onClick={() => { change(off, { active: false }, `${off.name}’s account is off.`); setOff(null); }}>Turn off</button></div>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function SpacesPage() {
  const { space, s, me, attempt, toast } = useApp();
  const [name, setName] = useState(space.space.name);
  return (
    <>
      <PageHead title="Spaces" sub="Keep personal, home, and work tasks apart" />
      <div className="settings">
        <section>
          <h2>{space.space.name}</h2>
          <p className="hint">Only you can see this space. Shared spaces come in a later version.</p>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void attempt(async () => { await s.people.updateSpace(me, space.space.id, { name }); toast('Name saved.'); }); }}>
            <Field label="Name of this space"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required /></Field>
            <div className="actions"><button type="submit" className="button" disabled={!name.trim() || name.trim() === space.space.name}>Save name</button></div>
          </form>
        </section>
      </div>
    </>
  );
}
