# Questkeep

A task manager with an optional pixel-art character who earns coins, clothes, pets, and garden pieces as you finish real tasks. This is a local prototype. It runs in your browser, needs no account, and stores everything on your device.

![Today on a desktop](docs/screenshots/today-desktop.png)

## Run it

You need Node 22.18 or newer.

```
npm ci
npm run dev
```

Open http://localhost:5180. Choose "Look around the demo" for sample data in three spaces, or "Create my character" to start empty. Settings, under "Your data", resets the demo, starts your own copy, and downloads or restores a backup. A restore shows what the file holds before it replaces anything.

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
| `npm test` | Recurrence, quick add, rewards, purchases, permissions, reminders, upgrades, backup, random sequences of edits, and art |
| `npx playwright install chromium` | One-time browser download for the next command |
| `npm run test:e2e` | The main flows in Chromium at 1440 by 900 and 390 by 844. [Contributing](CONTRIBUTING.md) covers Firefox and WebKit |

Results on December 31, 2026: typecheck clean, 510 of 510 unit and integration tests passed, 160 browser tests passed, and 18 were skipped. Each skipped one checks a width or layout that only the other browser project has. With the household server, 202 browser tests passed and 98 were skipped. Most of those need the demo or files that only the browser build has. The unit tests passed on Windows 11 and Linux. The browser tests passed in Chromium and Firefox on Windows 11, and in WebKit on Linux. No test needs a secret or a network service.

The browser tests also run axe on every page in both themes, drive the core loop from the keyboard, hold the scene still under reduced motion, and check seven widths from 320 to 1440 pixels at normal and double text size.

`npm run screenshots` redraws `docs/screenshots`. `npm run art` redraws `docs/art` and the app icon. `npm run licenses` rewrites the notices for bundled libraries and fonts, and a test fails when they are out of date.

## Known limitations

- There are no accounts. "View as" switches between demo people on one device. Permission checks run in the service layer, but anyone with the browser can open its storage.
- Shared spaces live in one browser. Nothing syncs between devices, and you cannot invite anyone.
- A shared space cannot stop someone with access to the browser from changing its data.
- Copies set aside before a restore or an upgrade live in the same browser. They do not survive clearing site data, and they use storage until you delete them.
- With thousands of finished dates, quick repeated changes take about half a second each. [Architecture](docs/ARCHITECTURE.md) has the measurements.
- Reminders appear only while Questkeep is open in a tab. Browser notifications work the same way.
- Clearing site data erases everything. Download a backup first.
- Characters face the viewer in every direction they walk.
- Quick add reads English phrases only.
- Browser tests run in Chromium, Firefox, and WebKit, the engine inside Safari. Nobody has tested Safari itself, a physical phone, or a screen reader.
- In the app that keeps everything in the browser, text typed into an open form and not saved is lost when the page reloads or the screen stops working. The app for the household server keeps it.
- Two questions, such as whether to discard changes to a task, are not announced to a screen reader. [Accessibility bugs](docs/ACCESSIBILITY.md) lists them and when they have to be fixed.
- A change is saved a moment after you make it, usually within a few hundredths of a second and up to about half a second with thousands of finished dates. If you close or reload the page before then, the browser asks first. Leaving anyway loses that one change, and so does closing the page in a phone browser that never asks. The box for a new task keeps your text until the task is saved, so an empty box means it is stored.

## License

Questkeep's own code and art are under the [MIT License](LICENSE). The fonts and libraries in the build keep their own licenses. Every build carries their notices in `third-party-licenses.txt`, and the source is [here](public/third-party-licenses.txt).

## More

- [Architecture and data model](docs/ARCHITECTURE.md)
- [What must always be true](docs/INVARIANTS.md)
- [Who can do what](docs/PERMISSIONS.md)
- [Recurrence and reminder rules](docs/RECURRENCE.md)
- [Decisions and why](docs/DECISIONS.md)
- [The household server](server/README.md), which is being built and is not ready to use
- [Backups, secrets, and recovery](docs/BACKUP.md) for that server
- [Run a server for your household](docs/DEPLOY.md), with HTTPS, versions, upgrades, and going back
- [A trial on your own phones](docs/TRIAL.md) with made-up tasks
- [Art, provenance, and licenses](docs/ART.md)
- [What the prototype proves and what to build next](docs/PRODUCT.md)
- [Household alpha: the design for accounts and a server, partly built](docs/HOUSEHOLD-ALPHA.md)
- [Changelog](CHANGELOG.md), [contributing](CONTRIBUTING.md), and [security](SECURITY.md)
- [Screenshots](docs/screenshots)
