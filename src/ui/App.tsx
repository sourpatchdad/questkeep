import { useCallback, useEffect, useMemo, useState } from 'react';
import { STARTER_LOOK } from '../art/character/starter.ts';
import { StorageError } from '../data/db.ts';
import { DomainError } from '../domain/errors.ts';
import { openServices, type Services } from '../services/index.ts';
import { Guard } from './components/Guard.tsx';
import { BackupPicker, RestoreDialog } from './components/Restore.tsx';
import { APP_NAME } from './components/Shell.tsx';
import { Mark } from './components/Sprite.tsx';
import { Frame, useFrame, type Pages } from './Frame.tsx';
import { FirstCharacter } from './pages/CharacterPage.tsx';
import { SettingsPage, SpacesPage } from './pages/SettingsPages.tsx';
import { Trouble, type Problem } from './pages/Trouble.tsx';
import { go, useRoute } from './router.ts';
import { useAppData, useFirstCharacter, useMedia } from './state.tsx';
import { World } from './world/World.tsx';

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function App() {
  const [services, setServices] = useState<Services | null>(null);
  const [version, setVersion] = useState(0);
  const [trouble, setTrouble] = useState<Problem | null>(null);
  const { page } = useRoute();
  const start = useCallback(async (setAside = false) => {
    setTrouble(null);
    try {
      setServices(await openServices(() => setVersion((v) => v + 1), { setAside, waiting: () => setTrouble('waiting'), lost: () => setTrouble('lost'), closed: () => setTrouble('closed') }));
      setTrouble(null);
    } catch (e) {
      console.error(e);
      setTrouble(e instanceof StorageError ? e.trouble : 'unavailable');
    }
  }, []);
  useEffect(() => { void start(); }, [start]);
  if (trouble) return <Trouble problem={trouble} retry={trouble === 'lost' || trouble === 'closed' || trouble === 'newer' ? undefined : () => void start()} setAside={trouble === 'damaged' ? () => start(true) : undefined} />;
  return services ? <Guard place={page} fallback={<Trouble problem="crash" s={services} setAside={services.session.setAside} />}><Opened s={services} version={version} /></Guard> : <div className="cover" aria-busy="true"><Mark scale={3} /></div>;
}

const PAGES: Pages = { settings: { title: 'Settings', Page: SettingsPage }, spaces: { title: 'Spaces', Page: SpacesPage } };

function Opened({ s, version }: { s: Services; version: number }) {
  const { loaded, setSpace, retry } = useAppData(s, version);
  const data = loaded.state === 'ready' ? loaded.data : null;
  const frame = useFrame(data, PAGES);
  const { page } = useRoute();
  const first = useFirstCharacter(page, data);
  if (loaded.state === 'loading') return <div className="cover" aria-busy="true"><Mark scale={3} /></div>;
  if (loaded.state === 'failed') return <Trouble problem="unread" retry={retry} s={s} setAside={s.session.setAside} />;
  if (loaded.state === 'damaged') return <Trouble problem="inconsistent" detail={loaded.reason} retry={retry} s={s} setAside={s.session.setAside} />;
  if (!data) return <Welcome s={s} />;
  const me = data.session.actorId;
  // The character comes last, because the page goes on once it is there.
  if (first) return <FirstCharacter save={async (v) => { await s.people.updateSettings(me, { name: v.name }); await s.people.saveCharacter(me, v); }} />;
  return <Frame s={s} device={s} data={data} setSpace={setSpace} frame={frame} />;
}

function Welcome({ s }: { s: Services }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [backup, setBackup] = useState<string | null>(null);
  const still = useMedia('(prefers-reduced-motion: reduce)');
  const night = useMedia('(prefers-color-scheme: dark)');
  useEffect(() => { document.documentElement.dataset.theme = night ? 'dark' : 'light'; }, [night]);
  const actors = useMemo(() => [{ id: 'guide', look: STARTER_LOOK, loadout: { mainHand: 'walking-staff' }, pet: 'pet-dog' }], []);
  const begin = async (demo: boolean) => {
    setBusy(true);
    setProblem('');
    try {
      if (demo) { await s.session.startDemo(zone()); go('today'); } else { await s.session.startOwn(zone()); go('welcome'); }
    } catch (e) {
      console.error(e);
      setProblem(e instanceof DomainError ? e.message : 'That did not work, and nothing was saved. Try again.');
    }
    setBusy(false);
  };
  return (
    <main className="welcome">
      <div className="welcome-text">
        <div className="brand"><Mark scale={3} /><span>{APP_NAME}</span></div>
        <h1>Finish real tasks. Watch your little world grow.</h1>
        <p>Keep track of what you need to do, including things that repeat in odd ways, like every third Tuesday. Each one you finish earns coins for your character’s hats, pets, and garden.</p>
        <div className="actions">
          <button type="button" className="button primary large" disabled={busy} onClick={() => void begin(false)}>Create my character</button>
          <button type="button" className="button large" disabled={busy} onClick={() => void begin(true)}>Look around the demo</button>
        </div>
        {problem && <p className="problem" role="alert">{problem}</p>}
        <p className="hint">No account needed. Everything stays in this browser.</p>
        <BackupPicker label="I have a backup file" className="text-button" onPick={setBackup} />
        {backup !== null && <RestoreDialog s={s} text={backup} replacing="nothing" onClose={() => setBackup(null)} onDone={() => { setBackup(null); go('today'); }} />}
      </div>
      <World className="welcome-world" label="A pixel-art cottage in a clearing, with a traveler and a dog outside." actors={actors} decor={['decor-bench', 'decor-planter', 'decor-lantern-post']} night={night} still={still} anchor={0.66} />
    </main>
  );
}
