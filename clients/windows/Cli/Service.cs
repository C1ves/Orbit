using System.Net;
using System.Text.RegularExpressions;

namespace Orbit.Cli;

internal static class Service
{
    internal static Uri Parse(string? address)
    {
        if (string.IsNullOrEmpty(address) || Program.Credential.IsMatch(address) ||
            !Regex.IsMatch(address, @"\Ahttps?://[^/\\?#@%\s\x00-\x1f\x7f]+/?\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant) ||
            !Uri.TryCreate(address, UriKind.Absolute, out var site) || !site.IsWellFormedOriginalString() ||
            site.Port < 1 || site.UserInfo != "" || site.AbsolutePath != "/" || site.HostNameType == UriHostNameType.Unknown)
            throw new Failure(2, new("INVALID_ORIGIN", "Enter a server URL with scheme, host and optional port only."));

        if (!Local(site) && site.Scheme != Uri.UriSchemeHttps)
            throw new Failure(2, new("HTTPS_REQUIRED", "Remote Orbit servers require HTTPS."));

        return new UriBuilder(site) { Host = site.IdnHost, Port = site.IsDefaultPort ? -1 : site.Port }.Uri;
    }

    static bool Local(Uri site) => site.Host == "localhost" ||
        (IPAddress.TryParse(site.Host, out var ip) && IPAddress.IsLoopback(ip));

    internal static string Origin(Uri site) => site.GetLeftPart(UriPartial.Authority);

    // Agent credentials, device forms and browser sessions never share state.
    internal static HttpClient Open(Uri site, string path) => new(new SocketsHttpHandler
    {
        UseCookies = false,
        AllowAutoRedirect = false,
        UseProxy = !Local(site),
        ConnectTimeout = TimeSpan.FromSeconds(15),
    })
    {
        BaseAddress = new Uri(site, path),
        Timeout = Timeout.InfiniteTimeSpan,
    };
}
