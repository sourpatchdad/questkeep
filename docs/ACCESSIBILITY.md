# Accessibility bugs

What keeps someone from using Questkeep with a screen reader, a keyboard, or magnification. A bug stays under Open until a change fixes it and a test covers it. Then it moves to Fixed with the commit.

Browser tests check names, roles, and contrast on the main pages. Nobody has used Questkeep with a real screen reader yet, so this list is not complete.

## Open

| Bug | Where | What should happen | Fix before |
|---|---|---|---|
| Nothing announces the question "Discard your changes?" or "Discard this task?". After Escape, someone who cannot see the screen does not learn that the form waits for an answer. After the Cancel button, the focus is lost too, because the question takes that button's place | The form for a task, in both builds. `Editor` in `src/ui/components/Editor.tsx` | The question is announced, and the focus moves to "Keep editing". After "Keep editing", the focus goes back into the form | The public beta |
| After "Set this data aside and start fresh", nothing announces what that does, and the focus is lost, because the explanation takes the button's place | The page shown when the app cannot start, in the browser build. `src/ui/pages/Trouble.tsx` | The explanation is announced, and the focus moves to "Cancel". After "Cancel", the focus goes back to the button | The public beta |

Both were found on December 31, 2026, by reading the code. The dialog "This form stopped working" already announces its question and moves the focus.

## Fixed

None yet.
