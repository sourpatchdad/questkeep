import { useState, type ReactNode } from 'react';
import type { AnimationName, Appearance } from '../../art/character/compose.ts';
import { EYES, FACE_DETAILS, MOUTHS } from '../../art/character/face.ts';
import { HAIR_STYLES } from '../../art/character/hair.ts';
import { DYES, EYE_COLORS, HAIR_COLORS, SKIN_TONES, type Swatch } from '../../art/character/palettes.ts';
import { ACCESSORIES, BOTTOMS, SHOES, TOPS } from '../../art/character/wear.ts';
import { STARTER_LOOK } from '../../art/character/starter.ts';
import { BUILDS } from '../../domain/appearance.ts';
import { DomainError } from '../../domain/errors.ts';
import { Choice, Field } from '../components/kit.tsx';
import { APP_NAME, PageHead } from '../components/Shell.tsx';
import { CharacterSprite, Mark } from '../components/Sprite.tsx';
import { go } from '../router.ts';
import { useApp, useMedia } from '../state.tsx';

const PALETTES: { name: string; look: Partial<Appearance> }[] = [
  { name: 'Woodland', look: { topDye: 'forest', bottomDye: 'bark', shoeDye: 'bark', accessoryDye: 'brick' } },
  { name: 'Harvest', look: { topDye: 'amber', bottomDye: 'charcoal', shoeDye: 'bark', accessoryDye: 'forest' } },
  { name: 'Lakeside', look: { topDye: 'lake', bottomDye: 'oat', shoeDye: 'charcoal', accessoryDye: 'amber' } },
  { name: 'Dusk', look: { topDye: 'plum', bottomDye: 'charcoal', shoeDye: 'brick', accessoryDye: 'oat' } },
  { name: 'Orchard', look: { topDye: 'rose', bottomDye: 'forest', shoeDye: 'bark', accessoryDye: 'cloud' } },
];

function Swatches({ label, list, value, onPick }: { label: string; list: readonly Swatch[]; value: string; onPick: (id: string) => void }) {
  return (
    <fieldset className="swatches"><legend>{label}</legend>
      {list.map((x) => <label key={x.id} title={x.name}><input type="radio" name={label} aria-label={x.name} checked={x.id === value} onChange={() => onPick(x.id)} /><span style={{ background: x.color }} /></label>)}
    </fieldset>
  );
}

function Tiles({ label, list, value, look, prop, onPick, portrait = true }: { label: string; list: readonly { id: string; name: string }[]; value: string; look: Appearance; prop: keyof Appearance; onPick: (id: string) => void; portrait?: boolean }) {
  return (
    <fieldset className="tiles" onFocus={(e) => e.target.scrollIntoView({ block: 'nearest' })}><legend>{label}</legend>
      {list.map((x) => (
        <label key={x.id}><input type="radio" name={label} checked={x.id === value} onChange={() => onPick(x.id)} />
          <span><CharacterSprite look={{ ...look, [prop]: x.id }} portrait={portrait} scale={portrait ? 3 : 2} still /><small>{x.name}</small></span></label>
      ))}
    </fieldset>
  );
}

export function CharacterForm({ first = false, busy = false, onDone, onSkip, extra }: { first?: boolean; busy?: boolean; onDone: (v: { name: string; pronouns: string; appearance: Appearance }) => Promise<void>; onSkip?: () => void; extra?: { name: string; pronouns: string; appearance: Appearance } }) {
  const phone = useMedia('(max-width: 719px)');
  const still = useMedia('(prefers-reduced-motion: reduce)');
  const [look, setLook] = useState<Appearance>(extra?.appearance ?? STARTER_LOOK);
  const [name, setName] = useState(extra?.name ?? '');
  const [pronouns, setPronouns] = useState(extra?.pronouns ?? '');
  const [part, setPart] = useState<'body' | 'hair' | 'clothes'>('body');
  const [pose, setPose] = useState<AnimationName>('idle');
  const [problem, setProblem] = useState('');
  // The saved details can arrive after this opened, such as right after a save. They fill in whatever nobody has touched.
  const [from, setFrom] = useState(extra);
  if (extra && extra !== from) {
    const was = from?.appearance ?? STARTER_LOOK, part = <K extends keyof Appearance>(k: K) => ({ [k]: look[k] === was[k] ? extra.appearance[k] : look[k] });
    setFrom(extra);
    setLook(Object.assign({}, ...(Object.keys(look) as (keyof Appearance)[]).map(part)) as Appearance);
    if (name === (from?.name ?? '')) setName(extra.name);
    if (pronouns === (from?.pronouns ?? '')) setPronouns(extra.pronouns);
  }
  const set = (p: Partial<Appearance>) => setLook({ ...look, ...p });
  const any = <T extends { id: string }>(l: readonly T[]) => l[Math.floor(Math.random() * l.length)]!.id;
  const shuffle = () => setLook({
    build: any(BUILDS) as Appearance['build'], skin: any(SKIN_TONES), eyes: any(EYES), eyeColor: any(EYE_COLORS), mouth: any(MOUTHS), detail: any(FACE_DETAILS), hair: any(HAIR_STYLES), hairColor: any(HAIR_COLORS),
    top: any(TOPS), bottom: any(BOTTOMS), shoes: any(SHOES), accessory: any(ACCESSORIES), ...(PALETTES[Math.floor(Math.random() * PALETTES.length)]!.look as Pick<Appearance, 'topDye' | 'bottomDye' | 'shoeDye' | 'accessoryDye'>),
  });
  const tone = SKIN_TONES.find((x) => x.id === look.skin);
  const sections: Record<typeof part, ReactNode> = {
    body: <>
      <Swatches label="Skin" list={SKIN_TONES} value={look.skin} onPick={(skin) => set({ skin })} />
      <Choice label="Build" value={look.build} options={BUILDS} onChange={(build) => set({ build })} />
      <Tiles label="Eyes" list={EYES} value={look.eyes} look={look} prop="eyes" onPick={(eyes) => set({ eyes })} />
      <Swatches label="Eye color" list={EYE_COLORS} value={look.eyeColor} onPick={(eyeColor) => set({ eyeColor })} />
      <Tiles label="Mouth" list={MOUTHS} value={look.mouth} look={look} prop="mouth" onPick={(mouth) => set({ mouth })} />
      <Tiles label="Details" list={FACE_DETAILS} value={look.detail} look={look} prop="detail" onPick={(detail) => set({ detail })} />
    </>,
    hair: <>
      <Swatches label="Color" list={HAIR_COLORS} value={look.hairColor} onPick={(hairColor) => set({ hairColor })} />
      <Tiles label="Style" list={HAIR_STYLES} value={look.hair} look={look} prop="hair" onPick={(hair) => set({ hair })} />
    </>,
    clothes: <>
      <fieldset className="palettes"><legend>Coordinated colors</legend>{PALETTES.map((p) => <button key={p.name} type="button" className="button" onClick={() => set(p.look)}><span className="dyes">{Object.values(p.look).map((d, i) => <i key={i} style={{ background: DYES.find((x) => x.id === d)!.color }} />)}</span>{p.name}</button>)}</fieldset>
      <Tiles portrait={false} label="Top" list={TOPS} value={look.top} look={look} prop="top" onPick={(top) => set({ top })} />
      <Swatches label="Top color" list={DYES} value={look.topDye} onPick={(topDye) => set({ topDye })} />
      <Tiles portrait={false} label="Bottoms" list={BOTTOMS} value={look.bottom} look={look} prop="bottom" onPick={(bottom) => set({ bottom })} />
      <Swatches label="Bottoms color" list={DYES} value={look.bottomDye} onPick={(bottomDye) => set({ bottomDye })} />
      <Choice label="Footwear" value={look.shoes} options={SHOES.map(({ id, name: n }) => ({ id, name: n }))} onChange={(shoes) => set({ shoes })} />
      <Swatches label="Footwear color" list={DYES} value={look.shoeDye} onPick={(shoeDye) => set({ shoeDye })} />
      <Tiles portrait={false} label="Accessory" list={ACCESSORIES} value={look.accessory} look={look} prop="accessory" onPick={(accessory) => set({ accessory })} />
      {!['none', 'glasses'].includes(look.accessory) && <Swatches label="Accessory color" list={DYES} value={look.accessoryDye} onPick={(accessoryDye) => set({ accessoryDye })} />}
    </>,
  };
  return (
    <form className="maker" onSubmit={(e) => { e.preventDefault(); if (busy) return; if (!name.trim()) { setProblem('Give your character a name.'); document.getElementById('character-name')?.focus(); return; } void onDone({ name, pronouns, appearance: look }); }}>
      <div className="maker-stage">
        <div className="maker-ground" role="img" aria-label={`Preview: ${tone?.name} skin, ${HAIR_STYLES.find((h) => h.id === look.hair)?.name.toLowerCase()} hair`}><CharacterSprite look={look} scale={phone ? 3 : 6} animation={pose} still={still} /></div>
        <div className="actions">
          <button type="button" className="button small" aria-pressed={pose === 'walk'} onClick={() => setPose(pose === 'walk' ? 'idle' : 'walk')}>Walk</button>
          <button type="button" className="button small" aria-pressed={pose === 'celebrate'} onClick={() => setPose(pose === 'celebrate' ? 'idle' : 'celebrate')}>Cheer</button>
          <button type="button" className="button small" onClick={shuffle}>Surprise me</button>
        </div>
      </div>
      <div className="maker-fields">
        <div className="editor-pair">
          <Field label="Name"><input id="character-name" value={name} onChange={(e) => { setName(e.target.value); setProblem(''); }} maxLength={24} autoComplete="off" aria-invalid={!!problem} aria-describedby={problem ? 'name-problem' : undefined} /></Field>
          <Field label="Pronouns (optional)"><input value={pronouns} onChange={(e) => setPronouns(e.target.value)} maxLength={24} autoComplete="off" /></Field>
        </div>
        {problem && <p id="name-problem" className="problem" role="alert">{problem}</p>}
        <Choice label="Part to change" hideLabel value={part} options={[{ id: 'body', name: 'Body and face' }, { id: 'hair', name: 'Hair' }, { id: 'clothes', name: 'Clothes' }]} onChange={setPart} />
        {sections[part]}
      </div>
      <div className="maker-foot">
        {onSkip && <button type="button" className="button" disabled={busy} onClick={onSkip}>{first ? 'Skip for now' : 'Cancel'}</button>}
        <button type="submit" className="button primary" disabled={busy}>{first ? 'Save and start' : 'Save character'}</button>
      </div>
    </form>
  );
}

export function CharacterPage() {
  const { character, belongings, s, me, attempt, toast } = useApp();
  return (
    <>
      <PageHead title={character ? 'Appearance' : 'Create your character'} sub={belongings.equipped.outfit ? 'Shown in starter clothes. Your equipped items go back on when you save.' : 'Every option here is free.'} />
      <CharacterForm extra={character ?? undefined} onSkip={() => history.back()} onDone={async (v) => { if (await attempt(() => s.people.saveCharacter(me, v))) { toast('Character saved.'); go('wardrobe'); } }} />
    </>
  );
}

type Form = { name: string; pronouns: string; appearance: Appearance };

/** The first thing a new person makes. Skipping it gives the starter traveler, who can change later. */
export function FirstCharacter({ save, name = 'Traveler', problem }: { save: (v: Form) => Promise<unknown>; name?: string; /** Said in place of what the last save ran into. */ problem?: string }) {
  const [step, setStep] = useState<'open' | 'saving' | 'saved'>('open');
  const [refused, setRefused] = useState('');
  // Nothing can be pressed again until this page goes on. A second press would replace the character that was just saved.
  const send = async (v: Form) => {
    setStep('saving');
    setRefused('');
    try { await save(v); setStep('saved'); } catch (e) {
      if (!(e instanceof DomainError)) console.error(e);
      setRefused(e instanceof DomainError ? e.message : 'That did not save. Try again.');
      setStep('open');
    }
  };
  const wrong = problem ?? refused;
  return (
    <main className="first">
      <header><div className="brand"><Mark /><span>{APP_NAME}</span></div><h1>Create your character</h1><p>Everything here is free, and you can change it any time.</p>{step === 'saved' ? <p role="status">Your character is saved. {problem ? 'This page goes on once Questkeep answers.' : 'Opening Questkeep.'}</p> : wrong && <p className="problem" role="alert">{wrong}</p>}</header>
      <CharacterForm first busy={step !== 'open'} onDone={send} onSkip={() => void send({ name, pronouns: '', appearance: STARTER_LOOK })} />
    </main>
  );
}
