# Contributing to Orbit

[中文](CONTRIBUTING.md) · **English**

We welcome issues, documentation, tests and code in English or Chinese. For changes to collaboration, data structures or the way people move through the app, start by describing the use case in an [issue](https://github.com/C1ves/Orbit/issues/new/choose). Remove credentials and private data before posting.

## Development setup

Use Node.js 24.x (at least 24.12), npm 11, Git and Docker with Linux containers. The full deployment uses `compose.yaml`. The development database uses `compose.dev.yaml` with its own project name and volumes. Use test accounts and separate data.

```sh
npm ci
npm run db:up
npm run migrate
npm run dev
```

Open the [development server](http://127.0.0.1:5173). For optional settings, copy [.env.development.example](.env.development.example) to `.env` and keep it local. The database defaults are for local development only. Run `docker compose -f compose.dev.yaml stop` to stop the database and keep its data.

## Preparing a change

1. Branch from the latest `main`. Keep each PR focused on one problem. Include steps to reproduce it, the expected behavior and the scope of your change.
2. Check the [product principles](PRODUCT.en.md), [permissions](docs/PERMISSIONS.en.md) or [design guide](DESIGN.en.md) as needed. Shared contracts live in `packages/contracts`. Check keyboard access, both themes, narrow windows and long text in English and Simplified Chinese.
3. Add a regression test for a bug fix. Append migrations to `apps/api/sql` with three-digit sequence numbers. Existing migration checksums depend on every byte. Describe how you verified upgrades, backups and restores for database changes.
4. Keep LF line endings. Format only files you changed, for example `npx prettier --write path/to/file.ts`. Update `package-lock.json` and third-party notices when dependencies change. Keep the Chinese and English guides in sync when changing documented behavior.
5. Run `git diff --cached --check` and review the staged paths. Exclude local configuration, tokens, keys, user data, backups, screenshots of private content, build artifacts and test output.

Wrap web interface strings in `tr()` and add English translations to [en.json](apps/web/src/en.json). Keep placeholders intact. The web app and CLI share server messages in [server.en.json](apps/web/src/server.en.json). Leave user input in its original language.

## PR and commit titles

Use English for PR titles and the first line of commits merged into `main`. Follow the [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) format `type(scope): summary`. PR descriptions, issues, discussion and commit bodies can be in either language. One language is enough.

```text
fix(web): keep long project names readable on narrow screens
feat(macos): add a native project switcher
docs: explain how to restore a backup
ci: select browser checks by feature
```

- Use a lowercase `type`. Use `feat` for a new feature and `fix` for a bug fix. Other common types include `docs`, `test`, `refactor`, `perf`, `build`, `ci` and `chore`.
- The `scope` is optional. Name the affected area, such as `web`, `api`, `windows`, `cli` or a new platform. Leave one space after the colon.
- Start the summary with a verb in the imperative. Mark breaking changes with `!` before the colon, as in `feat(api)!: require a project ID for file uploads`, and explain the migration in the body.
- Maintainers can help translate a title from Chinese. Check the final subject before merging. For **Squash and merge**, use the agreed PR title. There is no need to rewrite intermediate commits on a development branch.

## Testing

`npm run build` runs API and web type checks, then builds the web app and its notices. API and browser tests start isolated PostgreSQL 18 containers on random loopback ports. Model tests use simulated providers. PDF fixtures need Chinese fonts. On Ubuntu or Debian, run `sudo apt-get install fonts-noto-cjk fonts-wqy-zenhei`. Browser tests use an installed Chrome by default. Set `ORBIT_BROWSER=msedge` to use Edge. The first run needs access to the test images.

| Command | Coverage |
| --- | --- |
| `npm test` | API, permissions, migrations, collaboration, assistant, messaging, device sign-in and release checks |
| `npm run test:smoke` | Two-user task workflow after a build. Select one or more areas with `npm run test:smoke -- downloads` |
| `npm run test:language` | After a build, check language selection, persistence, sync across tabs and English layouts |
| `npm run test:e2e` | Build and browser workflows for projects, messages, file references, Pi, agents and device authorization |
| `npm run test:files` and `npm run test:visual` | Files, previews, touch, keyboard, layout and motion. The visual suite needs an existing web build |
| `npm run test:cloud` | Source deployment, initialization, container replacement, backup and recovery on empty volumes |
| `npm run build:windows` and `npm run test:windows` | [Windows host, offline sync and bundled CLI](docs/WINDOWS.en.md#standalone-verification) |
| `npm run build:cli` and `npm run test:cli` | [Packaged Windows and Linux CLIs](docs/CLI.en.md#development-checks) |
| `npm run verify:release` | Five archives and their checksums in `dist/` |

The desktop and CLI builds need the .NET 10 SDK. Windows integration tests also need Chrome, WebView2 and Docker with Linux containers. Run suites that rebuild the web app one at a time.

## Pull requests

Describe why the change matters, which checks you ran and where you still need help testing. Include the source and license for new images, fonts and third-party code. You must have permission to contribute your changes under the project's [MIT license](LICENSE). Documentation-only work can start without Docker. A new client can start with its own toolchain.

### How CI selects checks

[CI](.github/workflows/ci.yml) checks versions, documentation links, English strings and placeholders, migration checksums and tracked files on every PR. The final status is `PR checks`. Selected browser scenarios share one build and run once each.

| Example change | Additional PR checks |
| --- | --- |
| README, screenshots, issue templates or an independent `clients/macos/` client | None |
| `apps/api/` | Build, API, migrations, server source package and focused browser checks |
| `apps/web/src/downloads/` | Build, three downloads with checksums, copying CLI commands, mobile and desktop layouts |
| Document attachments, upload queue or project file size limit | Change the limit, paste and upload files, keep duplicates, preview and undo |
| Web language settings or English catalogs | Build and language switching. Changes to `server.en.json` also check both CLI builds |
| Other web modules | Build and [selected browser scenarios](scripts/browser-checks.mjs). The app shell and shared components exercise a two-user task workflow |
| `clients/windows/Desktop/` | Portable Windows app and bundled CLI. Desktop integration code in the web app also triggers this build |
| `clients/cli/` or `clients/windows/Cli/` | Windows and Linux CLI builds and startup |
| `compose.yaml` or deployment scripts | API, source package, Docker deployment and recovery |
| Shared contracts, root dependencies or the CI selector | API, focused browser checks, Windows and Linux |

Preview the plan locally with Node.js 24. Pass one or more paths relative to the repository root. No dependency installation is needed.

```sh
node scripts/ci.mjs clients/macos/Package.swift docs/MACOS.md
node scripts/ci.mjs apps/web/src/downloads/DownloadPage.vue
node scripts/ci.mjs apps/web/src/App.vue packages/contracts/files.ts
```

The `scenarios` field lists the selected checks. For example, reproduce `["downloads", "tasks"]` after a build with `npm run test:smoke -- downloads tasks`. Each scenario prepares its own data.

### Adding a client

A macOS prototype could live under `clients/macos/`. Include the required OS version, startup instructions, tested features and known limitations. A PR can include screenshots with fictional data and local test results. Add a manual workflow for platform-specific checks or extend the [selector](scripts/ci.mjs) and its [tests](tests/ci.test.mjs). Decide separately whether to include a client in official releases.

CI runs on PRs and pushes to `main`. When API checks run on `main` they also exercise Docker deployment and recovery. Contributors can reproduce individual checks locally. Maintainers can use [Actions → CI](https://github.com/C1ves/Orbit/actions/workflows/ci.yml) to run `web` for the full browser suite or `files` for file and visual regressions. CI cannot create tags or publish releases. The [release workflow](docs/RELEASING.en.md) uses a separately selected commit.
