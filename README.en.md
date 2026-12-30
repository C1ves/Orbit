# <img src="apps/web/public/orbit.svg" width="36" alt="" /> Orbit

[中文](README.md) · **English**

Orbit is a self-hosted workspace for small teams. Discuss projects, assign tasks and edit Markdown documents and whiteboards together in a browser. Use the Windows app to keep working offline.

[Quick start](#quick-start) · [Download](#downloads) · [Deploy](docs/DEPLOYMENT.en.md) · [FAQ](docs/FAQ.en.md)

![Campus Open Day task board with assignees, due dates and work in four stages, from To do to Completed.](docs/images/board.en.png)

- **Track work from discussion to review.** Turn a message or a whiteboard note into a task and follow its progress in a [shared document](docs/images/document.en.png). Reviewers see the submitted file version even after someone uploads a newer one.
- **Edit offline.** Cache a project on Windows, then edit documents and whiteboards while disconnected. The app [checks access and merges changes](docs/WINDOWS.en.md#what-happens-after-reconnection) when you reconnect.
- **Grant access per project.** Connect a local agent through the [CLI](docs/CLI.en.md#device-authorization). The [Pi assistant](docs/PI.en.md) is optional. Collaboration works without a model key.

## Quick start

If your team already runs Orbit, open its URL or connect the [Windows app](docs/WINDOWS.en.md#extract-and-launch).

Switch between English and Simplified Chinese in [Display settings → Language](docs/FAQ.en.md#how-do-i-change-the-interface-language) on the web or Windows. The CLI uses English.

To run from source, use Git, Docker with Linux containers and a Compose plugin that supports `up --wait`. The first build needs access to the image registry and npm.

```sh
git clone https://github.com/C1ves/Orbit.git
cd Orbit
docker compose up -d --build --wait
docker compose exec app npm run admin:password
```

Set the password for `admin` when prompted. Open [localhost:4380](http://localhost:4380), register a personal account and create a project. The default server listens on loopback only. [Configure HTTPS](docs/DEPLOYMENT.en.md#https-endpoint) before inviting teammates.

## Downloads

Get the archive and matching `.sha256` file from the [same GitHub release](https://github.com/C1ves/Orbit/releases). These examples use v1.0.0.

| Use case | Archive |
| --- | --- |
| [Portable Windows 10/11 app](docs/WINDOWS.en.md#extract-and-launch) including the CLI | `Orbit-1.0.0-win-x64.zip` |
| [Windows CLI](docs/CLI.en.md#extract-and-run) | `Orbit-1.0.0-cli-win-x64.zip` |
| [Linux CLI](docs/CLI.en.md#extract-and-run) for x86-64 with glibc | `Orbit-1.0.0-cli-linux-x64.tar.gz` |
| [Docker deployment from source](docs/DEPLOYMENT.en.md#quick-start) | `Orbit-1.0.0-cloud.tar.gz` |
| [Offline Linux amd64 deployment](deploy/PREBUILT.en.md) with app and database images | `Orbit-1.0.0-cloud-linux-amd64.tar.gz` |

Windows packages are unsigned. Use a trusted source, verify the checksum and extract the entire archive. The desktop app requires [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/).

## Documentation and contributing

- **Self-hosting** · [Ports and volumes](docs/DEPLOYMENT.en.md#single-host-deployment-and-port-mapping) · [Backup](docs/DEPLOYMENT.en.md#backup) · [Upgrade](docs/DEPLOYMENT.en.md#upgrade) · [Migration and restore](docs/DEPLOYMENT.en.md#migration-and-restore)
- **Team guides** · [Permissions](docs/PERMISSIONS.en.md) · [Offline editing](docs/WINDOWS.en.md) · [Connecting an agent](docs/AGENT-QUICKSTART.en.md)
- **Get involved** · [Contributing](CONTRIBUTING.en.md) · [Report an issue](https://github.com/C1ves/Orbit/issues/new/choose) · [Changelog](CHANGELOG.en.md)

[![CI](https://github.com/C1ves/Orbit/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/C1ves/Orbit/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/license-MIT-4955cf)](LICENSE)

[MIT](LICENSE) © C1ves · [Third-party notices](THIRD_PARTY_NOTICES.en.md)
