import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { STARTER_LOOK } from '../art/character/starter.ts';
import { StorageError } from '../data/db.ts';
import { DomainError } from '../domain/errors.ts';
import { openServices, type Services } from '../services/index.ts';
import { Editor } from './components/Editor.tsx';
import { BackupPicker, RestoreDialog } from './components/Restore.tsx';
import { APP_NAME, Shell, Toasts } from './components/Shell.tsx';
import { Mark } from './components/Sprite.tsx';
import { CharacterForm, CharacterPage } from './pages/CharacterPage.tsx';
import { AdventurePage, ShopPage, WardrobePage } from './pages/GamePages.tsx';
import { GameOff, Missing, MorePage, SettingsPage, SpacesPage } from './pages/SettingsPages.tsx';
import { AllPage, CompletedPage, InboxPage, ListPage, ListsPage, TodayPage, UpcomingPage } from './pages/TaskPages.tsx';
import { Guard, Trouble, type Problem } from './pages/Trouble.tsx';
import { go, useRoute } from './router.ts';
import { AppProvider, useApp, useAppData, useMedia, useToasts, type EditTarget } from './state.tsx';
import { World } from './world/World.tsx';

const PAGES: Record<string, () => React.JSX.Element> = {
  today: TodayPage, upcoming: UpcomingPage, inbox: InboxPage, lists: ListsPage, list: ListPage, all: AllPage, completed: CompletedPage,
  adventure: AdventurePage, shop: ShopPage, wardrobe: WardrobePage, character: CharacterPage, settings: SettingsPage, spaces: SpacesPage, more: MorePage,
};
const GAME_PAGES = new Set(['adventure', 'shop', 'wardrobe', 'character']);
const TITLES: Record<string, string> = { today: 'Today', upcoming: 'Upcoming', inbox: 'Inbox', lists: 'Lists', list: 'List', all: 'All tasks', completed: 'Completed', adventure: 'Adventure', shop: 'Shop', wardrobe: 'Wardrobe', character: 'Appearance', settings: 'Settings', spaces: 'Spaces', more: 'More' };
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
  return services ? <Guard place={page} s={services}><Opened s={services} version={version} /></Guard> : <div className="cover" aria-busy="true"><Mark scale={3} /></div>;
}

function Opened({ s, version }: { s: Services; version: number }) {
  const { loaded, setSpace, retry } = useAppData(s, version);
  const data = loaded.state === 'ready' ? loaded.data : null;
  const [target, setTarget] = useState<{ what: EditTarget; n: number; me: string; spaceId: string } | null>(null);
  const at = useRef<{ me: string; spaceId: string } | null>(null);
  at.current = data && { me: data.session.actorId, spaceId: data.space.space.id };
  const edit = useCallback((what: EditTarget | null) => setTarget(what && at.current && { what, n: Date.now(), me: at.current.me, spaceId: what.spaceId ?? at.current.spaceId }), []);
  const { page } = useRoute();
  const toasts = useToasts();

  useEffect(() => { document.title = data ? `${TITLES[page] ?? 'Not found'} | ${APP_NAME}` : APP_NAME; window.scrollTo(0, 0); }, [page, !data]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || document.querySelector('dialog[open]') || (document.activeElement as HTMLElement | null)?.matches('input:not([type=checkbox]):not([type=radio]), textarea, select')) return;
      const box = document.querySelector<HTMLInputElement>('input[type=search]');
      e.preventDefault();
      if (box) box.focus(); else { sessionStorage.setItem('questkeep.search', '1'); go('all'); }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  if (loaded.state === 'loading') return <div className="cover" aria-busy="true"><Mark scale={3} /></div>;
  if (loaded.state === 'failed') return <Trouble problem="unread" retry={retry} s={s} setAside={s.session.setAside} />;
  if (loaded.state === 'damaged') return <Trouble problem="inconsistent" detail={loaded.reason} retry={retry} s={s} setAside={s.session.setAside} />;
  if (!data) return <Welcome s={s} />;
  if (page === 'welcome' && !data.character) return <FirstCharacter s={s} me={data.session.actorId} />;
  return (
    <AppProvider key={data.session.actorId} s={s} data={data} setSpace={setSpace} edit={edit} toast={toasts.toast}>
      <Shell><Page name={page} /></Shell>{target && target.me === data.session.actorId && target.spaceId === data.space.space.id && <Editor key={target.n} target={target.what} onClose={() => setTarget(null)} />}<Toasts list={toasts.list} drop={toasts.drop} />
    </AppProvider>
  );
}

function Page({ name }: { name: string }) {
  const { gameHere } = useApp();
  const Found = name === 'welcome' ? TodayPage : !Object.hasOwn(PAGES, name) ? Missing : GAME_PAGES.has(name) && !gameHere ? GameOff : PAGES[name]!;
  return <Found />;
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

function FirstCharacter({ s, me }: { s: Services; me: string }) {
  const save = async (v: Parameters<typeof s.people.saveCharacter>[1]) => { await s.people.saveCharacter(me, v); await s.people.updateSettings(me, { name: v.name }); go('today'); };
  return (
    <main className="first">
      <header><div className="brand"><Mark /><span>{APP_NAME}</span></div><h1>Create your character</h1><p>Everything here is free, and you can change it any time.</p></header>
      <CharacterForm first onDone={save} onSkip={() => void save({ name: 'Traveler', pronouns: '', appearance: STARTER_LOOK })} />
    </main>
  );
}
