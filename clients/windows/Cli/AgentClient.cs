using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Orbit.Cli;

internal sealed record Receipt(object Data, string? RequestId, bool? Replay);

internal sealed class AgentClient : IDisposable
{
    // Translate known server diagnostics only. Project data passes through unchanged.
    static readonly Lazy<Dictionary<string, string>> ServerMessages = new(() =>
    {
        using var stream = typeof(AgentClient).Assembly.GetManifestResourceStream("server.en.json")!;
        return JsonSerializer.Deserialize<Dictionary<string, string>>(stream)!;
    });
    readonly HttpClient http;
    readonly SavedGrant? expected;

    internal AgentClient(Uri site, string token, SavedGrant? grant = null)
    {
        if (!Program.IsToken(token)) throw Failure.Credentials();
        expected = grant;
        http = Service.Open(site, "/api/v1/");
        http.DefaultRequestHeaders.Authorization = new("Bearer", token);
    }

    public void Dispose() => http.Dispose();

    public async Task<Receipt> Run(Command command, CancellationToken cancel)
    {
        var projects = command.Path == "projects";
        var identity = await Send(new(projects ? "projects" : "me"), cancel);
        var info = (JsonElement)identity.Data;
        JsonElement project;
        if (projects)
        {
            if (!info.TryGetProperty("items", out var items) || items.ValueKind != JsonValueKind.Array ||
                items.GetArrayLength() != 1) throw Failure.Protocol();
            project = items[0];
        }
        else if (!info.TryGetProperty("project", out project)) throw Failure.Protocol();

        if (Int(project, "id") is not int id || id <= 0)
            throw Failure.Protocol();
        if (expected != null && (id != expected.Project || !info.TryGetProperty("user", out var user) ||
            Int(user, "id") != expected.User))
            throw new Failure(4, new("IDENTITY_MISMATCH", "Grant does not match saved account or project. Operation stopped."));
        if (command.Project != null && command.Project != id)
            throw new Failure(4, new("PROJECT_MISMATCH", "Project does not match current grant. Operation stopped."));

        // Never issue a request to a URL from a task, project, link or error response.
        var root = $"projects/{id}";
        if (!Uri.TryCreate(Text(project, "api"), UriKind.Absolute, out var api) ||
            api != new Uri(http.BaseAddress!, root) || api.UserInfo != "" || api.Fragment != "")
            throw Failure.Protocol();
        if (projects || command.Path == "me") return identity;

        var path = $"{root}/{command.Path}";
        if (command.Upload != null && project.TryGetProperty("maxFileBytes", out var maximum))
        {
            if (maximum.ValueKind != JsonValueKind.Number || !maximum.TryGetInt64(out var limit) || limit < 1)
                throw Failure.Protocol();
            return await Send(command with { Path = path }, cancel, limit);
        }
        if (command.Download is not { } download)
            return await Send(command with { Path = path }, cancel);

        var version = download.Version;
        if (version == null)
        {
            var metadata = await Send(new(path + "?limit=1"), cancel);
            var file = (JsonElement)metadata.Data;
            if (Int(file, "id") != download.Id) throw Failure.Protocol();
            version = Int(file, "versionId");
        }
        if (version is not > 0) throw Failure.Protocol();
        return await Send(command with
        {
            Path = $"{path}/versions/{version}",
            Download = download with { Version = version },
        }, cancel);
    }

    async Task<Receipt> Send(Command command, CancellationToken cancel, long? maxFileBytes = null)
    {
        var method = command.Patch ? HttpMethod.Patch : command.Key == null ? HttpMethod.Get : HttpMethod.Post;
        using var request = new HttpRequestMessage(method, command.Path);
        if (command.Key != null) request.Headers.Add("Idempotency-Key", command.Key);
        if (command.Upload is { } path) request.Content = LocalFiles.Upload(path, maxFileBytes);
        else if (command.Body != null) request.Content = JsonContent.Create(command.Body, options: Program.Json);

        using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancel);
        var requestId = response.Headers.TryGetValues("X-Request-Id", out var ids) &&
            Guid.TryParse(ids.FirstOrDefault(), out var guid) ? guid.ToString() : null;

        if (response.StatusCode != HttpStatusCode.OK)
            throw await RemoteError(response, requestId, cancel);

        if (command.Download is { Version: int version } download)
        {
            var saved = await LocalFiles.Save(response.Content, download, version, cancel);
            return new(saved, requestId, null);
        }
        var data = await ReadJson(response.Content, cancel);
        bool? replay = command.Key == null ? null :
            response.Headers.TryGetValues("Idempotent-Replay", out var values) && values.Contains("true");
        return new(data, requestId, replay);
    }

    internal static async Task<JsonElement> ReadJson(HttpContent content, CancellationToken cancel, int limit = 16 * 1024 * 1024)
    {
        if (content.Headers.ContentType?.MediaType != "application/json") throw Failure.Protocol();
        await content.LoadIntoBufferAsync(limit, cancel);
        var data = await content.ReadFromJsonAsync<JsonElement>(cancel);
        if (data.ValueKind != JsonValueKind.Object) throw Failure.Protocol();
        return data;
    }

    internal static string? Text(JsonElement data, string name) =>
        data.ValueKind == JsonValueKind.Object && data.TryGetProperty(name, out var field) &&
        field.ValueKind == JsonValueKind.String ? field.GetString() : null;

    internal static int? Int(JsonElement data, string name) =>
        data.ValueKind == JsonValueKind.Object && data.TryGetProperty(name, out var field) &&
        field.ValueKind == JsonValueKind.Number && field.TryGetInt32(out var n) ? n : null;

    static async Task<Failure> RemoteError(HttpResponseMessage response, string? requestId, CancellationToken cancel)
    {
        var status = (int)response.StatusCode;
        if (status is >= 300 and < 400)
            return new(9, new("REDIRECT_BLOCKED", "Redirect blocked. Check ORBIT_URL.", status, requestId));
        var exit = status switch
        {
            401 => 3,
            403 => 4,
            404 or 410 => 5,
            409 => 6,
            408 or 429 or 500 or 502 or 503 or 504 => 8,
            _ => 9,
        };

        // Keep status codes useful when a reverse proxy returns HTML, and never dump that page.
        JsonElement data = default;
        if (response.Content.Headers.ContentType?.MediaType == "application/json")
        {
            try { data = await ReadJson(response.Content, cancel); }
            catch (JsonException) { }
            catch (Failure) { }
        }
        var code = Text(data, "code");
        if (code == null || !Regex.IsMatch(code, @"\A[A-Z0-9_]{1,64}\z")) code = $"HTTP_{status}";
        var message = Text(data, "message");
        if (message is not { Length: > 0 and <= 500 }) message = $"Server returned HTTP {status}.";
        var refresh = Text(data, "refresh");
        if (refresh != null && !Regex.IsMatch(refresh, @"\A/api/v1/projects/\d+/(tasks/\d+/context|(files|documents)/\d+)\z"))
            refresh = null;
        var retry = Int(data, "retryAfter") ?? (int?)response.Headers.RetryAfter?.Delta?.TotalSeconds;
        var messages = ServerMessages.Value;
        if (messages.TryGetValue(message, out var translated)) message = translated;
        else if (message.StartsWith("请检查字段 ", StringComparison.Ordinal))
            message = "Check field " + message["请检查字段 ".Length..];
        else if (message.StartsWith("单个文件不能超过 ", StringComparison.Ordinal))
            message = "File size limit: " + message["单个文件不能超过 ".Length..];
        return new(exit, new(code, message, status, requestId, Int(data, "currentVersion"), refresh, retry));
    }
}
