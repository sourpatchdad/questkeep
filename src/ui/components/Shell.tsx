import { useState, type ReactNode } from 'react';
import { findItem, SLOTS } from '../../domain/catalog.ts';
import { formatLong, formatShort, formatTime } from '../../domain/dates.ts';
import { levelFor } from '../../domain/rewards.ts';
import { openRows } from '../../domain/views.ts';
import { paintBush, paintTree, FOLIAGE } from '../../art/world/paint.ts';
import { href, go, useRoute } from '../router.ts';
import { useApp, useMedia, type Toast } from '../state.tsx';
import { wornOnly } from '../sprites.ts';
import { World } from '../world/World.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { Menu } from './kit.tsx';
import { CharacterSprite, Coin, Mark, Pixels } from './Sprite.tsx';

export const APP_NAME = 'Questkeep';

export const useGameHere = (): boolean => useApp().gameHere;

const NAV: { page: string; name: string; icon: IconName }[] = [
  { page: 'today', name: 'Today', icon: 'today' }, { page: 'upcoming', name: 'Upcoming', icon: 'upcoming' }, { page: 'inbox', name: 'Inbox', icon: 'inbox' },
  { page: 'all', name: 'All tasks', icon: 'all' }, { page: 'completed', name: 'Completed', icon: 'done' },
];
const GAME_NAV: typeof NAV = [
  { page: 'adventure', name: 'Adventure', icon: 'adventure' }, { page: 'shop', name: 'Shop', icon: 'shop' }, { page: 'wardrobe', name: 'Wardrobe', icon: 'wardrobe' },
];

function SpaceMenu() {
  const { spaces, space, setSpace } = useApp();
  return (
    <Menu className="space-button" label={`Space: ${space.space.name}. Switch space`} items={[
      ...spaces.map((x) => ({ label: x.name, checked: x.id === space.space.id, hint: x.dueToday ? `${x.dueToday} due` : undefined, onSelect: () => setSpace(x.id) })),
      'line', { label: 'Manage spaces', icon: 'people', onSelect: () => go('spaces') },
    ]}>
      <span className={`space-dot space-${space.space.kind}`} /><span className="space-name">{space.space.name}</span><Icon name="down" size={16} />
    </Menu>
  );
}

function NavLink({ page, name, icon, here, count }: { page: string; name: string; icon: IconName; here: boolean; count?: number }) {
  return <a href={href(page)} aria-current={here ? 'page' : undefined}><Icon name={icon} /><span>{name}</span>{!!count && <small>{count}<span className="sr"> open</span></small>}</a>;
}

const grove = () => paintTree({ w: 66, h: 76, seed: 21, ramp: FOLIAGE.oak, trunk: { x: 33, top: 46, half: 4 }, blobs: [[19, 34, 15], [47, 34, 15], [33, 19, 17], [33, 38, 15]] });

function Sidebar() {
  const { space, today, session, gameHere: game } = useApp();
  const { page, id } = useRoute();
  const rows = openRows(space, today);
  const inbox = rows.filter((r) => !r.list).length;
  const due = rows.filter((r) => r.due && r.due.date <= today).length;
  return (
    <aside className="sidebar">
      <a className="brand" href={href('today')}><Mark /><span>{APP_NAME}</span></a>
      <SpaceMenu />
      <nav aria-label="Main">
        {NAV.map((n) => <NavLink key={n.page} {...n} here={page === n.page} count={n.page === 'inbox' ? inbox : n.page === 'today' ? due : undefined} />)}
        <NavLink page="lists" name="Lists" icon="lists" here={page === 'lists' || page === 'list'} />
        <div className="nav-lists">
          {space.lists.map((l) => (
            <a key={l.id} href={href('list', l.id)} aria-current={page === 'list' && id === l.id ? 'page' : undefined} className={`tone-${l.color}`}><Icon name={l.icon} size={18} /><span>{l.name}</span></a>
          ))}
        </div>
        {game && <><hr />{GAME_NAV.map((n) => <NavLink key={n.page} {...n} here={page === n.page || (n.page === 'wardrobe' && page === 'character')} />)}</>}
        <hr />
        <NavLink page="settings" name="Settings" icon="settings" here={['settings', 'spaces', 'account', 'people'].includes(page)} />
      </nav>
      {session.mode === 'demo' && <p className="demo-note">Demo data. <a href={href('settings', 'data')}>Start your own</a></p>}
      {game && <div className="grove" aria-hidden="true"><Pixels id="grove" paint={grove} scale={2} /><Pixels id="grove-bush" paint={() => paintBush(34, 22, 6, '#e08d92')} scale={2} /></div>}
    </aside>
  );
}

function BottomNav() {
  const { gameHere: game } = useApp();
  const { page } = useRoute();
  const items: typeof NAV = game
    ? [NAV[0]!, { page: 'lists', name: 'Lists', icon: 'lists' }, GAME_NAV[0]!, GAME_NAV[1]!, { page: 'more', name: 'More', icon: 'more' }]
    : [NAV[0]!, NAV[1]!, { page: 'lists', name: 'Lists', icon: 'lists' }, NAV[3]!, { page: 'more', name: 'More', icon: 'more' }];
  const group: Record<string, string> = { list: 'lists', inbox: 'lists', wardrobe: 'shop', character: 'more', settings: 'more', spaces: 'more', account: 'more', people: 'more', completed: game ? 'lists' : 'all', upcoming: game ? 'lists' : 'upcoming', all: game ? 'lists' : 'all' };
  return <nav className="bottom-nav" aria-label="Main">{items.map((n) => <NavLink key={n.page} {...n} here={(group[page] ?? page) === n.page} />)}</nav>;
}

function ReminderBell() {
  const { reminders, s, me, attempt, today, edit, space, setSpace } = useApp();
  const [open, setOpen] = useState(false);
  const n = reminders.length;
  return (
    <div className="bell" onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
      <button type="button" className="icon-button" aria-expanded={open} aria-label={n ? `Reminders, ${n} waiting` : 'Reminders'} onClick={() => setOpen(!open)}><Icon name="bell" />{n > 0 && <span className="badge">{n}</span>}</button>
      {open && (
        <section className="bell-panel" aria-label="Reminders">
          <h2>Reminders</h2>
          {n === 0 && <p className="hint">Nothing waiting. Reminders show here when their time comes.</p>}
          <ul>
            {reminders.map((r) => (
              <li key={r.reminder.id}>
                <button type="button" className="link-title" onClick={() => { setOpen(false); if (r.reminder.workspaceId !== space.space.id) setSpace(r.reminder.workspaceId); edit({ kind: 'row', key: r.reminder.id, spaceId: r.reminder.workspaceId }); }}>{r.title}</button>
                <p className="hint">{r.dueDate ? `Due ${r.dueDate === today ? 'today' : formatShort(r.dueDate, today)}${r.dueTime ? ` at ${formatTime(r.dueTime)}` : ''}` : 'No due date'} in {r.workspaceName}</p>
                <div className="bell-actions">
                  <Menu className="button small" label={`Snooze ${r.title}`} items={[
                    { label: '10 minutes', onSelect: () => void attempt(() => s.reminders.snooze(me, r.reminder.id, 'ten-minutes')) },
                    { label: '1 hour', onSelect: () => void attempt(() => s.reminders.snooze(me, r.reminder.id, 'hour')) },
                    { label: 'Tomorrow', onSelect: () => void attempt(() => s.reminders.snooze(me, r.reminder.id, 'tomorrow')) },
                  ]}>Snooze</Menu>
                  <button type="button" className="button small" onClick={() => void attempt(() => s.reminders.dismiss(me, r.reminder.id))}>Dismiss</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function CoinCount() {
  const { belongings } = useApp();
  const n = belongings.wallet.coins;
  return <a className={`coins ${n < 0 ? 'coins-low' : ''}`} href={href('shop')} title={n < 0 ? 'You reopened a task after spending its coins. The next ones you earn bring this back up.' : undefined}><Coin /><span>{n.toLocaleString('en-US')}</span><span className="sr"> coins. Open the shop</span></a>;
}

export function PageHead({ title, sub, children, figure = false }: { title: string; sub?: ReactNode; children?: ReactNode; figure?: boolean }) {
  const { character, belongings, still } = useApp();
  const here = useGameHere();
  return (
    <header className="page-head">
      <div className="page-bar">
        <div className="phone-only"><SpaceMenu /></div>
        <div className="page-tools">{children}<ReminderBell />{here && <CoinCount />}</div>
      </div>
      <div className="page-title">
        <div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
        {figure && here && character && (
          <a className="mini" href={href('adventure')} aria-label={`${character.name}, level ${levelFor(belongings.wallet.xp).level}. Open Adventure`}>
            <CharacterSprite look={character.appearance} loadout={wornOnly(belongings.equipped)} pet={belongings.equipped.pet ?? null} scale={2} still={still} reacts />
          </a>
        )}
      </div>
    </header>
  );
}

export function LevelBar() {
  const { belongings } = useApp();
  const p = levelFor(belongings.wallet.xp);
  return (
    <div className="level">
      <div className="level-text"><b>Level {p.level}</b><span>{p.title}</span><span className="level-xp">{p.into} / {p.span} XP</span></div>
      <progress max={p.span} value={p.into} aria-label={`${p.into} of ${p.span} XP toward level ${p.level + 1}`} />
    </div>
  );
}

/** Words for what the character wears, used as the scene's text alternative. */
export function useOutfitText(): string {
  const { belongings, character } = useApp();
  const worn = SLOTS.map((x) => (x.id === 'pet' && belongings.equipped.pet ? petName(belongings) : findItem(belongings.equipped[x.id] ?? '')?.name)).filter((x): x is string => !!x);
  return `${character?.name ?? 'Your character'} outside a cottage by a stream${worn.length ? `, with ${new Intl.ListFormat('en-US').format(worn)}` : ''}.`;
}

function ScenePanel({ onHide }: { onHide: () => void }) {
  const { character, belongings, still, dark, party } = useApp();
  const label = useOutfitText();
  if (!character) return null;
  return (
    <aside className="scene-panel" aria-label="Your character">
      <World label={label} night={dark} still={still} anchor={0.6} decor={belongings.placed}
        actors={[{ id: 'me', look: character.appearance, loadout: wornOnly(belongings.equipped), pet: belongings.equipped.pet ?? null }, ...party.map((p) => ({ id: p.userId, look: p.character.appearance, loadout: wornOnly(p.equipped), pet: p.equipped.pet ?? null }))]} />
      <button type="button" className="icon-button scene-hide" aria-label="Hide character panel" title="Hide character panel" onClick={onHide}><Icon name="chevron" /></button>
      <div className="plaque">
        <div className="plaque-name"><a href={href('wardrobe')}>{character.name}</a>{belongings.equipped.pet && <span>with {petName(belongings)}</span>}</div>
        <LevelBar />
      </div>
    </aside>
  );
}

export const petName = (b: ReturnType<typeof useApp>['belongings']) => b.inventory.find((i) => i.itemId === b.equipped.pet)?.nickname ?? 'a companion';

export function Toasts({ list, drop }: { list: Toast[]; drop: (id: number) => void }) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast toast-${t.tone}${t.stay ? ' toast-stay' : ''}`}>
          <p>{t.text}</p>
          {t.action && <button type="button" onClick={() => { t.action!.run(); drop(t.id); }}>{t.action.label}</button>}
          <button type="button" className="toast-x" aria-label="Dismiss message" onClick={() => drop(t.id)}><Icon name="close" size={16} /></button>
        </div>
      ))}
    </div>
  );
}

const WITH_SCENE = new Set(['welcome', 'today', 'upcoming', 'inbox', 'lists', 'list', 'all', 'completed']);

export function Shell({ children, banner }: { children: ReactNode; /** Above every page, for what someone has to know wherever they are. */ banner?: ReactNode }) {
  const { page } = useRoute();
  const here = useGameHere();
  const { character } = useApp();
  const roomy = useMedia('(min-width: 1180px)');
  const phone = useMedia('(max-width: 719px)');
  const [hidden, setHidden] = useState(() => localStorage.getItem('questkeep.scene') === 'hidden');
  const hide = (v: boolean) => { localStorage.setItem('questkeep.scene', v ? 'hidden' : 'shown'); setHidden(v); };
  const scene = roomy && here && !!character && WITH_SCENE.has(page);
  return (
    <div className={`shell ${scene && !hidden ? 'shell-scene' : ''}`}>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      {!phone && <Sidebar />}
      <main id="main" tabIndex={-1} className={`page page-${page}`}>{banner}{children}</main>
      {scene && !hidden && <ScenePanel onHide={() => hide(true)} />}
      {scene && hidden && <button type="button" className="icon-button scene-show" aria-label="Show character panel" title="Show character panel" onClick={() => hide(false)}><Icon name="chevron" /></button>}
      {phone && <BottomNav />}
    </div>
  );
}

export const longToday = (d: string) => formatLong(d);
