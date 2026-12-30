# Frequently asked questions

[中文](FAQ.md) · **English**

## Do I need to deploy a database to join a team?

No. Ask a project manager for the team site and an invitation link. Open the site in a browser, or use the same server base URL in the Windows client or CLI. For remote connections, use HTTPS and leave off `/api` and any project path.

## How do I change the interface language?

Open **Display settings → Language** and choose **English**, **简体中文** or **Follow system**. By default, Orbit follows the display language of your browser or Windows. Chinese locales use Simplified Chinese. All other locales use English.

Your browser and the Windows app remember their settings separately. Existing project names, tasks, documents and messages stay in their original language. The CLI uses English on both Windows and Linux.

## Why can I open the site here but not on another device?

By default, Orbit listens on the host's loopback address, `127.0.0.1:4380`. On a phone or another computer, `localhost` refers to that device. Follow [HTTPS endpoint](DEPLOYMENT.en.md#https-endpoint) to set up a reachable domain, a certificate, and `ORBIT_ORIGIN`. If chat or editing sessions disconnect, check whether the reverse proxy supports WebSocket upgrades and disables response buffering for event streams.

## How can I tell whether initialization succeeded?

Run these commands in the directory containing `compose.yaml`. If you specified a project name with `-p`, use the same option and name on every command.

```sh
docker compose ps -a
docker compose logs --tail 60 init db app
curl -fsS http://127.0.0.1:4380/healthz
```

The `init` container should exit successfully. Both `db` and `app` should show `healthy`. Adjust the health check URL if you changed the port. If resources are low or images fail to download, check disk space and memory. You can also [load the prebuilt images](../deploy/PREBUILT.en.md) offline. Redact sensitive information before sharing logs.

## Why does the site look empty after an upgrade?

Stop writes to the new instance first. Compare the Docker context, the output of `docker compose ls -a`, the project name, and the names of all three volumes with your previous records. Changing directories or hosts, or omitting `-p`, can select different volumes. Keep the existing volumes and follow the [upgrade guide](DEPLOYMENT.en.md#upgrade). If a migration reports a checksum mismatch, restore the matching SQL files and keep the error message and backup.

## Why does a restore require empty volumes?

Orbit restores only to fresh, empty volumes. Running `up` even once generates keys and leaves the key volume populated. Prepare a separate deployment with a new project name and an unused port. Copy the entire backup directory into `.local/backups/` and run `restore` before starting the services. After it succeeds, start Orbit and follow the [restore checklist](DEPLOYMENT.en.md#migration-and-restore) to verify accounts, file revisions, collaborative content, and grants. Server backups exclude unsynced desktop drafts.

## Why is the download page empty? Does Windows require an installer?

A self-hosted server ships without client downloads. The site operator can [add client downloads](DEPLOYMENT.en.md#client-downloads) by placing the matching release archives and their original checksum files in the release directory, then restarting `app`. You can also get the files from [GitHub Releases](https://github.com/C1ves/Orbit/releases). On Windows, extract the entire portable ZIP and keep its `web` directory intact. The first release is unsigned. Verify the source and checksum before launching it. The desktop interface requires WebView2.

## Why can I see filenames offline but not open the files?

A local project copy caches the file listing. While online, open **Shared files** and choose **Keep offline** for each file you need. If you have pending changes, reconnect and confirm that they synced, or export them before signing out or clearing the local copy. If your access was revoked or the project was archived, check **Sync and offline** for guidance. See [Working offline on Windows](WINDOWS.en.md#working-offline).

## Does the CLI need a model API key?

No. Run `orbit login` to request project access, `orbit auth status --json` to check the current account, and `orbit projects` to list projects. If the short code expires, start the login process again. Only projects that enable the Pi assistant need a model service configured on the site. See the [CLI guide](CLI.en.md) and [Pi configuration](PI.en.md).

## Where should I report a problem?

Open an issue in [GitHub Issues](https://github.com/C1ves/Orbit/issues/new/choose). Include your Orbit version, operating system, deployment method, and the shortest steps that reproduce the problem. Remove credentials, server addresses, and private content before posting.
