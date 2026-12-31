import { useState } from 'react';
import { DECOR_SPOTS } from '../../art/world/scene.ts';
import { CATALOG, CATEGORIES, findItem, SLOTS, slotName, type Category, type CosmeticItem } from '../../domain/catalog.ts';
import { levelFor } from '../../domain/rewards.ts';
import type { EquipSlot, SavedLook } from '../../domain/types.ts';
import type { Equipped } from '../../services/shop.ts';
import { Chips } from '../components/Chips.tsx';
import { Icon } from '../components/Icon.tsx';
import { Dialog, Empty, Field, Toggle } from '../components/kit.tsx';
import { LevelBar, PageHead, petName, useOutfitText } from '../components/Shell.tsx';
import { CharacterSprite, Coin, ItemPicture } from '../components/Sprite.tsx';
import { usePeek } from '../peek.ts';
import { href, useRoute } from '../router.ts';
import { wornOnly } from '../sprites.ts';
import { useApp, useMedia } from '../state.tsx';
import { World } from '../world/World.tsx';

/** The live character in their world, optionally trying something on. Always daylight, so colors are true. */
export function Stage({ equipped, decor, focus = null, label }: { equipped: Equipped; decor: string[]; focus?: { x: number; y: number } | null; label: string }) {
  const { character, still } = useApp();
  const phone = useMedia('(max-width: 719px)');
  if (!character) return null;
  return <World label={label} night={false} still={still} anchor={focus ? 0.7 : phone ? 0.86 : 0.8} zoom={phone ? 3 : 4} focus={focus} decor={decor} actors={[{ id: 'me', look: character.appearance, loadout: wornOnly(equipped), pet: equipped.pet ?? null }]} />;
}

/** What has to come off for this item to go on. */
const replacedBy = (equipped: Equipped, item: CosmeticItem): CosmeticItem[] =>
  !item.slot || equipped[item.slot] === item.id ? [] : (Object.entries(equipped) as [EquipSlot, string][])
    .filter(([slot, id]) => slot === item.slot || slot === item.alsoUses || findItem(id)?.alsoUses === item.slot).map(([, id]) => findItem(id)!);

/** What the loadout would be with one more item on. */
function tryOn(equipped: Equipped, item: CosmeticItem | null): Equipped {
  if (!item?.slot) return equipped;
  const next: Equipped = { ...equipped };
  for (const off of replacedBy(equipped, item)) delete next[off.slot!];
  next[item.slot] = item.id;
  return next;
}

const listed = (items: CosmeticItem[]) => new Intl.ListFormat('en-US').format(items.map((x) => `the ${x.name}`));
const slotCategory = (slot: EquipSlot) => CATALOG.find((i) => i.slot === slot)!.category;

const Tabs = ({ here }: { here: 'shop' | 'wardrobe' }) => (
  <nav className="tabs" aria-label="Shop and wardrobe"><a href={href('shop')} aria-current={here === 'shop' ? 'page' : undefined}>Shop</a><a href={href('wardrobe')} aria-current={here === 'wardrobe' ? 'page' : undefined}>Wardrobe</a></nav>
);

export function ShopPage() {
  const app = useApp();
  const { belongings, character, s, me, attempt, toast } = app;
  const { id: asked } = useRoute();
  const [category, setCategory] = useState<Category | 'all'>(() => CATEGORIES.find((c) => c.id === asked)?.id ?? 'all');
  const peek = usePeek(useMedia('(max-width: 719px)'));
  const [pickedId, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const picked = pickedId ? findItem(pickedId)! : null;
  const level = levelFor(belongings.wallet.xp).level;
  const owned = new Set(belongings.inventory.map((i) => i.itemId));
  const { coins } = belongings.wallet;
  const preview = tryOn(belongings.equipped, picked);
  const decor = picked && !picked.slot ? [...new Set([...belongings.placed, picked.id])] : belongings.placed;
  const spot = picked && !picked.slot ? DECOR_SPOTS[picked.id]! : null;
  const using = (i: CosmeticItem) => (i.slot ? belongings.equipped[i.slot] === i.id : belongings.placed.includes(i.id));
  const verb = (i: CosmeticItem) => (i.slot === 'pet' ? 'bring along' : i.slot ? (i.category === 'equipment' ? 'hold' : 'wear') : 'place');

  const buy = async (use: boolean) => {
    if (!picked || busy) return;
    setBusy(true);
    const r = await attempt(() => s.shop.buy(me, picked.id, crypto.randomUUID(), { use }));
    setBusy(false);
    if (r) toast(use ? `The ${picked.name} is yours${picked.slot ? ' and equipped' : ' and in the garden'}.` : `The ${picked.name} is in your ${picked.slot ? 'wardrobe' : 'garden shed'}.`, { tone: 'reward' });
  };
  const use = () => void attempt(async () => {
    if (!picked) return;
    if (picked.slot) { if (using(picked)) await s.shop.unequip(me, picked.slot); else await s.shop.equip(me, picked.id, picked.slot); } else await s.shop.setPlaced(me, picked.id, !using(picked));
  });
  const off = picked ? replacedBy(belongings.equipped, picked) : [];
  const short = picked ? picked.price - coins : 0;
  const locked = picked ? level < picked.minLevel : false;

  return (
    <>
      <PageHead title="Shop"><Tabs here="shop" /></PageHead>
      {!character ? <NoCharacter /> : (
        <div className="shop">
          <section ref={peek.stage} className={`shop-stage ${picked ? 'has-pick' : ''} ${peek.open ? 'is-open' : ''}`} aria-label="Preview">
            <Stage equipped={preview} decor={decor} focus={spot ? { x: spot.x, y: spot.base } : null} label={picked ? `${character.name} trying the ${picked.name}` : `${character.name} in their current outfit`} />
            <div className="shop-detail" aria-live="polite">
              {picked ? (
                <>
                  <h2>{picked.name}</h2>
                  <p>{picked.description}{picked.alsoUses && ' Uses both hands.'}{off.length > 0 && ` Takes the place of ${listed(off)}.`}</p>
                  {owned.has(picked.id) ? (
                    <div className="actions"><span className="owned"><Icon name="check" size={16} />Owned</span><button type="button" className="button primary" onClick={use}>{using(picked) ? (picked.slot ? 'Take off' : 'Put away') : picked.slot === 'pet' ? 'Bring along' : picked.slot ? 'Equip' : 'Place it'}</button></div>
                  ) : locked ? <p className="hint with-icon"><Icon name="lock" size={16} />Unlocks at level {picked.minLevel}. You are level {level}.</p>
                    : short > 0 ? <p className="hint with-icon"><Coin />{picked.price} coins. You need {short} more.</p>
                      : <div className="actions"><button type="button" className="button primary" disabled={busy} onClick={() => void buy(true)}><Coin />{picked.price} Buy and {verb(picked)}</button><button type="button" className="button" disabled={busy} onClick={() => void buy(false)}>Buy and keep</button></div>}
                </>
              ) : <p className="hint">Choose anything to see it on {character.name}. Trying things on is free.</p>}
            </div>
          </section>
          <div className="shop-shelves">
            {coins < 0 && <p className="hint debt">You are {-coins} coins below zero because you reopened a task after spending its coins. The next ones you earn bring this back up.</p>}
            <Chips<Category | 'all'> label="Category" value={category} options={[{ id: 'all', name: 'All' }, ...CATEGORIES]} onChange={setCategory} />
            <ul className="shelf">
              {CATALOG.filter((i) => category === 'all' || i.category === category).map((i) => (
                <li key={i.id}>
                  <button type="button" className="item" aria-pressed={pickedId === i.id} onClick={(e) => { setPicked(pickedId === i.id ? null : i.id); if (pickedId !== i.id) peek.show(e.currentTarget); }}>
                    <span className="item-art"><ItemPicture id={i.id} max={80} /></span>
                    <span className="item-name">{i.name}</span>
                    {owned.has(i.id) ? <span className="owned"><Icon name="check" size={16} />{using(i) ? (i.slot ? 'Equipped' : 'Placed') : 'Owned'}</span>
                      : level < i.minLevel ? <span className="item-price with-icon"><Icon name="lock" size={15} />Level {i.minLevel}</span>
                        : <span className={`item-price ${i.price > coins ? 'over' : ''}`}><Coin />{i.price}<span className="sr"> coins{i.price > coins ? ', more than you have' : ''}</span></span>}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

const NoCharacter = () => <Empty title="You do not have a character yet." action={<a className="button primary" href={href('character')}>Create one</a>}>It takes about a minute, and you can change it any time.</Empty>;

export function WardrobePage() {
  const { belongings, character, s, me, attempt, toast } = useApp();
  const [naming, setNaming] = useState<'look' | 'pet' | null>(null);
  const [text, setText] = useState('');
  const [only, setOnly] = useState<EquipSlot | 'all'>('all');
  const peek = usePeek(useMedia('(max-width: 719px)'));
  const { equipped, inventory } = belongings;
  const wearable = inventory.map((i) => findItem(i.itemId)!).filter((i) => i.slot);
  const swap = (slot: EquipSlot, id: string | null) => void attempt(async () => {
    if (!id) return s.shop.unequip(me, slot);
    const off = (await s.shop.equip(me, id, slot)).map((x) => findItem(x)!).filter((x) => x.slot !== slot);
    if (off.length) toast(`Put away ${listed(off)} to free your hands.`);
  });
  const current: SavedLook['items'] = equipped;
  const filled = SLOTS.filter((x) => wearable.some((i) => i.slot === x.id)), empty = SLOTS.filter((x) => !filled.includes(x) && CATALOG.some((i) => i.slot === x.id));
  return (
    <>
      <PageHead title="Wardrobe"><Tabs here="wardrobe" /></PageHead>
      {!character ? <NoCharacter /> : (
        <div className="shop">
          <section ref={peek.stage} className={`shop-stage ${peek.open ? 'is-open' : ''}`} aria-label={`${character.name} now`}>
            <Stage equipped={equipped} decor={belongings.placed} label={`${character.name} in their current outfit`} />
            <div className="shop-detail">
              <h2>{character.name}</h2>
              {character.pronouns && <p>{character.pronouns}</p>}
              <LevelBar />
              <div className="actions"><a className="button" href={href('character')}>Change appearance</a><button type="button" className="button" onClick={() => { setText(''); setNaming('look'); }}>Save this look</button></div>
            </div>
          </section>
          <div className="shop-shelves">
            <section className="looks">
              <h2>Saved looks</h2>
              <ul>
                <li><button type="button" className="look" onClick={() => void attempt(() => s.shop.wearLook(me, { pet: equipped.pet ?? null, petWear: equipped.petWear ?? null }))}><CharacterSprite look={character.appearance} scale={2} still /><span>Starter clothes</span></button></li>
                {character.looks.map((l) => (
                  <li key={l.id}>
                    <button type="button" className="look" onClick={() => void attempt(() => s.shop.wearLook(me, l.items))}><CharacterSprite look={character.appearance} loadout={wornOnly(l.items as Equipped)} scale={2} still /><span>{l.name}</span></button>
                    <button type="button" className="icon-button" aria-label={`Remove look ${l.name}`} onClick={() => void attempt(() => s.people.removeLook(me, l.id))}><Icon name="close" size={16} /></button>
                  </li>
                ))}
              </ul>
            </section>
            {filled.length > 1 && <Chips<EquipSlot | 'all'> label="Show" value={only} options={[{ id: 'all', name: 'Everything' }, ...filled]} onChange={setOnly} />}
            <div className="slots">{filled.filter((x) => only === 'all' || x.id === only).map((slot) => {
              const mine = wearable.filter((i) => i.slot === slot.id);
              const on = equipped[slot.id];
              return (
                <section key={slot.id} className="slot">
                  <div className="slot-head"><h2>{slot.name}</h2>
                    {on && <button type="button" className="text-button" onClick={() => swap(slot.id, null)}>{slot.id === 'pet' ? 'Leave at home' : 'Take off'}</button>}
                    {slot.id === 'pet' && on && <button type="button" className="text-button" onClick={() => { setText(inventory.find((i) => i.itemId === on)?.nickname ?? ''); setNaming('pet'); }}>Rename {petName(belongings)}</button>}
                  </div>
                  <ul className="shelf shelf-small">{mine.map((i) => <li key={i.id}><button type="button" className="item" aria-pressed={on === i.id} onClick={(e) => { peek.show(e.currentTarget); swap(slot.id, on === i.id ? null : i.id); }}><span className="item-art"><ItemPicture id={i.id} max={56} /></span><span className="item-name">{inventory.find((x) => x.itemId === i.id)?.nickname ?? i.name}</span>{i.alsoUses && <small className="hint">Both hands</small>}</button></li>)}</ul>
                </section>
              );
            })}</div>
            {empty.length > 0 && <div className="empty-slots"><h2>Nothing yet for</h2><ul>{empty.map((x) => <li key={x.id}><a className="button small" href={href('shop', slotCategory(x.id))}>{slotName(x.id)}<span className="sr">. Find one in the shop</span></a></li>)}</ul></div>}
          </div>
        </div>
      )}
      {naming && (
        <Dialog title={naming === 'look' ? 'Save this look' : 'Name your pet'} onClose={() => setNaming(null)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void attempt(async () => { if (naming === 'look') await s.people.saveLook(me, text, current); else await s.shop.namePet(me, equipped.pet!, text); setNaming(null); }); }}>
            <Field label="Name"><input value={text} onChange={(e) => setText(e.target.value)} maxLength={24} autoFocus /></Field>
            <div className="actions"><button type="button" className="button" onClick={() => setNaming(null)}>Cancel</button><button type="submit" className="button primary">Save</button></div>
          </form>
        </Dialog>
      )}
    </>
  );
}

export function AdventurePage() {
  const { belongings, character, party, space, still, dark, s, me, attempt } = useApp();
  const [garden, setGarden] = useState(false);
  const label = useOutfitText();
  if (!character) return <><PageHead title="Adventure" /><NoCharacter /></>;
  const shared = space.space.kind !== 'personal' && !space.space.plain;
  const mine = belongings.inventory.map((i) => findItem(i.itemId)!).filter((i) => !i.slot);
  return (
    <div className="adventure">
      <World playable label={`${label}${party.length ? ` ${party.map((p) => p.character.name).join(' and ')} ${party.length === 1 ? 'is' : 'are'} here too.` : ''}`} night={dark} still={still} anchor={0.6} decor={belongings.placed}
        actors={[{ id: 'me', look: character.appearance, loadout: wornOnly(belongings.equipped), pet: belongings.equipped.pet ?? null }, ...party.map((p) => ({ id: p.userId, look: p.character.appearance, loadout: wornOnly(p.equipped), pet: p.equipped.pet ?? null }))]} />
      <div className="adventure-top"><h1 className="signpost">{shared ? space.space.name : `${character.name}’s green`}</h1><a className="coins" href={href('shop')}><Coin /><span>{belongings.wallet.coins}</span><span className="sr"> coins. Open the shop</span></a></div>
      <div className="plaque adventure-plaque">
        <div className="plaque-name"><a href={href('wardrobe')}>{character.name}</a>{belongings.equipped.pet && <span>with {petName(belongings)}</span>}</div>
        <LevelBar />
        {party.length > 0 && <p className="hint">Here now: {party.map((p) => `${p.character.name}${p.level ? `, level ${p.level}` : ''}`).join('; ')}</p>}
        <p className="hint">Tap the ground to walk, or use the arrow keys.</p>
        <div className="actions"><button type="button" className="button" onClick={() => setGarden(true)}>Arrange the garden</button><a className="button" href={href('wardrobe')}>Wardrobe</a></div>
      </div>
      {garden && (
        <Dialog title="Garden" onClose={() => setGarden(false)}>
          <div className="stack">
            {mine.length ? mine.map((i) => <div key={i.id} className="garden-row"><span className="item-art"><ItemPicture id={i.id} max={48} /></span><Toggle label={i.name} hint={i.description} checked={belongings.placed.includes(i.id)} onChange={(on) => void attempt(() => s.shop.setPlaced(me, i.id, on))} /></div>)
              : <Empty title="Your garden shed is empty.">Benches, lanterns, and trees from the shop go outside your cottage.</Empty>}
            <a className="button" href={href('shop')} onClick={() => setGarden(false)}>Browse garden pieces</a>
          </div>
        </Dialog>
      )}
    </div>
  );
}
