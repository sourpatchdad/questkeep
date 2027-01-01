import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { APP_NAME } from '../ui/components/Shell.tsx';
import { Guard } from '../ui/components/Guard.tsx';
import { Mark } from '../ui/components/Sprite.tsx';
import { Frame, useFrame, type Pages } from '../ui/Frame.tsx';
import { FirstCharacter } from '../ui/pages/CharacterPage.tsx';
import { go, useRoute } from '../ui/router.ts';
import { useAppData, useFirstCharacter, useMedia, type Link } from '../ui/state.tsx';
import { AccountPage, PeoplePage, ServerContext, SettingsPage } from './AccountPages.tsx';
import { Banner } from './Banner.tsx';
import { Door } from './Door.tsx';
import { http } from './http.ts';
import { outbox } from './outbox.ts';
import { SpacesPage } from './SpacesPage.tsx';
import { connect, type Server, type Status } from './server.ts';
import { finishLeaving, stillIn, typedText } from './typed.ts';
import type * as wire from './wire.ts';

const ask = http();
type SignedIn = wire.SessionAnswer & { me: wire.Me };
type Where = { at: 'starting' } | { at: 'away' } | { at: 'old' } | { at: 'door'; said?: string } | { at: 'in'; session: SignedIn };

const PAGES: Pages = {
  settings: { title: 'Settings', Page: SettingsPage }, spaces: { title: 'Spaces', Page: SpacesPage },
  account: { title: 'Your account', Page: AccountPage }, people: { title: 'People', Page: PeoplePage },
};
/** Which data this device saw last. A restored server has other data, and people have to hear about that. */
const EPOCH = 'questkeep.epoch';

export function ServerApp() {
  const [trial, setTrial] = useState(false);
  return <>
    {trial && <aside className="trial" aria-label="Trial"><p><b>This is a trial.</b> Everything here will be deleted. Use made-up tasks only.</p></aside>}
    <Rooms heard={(s) => setTrial(s.trial)} />
  </>;
}

function Rooms({ heard }: { heard: (s: wire.SessionAnswer) => void }) {
  const [where, setWhere] = useState<Where>({ at: 'starting' });
  const night = useMedia('(prefers-color-scheme: dark)'), hear = useRef(heard);
  useEffect(() => { if (where.at !== 'in') document.documentElement.dataset.theme = night ? 'dark' : 'light'; }, [night, where.at]);
  const start = useCallback(async () => {
    const r = await ask<wire.SessionAnswer>('GET', '/session');
    if (r.got === 'answer') finishLeaving(sessionStorage, outbox(localStorage), r.value.me?.id ?? null);
    if (r.got === 'answer') hear.current(r.value);
    if (r.got === 'answer') setWhere(r.value.me ? { at: 'in', session: r.value as SignedIn } : { at: 'door' });
    else setWhere({ at: r.got === 'refusal' && r.code === 'update-needed' ? 'old' : 'away' });
  }, []);
  useEffect(() => { void start(); }, [start]);
  useEffect(() => {
    if (where.at !== 'away') return;
    const t = setInterval(() => void start(), 5_000), now = () => void start();
    addEventListener('online', now);
    return () => { clearInterval(t); removeEventListener('online', now); };
  }, [where.at, start]);
  // A link to join or to choose a new password is for whoever holds it, also on a device where someone is signed in.
  const [link, setLink] = useState(() => (/^\/(join|recover)$/.exec(location.pathname)?.[1] as 'join' | 'recover' | undefined) ?? null);
  const enter = (session: SignedIn, first: boolean) => {
    // The token has done its work, so it leaves the address and the history.
    history.replaceState(null, '', first ? '/#/welcome' : location.pathname === '/' ? location.href : '/');
    setLink(null);
    setWhere({ at: 'in', session });
  };
  const stopped = useCallback((code: 'signed-out' | 'update-needed', said?: string) => {
    if (code === 'update-needed') return setWhere({ at: 'old' });
    const asked = finishLeaving(sessionStorage, outbox(localStorage), null);
    setWhere({ at: 'door', ...(said && !asked ? { said } : {}) });
  }, []);

  if (where.at === 'starting') return <div className="cover" aria-busy="true"><Mark scale={3} /></div>;
  if (where.at === 'old') return <Cover title="Questkeep was updated"><p>Reload to go on. Anything you typed here is kept, and so is any change that was still being checked.</p><button type="button" className="button primary" onClick={() => location.reload()}>Reload</button></Cover>;
  if (where.at === 'away') return <Away retry={() => void start()} />;
  if (link || where.at === 'door') {
    return <Door ask={ask} link={link} said={where.at === 'door' ? where.said : undefined} someone={where.at === 'in' ? where.session.me.name : null} onIn={enter} leave={() => { history.replaceState(null, '', '/'); setLink(null); }} />;
  }
  return <SignedInApp key={`${where.session.me.id} ${where.session.csrf}`} session={where.session} stopped={stopped} />;
}

const Cover = ({ title, children }: { title: string; children: ReactNode }) => {
  const top = useRef<HTMLHeadingElement>(null);
  useEffect(() => top.current?.focus(), []);
  return <main className="cover trouble"><Mark scale={3} /><h1 ref={top} tabIndex={-1}>{title}</h1>{children}</main>;
};
const Away = ({ retry }: { retry: () => void }) => (
  <Cover title={`${APP_NAME} is not answering`}>
    <p>This device may be offline, or the computer Questkeep runs on may be off. This page tries again every few seconds. Anything you already saved is safe.</p>
    <button type="button" className="button primary" onClick={retry}>Try again</button>
  </Cover>
);

function SignedInApp({ session, stopped }: { session: SignedIn; stopped: (code: 'signed-out' | 'update-needed', said?: string) => void }) {
  const [server, setServer] = useState<Server | null>(null);
  const [version, setVersion] = useState(0);
  const [status, setStatus] = useState<Status>({ connected: true, heard: 0, waiting: [] });
  const [restored, setRestored] = useState(() => { const had = localStorage.getItem(EPOCH); return !!had && had !== session.epoch; });
  // A full store costs the notice after a restore. The server refuses old changes either way.
  const saw = (epoch: string) => { try { localStorage.setItem(EPOCH, epoch); } catch { /* Nothing else depends on it. */ } };
  useEffect(() => {
    const box = outbox(localStorage);
    if (!localStorage.getItem(EPOCH)) saw(session.epoch);
    const c = connect({
      ask, session, box, told: {
        data: () => setVersion((v) => v + 1),
        status: () => { const next = c.status(); setStatus((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next)); },
        restored: () => setRestored(true), stopped,
        known: () => stillIn(sessionStorage),
      },
    });
    const lost = () => c.lost(), now = () => void c.poll(), seen = () => { if (!document.hidden) void c.poll(); }, heard = (e: StorageEvent) => { if (box.isMine(e.key)) c.heard(); };
    addEventListener('offline', lost); addEventListener('online', now); addEventListener('focus', now); addEventListener('storage', heard);
    document.addEventListener('visibilitychange', seen);
    setServer(c);
    // What waited before the page opened has to be known before a form offers its text again.
    setStatus(c.status());
    void c.poll();
    return () => {
      c.close();
      removeEventListener('offline', lost); removeEventListener('online', now); removeEventListener('focus', now); removeEventListener('storage', heard);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [session, stopped]);
  if (!server) return <div className="cover" aria-busy="true"><Mark scale={3} /></div>;
  return <Opened {...{ session, server, version, status, stopped }} restored={restored} seen={() => { saw(server.epoch()); setRestored(false); }} />;
}

function Opened({ session, server, version, status, restored, seen, stopped }: { session: SignedIn; server: Server; version: number; status: Status; restored: boolean; seen: () => void; stopped: (code: 'signed-out', said?: string) => void }) {
  const s = server.services, me = session.me.id;
  const { loaded, setSpace, retry } = useAppData(s, version);
  const data = loaded.state === 'ready' ? loaded.data : null;
  const frame = useFrame(data, PAGES);
  const { page } = useRoute();
  const first = useFirstCharacter(page, data);
  const typed = useMemo(() => typedText(sessionStorage, me), [me]);
  const link = useMemo<Link>(() => ({ connected: status.connected, unsettled: new Map(status.waiting.flatMap((w) => w.touches.map((t) => [t, w.step] as const))), waiting: new Map(status.waiting.map((w) => [w.key, w.step])), knows: server.saver.knows, epoch: server.epoch, typed }), [status, server, typed]);
  // The text is kept through a reload, but not once the tab is closed, and the browser does not say which one this is.
  useEffect(() => {
    const warn = (e: Event) => { if (typed.any()) e.preventDefault(); };
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [typed]);
  const context = useMemo(() => ({ server, status, session, typed, left: () => stopped('signed-out') }), [server, status, session, typed, stopped]);
  // What to do about a save without an answer is offered at the top of every other page, and not on this one.
  const elsewhere = page === 'welcome' && status.waiting.some((w) => w.touches.includes('character') && (w.step === 'choose' || (w.long && status.connected)));
  useEffect(() => { if (elsewhere) go('today'); }, [elsewhere]);

  if (loaded.state === 'loading') return <div className="cover" aria-busy="true"><Mark scale={3} /></div>;
  if (!data) return <Away retry={retry} />;
  const banner = <Banner restored={restored} seen={seen} />;
  if (first) {
    return <FirstCharacter save={(v) => s.people.saveCharacter(me, v)} name={data.user.name.slice(0, 24)} problem={link.unsettled.has('character') ? 'Checking whether your character was saved. This page goes on by itself.' : status.connected ? undefined : 'Not connected. Changes cannot be saved right now.'} />;
  }
  return (
    <Guard place={page} fallback={<Cover title="This screen stopped working"><p>Your tasks are on the server and are not affected. Reload to carry on.</p><button type="button" className="button primary" onClick={() => location.reload()}>Reload</button></Cover>}>
      <ServerContext value={context}><Frame s={s} link={link} data={data} setSpace={setSpace} frame={frame} banner={banner} /></ServerContext>
    </Guard>
  );
}
