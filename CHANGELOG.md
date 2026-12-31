# Changelog

## Unreleased

### Project

- The first pieces of a household server are in the repository, with an app of its own that people sign in to. It is not ready to use. The app that keeps everything in the browser works as before and does not use it.
- Questkeep's code and art are now under the MIT License. Bundled libraries and fonts keep their own, and each build carries their notices.

### Your data

- Changing how a task repeats no longer touches dates you already finished. History keeps the name, list, and coins from the day you finished.
- Reopening a date from an earlier schedule is refused instead of bringing back the wrong date.
- A finished task is saved the moment you check it off.
- Restoring a backup checks the whole file, shows what is in it, and asks before it replaces anything. Your previous data is set aside and can be put back. Setting data aside again keeps the earlier copies.
- When stored data cannot be opened, Questkeep says why and offers a copy to download. Where it can, it also offers a restore or a fresh start that keeps the old data.
- Closing or reloading the page while a change is being saved asks first.
- The buttons in settings stay put while the page loads, so a tap lands on the one you aimed at. Copies set aside are now listed below them.
- Data from the first version is upgraded when you open the app.
- A backup made after finishing or skipping a date that the first version had mixed up can be restored.

### Tasks

- If a task changed while you had it open, Questkeep tells you and keeps what you typed.
- Quick add keeps your text until the task is saved, and you can type the next one meanwhile. Text that could not be saved is offered back.
- Undo in quick add takes back everything you typed or pasted while the task before it was being saved.
- Moving a date that someone else already moved or finished tells you instead of moving it again.
- A repeating task that starts in a year such as 27 is refused, and the message asks for the year in full.
- Quick add leaves a phrase it cannot use, such as "13pm", in the name and says why.
- Reminders accept any time before a task is due. They follow the task to whoever takes it, and a failed notification is tried again.
- Holding one date of someone else's series no longer lets you change or delete the series.
- Pressing Escape twice no longer throws away what you typed.
- Changing your all-day reminder time leaves reminders that already rang alone. A task you then give that same time still reminds you.
- Turning off repeats shows who will have the task, and saves whoever the form names.
- Archived tasks can be opened to read.
- A copy of a long-running series starts from today.
- Tasks can be sorted, and deleted ones restored. Shared spaces can show only your tasks and unassigned ones on Today.
- Only the person a task is assigned to can finish it, skip it, or check its steps.

### Character

- On a phone, the shop preview moves out of the way as you scroll and returns when you try something on.
- The shop says what an item will replace. The wardrobe can show one kind of item at a time.
- Spaces that show tasks only now do so on every page.
- The scene no longer freezes when the page has just opened.

## 0.1.0

The first local prototype.

## How releases will work

Nothing has been released. A first release needs a passing workflow on `main`, and the owner's approval. After that, each release gets a version here, a tag, and a note on whether it changes stored data.
