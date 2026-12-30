# Deployment and maintenance

[中文](DEPLOYMENT.md) · **English**

The web app, Windows client, and local agents all connect to the same Orbit server. Use Docker with BuildKit, Linux containers, and a Docker Compose plugin that supports [`up --wait`](https://docs.docker.com/reference/cli/docker/compose/up/). On Windows or macOS, you can use Docker Desktop. The containers provide Node.js, PostgreSQL, and npm, so you can skip installing them on the host.

## Quick start

For an existing installation, read [Upgrade](#upgrade) first. If you are rebuilding from a backup, start with [Migration and restore](#migration-and-restore). Starting the services first would initialize a new database.

For a new installation from a complete source checkout, change to the directory containing [`compose.yaml`](../compose.yaml). If you are using the cloud source archive, obtain the `.tar.gz` file and its matching `.tar.gz.sha256` from a trusted source and put them in the same directory. This Linux example uses version 1.0.0. Substitute the actual filename. **Stop if checksum verification fails.**

```sh
pkg=Orbit-1.0.0-cloud.tar.gz
sha256sum -c "$pkg.sha256" &&
  mkdir orbit-cloud &&
  tar -xzf "$pkg" -C orbit-cloud &&
  cd orbit-cloud
```

The archive contains the source needed to build Orbit. It excludes instance data, keys, `.env`, and desktop client archives. The first build requires access to the base image registries and npm. For local use, you can start the services immediately. For access from other devices, first configure `.env` in this directory as described in [Access options](#access-options). Run the remaining Compose commands from this directory.

```sh
docker compose config --quiet &&
  docker compose up -d --build --wait &&
  docker compose ps -a
```

Both `db` and `app` should show `healthy`. The `init` service finishes its work and shows `Exited (0)`. With the default configuration, `curl -fsS http://127.0.0.1:4380/healthz` should return `{"ok":true}`. Next, [set the administrator password](#administration) in a private terminal.

## Access options

### Single-host deployment and port mapping

The [default configuration](../compose.yaml) publishes Orbit only on `127.0.0.1:4380` on the host. To try it locally, open [http://localhost:4380](http://localhost:4380). For access from other devices, you can set up a [reverse proxy](#https-endpoint) on the host. Once you set `ORBIT_ORIGIN` to the team's HTTPS URL, use that URL to sign in even from the host itself. Solid lines in the diagram show requests. Dashed lines show how containers access persistent volumes.

```mermaid
flowchart TD
    team["Team devices"] -->|HTTPS| proxy["Reverse proxy on the host"]
    proxy -->|HTTP| host["127.0.0.1:4380"]
    local["Local browser"] -->|HTTP| host
    host -->|Port mapping| app["app:4310"]
    app -. Read and write .-> files[(files)]
    app -. Read only .-> keys[(keys)]
    app --> db["db:5432"]
    db -. Read only .-> keys
    db -. Read and write .-> data[(data)]
```

Docker maps the host port to `app:4310`. The application connects to `db:5432` over the container network. The database port stays internal to that network. The application reads and writes `files`, the database reads and writes `data`, and both mount `keys` read-only. Preserve all three volumes when [backing up and restoring](#persistent-storage-and-backups).

To change the published port, set `ORBIT_PORT` in the root `.env` and run `docker compose up -d --wait`. The port inside the container stays the same. Update the proxy's upstream address on the host. We recommend [Docker Engine 28 or later](https://docs.docker.com/engine/network/port-publishing/). With earlier releases, other devices on the same network segment may be able to reach ports published on loopback.

### Direct browser access on a trusted LAN

Use this option only for HTTP access from a browser on a trusted network. **The Windows client and CLI allow HTTP only on loopback addresses. To connect to another machine, configure an [HTTPS endpoint](#https-endpoint).** For direct browser access, set these values in `.env`.

```dotenv
ORBIT_HOST=0.0.0.0
ORBIT_PORT=4380
```

Open the site using the server's actual IP address, for example `http://192.168.1.20:4380`. Orbit uses the address you visit to generate invitation links, agent instructions, and API URLs. Leave `ORBIT_ORIGIN` empty for a direct connection on the same port. When copying links, use an address that other devices can reach.

`0.0.0.0` publishes the port on every IPv4 interface. Restrict access with host network rules or a cloud security group as needed. **HTTP sends passwords, sessions, tokens, and project content without encryption.** Use it only on trusted networks. Use [HTTPS](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Transport_Layer_Security) for public access.

If you use a domain name, expose a port different from `ORBIT_PORT`, or want to allow only one access URL, set `ORBIT_ORIGIN` to the full origin used by the browser, for example `http://team.example.org:8080`. Include any nonstandard port. Omit paths, query strings, and fragments. This setting leaves the listening port unchanged. Configure port forwarding separately.

### HTTPS endpoint

The operator manages the domain, reverse proxy, and certificate renewal. If the proxy runs on the same host as Orbit, keep the default loopback binding and set `ORBIT_ORIGIN` in `.env` to the actual external URL.

```dotenv
ORBIT_HOST=127.0.0.1
ORBIT_PORT=4380
ORBIT_ORIGIN=https://team.example.org
```

Forward all requests at the site root, including deep links into the web app, `/device`, `/download`, `/downloads/`, `/api/`, `/collab`, and the agent discovery documents. Preserve the `Range` request header and the `Content-Range` response header. Keep request bodies, cookies, and `Authorization` headers out of the logs.

- Point the proxy on the host at `http://127.0.0.1:4380`. Preserve the host and port users access, along with the `Origin` and `Cookie` headers. Overwrite client-supplied forwarding headers. Set the actual `Host`, `X-Forwarded-Proto: https`, `X-Forwarded-Host`, and a trusted `X-Forwarded-For` value.
- The `/collab` endpoint needs [WebSocket upgrades](https://nginx.org/en/docs/http/websocket.html). Disable response buffering for project event streams and Pi generation requests. Allow a long enough read timeout for both.
- By default, Orbit trusts only a directly connected proxy at the Docker gateway address. If the proxy runs in a container, its `127.0.0.1` points to the proxy container itself. Connect it to the application network, forward requests to `app:4310`, and set `ORBIT_TRUST_PROXY` to that proxy's actual address. Never trust all sources.

If Nginx already has a domain and certificate configured, add this mapping inside the `http` block. If there is an equivalent mapping, reuse its variable.

```nginx
map $http_upgrade $orbit_connection {
    default upgrade;
    ''      close;
}
```

Add this `location` block to the HTTPS `server` block that receives client requests directly. The example allows a 5 GiB file plus 1 MiB for multipart headers and boundaries. Adjust the [Nginx request size limit](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size) to cover the largest file any project permits. Turning off request buffering streams uploads to Orbit. [Disabling response buffering](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_buffering) lets users see events and generation progress as they happen.

```nginx
location / {
    proxy_pass http://127.0.0.1:4380;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $orbit_connection;
    client_max_body_size 5121m;
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_read_timeout 600s;
}
```

Run `nginx -t` to validate the configuration. Once it passes, reload Nginx using the host's service manager. After Orbit starts, test the actual domain from the network your clients use.

```sh
site=https://team.example.org
curl -fsS "$site/healthz"
curl -fsS "$site/AGENT.md" | sed -n '1,5p'
curl -fsS -o /dev/null "$site/openapi.json"
```

The health check covers only the application and database. Check that the URLs in `/AGENT.md` use the correct external scheme, host, and port. Confirm that two members can edit a document simultaneously, the board updates without a refresh, and original files download with their project filenames. Use this base URL in the [Windows client](WINDOWS.en.md) and as the value of `orbit login --server` in the [CLI](CLI.en.md). Keep the same URL throughout each device login. The project member must approve the request personally in the browser.

## Client downloads

The self-hosted source archive excludes desktop binaries. You can deploy the server on its own. To offer public downloads from your site, place any of the files below and their matching `.sha256` files in `.local/releases/` next to `compose.yaml`. You can offer just one package. Replace `1.0.0` in the table with the version from the root `package.json`.

| Download | Filename |
| --- | --- |
| Portable Windows client, including the Windows CLI | `Orbit-1.0.0-win-x64.zip` |
| Standalone Windows CLI | `Orbit-1.0.0-cli-win-x64.zip` |
| Standalone Linux CLI | `Orbit-1.0.0-cli-linux-x64.tar.gz` |

Generate and verify the files in a trusted build environment. Append `.sha256` to each complete filename to name its checksum file. The checksum file contains a 64-character hexadecimal digest, two spaces, and the filename. A checksum verifies that the contents survived transfer intact. Verify the software's source separately. Allow only maintainers to write to the release directory, and make sure the container's unprivileged user can read the files. The release directory is separate from project files, data volumes, keys, and backups.

For a new deployment, start Orbit normally. For a running instance, put the files in place and run `docker compose restart app` to recheck them. The server mounts the release directory read-only, calculates each file's SHA-256 at startup, and publishes only packages whose names, versions, and digests match the expected values. When running directly from source, you can set `ORBIT_RELEASES` to the release directory.

Open `/download` in a browser to check which version is available. The manifest at `/downloads/manifest.json` lists the packages this server offers, their sizes in bytes, and their digests. The endpoint `/downloads/<filename>` supports single-range requests for resuming downloads. The page and files are public. If the manifest is empty, check filenames, permissions, and application startup logs. When migrating, copy any packages you want to keep publishing separately or rebuild them.

## Administration

A new database reserves the `admin` account and leaves it inactive. From a private, interactive terminal, run the following command and enter the password twice when prompted. For remote administration, use an SSH session with a terminal and omit `-T`.

```sh
docker compose exec app npm run admin:password
```

Orbit stores a salted password hash in the database. The password stays valid until changed, including across restarts, container rebuilds, and upgrades. Running the command again resets the password and revokes the account's existing sessions and agent grants. Any paired authenticator remains in place, and a disabled account stays disabled.

The same sign-in rules apply locally and on a server. All users can enable two-factor authentication. If a user loses their authenticator, they should first try a recovery code. If both are unavailable, the operator can verify the user's identity and numeric ID, replace `USER_ID` in `docker compose exec app npm run admin -- USER_ID reset-mfa` with that ID, and run the command in a private terminal. Follow the confirmation prompt. This revokes the user's existing sessions, agent grants, and recovery codes.

## Build resources

Compose builds Orbit from source using `deploy/Dockerfile` and the dependency lockfile. Dependency installation and frontend bundling share a locked [BuildKit cache](https://docs.docker.com/reference/dockerfile/#run---mounttypecache) so that their peak resource demands do not overlap. Before each install or bundling step, `deploy/build.mjs` checks [available memory](https://nodejs.org/docs/latest-v24.x/api/process.html#processavailablememory) on the host and in the build container. It limits worker threads, npm connections, and the Node.js heap.

| Available memory at the start of the step | Maximum workers | Maximum npm connections |
| --- | ---: | ---: |
| 448 MiB to less than 1 GiB | 1 | 3 |
| 1 GiB to less than 2 GiB | 2 | 6 |
| 2 GiB to less than 4 GiB | 4 | 12 |
| 4 GiB or more | 8 | 12 |

The CPU count also limits concurrency. Before each step starts, the host needs at least 640 MiB of available memory and the build container needs at least 448 MiB. If available host memory falls below 272 MiB during the build, the script stops the current build to leave room for running services. Free up memory and try again. If resources are tight during an upgrade, you can stop the old application container after the backup and start the application again once the build completes.

To use a different base image registry, point `NODE_IMAGE` and `POSTGRES_IMAGE` at trusted copies of `node:24-bookworm-slim` and `postgres:18`, respectively. The initialization and backup scripts depend on tools in the Debian-based PostgreSQL 18 image.

## Persistent storage and backups

The default Compose project name is `orbit-stack`. The `data` volume stores PostgreSQL 18 data and `files` holds shared files. On first startup, `init` generates the database password, the encryption key for Pi credentials, and the authenticator key. It stores all three in `keys`. The application runs as a non-root user. If the original keys are missing, restore them from the same backup as the data.

Use `docker compose stop` to stop the services. Running `docker compose down` removes the containers and preserves named volumes. **Never run `docker compose down -v` or prune volumes you still need.** Record the actual [Compose project name](https://docs.docker.com/compose/how-tos/project-name/). A command-line `-p` takes precedence over both `COMPOSE_PROJECT_NAME` and the `name` in the configuration. Changing the project name selects a different set of volumes. Use a distinct project name and port for each installation.

If you run multiple instances on the same machine, give each a different hostname. Browsers share cookies by host, so instances on different ports can overwrite each other's sign-in state.

### Backup

The database backup includes issued project grants. To prevent a pending device authorization from being claimed twice, the backup script uses [the table data exclusion option in `pg_dump`](https://www.postgresql.org/docs/18/app-pgdump.html) to skip incomplete device logins while preserving the table structure. After a restore, run `orbit login` again if the terminal is still waiting for browser approval.

Ask members to finish syncing first. Server backups exclude files that have yet to upload, offline edits still on devices, and copies that users saved elsewhere. Check that the database is running and that there is enough disk space. Then stop the application. If you previously specified a project name with `-p`, keep using it for backups and upgrades, for example `docker compose -p orbit-stack ps`.

```sh
docker compose ps
docker compose stop app && docker compose run --rm backup
```

On success, record the `.local/backups/orbit-…` directory name printed by the command. It should contain `orbit.dump`, `files.tar`, `keys.tar`, and `SHA256SUMS`. The backup uses the file revisions referenced by the database, verifies their actual bytes, and includes previous revisions, the file trash, and the project trash. If a write lock, missing file, or insufficient disk space interrupts the backup, resolve the problem and retry. **Never restore from an incomplete backup directory.**

After a routine backup, run `docker compose up -d --wait` in the current release directory to resume service. For an upgrade or final migration, keep the old application stopped until the new instance passes its checks. If you cancel the upgrade before starting the new version, you can restart the old application from its original directory.

**Backups contain account data, keys, and private project content.** Encrypt the entire backup directory and store a copy off-site. Keep a separate record of the release version and deployment configuration. Keep backups out of Git and public download directories. Rehearse restores regularly in an isolated environment.

### Migration and restore

1. Prepare the release that matches the backup on the target host. **Restore before running `up` for the first time.** Otherwise, `init` will generate new keys. Place the entire trusted backup directory under `.local/backups/` in the target deployment directory. Keep its name and all files intact. If root created the backup, transfer it securely using an account with read access and keep the permissions private.
2. For a production migration, configure `.env` for the target host's [access options](#access-options). To rehearse on the same machine, use a separate directory, a fresh Compose project name, and an unused port. Check that neither exported variables of the same name nor a `-p` option overrides the settings. This example binds to loopback only and pauses model calls.

```dotenv
COMPOSE_PROJECT_NAME=orbit-rehearsal
ORBIT_HOST=127.0.0.1
ORBIT_PORT=4381
ORBIT_ORIGIN=
PI_FORCE_OFF=1
```

3. Set `backup` to the actual backup directory name. The command accepts only the name, without the parent path. Wait for verification and restoration to complete successfully before starting the services.

```sh
backup=orbit-20261229T120000Z-AbCd1234
docker compose config --quiet &&
  docker compose run --rm restore "$backup" &&
  docker compose up -d --build --wait
```

For the prebuilt image bundle, load the images first and replace the startup command with `docker compose up -d --no-build --pull never --wait`. Use this command for upgrades as well.

The restore command refuses to proceed if **any** target volume is nonempty. It verifies the archives, starts a temporary offline database, and checks file revisions. If interrupted, preserve the failed installation for diagnosis and retry with another set of fresh volumes. Never direct traffic to a partially restored instance. With the rehearsal settings above, use `curl -fsS http://127.0.0.1:4381/healthz` to check the service.

4. Verify user accounts, friendships, direct messages and read positions, member roles, both trash folders, live documents, tasks, and downloads of historical file revisions. After a change of address, copy fresh invitation links and agent setup instructions. Update the server URL in the Windows client. Device authorizations are specific to each server, so run `orbit login` again with the new URL. For automated processes, check `ORBIT_URL` and the project grants. Use the original path and eight-character ID to locate the same resource on the new site. Absolute links already embedded in content stay unchanged.
5. **Allow writes to only one instance during the switch.** Restoring an older backup can bring back projects that were permanently deleted or grants that were revoked after the backup. Before reopening the site, review all changes since the restore point to project deletions, passwords, roles, memberships, invitations, agent grants, and model credentials. Reapply the relevant access and data-handling decisions.

## Upgrade

Public releases start at 1.0.0. Use the database migration history and SQL checksums to determine which migrations apply. Keep the original database, keys, and file volume. **Do not clear the migration table, replay every SQL file, or edit scripts that have already run.** This deployment uses PostgreSQL 18. Rehearse any change of PostgreSQL major version separately.

Existing device authorizations survive the upgrade. Check `/device` and `/download` afterwards. The first time you add the download directory mount, run `docker compose up -d` to apply it. Restarting an existing container leaves its mounts unchanged. When replacing client downloads, use the filenames and checksums for the new version.

Verify the new release archive first. Save a separate copy of the current version and `.env`, if present. In the old release directory, follow the [backup procedure](#backup) to stop the application. Confirm the backup completed and **leave the database running**. Switch to the new source checkout or enter the directory where you extracted the new release. Reuse the original `.env`, Compose project name, and three volumes. If you change directories, retain `.local/backups/` in the old directory. Future backups go under the new directory.

Run `docker compose ps -a` in the new directory first. You should see the original `db` and the stopped `app`. If the list is empty, check the Docker context and project name before proceeding to avoid creating a separate empty database. Once you have confirmed the correct instance, run the following commands.

```sh
docker compose config --quiet &&
  docker compose up -d --build --wait &&
  docker compose ps -a
```

Before accepting connections, the application applies missing SQL migrations in order and verifies the checksums of previously applied files. Check free disk space before upgrading. Backfills on large tables can take extra time and space.

After the upgrade, check `/healthz`, sign-in, collaborative editing, tasks, file revisions, and trash. Use two member accounts to verify live notifications, synchronized read positions, and message history on the personal home page and inside projects. The outer proxy must allow continuous streaming for `/api/messages/events` and the project event streams. Turn off response buffering for these routes.

If a migration fails, preserve the failed instance for diagnosis. Use the original release and the complete pre-upgrade backup to [restore into fresh volumes](#migration-and-restore). **Never let the old application write to a database that has already been migrated.**

When upgrading from site-wide model management, Orbit keeps historical credentials isolated. It does not assign them to projects automatically. Project managers need to configure, test, and enable Pi in each project. Older development databases still use `compose.dev.yaml` and stay separate from the default full deployment.

## Optional settings and troubleshooting

See the [FAQ](FAQ.en.md) for more troubleshooting steps.

| Setting or symptom | Guidance |
| --- | --- |
| `ORBIT_FILE_MB` | Set the default per-file limit to 1–512 MiB (default 512 MiB). Orbit uses the project quota if it is smaller. Project owners and administrators can [set a project limit or restore the default](PERMISSIONS.en.md#file-size-limit). |
| `ORBIT_PROJECT_MB` | Each project gets 5,120 MiB by default. A platform administrator can raise the quota for an individual project. The higher of the two values applies. Earlier versions and trash count toward the quota. Each stored object counts once. |
| Upload returns 413 | Check the project’s file size limit, remaining storage and request size limits at each proxy. Send one file per request. |
| An upload succeeds but no preview appears | Orbit checks the extension and actual content of each revision. Previews support UTF-8 text and Markdown up to 4 MiB, and images up to 32 MiB and 32 million pixels. Office files, archives, and revisions that fail the preview checks are available only as original downloads. Previews, Pi and text extraction have separate limits that stay in place when you raise the upload limit. |
| `PI_MODE` / `PI_FORCE_OFF` | The initial platform policy defaults to `live`. Each project enables Pi separately. Set `PI_FORCE_OFF=1` to pause all new calls and model tests while retaining the configuration. |
| `PI_TRUSTED_HOSTS` | The default is `api.deepseek.com`. Separate multiple hosts with commas and include nonstandard ports. The [Pi model service](PI.en.md) must use HTTPS even if users access Orbit over HTTP. |
| Port already in use | Change `ORBIT_PORT` in `.env` and rerun the startup command. Check `/healthz` at the address and port actually used on the host. |
| Untrusted request origin | For direct IP access, compare the browser port with `ORBIT_PORT`. If you set `ORBIT_ORIGIN`, verify the scheme, host, and port. When using a proxy, check the forwarded headers. |
| Build or startup did not finish | Check `docker compose ps -a`, `docker compose logs --tail 60 init db app`, and free disk space. Keep keys, the full environment, and logs containing credentials private when asking for help. |
