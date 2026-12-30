using System.Reflection;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Orbit.Cli;

internal sealed record Problem(
    string Code, string Message, int? Status = null, string? RequestId = null,
    int? CurrentVersion = null, string? Refresh = null, int? RetryAfter = null);

internal sealed class Failure(int exit, Problem problem) : Exception(problem.Message)
{
    internal int ExitCode => exit;
    internal Problem Error => problem;
    internal static Failure Usage(string message) => new(2, new("USAGE", message));
    internal static Failure Protocol() => new(9, new("INVALID_RESPONSE", "Unexpected Orbit response. Check server URL."));
    internal static Failure Credentials() => new(3, new("NOT_LOGGED_IN", "No active project grant. Run orbit login or orbit use PROJECT_ID."));
    internal static Failure Storage() => new(7, new("CREDENTIAL_STORE", "Cannot access login settings. Check permissions, links and credential storage."));
}

internal static class Program
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    // Redact even a credential echoed by a misconfigured upstream in an otherwise valid response.
    internal static readonly Regex Credential = new(@"(?:orb|odc)_[a-zA-Z0-9_-]{43}", RegexOptions.CultureInvariant);
    internal static bool IsToken(string? value) =>
        value?.Length == 47 && value.StartsWith("orb_", StringComparison.Ordinal) && Credential.IsMatch(value);
    static void Print(object value) =>
        Console.WriteLine(Credential.Replace(JsonSerializer.Serialize(value, Json), "[REDACTED]"));

    const string Help = """
        Orbit · Project agent CLI
        Usage  orbit <command> [--project PROJECT_ID] [--json]
        Use HTTPS or loopback HTTP. ORBIT_URL and ORBIT_API_TOKEN are also supported.
        One project per command. Single-line JSON on stdout, sign-in prompts on stderr.

        login [--server URL] [--no-browser] [--json]
        auth status
        projects [--server URL] [--account USER_ID]
        use PROJECT_ID [--server URL] [--account USER_ID]
        logout

        me
        inbox [--offset N] [--limit N]
        changes --cursor CURSOR [--limit N]
        members [--q QUERY]
        search [--kind all|task|doc|canvas|file|folder] [--q QUERY]

        task context ID
        task create --title TITLE [--assignee ID] [--description DESCRIPTION] [--acceptance CRITERIA] [--due YYYY-MM-DD]
                    [--source FILE_ID:VERSION_ID[:PAGE]] ...
        task edit ID --version N [--title TITLE] [--description DESCRIPTION] [--acceptance CRITERIA] [--due DATE|none]
                    [--assignee MEMBER_ID|none]
        task assign ID --version N --assignee MEMBER_ID|none
        task comment ID --body COMMENT
        task start ID --version N
        task attach ID --version N --file FILE_ID:VERSION_ID
        task submit ID --version N [--reason SUMMARY] [--file FILE_ID:VERSION_ID] ... [--doc DOC_ID:VERSION_ID] ...

        doc get ID [--version VERSION_ID] [--offset N] [--size N]
        doc versions ID
        doc create --name NAME --content CONTENT
        doc propose ID --revision REVISION --base CHECKSUM --name NAME --content CONTENT
        canvas get ID [--source SOURCE]

        file upload PATH [--parent FOLDER_ID]
        file versions ID
        file text ID --version VERSION_ID [--page PAGE|--line LINE|--heading TITLE] [--offset N]
        file download ID [--version VERSION_ID] [--dir DIR]
        file revise ID PATH --base CURRENT_VERSION_ID

        Lists support --offset N and --limit 1..50. Downloads preserve names and stop on conflicts.
        Replace --body, --reason or --content with --input PATH or --input - for UTF-8 stdin.
        Writes accept --key (default UUID). Reuse the same key and content on retries.
        Exit codes: 0 success, 2 usage/config, 3 credentials, 4 forbidden, 5 missing, 6 conflict,
                    7 local file, 8 network/busy, 9 API error, 10 internal error, 130 canceled
        """;

    static async Task<int> Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        var words = args.Where(s => s != "--json").ToArray();
        if (words is [] or ["--help"] or ["-h"] or ["help"] or ["--version"] or ["version"])
        {
            var version = typeof(Program).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()!
                .InformationalVersion.Split('+')[0];
            var showVersion = words is ["--version"] or ["version"];
            if (words.Length == args.Length) Console.WriteLine(showVersion ? $"orbit {version}" : Help);
            else Print(new { ok = true, data = new { version, help = showVersion ? null : Help } });
            return 0;
        }

        using var stop = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) => { e.Cancel = true; stop.Cancel(); };
        string? key = null;
        try
        {
            var command = CommandLine.Parse(args);
            key = command.Key;
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
            if (command.Upload != null || command.Download != null) timeout.CancelAfter(TimeSpan.FromHours(2));
            else if (command.Path != "login") timeout.CancelAfter(TimeSpan.FromSeconds(150));
            var result = await Sessions.Run(command, args.Contains("--json"), timeout.Token);
            Print(new { ok = true, result.Data, result.RequestId, key, result.Replay });
            return 0;
        }
        catch (Exception ex)
        {
            // Raw exceptions may contain arguments, request headers, response text or local paths.
            Failure failure = ex switch
            {
                Failure issue => issue,
                OperationCanceledException when stop.IsCancellationRequested =>
                    new(130, new("CANCELLED", "Canceled. Check the result with the original idempotency key.")),
                OperationCanceledException or HttpRequestException or HttpIOException =>
                    new(8, new("NETWORK", "Connection interrupted, timed out or unavailable. Retry writes with the original key.")),
                JsonException => Failure.Protocol(),
                DecoderFallbackException => Failure.Usage("Provide UTF-8 text."),
                IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException =>
                    new(7, new("LOCAL_IO", "Cannot access local file. Check path, permissions and free space.")),
                _ => new(10, new("INTERNAL", "Internal CLI error. Check current state before retrying writes.")),
            };
            Print(new { ok = false, failure.Error, key });
            return failure.ExitCode;
        }
    }
}
