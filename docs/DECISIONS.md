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

**The app writes down its answers, and the server has to match them.** Two languages work out the same dates. A written description of the rules would leave room to disagree, so the TypeScript code writes a few thousand worked examples to `contracts/`, and the Python tests give the same answers or fail. Other tests put mistakes into the Python rules on purpose and expect the examples to catch each one.

**Facts are read, and rules are ported.** Permissions, prices, rewards, limits, and error codes are tables, so the server loads the app's own copy. Recurrence is a calculation, so it is written twice and compared.

**Checking a step says which way.** The browser version used to flip a step. A phone that sends the same request twice would flip it back, so the call now says done or not done.

**The app's database user cannot change tables.** A separate short job upgrades the database under its own password, which the running server never receives.

**A restore loads beside the live data first.** Stopping the server and overwriting its database would be simpler. A damaged file would then leave a household with nothing. Loading beside it costs disk space until someone deletes the old copy.

**Continuous integration runs the oldest supported Node and the current one.** Node 22.18.0 is fixed and Node 24 takes its latest release. The browsers are the ones the locked Playwright version names. Actions are pinned to a commit. The workflow can read the code and nothing else.
