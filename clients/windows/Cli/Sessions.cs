using System.Text.Json;
using static Orbit.Cli.AgentClient;

namespace Orbit.Cli;

internal sealed record Selection(string Server, int User, int Project);

// Keep the bearer out of generated record string representations and public results.
internal sealed class SavedGrant
{
    public required string Server { get; init; }
    public required int User { get; init; }
    public required int Project { get; init; }
    public required string Token { get; init; }
    internal Selection Key => new(Server, User, Project);
    internal AgentClient Client() => new(Service.Parse(Server), Token, this);
}

internal sealed class Profiles
{
    public int Version { get; init; } = 1;
    public List<SavedGrant> Grants { get; init; } = [];
    public Selection? Current { get; set; }

    internal SavedGrant? Find(Selection? key) => Grants.FirstOrDefault(g => g.Key == key);

    internal void Check()
    {
        if (Version != 1 || Grants == null || Grants.Count > 512) throw Failure.Storage();
        HashSet<Selection> selected = [];
        HashSet<string> tokens = [];
        foreach (var grant in Grants)
            if (grant == null || grant.User < 1 || grant.Project < 1 || !Program.IsToken(grant.Token) ||
                Service.Origin(Service.Parse(grant.Server)) != grant.Server ||
                !selected.Add(grant.Key) || !tokens.Add(grant.Token))
                throw Failure.Storage();
        if (Current != null && !selected.Contains(Current)) throw Failure.Storage();
    }

    internal List<SavedGrant> Select(Command command)
    {
        var server = command.Server == null ? Current?.Server : Service.Origin(Service.Parse(command.Server));
        var user = command.Account ?? (Current?.Server == server ? Current?.User : null);
        var grants = Grants.Where(g => (server == null || g.Server == server) &&
            (!user.HasValue || g.User == user) && (!command.Project.HasValue || g.Project == command.Project)).ToList();
        if (grants.Count == 0) throw Failure.Credentials();
        if (grants.Any(g => g.Server != grants[0].Server || g.User != grants[0].User))
            throw new Failure(6, new("AMBIGUOUS_ACCOUNT", "Multiple servers or accounts. Specify --server and --account."));
        return grants;
    }
}

internal static class Sessions
{
    internal static async Task<Receipt> Run(Command command, bool json, CancellationToken cancel)
    {
        var origin = Environment.GetEnvironmentVariable("ORBIT_URL");
        var token = Environment.GetEnvironmentVariable("ORBIT_API_TOKEN");
        // Never turn a missing or invalid CI secret into an interactive user's grant.
        if (origin != null || token != null)
        {
            if (command.Path is "login" or "logout" or "use" || command.Account != null || command.Server != null)
                throw Failure.Usage("Unset ORBIT_URL and ORBIT_API_TOKEN before managing device login.");
            var site = Service.Parse(origin);
            if (!Program.IsToken(token))
                throw new Failure(3, new("INVALID_CREDENTIALS", "Set ORBIT_API_TOKEN to a valid project agent token."));
            using var manual = new AgentClient(site, token!);
            if (command.Path == "status")
                return Status(await manual.Run(new("me") { Project = command.Project }, cancel), site, "environment");
            return await manual.Run(command, cancel);
        }
        if (command.Path == "login")
            return await Login(await DeviceFlow.Server(command, json, cancel), command.NoBrowser, json, cancel);

        Profiles state;
        string storage;
        using (var vault = Vault.Open(false, cancel))
        {
            state = vault.State;
            storage = vault.Storage;
        }
        if (command.Path == "projects") return await Projects(state, command, cancel);
        if (command.Path == "use") return await Switch(state.Select(command).Single(), cancel);

        var active = state.Find(state.Current);
        if (active == null)
        {
            if (command.Path == "me" && state.Grants.Count == 0)
                throw new Failure(2, new("INVALID_ORIGIN", "Run orbit login or configure both ORBIT_URL and ORBIT_API_TOKEN."));
            throw Failure.Credentials();
        }
        if (command.Project.HasValue && active.Project != command.Project)
            throw new Failure(4, new("PROJECT_MISMATCH", "Project does not match current grant. Operation stopped."));
        if (command.Path == "logout") return await Logout(active, cancel);

        using var client = active.Client();
        if (command.Path == "status")
            return Status(await client.Run(new("me"), cancel), Service.Parse(active.Server), storage);
        return await client.Run(command, cancel);
    }

    static Selection Identity(Receipt receipt, Uri site)
    {
        var info = (JsonElement)receipt.Data;
        if (!info.TryGetProperty("user", out var user) || Int(user, "id") is not int uid || uid < 1 ||
            !info.TryGetProperty("project", out var project) || Int(project, "id") is not int pid || pid < 1)
            throw Failure.Protocol();
        return new(Service.Origin(site), uid, pid);
    }

    static Receipt Status(Receipt receipt, Uri site, string storage, string? warning = null)
    {
        var info = (JsonElement)receipt.Data;
        var key = Identity(receipt, site);
        info.TryGetProperty("agent", out var agent);
        return new(new
        {
            source = storage == "environment" ? "environment" : "device",
            storage, server = key.Server,
            storageNotice = storage == "file"
                ? "Credentials are stored in plain text in a private user file. Protect your account and backups. Sign out of each project on shared devices." : null,
            user = new { id = key.User, name = Text(info.GetProperty("user"), "name") },
            project = info.GetProperty("project"),
            agent = new { id = Int(agent, "id"), name = Text(agent, "name"), preset = Text(agent, "preset") },
            scopes = info.TryGetProperty("scopes", out var scopes) ? scopes : (JsonElement?)null,
            expires = Text(info, "expires"), warning,
        }, receipt.RequestId, null);
    }

    static async Task<Receipt> Login(Uri site, bool noBrowser, bool json, CancellationToken cancel)
    {
        // Validate the configuration before soliciting consent. Never keep the
        // profile lock across the browser flow, API calls or the polling delay.
        using (Vault.Open(true, cancel)) { }
        var token = await DeviceFlow.Authorize(site, noBrowser, json, cancel);
        SavedGrant? previous;
        Receipt identity;
        string storage;
        try
        {
            using var check = CancellationTokenSource.CreateLinkedTokenSource(cancel);
            check.CancelAfter(TimeSpan.FromSeconds(30));
            using var client = new AgentClient(site, token);
            identity = await client.Run(new("me"), check.Token);
            var key = Identity(identity, site);
            using var vault = Vault.Open(true, cancel);
            previous = vault.State.Find(key);
            if (previous != null) vault.State.Grants.Remove(previous);
            vault.State.Grants.Add(new() { Server = key.Server, User = key.User, Project = key.Project, Token = token });
            vault.State.Current = key;
            vault.Save();
            storage = vault.Storage;
        }
        catch (Exception exception)
        {
            if (!await DeviceFlow.TryRevoke(site, token))
                throw new Failure(exception is Failure error ? error.ExitCode : 8,
                    new("LOGIN_INCOMPLETE", "Login incomplete. Revocation unconfirmed. Check device access in project settings."));
            throw;
        }

        string? warning = null;
        if (previous != null && previous.Token != token && !await DeviceFlow.TryRevoke(site, previous.Token))
            warning = "New grant selected. Revoke the old grant in project settings because revocation could not be confirmed.";
        return Status(identity, site, storage, warning);
    }

    static async Task<Receipt> Switch(SavedGrant grant, CancellationToken cancel)
    {
        using var client = grant.Client();
        var identity = await client.Run(new("me"), cancel);
        using var vault = Vault.Open(false, cancel);
        // A second process may have logged out while we verified the grant.
        if (vault.State.Find(grant.Key)?.Token != grant.Token) throw Failure.Credentials();
        vault.State.Current = grant.Key;
        vault.Save();
        return Status(identity, Service.Parse(grant.Server), vault.Storage);
    }

    static async Task<Receipt> Projects(Profiles state, Command command, CancellationToken cancel)
    {
        var grants = state.Select(command);
        var items = new List<JsonElement>();
        var unavailable = 0;
        foreach (var grant in grants.OrderBy(g => g.Project))
        {
            using var client = grant.Client();
            try
            {
                var receipt = await client.Run(new("me"), cancel);
                items.Add(((JsonElement)receipt.Data).GetProperty("project"));
            }
            catch (Failure e) when (e.Error.Status is 401 or 403 or 404 or 410)
            {
                // Do not display stale project names for a revoked grant.
                unavailable++;
            }
        }
        if (items.Count == 0) throw Failure.Credentials();
        var active = grants.FirstOrDefault(g => g.Key == state.Current);
        return new(new
        {
            server = grants[0].Server,
            userId = grants[0].User,
            current = active != null && items.Any(p => Int(p, "id") == active.Project) ? active.Project : (int?)null,
            items, unavailable,
        }, null, null);
    }

    static async Task<Receipt> Logout(SavedGrant grant, CancellationToken cancel)
    {
        // The server endpoint is idempotent. Keep the local copy on transport
        // errors so another logout can finish revoking the same credential.
        await DeviceFlow.Revoke(Service.Parse(grant.Server), grant.Token, cancel);
        using var vault = Vault.Open(false, cancel);
        var saved = vault.State.Find(grant.Key);
        if (saved?.Token == grant.Token)
        {
            vault.State.Grants.Remove(saved);
            if (vault.State.Current == grant.Key) vault.State.Current = null;
            vault.Save();
        }
        return new(new { server = grant.Server, userId = grant.User, projectId = grant.Project, revoked = true }, null, null);
    }
}
