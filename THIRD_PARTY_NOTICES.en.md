# Third-party components and artwork

[中文](THIRD_PARTY_NOTICES.md) · **English**

Orbit's own code is available under the [MIT license](LICENSE). Third-party components retain their copyrights and license terms. Each distribution includes notices for the components it ships.

## Where to find notices

| Distribution | Files |
| --- | --- |
| Portable Windows app | `licenses/Web.txt`, `licenses/WebView2/` and `licenses/Microsoft.*.txt`. The app includes the WebView2 SDK loader. Install the browser runtime separately if needed. |
| Standalone Windows and Linux CLIs | `licenses/DotNet-LICENSE.txt`, `licenses/DotNet-THIRD-PARTY-NOTICES.txt` and `licenses/ProtectedData.txt`. |
| Server source archive | `package-lock.json` pins dependencies. The `licenses/` directory contains supplementary notices. The build generates the full web and API notices from the installed dependencies. |
| Linux amd64 image kit | `licenses/` contains notices and inventories for the web app, API, container images and operating system packages. `source/` includes the corresponding Orbit source archive and checksum. |
| Running server | Visit `/THIRD-PARTY-NOTICES.txt` for web assets. In the container, see `/srv/orbit/licenses/Api.txt`, `/usr/local/LICENSE`, `/usr/share/doc/*/copyright` and `/usr/share/common-licenses/`. |

## Interface and applications

- Orbit uses the Fontsource distributions of [Inter](https://github.com/rsms/inter) and [Noto Sans SC](https://github.com/notofonts/noto-cjk) under the SIL Open Font License 1.1. [Lucide](https://lucide.dev/license) icons include the ISC notice and the MIT notice inherited from Feather.
- The SVG and Vue sources contain the Orbit logo, project marks and member avatars. `apps/web/art/planet.mjs` generates the textures for the planet and its moon. Documentation screenshots show a sample project with fictional accounts and content.
- The web app uses Vue, CodeMirror, Yjs, Hocuspocus, Konva, Markdown-it, DOMPurify and PDF.js, among other packages. The fonts, character maps and codecs included with PDF.js have their own notices. Orbit distributes DOMPurify under the Apache-2.0 option of its dual license.
- The server uses Fastify, pg, Pi, Canvas and Argon2. `deploy/notices.mjs` reads the original notices in npm packages. Supplementary files come from [Pi](https://github.com/earendil-works/pi/blob/v1.11.0/LICENSE), [Vue Devtools](https://github.com/vuejs/devtools-v6/blob/df6ab6bb7791a7a525a97990de73b3ea5e9a1941/LICENSE), [proxy-agent-negotiate](https://github.com/TooTallNate/proxy-agents/blob/main/packages/negotiate/LICENSE) and [Skia](https://github.com/google/skia/blob/main/LICENSE). The MIT license for `abstract-logging` comes from the [license page linked in its README](https://jsumners.mit-license.org/).
- The desktop app and CLI ship as self-contained [.NET](https://github.com/dotnet/runtime) builds. The build scripts extract licenses and notices from the restored runtime packs, ProtectedData and the [WebView2 SDK](https://www.nuget.org/packages/Microsoft.Web.WebView2/).

## Containers

The images include [Node.js](https://github.com/nodejs/docker-node), [PostgreSQL](https://github.com/docker-library/postgres), [gosu](https://github.com/tianon/gosu) and Debian packages. PostgreSQL retains its [project license](https://www.postgresql.org/about/licence/). Each installed package retains its [Debian copyright information](https://www.debian.org/doc/debian-policy/ch-docs.html#copyright-information). Source versions are indexed by [Debian Snapshot](https://snapshot.debian.org/) and the [PostgreSQL APT archive](https://apt-archive.postgresql.org/).

In the offline kit, `source/debian/` contains Debian source descriptors (`.dsc`), upstream archives and packaging patches for system packages in both images. For LLVM, OpenSSL and ICU, use the versions in the inventories to obtain the corresponding sources upstream. To inspect a package, run `dpkg-source -x filename.dsc` in a separate directory. The kit's `SHA256SUMS` covers the included files.

When redistributing Orbit, keep the notices and licenses for the components you distribute and check the corresponding source requirements. Include the underlying materials along with this overview.
