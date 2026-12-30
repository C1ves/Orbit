# Accounts and project permissions

[中文](PERMISSIONS.md) · **English**

Check your role in the current project under **Project settings → General**. Each project has one owner and can have several administrators. You can manage the team in one project and participate as a regular member in another.

## Accounts and profiles

- **Usernames** are used to register and sign in. A new username must be 3–24 characters long, begin with a letter and contain only English letters, digits and underscores. Usernames are unique across the instance, case-insensitive and fixed after registration. Upgrades preserve existing accounts and login names.
- **Display names** identify people during collaboration. They can contain Chinese or English characters, digits and emoji, with 1–30 visible characters. Several people may share a display name. Check `@username` when assigning work to distinguish them.
- Edit your display name, avatar and bio on your profile. The bio can contain up to 140 characters. Click a member’s name or avatar to open their profile. Only you and members who still share a project with you can see yours. Each viewer sees only the projects you have in common.
- Orbit rechecks access when membership or permissions change while you are viewing someone’s profile. Once you have no shared projects, you lose access to that profile. Teammate details disappear when you go offline and reload under current permissions when you reconnect. Updates from other devices leave any draft in your own profile editor intact.
- New passwords must be 8–128 characters long. Orbit rejects common weak passwords. Changing your password invalidates your existing sessions and personal agent grants. Any account can set up an authenticator under **Account security**. Once enabled, sign-in requires a one-time code or a backup code. For platform administrator password setup and recovery, see [deployment and maintenance](DEPLOYMENT.en.md#administration).

## Project roles

The table applies to active projects. This guide refers to the owner and project administrators as *project managers*.

| Action | Owner | Project administrator | Regular member |
| --- | --- | --- | --- |
| View members, collaborate on documents and whiteboards, comment, upload files and use Pi when enabled | Yes | Yes | Yes |
| Create tasks | May assign any active member | May assign any active member | Self or unassigned |
| Start or submit a task | Only as assignee | Only as assignee | Only as assignee |
| Edit or reassign a to-do task, accept or return work, archive or unarchive a task | Yes | Yes | — |
| Delete a to-do or completed task | Yes | Yes | — |
| View and download shared files and previous versions | Yes | Yes | Yes |
| Manage shared files, versions and file trash | Entire project | Entire project | Files and folders they created |
| Set the project's file size limit | Yes | Yes | — |
| Rename the project, change its time zone, manage invitations, remove regular members and hand off tasks | Yes | Yes | — |
| Manage Pi and view project request history, storage and logs | Yes | Yes | — |
| Appoint or demote project administrators, initiate ownership transfer, archive or unarchive the project | Yes | — | — |
| Delete the project, restore it from project trash or permanently delete it | Yes | — | — |
| Leave voluntarily | Must transfer ownership first | Yes | Yes |

A reviewer must give a reason when returning work. Only completed tasks can be archived or unarchived. To take a completed task off the board and keep its linked material, archive it.

Project owners and administrators must confirm before deleting a to-do or completed task. Orbit records the deletion and removes the task's links to files and sources. The original files, document text and whiteboard objects remain. Project trash cannot restore an individual task.

All members can manage their grants under **Project settings → Agent access**. Even **Full access** covers only **the collaboration actions you can currently delegate**. Promotion to administrator leaves old grants unchanged. Losing management privileges removes the ability to assign work to others. An authorized person must handle final review, returns, project administration and model configuration in the web app or the Windows app while online. See [connecting an agent](AGENT-QUICKSTART.en.md).

## Project discussions and personal space

Members can read message history in their project, send messages, reply and quote content. They may edit or unsend only their own messages. When someone joins or rejoins, existing history starts as read. In an archived project, members can read discussions but cannot send, edit or unsend messages or turn them into tasks.

**Project messages** brings together discussions from projects you can currently access. Mentions match member accounts. Your read position syncs across devices for the same account. Windows notifications are off by default and work only while the client is running. They omit project names, filenames and message previews. Conversations are hidden offline. On reconnect, Orbit rechecks access and fetches missed changes. Leaving, removal or project deletion ends the affected members’ ability to read and send messages.

A task created from a discussion has its own description and attachment versions. Once creation is confirmed, editing or unsending the original message leaves the task unchanged. Unsending a message also leaves uploads in Shared files. Manage those separately under the relevant file permissions.

**My tasks** lists your assigned to-do and in-progress tasks. A project’s tasks leave your personal list when the project is archived or moved to the trash, or when you leave.

## Friends and direct messages

- Send a friend request using the full username. A display name cannot identify the recipient. Even teammates must wait for acceptance before sending direct messages. Senders can withdraw requests and recipients can decline them. Project management privileges and project agent grants give no access to direct messages.
- Both people can read and write direct messages only while they remain friends. Each can edit or unsend only their own messages. Removing or blocking a friend prevents both people from reading or sending direct messages. The server keeps the history, so it becomes readable again if they reconnect as friends. Blocking also prevents new friend requests. After unblocking, a new request must be accepted to restore the friendship.
- Friendship gives no extra project rights. Leaving a shared project preserves the friendship. Removing a friend leaves project memberships intact. A friend’s profile lists only shared projects the viewer already has permission to see.
- Direct messages are text conversations that require a connection. In the personal space you can hide previews for direct and project messages together. Opening a conversation still shows its contents. Project offline copies exclude conversations and direct message drafts. Disconnecting, reloading, signing out or losing access clears unsent direct message drafts.

## Shared files and file trash

Each project has a **Shared files** area. Members of an active project can upload any file type, including files without extensions. Filenames must be valid. Each upload must fit within the per-file limit and the remaining project space.

- **Document attachments.** Paste or drop files into the editor, click the paperclip in the toolbar or choose **More → Upload attachment**. Orbit saves each upload at the root of **Shared files** and inserts a link to the latest version. If a name is taken, Orbit renames the new file and keeps both. Undo removes only the link. To reference an existing file, choose **More → Insert shared file**.
- **Preview and download.** The server stores originals outside the web root under separate identifiers and checks project access for every request. Orbit inspects the actual contents of each version before offering previews for eligible PDFs, images, text, Markdown, audio and video. Office files, archives, scripts and versions that fail preview checks can still be downloaded. Downloads retain the current filename in the project, including Chinese characters, spaces and multiple extensions. This also applies to historical versions. Check the source before opening downloaded files.
- **Manage versions.** The file creator and project managers can rename a file, publish a new version or restore a previous one. Renaming and publishing a new version must preserve the original extension. Restoring a version creates a new version record. Existing task submissions and approvals still point to the original versions. Uploading a new version leaves file management rights unchanged.
- **File trash.** Trashed files cannot be downloaded directly. Restoration uses the original folder if available and falls back to the root otherwise. Orbit resolves name collisions automatically. A regular member may move, trash, restore or permanently delete a whole folder only if they manage every file and subfolder involved. Check linked tasks, documents and whiteboards before permanent deletion. The affected historical versions and references will lose their original files.

### File size limit

Project owners and administrators can open **Project settings → Storage and logs → File size limit**. Enter a whole number from 1 MiB up to the project quota. The interface labels MiB as MB.

Choose **Project quota** to use the current quota or **Default** to restore the [deployment default](DEPLOYMENT.en.md#optional-settings-and-troubleshooting), normally 512 MiB and never higher than the project quota. Select **Save changes**.

Changes apply only to new uploads, including new versions. Members with access can still download existing versions. The rules for previews, Pi file access and text extraction stay the same.

## Web, Windows and CLI access

The [Windows app](WINDOWS.en.md) uses your member account. An offline device cannot learn about server-side revocations immediately. Offline access lasts until the earlier of seven days after the last online verification or the end of the login session. On reconnect, Orbit rechecks the account, project and membership permissions. Signing out clears the current account’s local copies. Before handing over a device, sync or export any changes you want to keep. Manage separately saved files yourself.

The [`orbit` CLI](CLI.en.md) requires a connection and uses a separate personal grant for one project. After running `orbit login`, verify the device, project, permissions and expiration in a browser. Orbit uses the short code and polling mechanism from the [RFC 8628 device authorization flow](https://www.rfc-editor.org/rfc/rfc8628.html) exclusively for the Orbit CLI. Enter only the code displayed by the terminal where you just initiated sign-in. Never use a code forwarded by someone else.

The code expires after ten minutes. Orbit checks the account, project and membership both at approval and when the CLI redeems the grant. Signing out of the web app between approval and redemption invalidates the request. Moving the project to the trash and restoring it during that interval also invalidates the request.

After successful redemption, signing out of the web or desktop app leaves the grant active. To end access, run `orbit logout` or revoke the grant under **Project settings → Agent access**. Manual tokens and device sign-in use the same permission presets. Uploading a new file requires `files:upload`. Searching for or downloading files requires `files:read`. Publishing a new version also requires `files:revise` and permission to manage that file.

## Invitations, member removal and handoffs

**Invite a member.** Under **Project settings → Members and invites**, generate a code or copy an invitation link. Both refer to the same invitation, which expires after seven days by default. Revoking it invalidates both. New members join as regular members. The owner can choose **Make admin** or **Remove admin role** in the menu on each member’s row. Before removing an administrator, the owner must withdraw those privileges.

**Remove a member.** Click the unfinished task count to inspect the work on the board. After choosing **Remove member**, you can select one active member to take over the work or leave some or all tasks unassigned. Members leaving voluntarily can only return work to the unassigned queue. If the list changes before confirmation, review it again.

| Task state at departure | With a successor | Returned to the unassigned queue |
| --- | --- | --- |
| To do | Change the assignee. | Clear the assignee. |
| In progress | Keep the current progress. | Move back to To do and retain the history. |
| In review | Keep the submission and its versions. The new assignee handles revisions if the work is returned. | Withdraw the pending review and retain earlier submissions and attachments. |
| Completed or archived | Preserve authorship and review records. | Excluded from handoff. |

When a member leaves or is removed, Orbit closes their collaboration connections and stops their active generation requests in that project. It revokes their project agent grants and any active invitations they issued there. Files, comments, document versions and published work remain in the project. Private conversations and unpublished drafts stay out of the handoff. Other projects are unaffected.

To bring a removed member back, a project manager can filter the member list by **Left** and select **Invite again**. Returning members start as regular members and must create new grants.

**Transfer ownership.** The owner chooses a successor under **Project settings → Projects**. The successor must be an active member and accept within 48 hours. Ownership stays with the current owner until acceptance. Once the transfer is complete, the previous owner becomes a regular member. The original creator remains on record. Review the transfer again if project details change. Start a new transfer if it expires or the successor leaves.

## Archive, delete and restore projects

**Archive a project to keep read-only access.** Current members can still view the content. Project edits, Pi calls and agent writes stop. Active invitations and pending ownership transfers expire. Unrevoked, unexpired agent grants retain only their authorized read operations. While the project is archived, you can still revoke grants, withdraw privileges or remove members. When collaboration resumes, unfinished work left by former members returns to the unassigned queue.

**Delete a project to end access for all members.** Only the project owner can perform the following operations, and they must be online. Archived projects can also move to the trash. Verify your identity again when prompted for sensitive actions.

1. Ask members to sync or export any local changes they need. Under **Project settings → Projects → Delete project**, check the project number, enter the full name and confirm **Move to trash**. Address any warnings about pending local changes first.
2. The server stops access and live collaboration, revokes project invitations and all agent grants, cancels pending transfers and clears Pi recipient confirmations. The project disappears from members’ workspaces. **It stays under the owner’s My projects → Project trash until the owner restores it or confirms permanent deletion.** There is no automatic purge.
3. **Restore project** brings back project content, member roles and the previous archive status. A previously archived project remains read-only. Issue new invitations and agent grants and reconfirm Pi recipients. Restoring the project cannot recover changes that never reached the server.
4. **Delete permanently** requires another check of the project number and full name. Once confirmed, the project cannot be recovered in Orbit. Orbit deletes tasks, documents, whiteboards, shared files, all their versions, project Pi conversations and configuration. The server queues original files for cleanup. Platform audit records, usage statistics, independent backups and copies members have downloaded may remain.

## Platform administration and auditing

Platform administrators open **Administration** from the account menu. They can manage accounts and platform roles, revoke agent grants, configure [instance-wide Pi policy](PI.en.md#deployment-policy-and-troubleshooting), and review statistics and audits. A platform role alone gives no project membership or access to file contents, private conversations or model keys.

Exceptional actions to archive a project, resume collaboration or transfer ownership require identity verification and a reason. An exceptional transfer is available only if the current owner is unavailable. The designated member must still accept. Platform administrators cannot delete a project on behalf of the owner or operate the owner’s project trash.

- **Storage.** The default quota is 5 GiB (5,120 MiB) per project. Project managers can check usage for current versions, earlier versions and trash under **Storage and logs**. Multiple versions referencing the same stored object count only once. Only platform administrators can raise the total quota by opening the project under **Projects** and selecting **Increase storage**. This preserves any custom file size limit.
- **Activity records.** Project managers can view successful project administration actions under **Storage and logs**. Platform administrators can filter **Audit log** by object, action and time to check outcomes. Sensitive operations require recent authentication. If more than five minutes have passed, verify your identity again when prompted.

## API access boundaries

In the table, `P` means `/api/projects/{projectId}`. The web and Windows apps use login sessions. Requests that change data trigger origin and permission checks. The CLI and external agents use personal Bearer credentials under `/api/v1/`. See `/openapi.json` at the server root for the available operations.

| Endpoint | Access |
| --- | --- |
| `P/members`, `P/board`, `P/assistant` | Project views and model catalog for current members. Private Pi conversations are isolated by project and person. |
| `P/invites`, `P/activity`, `P/upload-limit`, `P/assistant/manage` | Current project managers. Model tests and request logs are under `manage/test` and `manage/calls`. |
| `P/agents` | External agent grants you issued in this project. |
| `P/messages` | Project members’ message history, sending, editing, unsending and individual read positions. |
| `/api/messages`, `/api/messages/mentions` | Project conversations and mentions visible to the current account. Event streams never broadcast message bodies. |
| `/api/me/agenda` | Your to-do and in-progress assignments in active projects. |
| `P/trash`, `/api/project-trash` and their restore and permanent deletion operations | Current project owner only. Project trash lists only deleted projects that you own. |
| Endpoints under `/api/admin/` | Platform operations, policy and aggregate data. Project management endpoints handle project model settings. |
| `/api/v1/me` | The project, authorizing member, agent and currently effective scopes bound to the personal grant. |
