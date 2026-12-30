import { describe, expect, it } from 'vitest';
import { CATALOG } from '../domain/catalog.ts';
import { STARTER_LOOK } from './character/starter.ts';
import { ANIMATIONS, composeCharacter, composeItemIcon, FEET, FRAME, type Appearance } from './character/compose.ts';
import { EYES, FACE_DETAILS, MOUTHS } from './character/face.ts';
import { HAIR_STYLES } from './character/hair.ts';
import { ITEM_ART } from './character/itemArt.ts';
import { DYES, EYE_COLORS, HAIR_COLORS, SKIN_TONES } from './character/palettes.ts';
import { ACCESSORIES, BOTTOMS, SHOES, TOPS } from './character/wear.ts';
import { composePet, PET_ART } from './pets.ts';
import { DECOR_ART } from './world/decor.ts';
import { DECOR_SPOTS } from './world/scene.ts';

const options: { [K in keyof Appearance]: readonly string[] } = {
  build: ['slim', 'broad', 'round'], skin: SKIN_TONES.map((x) => x.id), eyes: EYES.map((x) => x.id), eyeColor: EYE_COLORS.map((x) => x.id), mouth: MOUTHS.map((x) => x.id),
  detail: FACE_DETAILS.map((x) => x.id), hair: HAIR_STYLES.map((x) => x.id), hairColor: HAIR_COLORS.map((x) => x.id), top: TOPS.map((x) => x.id), topDye: DYES.map((x) => x.id),
  bottom: BOTTOMS.map((x) => x.id), bottomDye: DYES.map((x) => x.id), shoes: SHOES.map((x) => x.id), shoeDye: DYES.map((x) => x.id), accessory: ACCESSORIES.map((x) => x.id), accessoryDye: DYES.map((x) => x.id),
};
const poses = [ANIMATIONS.still[0]!, ANIMATIONS.walk[0]!, ANIMATIONS.celebrate[2]!];

describe('character sprites', () => {
  it('draws every item on every build, hair, and pose without clipping', () => {
    for (const item of CATALOG.filter((i) => i.slot && i.slot !== 'pet')) for (const build of ['slim', 'broad', 'round'] as const) for (const pose of poses) {
      const b = composeCharacter({ ...STARTER_LOOK, build, hair: 'coils' }, { [item.slot!]: item.id }, pose);
      const box = b.bounds()!;
      expect(box.x, item.id).toBeGreaterThanOrEqual(0);
      expect(box.y, item.id).toBeGreaterThan(0);
      expect(box.x + box.w, item.id).toBeLessThan(FRAME);
      expect(box.y + box.h, item.id).toBeLessThanOrEqual(FEET + 1);
    }
  });
  it('shows a visible change for every appearance choice', () => {
    for (const [key, ids] of Object.entries(options)) {
      const seen = new Set(ids.map((id) => composeCharacter({ ...STARTER_LOOK, accessory: key === 'accessoryDye' ? 'kerchief' : STARTER_LOOK.accessory, hair: key === 'hairColor' ? 'bob' : STARTER_LOOK.hair, [key]: id }).data.join()));
      expect(seen.size, key).toBe(ids.length);
    }
  });
  it('changes the figure when any wearable goes on', () => {
    const plain = composeCharacter(STARTER_LOOK).data.join();
    for (const item of CATALOG.filter((i) => i.slot && i.slot !== 'pet')) expect(composeCharacter(STARTER_LOOK, { [item.slot!]: item.id }).data.join(), item.id).not.toBe(plain);
  });
});

it('has art for every catalog item and no strays', () => {
  const worn = CATALOG.filter((i) => i.slot && i.slot !== 'pet').map((i) => i.id).sort();
  expect(Object.keys(ITEM_ART).sort()).toEqual(worn);
  worn.forEach((id) => expect(composeItemIcon(id).w).toBeGreaterThan(3));
  expect(Object.keys(PET_ART).sort()).toEqual(CATALOG.filter((i) => i.slot === 'pet').map((i) => i.id).sort());
  const garden = CATALOG.filter((i) => !i.slot).map((i) => i.id).sort();
  expect(Object.keys(DECOR_ART).sort()).toEqual(garden);
  expect(Object.keys(DECOR_SPOTS).sort()).toEqual(garden);
  Object.keys(PET_ART).forEach((id) => expect(composePet(id).data.join()).not.toBe(composePet(id, true).data.join()));
});
