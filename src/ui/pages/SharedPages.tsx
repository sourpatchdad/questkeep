import { Icon } from '../components/Icon.tsx';
import { Choice, Empty, Field, Toggle } from '../components/kit.tsx';
import { PageHead } from '../components/Shell.tsx';
import { href } from '../router.ts';
import { useApp } from '../state.tsx';

/* Pages and settings that are the same wherever the data lives. */

const ZONES = Intl.supportedValuesOf('timeZone');
export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Save settings, one press at a time. */
export function useSettings() {
  const { s, me, attempt, user } = useApp();
  return { st: user.settings, set: (p: Parameters<typeof s.people.updateSettings>[1]) => void attempt(() => s.people.updateSettings(me, p)) };
}

export function DisplaySettings() {
  const { user } = useApp();
  const { st, set } = useSettings();
  return (
    <section>
      <h2>Display</h2>
      <Choice label="Theme" value={st.theme} options={[{ id: 'system', name: 'Match device' }, { id: 'light', name: 'Light' }, { id: 'dark', name: 'Dark' }]} onChange={(theme) => set({ theme })} />
      <Toggle label="Character and rewards" hint="Off leaves only tasks. Coins and XP still add up quietly, so nothing is lost if you turn it back on." checked={st.game} onChange={(game) => set({ game })} />
      <Toggle label="Reduce motion" hint="Holds the scene still. Your device setting is respected either way." checked={st.reduceMotion} onChange={(reduceMotion) => set({ reduceMotion })} />
      <Field label="Time zone" hint={deviceZone() === user.timezone ? undefined : `This device is set to ${deviceZone().replaceAll('_', ' ')}.`}>
        <select value={user.timezone} onChange={(e) => set({ timezone: e.target.value })}>{[...new Set([user.timezone, ...ZONES])].map((z) => <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>)}</select>
      </Field>
    </section>
  );
}

export const KeyboardHelp = () => (
  <section>
    <h2>Keyboard</h2>
    <dl className="keys"><div><dt><kbd>N</kbd></dt><dd>Add a task</dd></div><div><dt><kbd>/</kbd></dt><dd>Search all tasks</dd></div><div><dt><kbd>Space</kbd></dt><dd>Finish the focused task</dd></div><div><dt><kbd>Enter</kbd></dt><dd>Open the focused task</dd></div><div><dt><kbd>Esc</kbd></dt><dd>Close a dialog or menu</dd></div><div><dt>Arrow keys</dt><dd>Walk in Adventure</dd></div></dl>
  </section>
);

export function MorePage() {
  const { gameHere: game, session } = useApp();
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

/** Shown at the shop, wardrobe, and other character pages when the person or the space keeps to tasks. */
export function GameOff() {
  const { game, space, spaces, setSpace } = useApp();
  const personal = spaces.find((x) => !x.plain);
  if (!game) return <><PageHead title="Character and rewards are off" /><Empty title="You are keeping to tasks." action={<a className="button" href={href('settings')}>Open Settings</a>}>Your character, coins, and items are saved. Turn them back on in Settings whenever you like.</Empty></>;
  return <><PageHead title={`${space.space.name} shows tasks only`} /><Empty title="Your character stays out of this space." action={personal && <button type="button" className="button" onClick={() => setSpace(personal.id)}>Switch to {personal.name}</button>}>The shop, wardrobe, and Adventure are in your other spaces.</Empty></>;
}

export const Missing = () => <><PageHead title="Page not found" /><Empty title="There is nothing at this address." action={<a className="button" href={href('today')}>Go to Today</a>} /></>;
