using System.Diagnostics;

namespace Orbit.Cli;

internal static class Keyring
{
    const string Tool = "/usr/bin/secret-tool";
    static bool Has(string name) => !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable(name));
    internal static bool Available => OperatingSystem.IsLinux() && File.Exists(Tool) &&
        Has("DBUS_SESSION_BUS_ADDRESS") && (Has("DISPLAY") || Has("WAYLAND_DISPLAY"));

    internal static byte[] Read(string id, CancellationToken cancel) => Run("lookup", id, null, cancel);
    internal static void Write(string id, byte[] data, CancellationToken cancel) => Run("store", id, data, cancel);
    internal static void Clear(string id, CancellationToken cancel) => Run("clear", id, null, cancel);

    // Secret Service attributes are public. Only send a random record ID there.
    // secret-tool reads a piped secret through EOF, without a trailing newline.
    static byte[] Run(string verb, string id, byte[]? data, CancellationToken cancel)
    {
        var start = new ProcessStartInfo(Tool)
        {
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
        };
        start.ArgumentList.Add(verb);
        if (verb == "store") start.ArgumentList.Add("--label=Orbit CLI");
        foreach (var value in new[] { "application", "orbit-cli", "profile", id }) start.ArgumentList.Add(value);
        foreach (var name in new[] { "ORBIT_API_TOKEN", "G_MESSAGES_DEBUG", "G_DBUS_DEBUG" }) start.Environment.Remove(name);

        using var process = Process.Start(start) ?? throw Failure.Storage();
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        timeout.CancelAfter(TimeSpan.FromSeconds(45));
        try
        {
            return Exchange(process, data, timeout.Token).GetAwaiter().GetResult();
        }
        catch (OperationCanceledException) when (!cancel.IsCancellationRequested)
        {
            throw Failure.Storage();
        }
        finally
        {
            if (!process.HasExited) process.Kill();
        }
    }

    static async Task<byte[]> Exchange(Process process, byte[]? data, CancellationToken cancel)
    {
        var errors = process.StandardError.BaseStream.CopyToAsync(Stream.Null, cancel);
        var output = ReadPipe(process.StandardOutput.BaseStream, cancel);
        if (data != null) await process.StandardInput.BaseStream.WriteAsync(data, cancel);
        process.StandardInput.Close();
        await process.WaitForExitAsync(cancel);
        await errors;
        var result = await output;
        if (process.ExitCode != 0) throw Failure.Storage();
        return result;
    }

    static async Task<byte[]> ReadPipe(Stream stream, CancellationToken cancel)
    {
        using var buffer = new MemoryStream();
        var chunk = new byte[4096];
        int read;
        while ((read = await stream.ReadAsync(chunk, cancel)) > 0)
        {
            if (buffer.Length + read > PrivateFiles.MaxBytes) throw Failure.Storage();
            buffer.Write(chunk, 0, read);
        }
        return buffer.ToArray();
    }
}
