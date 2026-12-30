# Decisions

**Settled dates are records, and tasks are templates.** Renaming a task or moving it to another list does not rewrite what someone finished last month. Each settled date keeps its own copy of the details, which costs some storage.

**A schedule change starts a new revision.** The alternative was to compare rules when undoing. Two different schedules can share a next date, so a comparison cannot tell which one a record came from. A number can.

**Old schedules cannot be reopened.** Bringing a date back from a schedule that no longer exists would leave two answers to "what is next". History still shows it.

**Nobody finishes a task for someone else.** Finishing pays the person who does it. An admin reassigns the task first, which leaves a clear record.

**Claims survive edits.** A person who took a chore keeps it when someone fixes its name.

**Saving over a newer version takes a second, deliberate press.** Merging two edits field by field would hide the conflict from both people.

**One reload shows everything.** The app loads its data in one read, so coins and tasks always agree. It gets slower with history, and the measurements in [Architecture](ARCHITECTURE.md) show where that starts to matter.

**The set-aside copy lives in the same browser.** It covers a mistaken restore or a bad upgrade. It does not cover clearing site data, so the downloaded backup still matters.

**Continuous integration uses a fixed Node and Chromium.** Actions are pinned to a commit. The workflow can read the code and nothing else.
