using System.Globalization;
using System.Text.RegularExpressions;

namespace Orbit.Cli;

internal sealed record Download(int Id, int? Version, string Directory);

internal sealed record Command(string Path, object? Body = null, bool Patch = false,
    string? Upload = null, Download? Download = null)
{
    internal int? Project { get; init; }
    internal string? Key { get; init; }
    internal string? Server { get; init; }
    internal int? Account { get; init; }
    internal bool NoBrowser { get; init; }
}

// Only commands below can produce API paths. Unknown or leftover arguments fail before any HTTP call.
internal sealed class CommandLine
{
    readonly Dictionary<string, List<string>> options = [];

    internal static Command Parse(string[] args)
    {
        if (args.Any(value => Program.Credential.IsMatch(value)))
            throw Failure.Usage("Do not pass credentials as arguments. Run orbit login or use the environment.");
        var parser = new CommandLine();
        var words = parser.Split(args);
        var command = parser.Operation(words);
        var project = command.Path is "login" or "use" ? command.Project : parser.OptionalId("project");
        var server = command.Path is "login" or "projects" or "use" ? parser.Option("server") : null;
        var account = command.Path is "projects" or "use" ? parser.OptionalId("account") : null;
        var noBrowser = command.Path == "login" && parser.Option("no-browser") != null;
        string? key = null;
        if (command.Body != null || command.Upload != null)
        {
            key = parser.Option("key") ?? Guid.NewGuid().ToString();
            if (key.Length is < 1 or > 128 || key.Any(c => c < '!' || c > '~'))
                throw Failure.Usage("Use 1–128 visible ASCII characters without spaces for --key.");
        }
        if (parser.options.Count > 0)
            throw Failure.Usage("Unsupported options. See orbit --help.");
        return command with { Project = project, Key = key, Server = server, Account = account, NoBrowser = noBrowser };
    }

    string[] Split(string[] args)
    {
        List<string> words = [];
        for (var i = 0; i < args.Length; i++)
        {
            var arg = args[i];
            if (arg == "--json") continue;
            if (arg == "--no-browser")
            {
                if (!options.TryAdd("no-browser", ["true"])) throw Failure.Usage("Specify --no-browser only once.");
                continue;
            }
            if (arg.StartsWith("--no-browser=", StringComparison.Ordinal))
                throw Failure.Usage("--no-browser takes no arguments.");
            if (arg == "--")
            {
                words.AddRange(args[(i + 1)..]);
                break;
            }
            if (!arg.StartsWith("--", StringComparison.Ordinal))
            {
                words.Add(arg);
                continue;
            }
            var pair = arg[2..].Split('=', 2);
            if (pair.Length == 1 && (++i >= args.Length || args[i].StartsWith("--", StringComparison.Ordinal)))
                throw Failure.Usage("Missing value. Use --option=value for values starting with --.");
            if (!options.TryGetValue(pair[0], out var values)) options[pair[0]] = values = [];
            values.Add(pair.Length == 2 ? pair[1] : args[i]);
        }
        return words.ToArray();
    }

    string? Option(string name)
    {
        if (!options.Remove(name, out var values)) return null;
        if (values.Count != 1) throw Failure.Usage($"Specify --{name} only once.");
        return values[0];
    }

    string Required(string name) => Option(name) is { Length: > 0 } value
        ? value : throw Failure.Usage($"Provide --{name}.");

    static int Number(string value, int min = 1, int max = int.MaxValue) =>
        int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var n) && n >= min && n <= max
            ? n : throw Failure.Usage($"Provide an integer from {min} to {max}.");

    int? OptionalId(string name) => Option(name) is { } value ? Number(value) : null;
    int Version() => Number(Required("version"));

    string Text(string name, bool optional = false)
    {
        if (Option("input") is { } path)
        {
            if (options.ContainsKey(name)) throw Failure.Usage($"Choose either --input or --{name}.");
            return LocalFiles.ReadText(path);
        }
        return optional ? Option(name) ?? "" : Required(name);
    }

    Command Get(string path, params string[] fields)
    {
        List<string> query = [];
        foreach (var field in fields)
        {
            if (Option(field) is not { } value) continue;
            switch (field)
            {
                case "limit": Number(value, 1, 50); break;
                case "size": Number(value, 2, 12000); break;
                case "offset": Number(value, 0); break;
                case "version" or "page" or "line": Number(value); break;
            }
            query.Add(field + "=" + Uri.EscapeDataString(value));
        }
        if (query.Count > 0) path += (path.Contains('?') ? '&' : '?') + string.Join('&', query);
        return new(path);
    }

    Command Operation(string[] words) => words switch
    {
        ["login"] => new("login"),
        ["auth", "status"] => new("status"),
        ["use", var id] => new("use") { Project = Number(id) },
        ["logout"] => new("logout"),
        ["me"] => new("me"),
        ["projects"] => new("projects"),
        ["inbox"] => Get("inbox", "offset", "limit"),
        ["changes"] when options.ContainsKey("cursor") => Get("changes", "cursor", "limit"),
        ["changes"] => throw Failure.Usage("Provide --cursor from the initial inbox sync."),
        ["members"] => Get("members", "q", "offset", "limit"),
        ["search"] => Get("search", "kind", "q", "offset", "limit"),
        ["task", "context", var id] => Get($"tasks/{Number(id)}/context", "offset", "limit"),
        ["task", "create"] => TaskFields(null),
        ["task", "edit", var id] => TaskFields(Number(id)),
        ["task", "assign", var id] => TaskFields(Number(id), true),
        ["task", "comment", var id] => new($"tasks/{Number(id)}/comments", new { body = Text("body") }),
        ["task", "start", var id] => new($"tasks/{Number(id)}/actions", new { version = Version(), action = "start" }),
        ["task", "attach", var id] => Attach(Number(id)),
        ["task", "submit", var id] => new($"tasks/{Number(id)}/actions", new
        {
            version = Version(), action = "submit", reason = Text("reason", true),
            files = Editions("file"), documents = Editions("doc"),
        }),
        ["doc", "get", var id] => Get($"documents/{Number(id)}", "version", "offset", "size"),
        ["doc", "versions", var id] => Get($"documents/{Number(id)}?history=true", "offset", "limit"),
        ["doc", "create"] => new("documents", new { name = Required("name"), content = Text("content") }),
        ["doc", "propose", var id] => Propose(Number(id)),
        ["canvas", "get", var id] => Get($"canvases/{Number(id)}", "source", "offset", "limit"),
        ["file", "upload", var path] => new(OptionalId("parent") is { } parent ? $"files?parent={parent}" : "files",
            Upload: path),
        ["file", "versions", var id] => Get($"files/{Number(id)}", "offset", "limit"),
        ["file", "text", var id] => Get($"files/{Number(id)}/versions/{Version()}/text",
            "page", "line", "heading", "offset"),
        ["file", "download", var id] => new($"files/{Number(id)}",
            Download: new(Number(id), OptionalId("version"), Option("dir") ?? ".")),
        ["file", "revise", var id, var path] =>
            new($"files/{Number(id)}/versions?base={Number(Required("base"))}", Upload: path),
        _ => throw Failure.Usage("Check command and argument count. See orbit --help."),
    };

    Command TaskFields(int? id, bool assign = false)
    {
        Dictionary<string, object?> fields = [];
        if (!assign)
        {
            foreach (var field in new[] { "title", "description", "acceptance" })
                if (Option(field) is { } value) fields[field] = value;
            if (Option("due") is { } due) fields["due"] = due == "none" ? null : due;
        }
        if (Option("assignee") is { } who) fields["assignee"] = who == "none" ? null : Number(who);
        if (assign && !fields.ContainsKey("assignee")) throw Failure.Usage("Provide --assignee MEMBER_ID or none.");
        if (id == null)
        {
            if (!fields.ContainsKey("title")) throw Failure.Usage("Provide --title.");
            fields["sources"] = Editions("source");
            return new("tasks", fields);
        }
        if (fields.Count == 0) throw Failure.Usage("Specify task fields to update.");
        fields["version"] = Version();
        return new($"tasks/{id}", fields, Patch: true);
    }

    List<Dictionary<string, int>> Editions(string option)
    {
        List<Dictionary<string, int>> result = [];
        if (!options.Remove(option, out var values)) return result;
        foreach (var value in values)
        {
            var parts = value.Split(':');
            if (parts.Length != 2 && !(option == "source" && parts.Length == 3))
                throw Failure.Usage($"--{option} requires RESOURCE_ID:VERSION_ID. Sources may include :PAGE.");
            var entry = new Dictionary<string, int>
            {
                [option == "doc" ? "document" : "file"] = Number(parts[0]),
                ["versionId"] = Number(parts[1]),
            };
            if (parts.Length == 3) entry["page"] = Number(parts[2]);
            result.Add(entry);
        }
        return result;
    }

    Command Attach(int id)
    {
        var files = Editions("file");
        if (files.Count != 1) throw Failure.Usage("Specify one --file FILE_ID:VERSION_ID.");
        files[0]["version"] = Version();
        return new($"tasks/{id}/files", files[0]);
    }

    Command Propose(int id)
    {
        var basis = Required("base");
        if (!Regex.IsMatch(basis, @"\A[a-f0-9]{64}\z")) throw Failure.Usage("Use the original document checksum for --base.");
        return new("documents", new
        {
            source = new { resource = id, revision = Number(Required("revision"), 0), @base = basis },
            name = Required("name"), content = Text("content"),
        });
    }
}
