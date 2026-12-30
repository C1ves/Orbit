using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Context = Microsoft.Web.WebView2.Core.CoreWebView2WebResourceContext;

namespace Orbit.Desktop;

// Materialize a read-only snapshot at startup. A request URL is only ever a dictionary
// key. Missing assets and routes can't fall through to the server or the filesystem.
internal sealed class LocalWeb
{
    private readonly record struct Asset(byte[] Bytes, string Type);
    private readonly Dictionary<string, Asset> assets = new(StringComparer.Ordinal);
    private readonly string themeHash;

    public LocalWeb()
    {
        var root = Path.Combine(AppContext.BaseDirectory, "web");
        var index = File.ReadAllBytes(Path.Combine(root, "index.html"));
        assets["/index.html"] = new(index, "text/html; charset=utf-8");
        assets["/orbit.svg"] = new(File.ReadAllBytes(Path.Combine(root, "orbit.svg")), "image/svg+xml");
        foreach (var file in Directory.EnumerateFiles(Path.Combine(root, "assets")))
        {
            string? type = Path.GetExtension(file) switch
            {
                ".js" or ".mjs" => "text/javascript; charset=utf-8",
                ".css" => "text/css; charset=utf-8",
                ".woff2" => "font/woff2",
                ".webp" => "image/webp",
                ".png" => "image/png",
                ".svg" => "image/svg+xml",
                ".wasm" => "application/wasm",
                _ => null
            };
            if (type != null) assets["/assets/" + Path.GetFileName(file)] = new(File.ReadAllBytes(file), type);
        }

        var html = Encoding.UTF8.GetString(index).ReplaceLineEndings("\n");
        var theme = Regex.Match(html, "<script>(.*?)</script>", RegexOptions.Singleline);
        themeHash = Convert.ToBase64String(SHA256.HashData(Encoding.UTF8.GetBytes(theme.Groups[1].Value)));
        var references = Regex.Matches(html, "(?:src|href)=\"(/assets/[^\"]+)\"");
        if (!references.Any() || references.Any(m => !assets.ContainsKey(m.Groups[1].Value)))
            throw new InvalidDataException(UiLanguage.Text("本地界面文件缺失。", "Local interface files missing."));
    }

    public static bool IsPage(string path) =>
        path is "/" or "/index.html" or "/login" or "/admin" ||
        path.StartsWith("/admin/", StringComparison.Ordinal) ||
        path.StartsWith("/p/", StringComparison.Ordinal) ||
        Regex.IsMatch(path, "^/[0-9]+(?:/|$)");

    public void Attach(CoreWebView2 core, Server server, Action updateCaption, Action<bool> setDark)
    {
        var scripts = server.Origin + "/assets/";
        var policy = $"default-src 'none'; script-src {scripts} 'sha256-{themeHash}'; " +
            $"worker-src {scripts}; style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; " +
            $"connect-src 'self' {server.WebSocket} blob:; " +
            "frame-ancestors 'none'; form-action 'none'; base-uri 'none'";
        var headers = "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n" +
            "Referrer-Policy: same-origin\r\nContent-Security-Policy: " + policy + "\r\n";
        core.AddWebResourceRequestedFilter("*", Context.All, CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested += (_, e) =>
        {
            var url = e.Request.Uri;
            if (url.StartsWith("blob:" + server.Origin + "/", StringComparison.Ordinal) ||
                url.StartsWith("data:", StringComparison.Ordinal) ||
                url == server.WebSocket) return;

            if (server.Owns(url) && Uri.TryCreate(url, UriKind.Absolute, out var uri))
            {
                var path = uri.AbsolutePath;
                if (e.ResourceContext is Context.Fetch or Context.XmlHttpRequest && e.Request.Method == "POST" &&
                    path is "/__orbit/language/zh-CN" or "/__orbit/language/en" or "/__orbit/language/system")
                {
                    UiLanguage.Select(path.Split('/')[^1]);
                    updateCaption();
                    e.Response = core.Environment.CreateWebResourceResponse(null, 204, "No Content", headers);
                    return;
                }
                if (e.ResourceContext is Context.Fetch or Context.XmlHttpRequest && e.Request.Method == "POST" &&
                    path is "/__orbit/theme/light" or "/__orbit/theme/dark")
                {
                    setDark(path == "/__orbit/theme/dark");
                    e.Response = core.Environment.CreateWebResourceResponse(null, 204, "No Content", headers);
                    return;
                }
                if (path.StartsWith("/api/", StringComparison.Ordinal) && e.ResourceContext is
                    Context.XmlHttpRequest or Context.Fetch or Context.EventSource or Context.Image
                    or Context.Media or Context.Other) return;
                // Chromium reports <a download> as a document request. It is not a
                // page navigation. NavigationStarting still blocks API pages.
                if (e.ResourceContext == Context.Document && e.Request.Method == "GET" &&
                    Regex.IsMatch(path, "^/api/projects/[0-9]+/files/[0-9]+/content$") &&
                    Regex.IsMatch(uri.Query, "[?&]mode=download(?:&|$)")) return;
                if (path == "/collab" && e.ResourceContext == Context.Websocket) return;
                if (IsPage(path)) path = "/index.html";
                if (e.Request.Method is "GET" or "HEAD" && assets.TryGetValue(path, out var asset))
                {
                    var bytes = asset.Bytes;
                    if (path == "/index.html")
                    {
                        // The native profile spans all servers. Keep the system tag separate
                        // from WebView2's own language, which is fixed at browser startup.
                        var html = Encoding.UTF8.GetString(bytes).Replace("<html ",
                            $"<html data-orbit-language=\"{UiLanguage.Preference}\" data-system-language=\"{UiLanguage.SystemTag}\" ");
                        bytes = Encoding.UTF8.GetBytes(html);
                    }
                    var body = e.Request.Method == "HEAD" ? Stream.Null : new MemoryStream(bytes, false);
                    e.Response = core.Environment.CreateWebResourceResponse(body, 200, "OK",
                        headers + $"Content-Type: {asset.Type}\r\n");
                    return;
                }
            }
            e.Response = core.Environment.CreateWebResourceResponse(Stream.Null, 404, "Not Found",
                headers + "Content-Type: text/plain; charset=utf-8\r\n");
        };
    }
}
