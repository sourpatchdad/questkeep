import { useEffect, useRef, useState } from 'react';
import type { Role, SpaceKind } from '../../domain/types.ts';
import { Icon } from '../components/Icon.tsx';
import { Choice, Dialog, Empty, Field, Menu, Toggle } from '../components/kit.tsx';
import { PageHead } from '../components/Shell.tsx';
import { notificationPermission, type Permission } from '../notify.ts';
import { go, href, useRoute } from '../router.ts';
import { useApp } from '../state.tsx';

const ZONES = Intl.supportedValuesOf('timeZone');
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const PERMISSION: Record<Permission, string> = {
  granted: 'This browser allows notifications.', denied: 'This browser is blocking notifications. Allow them in the site settings, then come back.',
  default: 'Turning this on asks your browser for permission.', unsupported: 'This browser does not support notifications. Reminders still show in the app.',
};

export function SettingsPage() {
  const { user, s, me, attempt, toast, session } = useApp();
  const { id } = useRoute();
  const [permission, setPermission] = useState(notificationPermission);
  const [confirm, setConfirm] = useState<'demo' | 'own' | null>(null);
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const file = useRef<HTMLInputElement>(null);
  const set = (p: Parameters<typeof s.people.updateSettings>[1]) => void attempt(() => s.people.updateSettings(me, p));
  const st = user.settings;
  useEffect(() => { if (session.mode === 'demo') void s.session.demoPeople().then(setPeople); }, [s, session]);
  useEffect(() => { if (id) document.getElementById(`set-${id}`)?.scrollIntoView(); }, [id]);

  const notify = async (on: boolean) => {
    if (on && notificationPermission() === 'default') await Notification.requestPermission();
    setPermission(notificationPermission());
    set({ browserNotifications: on && notificationPermission() === 'granted' });
  };
  const download = () => void attempt(async () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([await s.backup.exportAll()], { type: 'application/json' }));
    a.download = `questkeep-backup-${new Date(s.clock.now()).toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  return (
    <>
      <PageHead title="Settings" />
      <div className="settings">
        <section>
          <h2>Display</h2>
          <Choice label="Theme" value={st.theme} options={[{ id: 'system', name: 'Match device' }, { id: 'light', name: 'Light' }, { id: 'dark', name: 'Dark' }]} onChange={(theme) => set({ theme })} />
          <Toggle label="Character and rewards" hint="Off leaves only tasks. Coins and XP still add up quietly, so nothing is lost if you turn it back on." checked={st.game} onChange={(game) => set({ game })} />
          <Toggle label="Reduce motion" hint="Holds the scene still. Your device setting is respected either way." checked={st.reduceMotion} onChange={(reduceMotion) => set({ reduceMotion })} />
          <Field label="Time zone" hint={deviceZone() === user.timezone ? undefined : `This device is set to ${deviceZone().replaceAll('_', ' ')}.`}>
            <select value={user.timezone} onChange={(e) => set({ timezone: e.target.value })}>{[...new Set([user.timezone, ...ZONES])].map((z) => <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>)}</select>
          </Field>
        </section>
        <section id="set-reminders">
          <h2>Reminders</h2>
          <p className="hint">Reminders appear under the bell while Questkeep is open in a tab. Nothing is sent once you close it.</p>
          <Toggle label="Also show browser notifications" hint={PERMISSION[permission]} checked={st.browserNotifications && permission === 'granted'} onChange={(on) => void notify(on)} />
          <Field label="All-day tasks remind at"><input type="time" value={st.allDayReminderTime} onChange={(e) => e.target.value && set({ allDayReminderTime: e.target.value })} /></Field>
        </section>
        <section>
          <h2>Spaces</h2>
          <p className="hint">Personal tasks stay in your personal space. A shared space shows its members only what is in it.</p>
          <a className="button" href={href('spaces')}><Icon name="people" size={18} />Manage spaces</a>
        </section>
        {session.mode === 'demo' && (
          <section>
            <h2>Demo people</h2>
            <p className="hint">There are no accounts in this version. Look at the demo as someone else to check what each person can see.</p>
            <Choice label="View as" value={me} options={people} wrap onChange={(p) => void attempt(async () => { await s.session.actAs(p); go('today'); })} />
          </section>
        )}
        <section id="set-data">
          <h2>Your data</h2>
          <p className="hint">Everything is stored in this browser on this device. Clearing site data erases it, so keep a backup if it matters.</p>
          <div className="actions">
            <button type="button" className="button" onClick={download}>Download backup</button>
            <button type="button" className="button" onClick={() => file.current?.click()}>Restore from backup</button>
            <input ref={file} type="file" accept="application/json,.json" hidden aria-label="Backup file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void attempt(async () => { await s.backup.importAll(await f.text()); toast('Backup restored.'); }); }} />
          </div>
          <div className="actions">
            <button type="button" className="button" onClick={() => setConfirm('demo')}>{session.mode === 'demo' ? 'Reset the demo' : 'Load the demo'}</button>
            <button type="button" className="button danger" onClick={() => setConfirm('own')}>{session.mode === 'demo' ? 'Start your own' : 'Erase and start over'}</button>
          </div>
        </section>
        <section>
          <h2>Keyboard</h2>
          <dl className="keys"><div><dt><kbd>N</kbd></dt><dd>Add a task</dd></div><div><dt><kbd>/</kbd></dt><dd>Search all tasks</dd></div><div><dt><kbd>Space</kbd></dt><dd>Finish the focused task</dd></div><div><dt><kbd>Enter</kbd></dt><dd>Open the focused task</dd></div><div><dt><kbd>Esc</kbd></dt><dd>Close a dialog or menu</dd></div><div><dt>Arrow keys</dt><dd>Walk in Adventure</dd></div></dl>
        </section>
      </div>
      {confirm && (
        <Dialog title={confirm === 'demo' ? (session.mode === 'demo' ? 'Reset the demo?' : 'Load the demo?') : 'Start over?'} onClose={() => setConfirm(null)}>
          <div className="stack">
            <p>{confirm === 'demo' ? 'This replaces everything in this browser with a fresh demo.' : 'This erases every task, coin, and item in this browser, then takes you to character creation.'} {session.mode === 'own' && 'Download a backup first if you want to keep anything.'}</p>
            <div className="actions"><button type="button" className="button" onClick={() => setConfirm(null)}>Cancel</button>
              <button type="button" className="button danger" onClick={() => void attempt(async () => { if (confirm === 'demo') { await s.session.startDemo(deviceZone()); toast('The demo is reset.'); go('today'); } else { await s.session.startOwn(deviceZone()); go('welcome'); } setConfirm(null); })}>{confirm === 'demo' ? 'Replace with the demo' : 'Erase and start'}</button></div>
          </div>
        </Dialog>
      )}
    </>
  );
}

const ROLE: Record<Role, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' };
const KINDS: { id: Exclude<SpaceKind, 'personal'>; name: string }[] = [{ id: 'household', name: 'Household' }, { id: 'team', name: 'Team or workplace' }, { id: 'group', name: 'Other group' }];

export function SpacesPage() {
  const { space, spaces, setSpace, s, me, attempt, toast, game } = useApp();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Exclude<SpaceKind, 'personal'>>('household');
  const [others, setOthers] = useState<{ id: string; name: string }[]>([]);
  const x = space.space, mine = space.me;
  const shared = x.kind !== 'personal', manages = mine.role !== 'member';
  useEffect(() => { void s.people.addable(me, x.id).then(setOthers); }, [s, me, x.id, space]);
  return (
    <>
      <PageHead title="Spaces" sub="Keep personal, home, and work tasks apart" />
      <ul className="list-links">
        {spaces.map((y) => <li key={y.id}><button type="button" className="list-link" aria-current={y.id === x.id ? 'true' : undefined} onClick={() => setSpace(y.id)}><span className={`space-dot space-${y.kind}`} /><span>{y.name}</span><small>{y.kind === 'personal' ? 'Only you' : ROLE[y.role]}</small></button></li>)}
      </ul>
      <button type="button" className="button" onClick={() => { setName(''); setAdding(true); }}><Icon name="plus" size={18} />New shared space</button>

      <div className="settings">
        {!shared ? <section><h2>{x.name}</h2><p className="hint">Only you can see this space. Tasks here never appear to people in your shared spaces.</p></section> : (
          <>
            <section>
              <h2>{x.name}</h2>
              <ul className="members">
                {space.members.map((m) => (
                  <li key={m.userId}><span className={`person ${m.userId === me ? 'person-me' : ''}`} aria-hidden="true">{m.name.slice(0, 2)}</span><span>{m.name}{m.userId === me && ' (you)'}</span><small>{ROLE[m.role]}</small>
                    {m.role !== 'owner' && (manages || m.userId === me) && (
                      <Menu label={`Manage ${m.name}`} items={[
                        ...(mine.role === 'owner' ? [{ label: m.role === 'admin' ? 'Make a member' : 'Make an admin', onSelect: () => void attempt(() => s.people.setRole(me, x.id, m.userId, m.role === 'admin' ? 'member' : 'admin')) }] : []),
                        { label: m.userId === me ? 'Leave this space' : `Remove ${m.name}`, danger: true, onSelect: () => void attempt(async () => { await s.people.removeMember(me, x.id, m.userId); toast(m.userId === me ? `You left ${x.name}.` : `Removed ${m.name}.`); }) },
                      ]}><Icon name="more" /></Menu>
                    )}
                  </li>
                ))}
              </ul>
              {manages && (others.length
                ? <Menu className="button" label="Add a person" items={others.map((o) => ({ label: o.name, onSelect: () => void attempt(() => s.people.addMember(me, x.id, o.id)) }))}><Icon name="plus" size={18} />Add a person</Menu>
                : <p className="hint">Inviting people needs accounts, which this version does not have.</p>)}
            </section>
            <section>
              <h2>What this space shows</h2>
              {manages && <Toggle label="Tasks only" hint="Hides characters, coins, and the scene here for everyone. A good fit for work." checked={x.plain} onChange={(plain) => void attempt(() => s.people.updateSpace(me, x.id, { plain }))} />}
              {!manages && x.plain && <p className="hint">This space shows tasks only.</p>}
              {!x.plain && game && (
                <>
                  <Toggle label="Let members see my character" hint="They see your character and pet standing on the shared green. Never your coins, items, or personal tasks." checked={mine.membership.shareCharacter} onChange={(shareCharacter) => void attempt(() => s.people.updateSharing(me, x.id, { shareCharacter }))} />
                  <Toggle label="Include my level" checked={mine.membership.shareProgress} onChange={(shareProgress) => void attempt(() => s.people.updateSharing(me, x.id, { shareProgress }))} />
                </>
              )}
            </section>
          </>
        )}
      </div>
      {adding && (
        <Dialog title="New shared space" onClose={() => setAdding(false)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void attempt(() => s.people.createSpace(me, { name, kind, plain: kind === 'team' })).then((n) => { if (n) { setSpace(n.id); setAdding(false); toast(`Created ${n.name}.`); } }); }}>
            <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required autoFocus /></Field>
            <Choice label="Used for" value={kind} options={KINDS} onChange={setKind} wrap />
            {kind === 'team' && <p className="hint">Team spaces start with tasks only. You can change that later.</p>}
            <div className="actions"><button type="button" className="button" onClick={() => setAdding(false)}>Cancel</button><button type="submit" className="button primary">Create space</button></div>
          </form>
        </Dialog>
      )}
    </>
  );
}

export function MorePage() {
  const { game, session } = useApp();
  return (
    <>
      <PageHead title="More" />
      <ul className="list-links">
        {([['upcoming', 'Upcoming', 'upcoming'], ['completed', 'Completed', 'done'], ...(game ? [['wardrobe', 'Wardrobe', 'wardrobe'], ['character', 'Appearance', 'heart']] : []), ['spaces', 'Spaces', 'people'], ['settings', 'Settings', 'settings']] as [string, string, 'upcoming'][]).map(([p, n, i]) => <li key={p}><a className="list-link" href={href(p)}><Icon name={i} /><span>{n}</span></a></li>)}
      </ul>
      {session.mode === 'demo' && <p className="hint">You are looking at demo data. <a href={href('settings', 'data')}>Start your own</a></p>}
    </>
  );
}

export const Missing = () => <><PageHead title="Page not found" /><Empty title="There is nothing at this address." action={<a className="button" href={href('today')}>Go to Today</a>} /></>;
