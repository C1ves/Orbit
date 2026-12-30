using System.Diagnostics;
using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using static Orbit.Cli.AgentClient;

namespace Orbit.Cli;

internal static class DeviceFlow
{
    const string ClientId = "orbit-cli";
    const string GrantType = "urn:ietf:params:oauth:grant-type:device_code";
    static Failure Expired() => new(3, new("DEVICE_EXPIRED", "Code expired. Run orbit login again."));

    internal static async Task<Uri> Server(Command command, bool json, CancellationToken cancel)
    {
        var address = command.Server;
        if (address == null)
        {
            if (json) throw Failure.Usage("Provide --server URL for automated login.");
            Console.Error.Write("Orbit server URL (e.g. https://orbit.example) > ");
            address = (await Console.In.ReadLineAsync(cancel))?.Trim();
        }
        return Service.Parse(address);
    }

    // Never pass a code, a token or a server-supplied URL to a browser process.
    static void TryOpenBrowser(Uri page)
    {
        if (!Environment.UserInteractive || Console.IsInputRedirected ||
            Environment.GetEnvironmentVariable("SSH_CONNECTION") != null ||
            Environment.GetEnvironmentVariable("SSH_TTY") != null) return;

        try
        {
            if (OperatingSystem.IsWindows())
            {
                using var browser = Process.Start(new ProcessStartInfo(page.AbsoluteUri) { UseShellExecute = true });
            }
            else if (OperatingSystem.IsLinux() && File.Exists("/usr/bin/xdg-open") &&
                (!string.IsNullOrEmpty(Environment.GetEnvironmentVariable("DISPLAY")) ||
                 !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WAYLAND_DISPLAY"))))
            {
                var start = new ProcessStartInfo("/usr/bin/xdg-open")
                {
                    UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true,
                };
                start.ArgumentList.Add(page.AbsoluteUri);
                using var browser = Process.Start(start);
            }
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException or IOException)
        {
            // The terminal instructions remain usable on machines without a browser.
        }
    }

    static async Task<(HttpStatusCode Status, JsonElement Body)> Post(
        HttpClient http, string endpoint, Dictionary<string, string>? form, string? token, CancellationToken cancel)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, endpoint);
        if (form != null) request.Content = new FormUrlEncodedContent(form);
        if (token != null) request.Headers.Authorization = new("Bearer", token);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        timeout.CancelAfter(TimeSpan.FromSeconds(25));
        using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
        var status = (int)response.StatusCode;
        if (status is >= 300 and < 400)
            throw new Failure(9, new("REDIRECT_BLOCKED", "Redirect blocked. Check server URL.", status));
        if (status is 408 or 429 or >= 500)
            throw new Failure(8, new("SERVICE_UNAVAILABLE", "Device authorization unavailable. Retry later.", status,
                RetryAfter: (int?)response.Headers.RetryAfter?.Delta?.TotalSeconds));
        if (status != 200 && !(status == 400 && endpoint == "token"))
            throw new Failure(status switch { 401 => 3, 403 => 4, 404 => 5, _ => 9 },
                new("DEVICE_REQUEST_FAILED", "Request rejected. Check server URL and version.", status));

        // Do not relay OAuth error bodies, headers or provider descriptions to the terminal.
        var body = await ReadJson(response.Content, timeout.Token, 32 * 1024);
        return (response.StatusCode, body);
    }

    internal static async Task<string> Authorize(Uri site, bool noBrowser, bool json, CancellationToken cancel)
    {
        using var http = Service.Open(site, "/api/device/");
        var (_, challenge) = await Post(http, "code", new()
        {
            ["client_id"] = ClientId,
            ["device_name"] = OperatingSystem.IsWindows() ? "Orbit CLI · Windows" : "Orbit CLI · Linux",
        }, null, cancel);
        var device = Text(challenge, "device_code");
        var userCode = Text(challenge, "user_code");
        var page = new Uri(site, "/device");
        var interval = challenge.TryGetProperty("interval", out _) ? Int(challenge, "interval") ?? 0 : 5;
        if (device == null || !Regex.IsMatch(device, @"\Aodc_[a-zA-Z0-9_-]{43}\z") ||
            userCode == null || !Regex.IsMatch(userCode, @"\A[A-Z0-9]{4}-[A-Z0-9]{4}\z") ||
            Text(challenge, "verification_uri") != page.AbsoluteUri ||
            Int(challenge, "expires_in") is not int expiresIn || expiresIn is < 1 or > 3600 ||
            interval is < 1 or > 600) throw Failure.Protocol();

        using var expiry = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        expiry.CancelAfter(TimeSpan.FromSeconds(expiresIn));
        if (json)
            Console.Error.WriteLine(JsonSerializer.Serialize(new
            {
                @event = "verification", userCode, verificationUri = page.AbsoluteUri, expiresIn, interval,
            }, Program.Json));
        else
        {
            Console.Error.WriteLine($"Open {page.AbsoluteUri} in your browser and enter {userCode}.");
            Console.Error.WriteLine($"Check server, account, project and permissions. Code expires in {expiresIn} seconds. Do not share it.");
        }
        if (!noBrowser) TryOpenBrowser(page);

        // RFC 8628 §3.5. Wait before *every* poll, including the first.
        // A slow_down permanently increases the current interval.
        try
        {
            while (true)
            {
                await Task.Delay(TimeSpan.FromSeconds(interval) + TimeSpan.FromMilliseconds(30), expiry.Token);
                (HttpStatusCode status, JsonElement body) result;
                try
                {
                    result = await Post(http, "token", new()
                    {
                        ["client_id"] = ClientId,
                        ["grant_type"] = GrantType,
                        ["device_code"] = device,
                    }, null, expiry.Token);
                }
                catch (OperationCanceledException) when (!expiry.IsCancellationRequested)
                {
                    interval = Math.Min(3600, interval * 2);
                    continue;
                }
                if (result.status == HttpStatusCode.OK)
                {
                    var token = Text(result.body, "access_token");
                    if (!Program.IsToken(token) ||
                        !string.Equals(Text(result.body, "token_type"), "Bearer", StringComparison.OrdinalIgnoreCase) ||
                        Int(result.body, "expires_in") is not > 0 || Text(result.body, "scope") == null)
                        throw Failure.Protocol();
                    return token!;
                }
                switch (Text(result.body, "error"))
                {
                    case "authorization_pending": break;
                    case "slow_down": interval += 5; break;
                    case "expired_token": throw Expired();
                    case "access_denied":
                        throw new Failure(4, new("ACCESS_DENIED", "Device sign-in denied.", 400));
                    case "invalid_grant":
                        throw new Failure(3, new("INVALID_GRANT", "Sign-in expired. Start again.", 400));
                    default: throw Failure.Protocol();
                }
            }
        }
        catch (OperationCanceledException) when (!cancel.IsCancellationRequested && expiry.IsCancellationRequested)
        {
            throw Expired();
        }
    }

    internal static async Task Revoke(Uri site, string token, CancellationToken cancel)
    {
        using var http = Service.Open(site, "/api/device/");
        var (_, body) = await Post(http, "revoke", null, token, cancel);
        if (!body.TryGetProperty("ok", out var ok) || ok.ValueKind != JsonValueKind.True)
            throw Failure.Protocol();
    }

    internal static async Task<bool> TryRevoke(Uri site, string token)
    {
        try
        {
            using var cancel = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            await Revoke(site, token, cancel.Token);
            return true;
        }
        catch (Exception e) when (e is Failure or OperationCanceledException or HttpRequestException or JsonException or IOException)
        {
            return false;
        }
    }
}
