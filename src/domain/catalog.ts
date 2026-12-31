import type { EquipSlot } from './types.ts';

export type Category = 'headwear' | 'clothing' | 'accessories' | 'equipment' | 'pets' | 'garden';
export const CATEGORIES: readonly { id: Category; name: string }[] = [
  { id: 'headwear', name: 'Headwear' }, { id: 'clothing', name: 'Clothing' }, { id: 'accessories', name: 'Accessories' },
  { id: 'equipment', name: 'Equipment' }, { id: 'pets', name: 'Pets' }, { id: 'garden', name: 'Garden' },
];

export const SLOTS: readonly { id: EquipSlot; name: string }[] = [
  { id: 'head', name: 'Head' }, { id: 'face', name: 'Face' }, { id: 'neck', name: 'Neck' }, { id: 'outfit', name: 'Outfit' },
  { id: 'cloak', name: 'Cloak' }, { id: 'waist', name: 'Waist' }, { id: 'back', name: 'Bag' },
  { id: 'mainHand', name: 'Right hand' }, { id: 'offHand', name: 'Left hand' }, { id: 'pet', name: 'Pet' },
  { id: 'petWear', name: 'Pet’s neck' },
];
export const slotName = (s: EquipSlot) => SLOTS.find((x) => x.id === s)!.name;

/** A collectible. `id` is also the key of its art in src/art. */
export interface CosmeticItem {
  id: string;
  name: string;
  category: Category;
  /** Where it is worn. Garden pieces are placed, not worn. */
  slot: EquipSlot | null;
  /** Another slot this item needs free, such as the second hand for a rod. */
  alsoUses?: EquipSlot;
  price: number;
  minLevel: number;
  description: string;
  /** The looks a companion comes in, first the one it arrives in. Owning it includes all of them. */
  coats?: readonly { id: string; name: string }[];
  /** Not sold yet, because its art is not ready. Take this away to put it in the shop. */
  upcoming?: true;
}

const item = (id: string, name: string, category: Category, slot: EquipSlot | null, price: number, description: string, extra: Partial<CosmeticItem> = {}): CosmeticItem =>
  ({ id, name, category, slot, price, minLevel: 1, description, ...extra });

/** Everything a person can own, sold yet or not. */
export const ITEMS: readonly CosmeticItem[] = [
  item('knit-cap', 'Pompom knit cap', 'headwear', 'head', 30, 'Brick-red wool with a cream cuff.'),
  item('straw-hat', 'Haymaker straw hat', 'headwear', 'head', 40, 'Wide shade for long afternoons.'),
  item('acorn-cap', 'Acorn cap', 'headwear', 'head', 50, 'Someone hollowed out a very large acorn.'),
  item('flower-crown', 'Meadow crown', 'headwear', 'head', 60, 'Daisies and wild roses, freshly tied.'),
  item('explorer-hat', 'Mapmaker hat', 'headwear', 'head', 80, 'Olive felt with a kingfisher feather in the band.'),
  item('gate-helm', 'Gatekeeper helm', 'headwear', 'head', 140, 'Polished steel, gold trim, red crest.', { minLevel: 3 }),
  item('wizard-hat', 'Crooked star hat', 'headwear', 'head', 150, 'The point has a mind of its own.', { minLevel: 3 }),

  item('meadow-tunic', 'Meadow tunic', 'clothing', 'outfit', 70, 'Green linen over a cream shirt, belted.'),
  item('workshop-overalls', 'Workshop overalls', 'clothing', 'outfit', 80, 'Sturdy denim with a pocket for everything.'),
  item('rain-jacket', 'Harbor raincoat', 'clothing', 'outfit', 90, 'Bright yellow, with red boots to match.'),
  item('festival-dress', 'Harvest dress', 'clothing', 'outfit', 110, 'Berry red with an apron and gold stitching.'),
  item('trail-outfit', 'Longroad leathers', 'clothing', 'outfit', 120, 'A rust coat and crossbelt for the far side of the hill.'),
  item('evening-coat', 'Lamplight tailcoat', 'clothing', 'outfit', 150, 'Charcoal tails over an amber waistcoat.'),
  item('warden-mail', 'Gatekeeper tabard', 'clothing', 'outfit', 180, 'Forest green worn over fine mail.', { minLevel: 3 }),
  item('stargazer-robe', 'Stargazer robe', 'clothing', 'outfit', 190, 'Midnight blue, hemmed in gold.', { minLevel: 3 }),
  item('moss-cloak', 'Moss cloak', 'clothing', 'cloak', 100, 'Heavy green wool and a brass clasp.'),
  item('ember-mantle', 'Ember mantle', 'clothing', 'cloak', 160, 'Fleece shoulders over a burnt-orange cape.'),

  item('amber-spectacles', 'Amber spectacles', 'accessories', 'face', 35, 'Everything looks like late afternoon.'),
  item('long-scarf', 'Long winter scarf', 'accessories', 'neck', 35, 'Wraps twice and still reaches your belt.'),
  item('tool-belt', 'Tool belt', 'accessories', 'waist', 45, 'Two pouches, one hammer, one screwdriver.'),
  item('courier-satchel', 'Courier satchel', 'accessories', 'back', 55, 'Slung across the chest with a brass buckle.'),
  item('canvas-backpack', 'Canvas backpack', 'accessories', 'back', 65, 'Bedroll on top, room for lunch below.'),

  item('wooden-sword', 'Practice sword', 'equipment', 'mainHand', 40, 'Carved from ash. Strictly for posing.'),
  item('watering-can', 'Watering can', 'equipment', 'mainHand', 45, 'Teal enamel with one honest dent.'),
  item('walking-staff', 'Sprouting staff', 'equipment', 'mainHand', 60, 'The leaves came back this spring.'),
  item('fishing-rod', 'Willow fishing rod', 'equipment', 'mainHand', 75, 'Takes both hands and most of a morning.', { alsoUses: 'offHand' }),
  item('storm-lantern', 'Storm lantern', 'equipment', 'offHand', 55, 'Steady light in any weather.'),
  item('story-book', 'Storybook', 'equipment', 'offHand', 50, 'Always open to the good part.'),
  item('oak-shield', 'Oak shield', 'equipment', 'offHand', 90, 'Steel rim, gold star, not a scratch on it.'),

  item('pet-dog', 'Hound pup', 'pets', 'pet', 150, 'Thinks every task you finish was a team effort.'),
  item('pet-cat', 'Gray tabby', 'pets', 'pet', 150, 'Keeps you company and pretends otherwise.'),
  item('pet-rabbit', 'Cream rabbit', 'pets', 'pet', 130, 'One ear is always listening.'),
  item('pet-bird', 'Bluebird', 'pets', 'pet', 120, 'Travels light.'),
  item('pet-fox', 'Red fox', 'pets', 'pet', 220, 'Followed you home from the trees.', { minLevel: 4 }),
  item('pet-doodle', 'Goldendoodle', 'pets', 'pet', 180, 'All curls, and no idea how big it is.', {
    coats: [{ id: 'golden', name: 'Golden' }, { id: 'cream', name: 'Cream' }, { id: 'cocoa', name: 'Cocoa' }], upcoming: true,
  }),
  item('pet-shepherd', 'Mini Australian Shepherd', 'pets', 'pet', 180, 'Rounds up anything that moves, including you.', {
    coats: [{ id: 'red-tri', name: 'Red tri-color' }, { id: 'black-tri', name: 'Black tri-color' }, { id: 'blue-tri', name: 'Blue tri-color' }], upcoming: true,
  }),
  item('companion-collar', 'Leather collar', 'pets', 'petWear', 20, 'Soft leather with a round tag.', { upcoming: true }),
  item('companion-bandana', 'Plaid bandana', 'pets', 'petWear', 25, 'Folded twice and tied at the back.', { upcoming: true }),

  item('decor-planter', 'Flower planter', 'garden', null, 45, 'Poppies and daisies for beside the step.'),
  item('decor-lantern-post', 'Path lantern', 'garden', null, 70, 'Lights the way after dark.'),
  item('decor-bench', 'Garden bench', 'garden', null, 80, 'A good place to stop for a minute.'),
  item('decor-birdbath', 'Birdbath', 'garden', null, 90, 'Comes with its first visitor.'),
  item('decor-beehive', 'Beehive', 'garden', null, 100, 'Busy, and happy about it.'),
  item('decor-book-stall', 'Lending shelf', 'garden', null, 120, 'Take a book, leave a book.'),
  item('decor-apple-tree', 'Apple tree', 'garden', null, 140, 'Always in fruit.'),
  item('decor-flower-arch', 'Rose arch', 'garden', null, 180, 'Frames the front door in bloom.', { minLevel: 4 }),
];

/** What the shop sells. */
export const CATALOG: readonly CosmeticItem[] = ITEMS.filter((i) => !i.upcoming);
const BY_ID = new Map(ITEMS.map((i) => [i.id, i]));
export const findItem = (id: string): CosmeticItem | undefined => BY_ID.get(id);

/** Whether an owned item can have this coat. Most things have none. */
export const hasCoat = (it: Pick<CosmeticItem, 'coats'>, coat: string | null | undefined): boolean => (it.coats ? it.coats.some((c) => c.id === coat) : coat === null || coat === undefined);

/** Why a set of worn items cannot be worn together, or null when it can. */
export function checkLook(worn: Partial<Record<string, string | null>>): string | null {
  for (const [slot, id] of Object.entries(worn)) {
    if (!id) continue;
    const it = findItem(id);
    if (!it) return 'That look has something this version does not know.';
    if (it.slot !== slot) return `The ${it.name} does not go there.`;
    if (it.alsoUses && worn[it.alsoUses]) return `The ${it.name} takes both hands, so nothing else can be held.`;
  }
  return null;
}
