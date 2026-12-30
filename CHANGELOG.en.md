# Changelog

[中文](CHANGELOG.md) · **English**

This log covers public versions. Download archives and checksums from [GitHub Releases](https://github.com/C1ves/Orbit/releases).

## 1.0.0

Orbit's first open-source release, under the [MIT license](LICENSE).

### Team collaboration

- Find recent projects, assigned tasks, project messages, friends and direct messages in your personal space. Friendships and project roles are managed independently.
- Discuss work, link resources, assign tasks and review submissions. A submission keeps the file and document versions that were delivered.
- Project owners and administrators can delete to-do or completed tasks after confirming. Orbit records the deletion and keeps linked materials.
- Edit Markdown documents and whiteboards together. Comment on selections, compare and restore versions, add sticky notes and draw freehand.
- Paste, drop or select attachments in a document. Orbit saves each file at the root of Shared files and inserts a link to its latest version. Undo removes only the link.
- Organize shared files in folders with previews, version history and trash. Links to tasks and resources survive renames.
- The default file size limit is 512 MiB. Project owners and administrators can [set a limit for each project](docs/PERMISSIONS.en.md#file-size-limit) up to its storage quota.

### Clients and integrations

- The web and Windows apps support English and Simplified Chinese. Both follow the system language by default and remember your choices separately. The CLI uses English.
- The portable Windows x64 app caches projects for offline use. Edit documents and whiteboards offline, resume file downloads and merge changes after the app checks access on reconnection.
- Fixed black edges around rounded window corners on Windows 11.
- The standalone Windows and Linux x64 CLIs support device authorization, project switching and work with tasks and resources. Both check each project’s file size limit on upload. Grant or revoke access separately for each project.
- Projects can connect Pi to a model provider. Core collaboration works without a model.

### Self-hosting

- Deploy from the Docker source archive or the Linux amd64 image kit. Both support initialization, in-place upgrades, backups and restores to new volumes.
- Migrations 001 through 029 and their checksums are preserved. Migration 030 stores the file size limit for each project. For an existing deployment, [back up](docs/DEPLOYMENT.en.md#backup) first, then [upgrade](docs/DEPLOYMENT.en.md#upgrade) using the original volumes and configuration.
- Each archive includes license notices and has a matching SHA-256 file. The Windows binaries are unsigned.
