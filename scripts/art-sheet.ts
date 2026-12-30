/** Draws the app icon and the contact sheets in docs/art from the same code the app uses. */
import { mkdirSync } from 'node:fs';
import { hex, PixelBuffer } from '../src/art/buffer.ts';
import { ANIMATIONS, composeCharacter, composeItemIcon, type Appearance } from '../src/art/character/compose.ts';
import { HAIR_STYLES } from '../src/art/character/hair.ts';
import { DYES, HAIR_COLORS, SKIN_TONES } from '../src/art/character/palettes.ts';
import { BOTTOMS, TOPS } from '../src/art/character/wear.ts';
import { keep } from '../src/art/interface.ts';
import { composePet } from '../src/art/pets.ts';
import { DECOR_ART } from '../src/art/world/decor.ts';
import { STARTER_LOOK } from '../src/art/character/starter.ts';
import { CATALOG } from '../src/domain/catalog.ts';
import { writePng } from './png.ts';

mkdirSync('docs/art', { recursive: true });
mkdirSync('public', { recursive: true });
const at = <T>(l: readonly T[], i: number) => l[i % l.length]!;

function sheet(cells: PixelBuffer[], cols: number, w: number, h: number, ground: string): PixelBuffer {
  const s = new PixelBuffer(cols * w, Math.ceil(cells.length / cols) * h);
  s.rect(0, 0, s.w, s.h, hex(ground));
  cells.forEach((c, i) => s.blit(c, (i % cols) * w + ((w - c.w) >> 1), Math.floor(i / cols) * h + ((h - c.h) >> 1)));
  return s;
}

const people = HAIR_STYLES.map((h, i): Appearance => ({ ...STARTER_LOOK, hair: h.id, hairColor: at(HAIR_COLORS, i * 3).id, skin: at(SKIN_TONES, i).id, build: at(['slim', 'broad', 'round'] as const, i), top: at(TOPS, i).id, topDye: at(DYES, i).id, bottom: at(BOTTOMS, i).id, bottomDye: at(DYES, i + 6).id, accessory: 'none' }));
writePng('docs/art/characters.png', sheet(people.map((p) => composeCharacter(p)), 7, 40, 50, '#a9c48a'), 4);
const wearable = CATALOG.filter((i) => i.slot && i.slot !== 'pet');
writePng('docs/art/equipped.png', sheet(wearable.map((i) => composeCharacter(STARTER_LOOK, { [i.slot!]: i.id })), 8, 48, 50, '#a9c48a'), 4);
writePng('docs/art/catalog.png', sheet(CATALOG.map((i) => (i.slot === 'pet' ? composePet(i.id) : i.slot ? composeItemIcon(i.id) : DECOR_ART[i.id]!())), 10, 62, 68, '#f6f2e6'), 3);
writePng('docs/art/animation.png', sheet([...ANIMATIONS.idle.slice(0, 2), ...ANIMATIONS.walk, ...ANIMATIONS.celebrate.slice(0, 6)].map((f) => composeCharacter(STARTER_LOOK, { mainHand: 'walking-staff' }, f)), 12, 48, 50, '#a9c48a'), 3);

const icon = new PixelBuffer(24, 24);
icon.rect(0, 0, 24, 24, hex('#dfe8cd'));
icon.blit(keep(), 3, 2);
writePng('public/icon.png', icon, 8);
