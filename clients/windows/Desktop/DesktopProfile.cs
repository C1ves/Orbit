using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;

namespace Orbit.Desktop;

internal sealed record Server(string Origin)
{
    internal static string Hint => UiLanguage.Text("请输入 HTTPS 根地址。仅本机服务可使用 HTTP，地址中请勿包含路径、账号或参数。", "Enter an HTTPS origin without a path, account or query. HTTP is limited to local servers.");

    public static Server? Parse(string? value)
    {
        var address = value?.Trim();
        if (string.IsNullOrEmpty(address) || address.Length > 512 ||
            !Uri.TryCreate(address, UriKind.Absolute, out var uri) ||
            uri.Scheme is not ("http" or "https") || uri.Port < 1 ||
            uri.HostNameType is not (UriHostNameType.Dns or UriHostNameType.IPv4 or UriHostNameType.IPv6) ||
            address.IndexOf("://", StringComparison.Ordinal) != uri.Scheme.Length ||
            !uri.IsWellFormedOriginalString()) return null;

        var authority = address.AsSpan(uri.Scheme.Length + 3);
        if (authority.EndsWith("/")) authority = authority[..^1];
        if (authority.IsEmpty || authority[^1] == ':' || authority.ContainsAny("/\\@?#%") ||
            address.Any(char.IsWhiteSpace)) return null;
        try
        {
            var host = uri.IdnHost.ToLowerInvariant();
            if (uri.Scheme == "http" && host != "localhost" &&
                !(IPAddress.TryParse(host, out var ip) && IPAddress.IsLoopback(ip))) return null;
            if (uri.HostNameType == UriHostNameType.IPv6) host = "[" + host + "]";
            var port = uri.IsDefaultPort ? "" : ":" + uri.Port;
            return new Server($"{uri.Scheme}://{host}{port}");
        }
        catch (UriFormatException) { return null; }
    }

    public string WebSocket => "ws" + Origin[4..] + "/collab";
    public bool Owns(string url) => url.StartsWith(Origin + "/", StringComparison.Ordinal);

    public static string Fingerprint(string text) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)));
}

internal sealed record DesktopProfile(string Root, Server? Override, bool Background)
{
    private string Selection => Path.Combine(Root, "server.txt");
    public string For(Server server) => Path.Combine(Root, "profiles", Server.Fingerprint(server.Origin));

    public static DesktopProfile Parse(string[] args)
    {
        Server? server = null;
        string? root = null;
        bool background = false;
        for (int i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--server" when server == null && i + 1 < args.Length:
                    server = Server.Parse(args[++i]) ?? throw new ArgumentException(Server.Hint);
                    break;
                case "--profile-dir" when root == null && i + 1 < args.Length:
                    root = Path.GetFullPath(args[++i]);
                    break;
                case "--background":
                    background = true;
                    break;
                default:
                    throw new ArgumentException(UiLanguage.Text("用法：Orbit.Desktop.exe [--server 服务根地址] [--profile-dir 本机目录]", "Usage: Orbit.Desktop.exe [--server URL] [--profile-dir PATH]"));
            }
        }
        if (background && (root == null || server == null))
            throw new ArgumentException(UiLanguage.Text("后台测试请同时指定 --server 和 --profile-dir。", "Background tests require --server and --profile-dir."));
        root ??= Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Orbit", "Desktop");
        if (root.StartsWith(@"\\", StringComparison.Ordinal))
            throw new ArgumentException(UiLanguage.Text("请将本地配置保存在本机磁盘上。", "Use a local drive for settings."));
        return new DesktopProfile(Path.TrimEndingDirectorySeparator(root), server, background);
    }

    public Server? Selected => Override ?? Read(Selection);
    public Server? Suggested => Read(Path.Combine(AppContext.BaseDirectory, "default-server.txt"));

    private static Server? Read(string file) =>
        File.Exists(file) && new FileInfo(file).Length < 2048 ? Server.Parse(File.ReadAllText(file)) : null;

    public void Remember(Server server)
    {
        // --server is an ephemeral override. It must not change the next ordinary launch.
        if (Override != null) return;
        var temp = Selection + ".new";
        File.WriteAllText(temp, server.Origin);
        File.Move(temp, Selection, true);
    }
}
