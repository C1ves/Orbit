using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Orbit.Cli;

// A single, atomically updated selection and grant set per OS user.
// Neither names, request bodies nor device challenges are persisted.
internal sealed class Vault : IDisposable
{
    const string KeyringPrefix = "orbit-keyring-v1:";
    static readonly byte[] Context = "Orbit CLI profiles v1"u8.ToArray();
    readonly PrivateFiles? files;
    readonly CancellationToken cancel;
    string? keyringId;
    internal Profiles State { get; private set; } = new();
    internal string Storage { get; private set; }

    Vault(PrivateFiles? files, CancellationToken cancel)
    {
        this.files = files;
        this.cancel = cancel;
        Storage = OperatingSystem.IsWindows() ? "dpapi-current-user" :
            Keyring.Available ? "secret-service" : "file";
        var stored = files?.Read();
        if (stored == null) return;
        try
        {
            var plain = Decode(stored);
            try
            {
                State = JsonSerializer.Deserialize<Profiles>(plain, Program.Json) ?? throw Failure.Storage();
                State.Check();
            }
            finally { CryptographicOperations.ZeroMemory(plain); }
        }
        finally { CryptographicOperations.ZeroMemory(stored); }
    }

    internal static Vault Open(bool create, CancellationToken cancel)
    {
        PrivateFiles? files = null;
        try
        {
            files = PrivateFiles.Open(create, cancel);
            return new Vault(files, cancel);
        }
        catch (OperationCanceledException)
        {
            files?.Dispose();
            throw;
        }
        catch
        {
            files?.Dispose();
            throw Failure.Storage();
        }
    }

    byte[] Decode(byte[] stored)
    {
        if (OperatingSystem.IsWindows())
            return ProtectedData.Unprotect(stored, Context, DataProtectionScope.CurrentUser);
        if (!stored.AsSpan().StartsWith("orbit-keyring-v1:"u8))
        {
            Storage = "file";
            return stored;
        }
        var id = Encoding.ASCII.GetString(stored, KeyringPrefix.Length, stored.Length - KeyringPrefix.Length);
        if (!Guid.TryParseExact(id, "N", out _)) throw Failure.Storage();
        Storage = "secret-service";
        keyringId = id;
        return Keyring.Read(id, cancel);
    }

    internal void Save()
    {
        try
        {
            cancel.ThrowIfCancellationRequested();
            State.Check();
            if (files == null) throw Failure.Storage();
            if (State.Grants.Count == 0)
            {
                if (keyringId != null) Keyring.Clear(keyringId, cancel);
                files.Delete();
                return;
            }

            var plain = JsonSerializer.SerializeToUtf8Bytes(State, Program.Json);
            try
            {
                if (OperatingSystem.IsWindows())
                    files.Write(ProtectedData.Protect(plain, Context, DataProtectionScope.CurrentUser));
                else if (Storage == "secret-service")
                {
                    var id = keyringId ?? Guid.NewGuid().ToString("N");
                    Keyring.Write(id, plain, cancel);
                    if (keyringId == null)
                    {
                        try { files.Write(Encoding.ASCII.GetBytes(KeyringPrefix + id)); }
                        catch
                        {
                            Keyring.Clear(id, cancel);
                            throw;
                        }
                    }
                }
                else files.Write(plain);

                // Read through the same backend before the caller revokes a replaced grant.
                var stored = files.Read() ?? throw Failure.Storage();
                try
                {
                    var check = Decode(stored);
                    try
                    {
                        if (!CryptographicOperations.FixedTimeEquals(check, plain)) throw Failure.Storage();
                    }
                    finally { CryptographicOperations.ZeroMemory(check); }
                }
                finally { CryptographicOperations.ZeroMemory(stored); }
            }
            finally { CryptographicOperations.ZeroMemory(plain); }
        }
        catch (OperationCanceledException) { throw; }
        catch { throw Failure.Storage(); }
    }

    public void Dispose() => files?.Dispose();
}

internal abstract class PrivateFiles : IDisposable
{
    protected const string Filename = "accounts.v1";
    internal const int MaxBytes = 1024 * 1024;
    internal abstract byte[]? Read();
    internal abstract void Write(byte[] data);
    internal abstract void Delete();
    public abstract void Dispose();

    internal static PrivateFiles? Open(bool create, CancellationToken cancel)
    {
        var configured = Environment.GetEnvironmentVariable("ORBIT_CLI_CONFIG_DIR");
        var path = configured ?? DefaultDirectory();
        if (!Path.IsPathFullyQualified(path)) throw Failure.Storage();
        path = Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));
        if (path == Path.GetPathRoot(path)) throw Failure.Storage();
        if (OperatingSystem.IsWindows()) return WindowsFiles.Acquire(path, create, cancel);
        if (OperatingSystem.IsLinux()) return LinuxFiles.Acquire(path, create, cancel);
        throw Failure.Storage();
    }

    static string DefaultDirectory()
    {
        if (OperatingSystem.IsWindows())
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Orbit", "CLI");
        var xdg = Environment.GetEnvironmentVariable("XDG_CONFIG_HOME");
        if (xdg != null && Path.IsPathFullyQualified(xdg)) return Path.Combine(xdg, "orbit");
        var home = Environment.GetEnvironmentVariable("HOME") ?? Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        return Path.Combine(home, ".config", "orbit");
    }

    protected static byte[] ReadContents(FileStream input)
    {
        if (input.Length is < 1 or > MaxBytes) throw Failure.Storage();
        var bytes = new byte[(int)input.Length];
        input.ReadExactly(bytes);
        return bytes;
    }
}
