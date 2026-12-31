import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { DeviceServices, SharedServices } from '../services/api.ts';
import type { AppData } from '../services/load.ts';
import { Editor } from './components/Editor.tsx';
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
  const at = useRef<{ me: string; spaceId: string } | null>(null);
  at.current = data && { me: data.session.actorId, spaceId: data.space.space.id };
  const edit = useCallback((what: EditTarget | null) => setTarget(what && at.current && { what, n: Date.now(), me: at.current.me, spaceId: what.spaceId ?? at.current.spaceId }), []);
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
  // What someone was typing when the page closed or the session ended comes back as they left it.
  useEffect(() => {
    const kept = link?.typed.get('editor') as KeptForm | undefined;
    if (!kept) return;
    const { tasks } = data.space, id = kept.taskId ?? kept.newId, task = tasks.find((t) => t.id === id);
    // One that was already on its way is among the waiting changes, or arrived. Opening it as well would invite saving it twice.
    const arrived = kept.taskId ? !task || task.version !== kept.expect?.task : !!task;
    if (kept.sent && (link!.unsettled.has(`task:${id}`) || arrived)) return link!.typed.set('editor', null);
    edit(kept.taskId && task ? { kind: 'task', taskId: kept.taskId, spaceId: kept.spaceId, kept } : { kind: 'new', draft: kept.scope === 'one' && kept.one ? kept.one : kept.series, only: true, spaceId: kept.spaceId, kept: { ...kept, taskId: null, scope: 'series', series: kept.scope === 'one' && kept.one ? kept.one : kept.series, one: null, tags: { ...kept.tags, series: kept.tags[kept.scope] } } });
  }, []);
  return (
    <AppProvider key={data.session.actorId} s={s} device={device} link={link} data={data} setSpace={setSpace} edit={edit} toast={toasts.toast}>
      <Shell banner={banner}><Page name={page} pages={pages} /></Shell>{target && target.me === data.session.actorId && target.spaceId === data.space.space.id && <Editor key={target.n} target={target.what} onClose={() => edit(null)} />}<Toasts list={toasts.list} drop={toasts.drop} />
    </AppProvider>
  );
}

function Page({ name, pages }: { name: string; pages: Pages }) {
  const { gameHere } = useApp();
  const all = { ...PAGES, ...pages };
  const Found = name === 'welcome' ? TodayPage : !Object.hasOwn(all, name) ? Missing : GAME_PAGES.has(name) && !gameHere ? GameOff : all[name]!.Page;
  return <Found />;
}
