# Flaky tests

A flaky test passes and fails with the same files. This page lists every one that a check on GitHub has found, so that a later pass does not hide it.

## What to do

1. When a check fails and the change cannot explain it, treat it as a flaky test. Do not run it again to get a pass.
2. Add it to the open list with a link to the failed run, in the same pull request or the next one.
3. Find the cause. Reproduce it when you can, and say so here when you cannot. Fix the app when a person could meet the same fault. Change the test only when the test is wrong.
4. Move it to the settled list with the commit that settled it. When it fails again, it goes back to the open list.

No test is retried by itself, so a flaky test shows as a failed check.

A pull request can reuse a pass from the main branch, and that pass may have been luck. The main branch runs every check after each merge and never reuses one. While a test is on the open list, choose Re-run on a pull request whose check for it was skipped. That runs the check in full. Do it again after every new push, because a push starts over and can skip the check again.

## Open

| Test | Failed in | What is known |
|---|---|---|
| A late answer closes only the form it belongs to | [WebKit with the server, December 31, 2026](https://github.com/sourpatchdad/questkeep/actions/runs/53016615424) | The notes typed into the form were not there, and the cursor was still in the field. Not reproduced. Nothing found in the app empties the field, and the text most likely never reached the page. That is not proven, so it stays here. The test now also checks the text right after typing. When that check fails, the text was gone before the answer came: it never arrived, or the app dropped it at once. When only the later one fails, it was lost after that, and that is a fault to fix |

## Settled

Dates are in UTC. GitHub deletes old logs, so each cause has to make sense without them.

| Test | Failed in | Cause | Settled by |
|---|---|---|---|
| The preview tucks away while browsing and returns to try something on | [WebKit, January 1, 2027](https://github.com/sourpatchdad/questkeep/actions/runs/53093960996) | Test. It opened the shop and scrolled at once. Each page starts at its top, so when the shop appeared after the scroll, it took the scroll back. Reproduced in Chromium by doing both in one step, which left the preview at the same height as in the failed check. The test now waits for the page | `70c2d3e` |
| A change that waited more than a day is never sent again by itself | [Firefox with the server, January 1, 2027](https://github.com/sourpatchdad/questkeep/actions/runs/53089289537) | Test. While it waited for a change to settle, it moved the clock every half second. Each move cut off the question that was out, so an answer that took longer never arrived. Reproduced in another test that waits the same way, where eight of eight runs cut the question off. The tests now let an answer arrive before they move the clock | `39ff73f` |
| The server's own pages have no axe violations, dark | [WebKit with the server, January 1, 2027](https://github.com/sourpatchdad/questkeep/actions/runs/53081049275) | Browser. In the WebKit that the tests use, a page that follows a blank one sometimes never arrives, although the server sent all of it. Reproduced with our server, and with a plain one that sends the same security headers. The rate varied, and was often a few in a thousand loads. It did not happen without those headers or without the blank page, in about 3,500 loads each. The test no longer opens a blank page. A new tab also starts blank. That did not hang in 432 loads, which is too few to rule it out | `6c0a1ab` |
| A deleted task can be found and restored | [WebKit, January 1, 2027](https://github.com/sourpatchdad/questkeep/actions/runs/53079493907) | Test. It went to Today and straight back to All tasks. Both can happen before the page is drawn again, so All tasks stayed open and still showed deleted tasks only. Reproduced by changing the address twice at once. The test now waits for Today | `4c320bd` |
| A late answer closes only the form it belongs to | [Chromium with the server, December 31, 2026](https://github.com/sourpatchdad/questkeep/actions/runs/53016615424) | Test. It moved the clock while a question to the server was out. That did nothing, and the next question came after the test had stopped waiting. Reproduced with slow answers. The test now waits without moving the clock | `9659a05` |
| An invitation makes one account | [Firefox with the server, December 31, 2026](https://github.com/sourpatchdad/questkeep/actions/runs/52993943217) | App. The list of people loaded and pushed the button down during a press. The movement was reproduced, the failed run itself was not | `efc47d8` |
| Every third Tuesday, quarterly | [Firefox with the server, December 31, 2026](https://github.com/sourpatchdad/questkeep/actions/runs/52903999318) | App. Today opened before the character had loaded and then moved. The lost press itself was not reproduced | `decb63f` |
| A change that waited more than a day | [The same run](https://github.com/sourpatchdad/questkeep/actions/runs/52903999318) | Test. It cut the connection while the page was still loading, so the app refused the save. Not reproduced | `decb63f` |
| What was typed for one date comes back | [WebKit with the server, December 31, 2026](https://github.com/sourpatchdad/questkeep/actions/runs/52901440604) | Test. It most likely pressed a choice while the form was still sliding in. Not reproduced | `dbfa2ff` |
| A change that waits is never sent to a restored server | [Firefox and WebKit with the server, December 31, 2026](https://github.com/sourpatchdad/questkeep/actions/runs/52894532147) | Test. A page may ask once more before it knows about the restore, and the test did not allow for that | `9ac3414` |
| A new password and tidying up never deadlock | [Server, December 30, 2026](https://github.com/sourpatchdad/questkeep/actions/runs/52837135338) | Test. On a fast machine one side finished before the other began | `89ad0df` |
| A new schedule leaves finished dates alone | [WebKit, December 30, 2026](https://github.com/sourpatchdad/questkeep/actions/runs/52824515619) | Test. It looked while the page before was still on screen | `61883a9` |
| A restore shows what it holds first | [WebKit, December 30, 2026](https://github.com/sourpatchdad/questkeep/actions/runs/52766392640) | App. The names of the demo people loaded and most likely pushed a button down during a press. Not reproduced | `a42f495` |
| Turning off repeats shows who will have the task | [WebKit, December 30, 2026](https://github.com/sourpatchdad/questkeep/actions/runs/52764587776) | Test. It probably pressed a choice before the form had settled. Not reproduced | `62c2ac3` |
| A read that fails is an error with a retry | [Chromium, December 30, 2026](https://github.com/sourpatchdad/questkeep/actions/runs/52679526786), and [the next run](https://github.com/sourpatchdad/questkeep/actions/runs/52680151717) | Test. It most likely reloaded before the task was saved. Not reproduced | `0c8f236` |

In five of these fifteen, something most likely moved while a test pressed it. When you add something that loads after its page, put it where it moves nothing a person may be pressing.
