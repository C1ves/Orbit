# Releasing Orbit

[中文](RELEASING.md) · **English**

[CI](../.github/workflows/ci.yml) and [release builds](../.github/workflows/release.yml) run independently. PRs, merges, branch pushes and tags do not publish a release. Select a commit to ship its exact snapshot. Later commits can wait for the next version.

## Merge checks

PRs, merge queues and pushes to `main` use the same [selection rules](../CONTRIBUTING.en.md#how-ci-selects-checks). [CI](../.github/workflows/ci.yml) compares the base with the checked-out commit, including deletions and both sides of renames. Browser scenarios follow the affected modules. A download-page change exercises downloads, checksums and copying commands. The app shell and general shared code exercise two-user task collaboration. When API checks run on `main` they also test deployment and recovery. If the base is unavailable, CI runs every automatic job with the two-user workflow as its browser check.

- In **Settings → Rules → Rulesets**, use `PR checks` as the required status on `main` if you enforce merge checks. Individual platform and browser jobs run only when selected.
- The first job's summary lists the selected checks. The aggregate fails if the repository check fails or a selected job fails, is cancelled or does not run. Planned skips are allowed.
- In **Actions → CI → Run workflow**, select `all` for the full CI suite or choose `repository`, `api`, `smoke`, `web`, `files`, `windows`, `linux` or `deploy`. Choose `smoke` for two-user task collaboration, `web` for all end-to-end, file and visual checks, or `files` for just file and visual regressions. Manual runs have a separate status and cannot satisfy a PR check.
- CI has read-only access to repository contents. Keep production credentials, SSH keys and user data out of PR tests.

## Preparing a version

1. Run `npm version X.Y.Z --no-git-tag-version` to update the root `package.json` and npm lockfile. Builds read the version from the root manifest for archive names and application versions. Check the matching level-two heading in both [changelogs](../CHANGELOG.en.md) and update examples in both languages.
2. Install dependencies in a clean checkout. Run the [regression tests](../CONTRIBUTING.en.md#testing). Check screenshots, example domains, third-party credits, license files and migration checksums. Preserve every historical SQL file.
3. On Windows x64, exercise the real WebView2 host, offline startup, collaboration, offline files, sessions, messages and CLI. If a previous version is available, point `ORBIT_PREVIOUS_DESKTOP_EXE` at its executable and test the upgrade with a separate profile. See [Windows verification](WINDOWS.en.md#standalone-verification).
4. Test upgrades on an isolated Docker engine. With a trusted previous application image, set `ORBIT_PREVIOUS_IMAGE` to its local tag and run `npm run test:cloud`. The test creates data in temporary projects and volumes, replaces the application and checks migration records, membership and files. Clear the variable afterwards.
5. Select a passing commit and copy the full 40-character SHA from `git rev-parse HEAD`. Inspect `git show <SHA>:package.json`. Choose a commit reachable from a repository branch and verify exactly which changes it contains.

## Creating a release

In GitHub Actions, choose **Release from commit → Run workflow**. Run the workflow itself from a trusted branch and paste the full SHA into `commit`.

- By default the workflow builds and verifies the packages. Its `orbit-clients` and `orbit-cloud` artifacts are available for three days. This run creates no tag or release.
- To prepare a draft, run again with the same SHA and select `create_draft`. Both build jobs check out the chosen commit. Only the final, separate job has write access. It checks the files and digests, creates or reuses a `vX.Y.Z` tag pointing to the commit and uploads five archives and five checksums to the draft. Existing tags stay in place and existing releases are never replaced.
- **Anyone with read access can see the tag.** Check the draft's commit, assets, download instructions, unsigned Windows notice and upgrade notes. Click **Publish release** only after explicit maintainer approval. Manage repository visibility separately.
- Build times, SDKs and base images can affect checksums. Distribute archives and checksum files from the same run. Use a new version for corrections to a published release.

## Local verification

Start in a clean checkout on Windows x64 with Node.js 24.x (at least 24.12), npm 11, the .NET 10 SDK, PowerShell, Chrome, WebView2, Git with `git archive --mtime` support, tar and a Docker engine running Linux amd64 containers. The offline kit also requires Compose, BuildKit and Docker API 1.48 or later for platform-specific image export. The build host needs access to the image registry, npm, NuGet, Debian Snapshot and PostgreSQL APT archives. Allow several GB of free space.

```powershell
npm ci
npm run build
npm test
npm run test:e2e
npm run test:files
npm run test:visual
npm run build:windows
npm run build:cli
npm run test:windows
npm run test:cli
node tests/downloads-browser.mjs --release
npm run test:cloud
npm run build:prebuilt
$env:ORBIT_PREBUILT_DIR = (Resolve-Path dist).Path
try { node --test tests/cloud-release.mjs } finally { Remove-Item Env:ORBIT_PREBUILT_DIR }
npm run verify:release
```

Stop if any command fails. Test a fresh deployment and an upgrade in separate runs. See the [CLI development checks](CLI.en.md#development-checks) for additional Linux Secret Service tests.

- Keep exactly [five archives](../README.en.md#downloads) and their `.sha256` files under `dist/`. Each checksum file contains the lowercase hexadecimal SHA-256 digest, two spaces, the full filename and a final LF.
- `npm run build:cloud` selects tracked files needed to run the server. If the source changes, rebuild both server packages and their checksums. Rebuilding just the source archive after the image kit would leave the embedded copy out of sync.
- The image build refuses to overwrite a package. For another rehearsal, choose an empty directory with `npm run build:prebuilt -- .local/kit` and point `ORBIT_PREBUILT_DIR` there. The `.local/image-sources/` directory caches verified upstream sources.
- The site's `/download` page serves only the desktop and two CLI archives. Place those three archives and their matching checksums in the deployment's `.local/releases/` directory. Follow the [client download instructions](DEPLOYMENT.en.md#client-downloads) to check the version and manifest.
