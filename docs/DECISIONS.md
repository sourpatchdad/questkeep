# Decisions

**Settled dates are records, and tasks are templates.** Renaming a task or moving it to another list does not rewrite what someone finished last month. Each settled date keeps its own copy of the details, which costs some storage.

**A schedule change starts a new revision.** The alternative was to compare rules when undoing. Two different schedules can share a next date, so a comparison cannot tell which one a record came from. A number can.

**Old schedules cannot be reopened.** Bringing a date back from a schedule that no longer exists would leave two answers to "what is next". History still shows it.

**Nobody finishes a task for someone else.** Finishing pays the person who does it. An admin reassigns the task first, which leaves a clear record.

**Claims survive edits.** A person who took a chore keeps it when someone fixes its name. Turning a repeating task into a one-off is the one edit that shows who holds the open date and saves whoever the form names.

**Saving over a newer version takes a second, deliberate press.** Merging two edits field by field would hide the conflict from both people.

**One reload shows everything.** The app loads its data in one read, so coins and tasks always agree. It gets slower with history, and the measurements in [Architecture](ARCHITECTURE.md) show where that starts to matter.

**Set-aside copies never replace each other.** Every time own data is replaced, a new copy joins the ones already there, unless an identical one exists. This uses more storage. The person deletes copies when they choose to.

**Set-aside copies live in the same browser.** They cover a mistaken restore or a bad upgrade. They do not cover clearing site data, so the downloaded backup still matters.

**Forms have tighter limits than backups.** A form refuses a step over 500 characters. A backup may hold far longer ones, because the first version allowed them and a person's own backup must always open.

**Continuous integration runs the oldest supported Node and the current one.** Node 22.18.0 is fixed and Node 24 takes its latest release. The browsers are the ones the locked Playwright version names. Actions are pinned to a commit. The workflow can read the code and nothing else.
