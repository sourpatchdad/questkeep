import { useEffect, useState } from 'react';
import type { RecoveryCopy } from '../../data/db.ts';
import type { Role, SpaceKind } from '../../domain/types.ts';
import { Icon } from '../components/Icon.tsx';
import { Choice, Dialog, Field, Menu, Toggle } from '../components/kit.tsx';
import { BackupPicker, RestoreDialog } from '../components/Restore.tsx';
import { PageHead } from '../components/Shell.tsx';
import { saveFile } from '../files.ts';
import { notificationPermission, type Permission } from '../notify.ts';
import { go, href, useRoute } from '../router.ts';
import { useApp } from '../state.tsx';
import { deviceZone, DisplaySettings, KeyboardHelp, useSettings } from './SharedPages.tsx';

const PERMISSION: Record<Permission, string> = {
  granted: 'This browser allows notifications.', denied: 'This browser is blocking notifications. Allow them in the site settings, then come back.',
  default: 'Turning this on asks your browser for permission.', unsupported: 'This browser does not support notifications. Reminders still show in the app.',
};

export function SettingsPage() {
  const app = useApp();
  const { user, s, me, attempt, toast, session } = app, device = app.device!;
  const { id } = useRoute();
  const [permission, setPermission] = useState(notificationPermission);
  const [confirm, setConfirm] = useState<'demo' | 'own' | null>(null);
  // Starts with you, so the row has its full height and nothing below it moves under a finger when the others load.
  const [people, setPeople] = useState<{ id: string; name: string }[]>([{ id: me, name: user.name }]);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [copies, setCopies] = useState<Omit<RecoveryCopy, 'text'>[]>([]);
  useEffect(() => { device.backup.copies().then(setCopies, () => setCopies([])); }, [device, app]);
  const { st, set } = useSettings();
  useEffect(() => { if (session.mode === 'demo') void device.session.demoPeople().then(setPeople); }, [device, session]);
  useEffect(() => { if (id) document.getElementById(`set-${id}`)?.scrollIntoView(); }, [id]);

  const notify = async (on: boolean) => {
    if (on && notificationPermission() === 'default') await Notification.requestPermission();
    setPermission(notificationPermission());
    set({ browserNotifications: on && notificationPermission() === 'granted' });
  };
  const download = () => void attempt(async () => saveFile(await device.backup.exportAll(), 'backup', s.clock.now()));

  return (
    <>
      <PageHead title="Settings" />
      <div className="settings">
        <DisplaySettings />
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
            <Choice label="View as" value={me} options={people} wrap onChange={(p) => void attempt(async () => { await device.session.actAs(p); toast(`You are looking as ${people.find((x) => x.id === p)?.name}.`, { fresh: true }); go('today'); })} />
          </section>
        )}
        <section id="set-data">
          <h2>Your data</h2>
          <p className="hint">Everything is stored in this browser on this device. Clearing site data erases it, so keep a backup if it matters.</p>
          <div className="actions">
            <button type="button" className="button" onClick={download}>Download backup</button>
            <BackupPicker label="Restore from backup" onPick={setRestoring} />
          </div>
          <div className="actions">
            <button type="button" className="button" onClick={() => setConfirm('demo')}>{session.mode === 'demo' ? 'Reset the demo' : 'Load the demo'}</button>
            <button type="button" className="button danger" onClick={() => setConfirm('own')}>{session.mode === 'demo' ? 'Start your own' : 'Erase and start over'}</button>
          </div>
          {/* Last, because it loads after the page and would push the buttons down. */}
          {copies.length > 0 && (
            <ul className="copies">
              {copies.map((c) => (
                <li key={c.id}>
                  <span>Your data from {new Date(c.savedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: user.timezone })}<small className="hint">{c.id === 'upgrade' ? 'Set aside before an update.' : 'Set aside before it was replaced.'}</small></span>
                  <Menu className="button small" label={`Copy ${c.id === 'upgrade' ? 'from before the update' : 'from before it was replaced'}`} items={[
                    { label: 'Put this back', onSelect: () => void attempt(async () => setRestoring(await device.backup.copyText(c.id))) },
                    { label: 'Download', onSelect: () => void attempt(async () => saveFile(await device.backup.copyText(c.id), 'copy', c.savedAt)) },
                    { label: 'Delete this copy', danger: true, onSelect: () => void attempt(async () => { await device.backup.dropCopy(c.id); toast('Copy deleted.'); }) },
                  ]}>Options</Menu>
                </li>
              ))}
            </ul>
          )}
        </section>
        <KeyboardHelp />
      </div>
      {restoring !== null && <RestoreDialog s={device} text={restoring} replacing={session.mode} onClose={() => setRestoring(null)} onDone={() => { setRestoring(null); toast('Backup restored.', { fresh: true }); }} />}
      {confirm && (
        <Dialog title={confirm === 'demo' ? (session.mode === 'demo' ? 'Reset the demo?' : 'Load the demo?') : 'Start over?'} onClose={() => setConfirm(null)}>
          <div className="stack">
            <p>{confirm === 'demo'
              ? session.mode === 'own' ? 'This opens the demo in place of your data. Your data is set aside here, and you can put it back from Your data.' : 'This puts the demo back to how it began.'
              : session.mode === 'own' ? 'This erases every task, coin, and item in this browser, along with any copies set aside here. Download a backup first if you want to keep anything.' : `This clears the demo and takes you to character creation.${copies.length ? ' Copies set aside here stay.' : ''}`}</p>
            <div className="actions"><button type="button" className="button" onClick={() => setConfirm(null)}>Cancel</button>
              <button type="button" className="button danger" onClick={() => void attempt(async () => { if (confirm === 'demo') { await device.session.startDemo(deviceZone(), { replace: true }); toast('The demo is reset.', { fresh: true }); go('today'); } else { await device.session.startOwn(deviceZone(), { replace: true }); toast('This is a fresh start.', { fresh: true }); go('welcome'); } setConfirm(null); })}>{confirm === 'demo' ? 'Replace with the demo' : 'Erase and start'}</button></div>
          </div>
        </Dialog>
      )}
    </>
  );
}

const ROLE: Record<Role, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' };
const KINDS: { id: Exclude<SpaceKind, 'personal'>; name: string }[] = [{ id: 'household', name: 'Household' }, { id: 'team', name: 'Team or workplace' }, { id: 'group', name: 'Other group' }];

export function SpacesPage() {
  const { space, spaces, setSpace, s, me, attempt, toast, gameHere, ...app } = useApp(), device = app.device!;
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Exclude<SpaceKind, 'personal'>>('household');
  const [others, setOthers] = useState<{ id: string; name: string }[]>([]);
  const x = space.space, mine = space.me;
  const shared = x.kind !== 'personal', manages = mine.role !== 'member';
  useEffect(() => { void device.people.addable(me, x.id).then(setOthers); }, [device, me, x.id, space]);
  return (
    <>
      <PageHead title="Spaces" sub="Keep personal, home, and work tasks apart" />
      <ul className="list-links">
        {spaces.map((y) => <li key={y.id}><button type="button" className="list-link" aria-current={y.id === x.id ? 'true' : undefined} onClick={() => setSpace(y.id)}><span className={`space-dot space-${y.kind}`} /><span>{y.name}</span><small>{y.kind === 'personal' ? 'Only you' : ROLE[y.role]}</small></button></li>)}
      </ul>
      <div className="actions"><button type="button" className="button" onClick={() => { setName(''); setAdding(true); }}><Icon name="plus" size={18} />New shared space</button></div>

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
                ? <Menu className="button" label="Add a person" items={others.map((o) => ({ label: o.name, onSelect: () => void attempt(() => device.people.addMember(me, x.id, o.id)) }))}><Icon name="plus" size={18} />Add a person</Menu>
                : <p className="hint">Inviting people needs accounts, which this version does not have.</p>)}
            </section>
            <section>
              <h2>What this space shows</h2>
              {manages && <Toggle label="Tasks only" hint="Hides characters, coins, and the scene here for everyone. A good fit for work." checked={x.plain} onChange={(plain) => void attempt(() => s.people.updateSpace(me, x.id, { plain }))} />}
              {!manages && x.plain && <p className="hint">This space shows tasks only.</p>}
              {gameHere && (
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
