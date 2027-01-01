import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { DeviceServices, SharedServices } from '../services/api.ts';
import type { AppData } from '../services/load.ts';
import { Editor, FormStopped, reopened, UNSAVED } from './components/Editor.tsx';
import { Guard } from './components/Guard.tsx';
import { APP_NAME, Shell, Toasts } from './components/Shell.tsx';
import { CharacterPage } from './pages/CharacterPage.tsx';
import { AdventurePage, ShopPage, WardrobePage } from './pages/GamePages.tsx';
import { GameOff, Missing, MorePage } from './pages/SharedPages.tsx';
import { AllPage, CompletedPage, InboxPage, ListPage, ListsPage, TodayPage, UpcomingPage } from './pages/TaskPages.tsx';
import { go, useRoute } from './router.ts';
import { AppProvider, useApp, useToasts, type EditTarget, type KeptForm, type Link } from './state.tsx';

export type Pages = Record<string, { title: string; Page: () => React.JSX.Element }>;

/** The pages both builds have. Each adds its own Settings and Spaces. */
const PAGES: Pages = {
  today: { title: 'Today', Page: TodayPage }, upcoming: { title: 'Upcoming', Page: UpcomingPage }, inbox: { title: 'Inbox', Page: InboxPage }, lists: { title: 'Lists', Page: ListsPage },
  list: { title: 'List', Page: ListPage }, all: { title: 'All tasks', Page: AllPage }, completed: { title: 'Completed', Page: CompletedPage },
  adventure: { title: 'Adventure', Page: AdventurePage }, shop: { title: 'Shop', Page: ShopPage }, wardrobe: { title: 'Wardrobe', Page: WardrobePage }, character: { title: 'Appearance', Page: CharacterPage },
  more: { title: 'More', Page: MorePage },
};
const GAME_PAGES = new Set(['adventure', 'shop', 'wardrobe', 'character']);

/** The parts of the frame that outlive a change of person or a failed load. */
export function useFrame(data: AppData | null, pages: Pages) {
  const [target, setTarget] = useState<{ what: EditTarget; n: number; me: string; spaceId: string } | null>(null);
  const at = useRef<{ me: string; spaceId: string; tasks: AppData['space']['tasks'] } | null>(null);
  at.current = data && { me: data.session.actorId, spaceId: data.space.space.id, tasks: data.space.tasks };
  const edit = useCallback((what: EditTarget | null) => setTarget(what && at.current && { what: what.kept ? reopened(what.kept, what.kept.spaceId === at.current.spaceId ? at.current.tasks : null) : what, n: Date.now(), me: at.current.me, spaceId: what.spaceId ?? at.current.spaceId }), []);
  const { page } = useRoute();
  const toasts = useToasts();

  useEffect(() => { document.title = data ? `${{ ...PAGES, ...pages }[page]?.title ?? (page === 'welcome' ? 'Welcome' : 'Not found')} | ${APP_NAME}` : APP_NAME; window.scrollTo(0, 0); }, [page, !data]);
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
  return { target, edit, toasts, pages };
}

/** The app around whichever page is open, for a person whose data is loaded. */
export function Frame({ s, device, link, data, setSpace, frame: { target, edit, toasts, pages }, banner }: { s: SharedServices; device?: DeviceServices; link?: Link; data: AppData; setSpace: (id: string) => void; frame: ReturnType<typeof useFrame>; banner?: ReactNode }) {
  const { page } = useRoute();
  // What someone was typing when the page closed, the session ended, or the screen stopped working comes back as they left it.
  // No form opens before that, because a fresh one would take the place of what was kept.
  const [ready, setReady] = useState(!link);
  useEffect(() => {
    setReady(true);
    if (!link) return;
    let kept = link.typed.get('editor') as KeptForm | undefined;
    // Its own request waits or was settled. Opening the form as well would invite saving it twice.
    if (kept?.sent && link.knows(kept.sent)) { link.typed.set('editor', null); edit(null); kept = undefined; }
    if (!kept) {
      // A save that was refused when its form was gone.
      const [first, ...rest] = (link.typed.get(UNSAVED) as KeptForm[] | undefined) ?? [];
      if (!first) return;
      // Taken out first, because the browser may not have room for both. Put back when it has no room for this one either.
      link.typed.set(UNSAVED, rest.length ? rest : null);
      link.typed.set('editor', first);
      if (!link.typed.get('editor')) link.typed.set(UNSAVED, [first, ...rest]);
      kept = first;
    }
    edit({ kind: 'new', spaceId: kept.spaceId, kept });
  }, []);
  const open = target && target.me === data.session.actorId && target.spaceId === data.space.space.id ? target : null;
  const editor = open && <Editor key={open.n} target={open.what} onClose={() => edit(null)} />;
  // A form that cannot be drawn must not take the app with it, or its text would do so again on every page.
  const form = open && link ? <Guard place={String(open.n)} fallback={<FormStopped had={open.what.kept} onClose={() => edit(null)} />}>{editor}</Guard> : editor;
  return (
    <AppProvider key={data.session.actorId} s={s} device={device} link={link} data={data} setSpace={setSpace} edit={edit} toast={toasts.toast}>
      <Shell banner={banner}><Page name={page} pages={pages} /></Shell>{ready && form}<Toasts list={toasts.list} drop={toasts.drop} />
    </AppProvider>
  );
}

function Page({ name, pages }: { name: string; pages: Pages }) {
  const { gameHere } = useApp();
  const all = { ...PAGES, ...pages };
  const Found = name === 'welcome' ? TodayPage : !Object.hasOwn(all, name) ? Missing : GAME_PAGES.has(name) && !gameHere ? GameOff : all[name]!.Page;
  return <Found />;
}
