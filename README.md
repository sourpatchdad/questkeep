# Questkeep

A task manager with an optional pixel-art character who earns coins, clothes, pets, and garden pieces as you finish real tasks. This is a local prototype. It runs in your browser, needs no account, and stores everything on your device.

![Today on a desktop](docs/screenshots/today-desktop.png)

## Run it

You need Node 22.18 or newer.

```
npm install
npm run dev
```

Open http://localhost:5180. Choose "Look around the demo" for sample data in three spaces, or "Create my character" to start empty. Settings, under "Your data", resets the demo, starts your own copy, and downloads or restores a backup.

To run the production build:

```
npm run build
npm run preview
```

Open http://localhost:5181. Each port keeps its own data.

## Try these first

1. On Today, type `Review household finances every third Tuesday, quarterly`. Questkeep shows the schedule and the next dates before you save. The Details button opens the full editor.
2. Finish a task. The character cheers, the coins arrive, and the message offers Undo.
3. In the Shop, choose anything to see it on your character before you buy it.
4. Switch from Personal to Maple Street or Field office. Field office shows tasks only.
5. In Settings, under "Demo people", view the demo as Sam to check what another person can see.

## Checks

| Command | What it covers |
| --- | --- |
| `npm run typecheck` | TypeScript over the app, tests, and scripts |
| `npm test` | Recurrence, quick add, rewards, purchases, permissions, reminders, backup, and art |
| `npx playwright install chromium` | One-time browser download for the next command |
| `npm run test:e2e` | The main flows in Chromium at 1440 by 900 and 390 by 844 |

Results on December 29, 2026: typecheck clean, 112 of 112 unit and integration tests passed, 76 browser tests passed, and 14 were skipped. The skipped ones are width checks that the other browser project covers. No test needs a secret or a network service.

The browser tests also run axe on every page in both themes, drive the core loop from the keyboard, hold the scene still under reduced motion, and check seven widths from 320 to 1440 pixels at normal and double text size.

`npm run screenshots` redraws `docs/screenshots`. `npm run art` redraws `docs/art` and the app icon.

## Known limitations

- There are no accounts. "View as" switches between demo people on one device. Permission checks run in the service layer, but anyone with the browser can open its storage.
- Shared spaces live in one browser. Nothing syncs between devices, and you cannot invite anyone.
- Reminders appear only while Questkeep is open in a tab. Browser notifications work the same way.
- Clearing site data erases everything. Download a backup first.
- Characters face the viewer in every direction they walk.
- Quick add reads English phrases only.
- Tests run in Chromium. Nobody has tested Safari, Firefox, a physical phone, or a screen reader.

## More

- [Architecture and data model](docs/ARCHITECTURE.md)
- [Recurrence and reminder rules](docs/RECURRENCE.md)
- [Art, provenance, and licenses](docs/ART.md)
- [What the prototype proves and what to build next](docs/PRODUCT.md)
- [Screenshots](docs/screenshots)
