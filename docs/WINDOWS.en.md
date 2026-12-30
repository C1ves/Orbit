# Orbit for Windows

[中文](WINDOWS.md) · **English**

The Windows app connects to the same self-hosted server as the web app. Both use the same project permissions, versions, and task workflows. Each project keeps its materials in **Shared files**. Local agents use the [bundled Orbit CLI](CLI.en.md) with a separate grant for each project.

## Extract and launch

The Windows package runs on x64 editions of Windows 10 and 11. **`Orbit-1.0.0-win-x64.zip`** includes the desktop app, the CLI, and the .NET runtime. This portable package requires no installation and leaves `PATH` unchanged.

The first Windows release is unsigned. Download it from [GitHub Releases](https://github.com/C1ves/Orbit/releases) or a trusted site run by your team. If you are unsure of the source, check with your server administrator first. Never disable system protections to run Orbit.

1. Download the Windows ZIP and its matching SHA-256 checksum file from the release page or your team's `/download` page. Use `Get-FileHash .\Orbit-1.0.0-win-x64.zip -Algorithm SHA256` in PowerShell and compare the result with the checksum from the trusted source.
2. Right-click the ZIP, choose **Extract All**, and extract everything into a new local folder. Double-click **`Orbit.Desktop.exe`**. Avoid running it from inside the ZIP or copying only the executable. Keep the `web` folder beside the executable. The app loads its interface from that folder.
3. The desktop interface requires Microsoft Edge WebView2. If the runtime is missing, choose **Get WebView2** to open [Microsoft's site](https://developer.microsoft.com/microsoft-edge/webview2/). Install the Evergreen Runtime and choose **Retry**. For an offline computer, download Microsoft's x64 standalone installer in advance. Orbit never downloads or runs the installer automatically.
4. Open PowerShell in the extracted folder and run `.\cli\orbit.exe --help`. Use `.\cli\orbit.exe login` to connect a local agent. For the standalone Windows CLI package, use `.\bin\orbit.exe` instead. Either CLI works with the desktop app closed.

The app follows the Windows display language by default. In **Display settings → Language**, choose **English**, **简体中文** or **Follow system**. The desktop app saves this setting separately from your browser.

## Connect to a server

On first launch, enter the HTTPS base URL from your team, such as `https://orbit.example.org`. An optional port is allowed. Leave out project links, account details, query parameters, and `/api`. You can use HTTP only for a server on the same machine, such as `http://localhost:4380`. Use an HTTPS certificate trusted by Windows. The server must allow the chosen origin and forward regular requests and event streams under `/api/`, along with WebSocket connections at `/collab`.

Orbit waits for confirmation before connecting to the first server you select. It opens that server on subsequent launches. Use the **…** menu in the upper-right corner to check the current address. Choose **Switch server** or press **Ctrl + ,** to change it. Switching preserves local data and pending edits for the previous server. Launching with `--server` temporarily overrides the address and leaves your usual selection intact.

Drag an empty area of the title bar to move the window. Double-click it to maximize or restore the window. The **…** menu also provides Back, Forward, Refresh, and Downloads.

## Working offline

1. **Before going offline**, open **My projects** and choose **Offline access → Make available offline** on a project card. Wait until the cached count matches the total number of documents and whiteboards. Opening a project also starts preparation automatically. For a downloaded project, open **Local copy** to see when it last updated, refresh it, and check how many files you have kept. Orbit stores the file listing separately from the originals. For each original you need, open its menu in **Shared files**, choose **Keep offline**, and wait for **Available offline**. If a transfer stops, the app keeps completed chunks, resumes the download when it can, and verifies the version and checksum.
2. **While offline**, you can close and reopen the app, view cached boards, tasks, and file listings, open the originals you kept, and edit locally saved documents and whiteboards. Press **Ctrl + K** to search local tasks, filenames, and cached document and whiteboard content, including unsynced edits. Only cached task comments, activity entries, and version history are available. Edits enter the pending list once the local write finishes. Confirm that the app has saved your work locally before closing the window. Changing task status, managing projects, accessing uncached content for the first time, and using the CLI all require a connection.
3. **Queue uploads** while offline if needed. Pending uploads take up local disk space. Once you reconnect, open the corresponding project to continue uploading. If a filename already exists or a version has changed, choose how to proceed in the upload history.

Offline access lasts up to seven days after the last successful online check. If your sign-in session expires sooner, offline access ends then. A disconnected device cannot see permission changes on the server in real time. Once offline access expires, the session becomes invalid, or sign-in is locked, reconnect and sign in again. Offline sign-in also requires a valid session expiration time from the server. We recommend keeping the desktop app and server on the same version.

### What happens after reconnection

Reconnect to the original server with the same account. Click the sync status to open **Sync and offline** and review pending documents and whiteboards. The app checks your project access and the project's archive history before deciding whether it can merge each edit.

```mermaid
---
config:
  flowchart:
    nodeSpacing: 24
    rankSpacing: 32
    padding: 10
---
flowchart TD
    access{"Is the original access<br/>still valid?"}
    access -->|No| revoked["Clear restricted copies<br/>and unsynced edits"]
    access -->|Yes| archive{"Has the archive status<br/>changed?"}
    archive -->|No| merge["Merge edits"]
    archive -->|Yes| hold["Pause sync and<br/>export old drafts first"]
    merge -->|Server confirms save| done["Synced"]
    merge -->|No confirmation yet| wait["Keep edits and<br/>wait to retry"]
```

- **Access is still valid and the archive status has not changed.** The app fetches project updates and uses Yjs to merge concurrent document and whiteboard edits. An edit leaves the pending list only after the server confirms that it was saved. If confirmation takes a long time, check your connection. Choose **Reconnect** when offline or **Sync now** when online. Sync or export any edits you need before signing out.
- **The archive status has changed.** The app pauses old drafts and uploads even if someone has since unarchived the project. Choose **Export** under **Local edits** and **Save as** under **Paused uploads**. Check that the saved copies are usable before removing pending items.
- **You have lost access to the project.** If you leave a project, someone removes you, or the project moves to the trash, the app clears restricted copies and their unsynced edits when it verifies access. Rejoining or restoring the project does not automatically upload old drafts.

To free disk space, go to **My projects → Local copy**, choose **Remove local copy**, and confirm. This clears the project's cache only on this computer. The server copy and other devices are unaffected. Finish syncing or resolve any pending edits and uploads first. Downloading the project again requires a connection.

## Personal space, friends, and notifications

Orbit opens **My projects** when you launch the app or sign in normally. Open the first card, marked **Last opened**, to resume your work. While offline, you can open only projects with a local copy. The **…** menu in the upper-right corner of a card lets you jump to a specific project page. Click the Orbit logo in the upper-left corner of a project to return to your personal space. If you sign in through an invitation or a link to content, Orbit takes you to the linked destination.

The top navigation in your personal space gives you access to tasks, direct messages, project messages, and friends. Under **Friends**, enter the other person's full username to send a request. Both people must agree to become friends before they can exchange direct messages, even if they share a project. Friendship leaves project permissions unchanged.

While online, you can send and receive direct text messages, view history, edit messages, and withdraw them. Click the eye icon in **Direct messages** or **Project messages** to hide preview text in both places and in the project's **Inbox**. Your read position advances only when you open the conversation and read it. Unsent direct message drafts exist only in memory for the current session. Going offline, refreshing, signing out, or removing the friend clears them. If either person removes or blocks the other, both lose access to the conversation. Becoming friends again restores access to its history.

Use **Project chat** to send and receive project messages. Find unread conversations and mentions across projects in **Project messages** in your personal space or in **Inbox** inside a project. Conversation history is temporarily hidden while offline. Once you reconnect and Orbit verifies access, the current conversation catches up on new messages, edits, and withdrawals. If your connection drops while sending, check the message history first. You can retry from the same page if the draft is still in the input box. Save any unsent text yourself before leaving the page.

Turn on **Windows notifications** in **Project messages** or **Inbox** to receive alerts for project messages and direct messages from friends. Notifications are off by default. The preference applies only to the current server and account on this computer. After signing out, you must enable it again. Turning notifications off leaves unread counts unchanged.

When Orbit is running, connected, and in the background, Windows can show alerts in the notification area. Banners display only “Orbit” and either “New message” or “You were mentioned.” They omit project names, member names, filenames, and message text. Click a banner to return to **Inbox**. Orbit groups alerts that arrive close together. Windows notification settings, Focus mode, or presentation mode may suppress banners.

Orbit dismisses current alerts when you turn off notifications or switch servers or accounts. It also dismisses them after confirming that you have lost project access. Closing the window stops background notifications. Reopen the app and check **Direct messages** and **Project messages** for unread items.

## Local data and signing out

- **Storage.** Orbit stores its configuration under `%LOCALAPPDATA%\Orbit\Desktop`. Each combination of scheme, host, and port has a separate WebView2 directory. Orbit separates project copies by account, project, and membership access version. Use your own Windows account and protect your local disk. Orbit does not require a separate password for project content in your user directory.
- **Closing and signing out.** Closing the window keeps local data. Signing out clears local copies for the current account. Sync or export any offline changes you want to keep first. Signing out while offline clears the local session cookie for the current server, but Orbit cannot notify the server to revoke the remote session. Manage sessions in your account security settings once online if needed. Signing out of the desktop app leaves separate Agent grants active.
- **Updating.** Confirm that your changes have synced, close the old version, and extract the entire new ZIP to a fresh folder. Start the app from that folder. Avoid overwriting files in use or mixing old and new `web` assets. Update shortcuts and Agent configurations to point to the new location. By default, both versions use the same Windows user profile. If the old version is still running, launching Orbit again brings the old window to the foreground.
- **Removing Orbit.** Delete the extracted folder to remove the program. Sign-in state and local copies live outside that folder. Before handing the computer to someone else, switch to each server you used and sign out. Revoke CLI device grants separately. Remember to check any exported documents and files you saved elsewhere.

| Action | Shortcut |
| --- | --- |
| Switch server | Ctrl + , |
| Back and forward | Alt + ← and Alt + → |
| Refresh the local interface | F5 or Ctrl + R |
| Downloads | Ctrl + J |
| Project command menu | Ctrl + K |

## Build from source

On x64 Windows, install Node.js 24.x (24.12 or later), npm 11, the .NET 10 SDK, and PowerShell. Run these commands from the repository root. The first build needs access to npm and NuGet. The build script looks for `.local/windows-tools/dotnet/dotnet.exe` in the repository first. It can also use an SDK on `PATH`.

```powershell
npm ci
npm run typecheck
.\clients\windows\build.ps1
```

A standard build puts the release ZIP and its matching checksum file in `dist/`. For local tests it also creates `.local\Orbit-1.0.0-win-x64\` and the corresponding `.zip` and `.zip.sha256` files. When you specify `-OutputDir`, the script writes only to that directory and alongside it. Use `-DefaultServer 'https://orbit.example.org'` to prefill the server address on first launch. The default is blank. Use `-DesktopOnly` to build just the desktop app for development and testing.

Vite writes the desktop build separately from the regular website. The desktop host serves local pages, scripts, fonts, and styles under the selected server's origin. Missing interface assets never fall back to the remote site. Data requests and collaboration connections still go to the server. The host exposes no local file API or native objects to web pages. When you follow an external link, the host opens it in your default browser. WebView2 handles downloads.

## Standalone verification

```powershell
.\clients\windows\build.ps1 -DesktopOnly -OutputDir .local\desktop-test
node tests/windows-host.mjs
```

The host test starts the actual desktop application, two temporary local servers, and a separate temporary profile. It checks cold startup, server isolation, single-instance behavior, same-origin requests, event streams, collaboration connections, downloads, offline sign-out, the offline PDF worker, and closing the app again after canceling a close request.

The test also runs the executable without its local pages and, in a separate case, points only the test child process at an empty WebView2 directory. It verifies that both cases stop startup without requesting a remote page. Set `ORBIT_WINDOWS_EXE` to test another published executable. Only the test process sets a temporary debugging port. The app does not enable one on its own.

After a standard build, use either command below to check the ZIP checksum, file list, and versions of the desktop app and CLI. Both commands extract the package into a temporary directory and run the bundled CLI and the actual desktop application independently of the original build folder. The second also verifies that checks fail for an incorrect checksum or a missing file.

```powershell
.\clients\windows\Packaging\Test-Release.ps1 -BasePath .local\Orbit-1.0.0-win-x64.zip
node --test tests/windows-portable.mjs
```

Set `ORBIT_WINDOWS_PACKAGE` to the path of another ZIP to test it. With this variable set, run `npm run build` and then `node tests/downloads-browser.mjs` to download that ZIP and its matching checksum file from a temporary server. For the full Windows test suite, keep the extracted folder with the same base name as the ZIP.

Run `npm run test:windows` to check offline cold starts, local copy management, simultaneous edits on two clients, resumable downloads of originals, revoked access, message notifications, and CLI task and file workflows. The suite uses an isolated PostgreSQL instance, test accounts, and a separate network switch for the test client. The notification test simulates Windows click callbacks in an offscreen window, so no banner appears on your desktop. To use a custom build directory, run `npm run test:windows -- dist/Orbit-1.0.0-win-x64`.

For an upgrade test, set `ORBIT_PREVIOUS_DESKTOP_EXE` to the full path of the previous `Orbit.Desktop.exe`. When you run `npm run test:windows`, the offline document test uses the old version to create a test copy and an unsynced draft, then starts the new version offline. After reconnecting, it checks that the web and local edits merge. It restarts the app again to check for duplicate server versions. Both versions use the same temporary data directory. Your everyday account is unaffected. Clear the variable in the current terminal when testing is complete.

To connect manually to a development server, use a separate local test directory.

```powershell
.\.local\desktop-test\Orbit.Desktop.exe --server http://127.0.0.1:4310 --profile-dir .local\desktop-profile
```

The `--background` test option runs the app offscreen for automation and requires both `--server` and `--profile-dir`. Never use a real account's profile directory for debugging tests.
