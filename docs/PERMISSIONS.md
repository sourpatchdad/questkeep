# Who can do what

`src/domain/permissions.ts` holds these rules. The services enforce them and the interface uses the same function to decide what to show.

| Action | Unassigned task | Assigned task |
| --- | --- | --- |
| See it | Any member | Any member |
| Finish, skip, or check a step | Any member | The assignee |
| Claim | Any member | Nobody |
| Release a claim | | The assignee |
| Edit, move, reassign, archive, delete, restore | Any member | The assignee, the person who added it, an admin, or the owner |
| Add or duplicate | Any member | Any member |

| Action | Who |
| --- | --- |
| Reopen a settled date | The person who settled it, an admin, or the owner |
| Remove a list | An admin or the owner |
| Change a space's settings, add or remove members | An admin or the owner |
| Change roles | The owner |

Nobody finishes a task on another person's behalf, admins included, because finishing pays the person who does it. An admin who needs to step in reassigns the task first.

When someone leaves a space, their assigned tasks and claims become unassigned.

These rules hold inside one browser. Anyone who can open the browser's storage can change it. A server has to enforce the same table before separate people can rely on it.
