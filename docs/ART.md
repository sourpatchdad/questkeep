# Art

Every sprite, icon, and scene in Questkeep was made for this project and is drawn by the code in `src/art` and `src/ui/components/Icon.tsx`. No sprite sheet, tile set, icon pack, or image from another product is included. The concept image supplied with the brief guided the mood and layout. No part of it was copied or traced.

## Licenses

The original art in this repository, including every sprite, icon, scene, and contact sheet, is under the same [MIT License](../LICENSE) as the code. The fonts are not part of that. They keep the license below, and its full text ships with every build in `third-party-licenses.txt`.

| Font | Used for | License |
| --- | --- | --- |
| Atkinson Hyperlegible Next | All reading text | SIL Open Font License 1.1 |
| Grenze | Headings | SIL Open Font License 1.1 |
| Pixelify Sans | The sign in Adventure | SIL Open Font License 1.1 |

The fonts come from npm packages and are bundled with the build. The app loads nothing from another site.

## Contact sheets

- [Characters](art/characters.png)
- [Catalog](art/catalog.png)
- [Equipped items](art/equipped.png)
- [Animation frames](art/animation.png)

`npm run art` redraws all four.

## How a character is built

`composeCharacter` in `src/art/character/compose.ts` paints a 32 by 32 figure in a 48 by 48 frame, so hats and tools have room. Layers include the cloak and bag behind the body, legs and shoes, clothing, arms, head, hair, face, hat, and held items. Sleeves take their color from the garment, so each outfit works in every pose.

Items use ten slots: head, face, neck, outfit, cloak, waist, bag, right hand, left hand, and pet. An item can also need a second slot, such as the fishing rod that uses both hands.

## Add an item

1. Add an entry to `CATALOG` in `src/domain/catalog.ts` with a new id, slot, price, and level.
2. Add art under the same id: `ITEM_ART` in `src/art/character/itemArt.ts` for clothing and tools, `src/art/pets.ts` for a pet, or `src/art/world/decor.ts` for a garden piece. A garden piece also needs a place in `DECOR_SPOTS`.
3. Run `npm test`. The art tests check catalog items for missing or clipped art.
4. Run `npm run art` and look at the sheets.
