# 第三方组件与素材

**中文** · [English](THIRD_PARTY_NOTICES.en.md)

Orbit 自有代码使用 MIT 许可证，见 [LICENSE](LICENSE)。下列第三方组件保留各自的版权与许可。各包仅包含与其用途相关的文件。

## 发行包中的声明

| 内容 | 声明位置 |
| --- | --- |
| Windows 便携包 | `licenses/Web.txt`、`licenses/WebView2/` 及 `licenses/Microsoft.*.txt`。内含 WebView2 SDK 加载器，浏览器运行时由用户另行获取。 |
| Windows 与 Linux 独立 CLI | `licenses/DotNet-LICENSE.txt`、`licenses/DotNet-THIRD-PARTY-NOTICES.txt`、`licenses/ProtectedData.txt`。 |
| 云端源码包 | `package-lock.json` 锁定依赖。`licenses/` 保留补充声明。构建时从安装的依赖生成完整 Web 和 API 声明。 |
| Linux amd64 镜像包 | `licenses/` 收录前后端、容器镜像及操作系统软件包声明和来源清单。`source/` 包含配套 Orbit 源码和校验文件。 |
| 运行中的服务 | 网页资源的许可见站点 `/THIRD-PARTY-NOTICES.txt`。容器内另见 `/srv/orbit/licenses/Api.txt`、`/usr/local/LICENSE`、`/usr/share/doc/*/copyright` 与 `/usr/share/common-licenses/`。 |

## 界面与程序

- 字体使用 [Inter](https://github.com/rsms/inter) 和 [Noto Sans SC](https://github.com/notofonts/noto-cjk) 的 Fontsource 发行版，遵循 SIL Open Font License 1.1。通用图标使用 [Lucide](https://lucide.dev/license)，包含 ISC 与源自 Feather 的 MIT 声明。
- Orbit 标志、项目图形和成员图案见仓库中的 SVG 和 Vue 源码。星球和卫星纹理由 `apps/web/art/planet.mjs` 绘制。文档截图来自 Orbit 的示例项目，使用虚构的账号与内容。
- Web 依赖包括 Vue、CodeMirror、Yjs、Hocuspocus、Konva、Markdown-it、DOMPurify 和 PDF.js。PDF.js 随附的字体、字符映射与编解码器各有声明。DOMPurify 按其双许可中的 Apache-2.0 选项分发。
- 服务使用 Fastify、pg、Pi、Canvas 与 Argon2 等。`deploy/notices.mjs` 读取 npm 包中的原文。补充文件来自 [Pi](https://github.com/earendil-works/pi/blob/v1.11.0/LICENSE)、[Vue Devtools](https://github.com/vuejs/devtools-v6/blob/df6ab6bb7791a7a525a97990de73b3ea5e9a1941/LICENSE)、[proxy-agent-negotiate](https://github.com/TooTallNate/proxy-agents/blob/main/packages/negotiate/LICENSE) 和 [Skia](https://github.com/google/skia/blob/main/LICENSE)。`abstract-logging` 的 MIT 许可由其 [README 指定的授权页](https://jsumners.mit-license.org/) 提供。
- 桌面端和 CLI 采用 [.NET](https://github.com/dotnet/runtime) 自包含发布。构建脚本从实际还原的运行时包、ProtectedData 和 [WebView2 SDK](https://www.nuget.org/packages/Microsoft.Web.WebView2/) 中提取许可和通知。

## 容器

镜像使用 [Node.js](https://github.com/nodejs/docker-node)、[PostgreSQL](https://github.com/docker-library/postgres)、[gosu](https://github.com/tianon/gosu) 和 Debian 系统软件。PostgreSQL 保留其[项目许可证](https://www.postgresql.org/about/licence/)。[Debian 软件包版权信息](https://www.debian.org/doc/debian-policy/ch-docs.html#copyright-information)按安装包保留。源码版本可在 [Debian Snapshot](https://snapshot.debian.org/) 和 [PostgreSQL APT 归档](https://apt-archive.postgresql.org/) 查询。

镜像包中的 `source/debian/` 含 Debian 源码描述文件（`.dsc`）、上游压缩包和打包补丁，覆盖两份镜像的系统包，LLVM、OpenSSL 和 ICU 可按清单中的版本从上游获取。可使用 Debian 的 `dpkg-source -x 文件名.dsc` 在独立目录查看对应源代码。外层 `SHA256SUMS` 覆盖这些文件。

重新分发时请保留与实际组件对应的通知和许可证，并检查源码提供要求。仅复制本文件不能代替这些材料。
