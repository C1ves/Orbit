using Microsoft.Win32.SafeHandles;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;

namespace Orbit.Cli;

[SupportedOSPlatform("windows")]
internal sealed class WindowsFiles(string folder, FileStream gate, SafeFileHandle pinned) : PrivateFiles
{
    readonly string path = Path.Combine(folder, Filename);

    [StructLayout(LayoutKind.Explicit, Size = 52)]
    struct FileInformation
    {
        [FieldOffset(0)] public FileAttributes Attributes;
        [FieldOffset(40)] public uint Links;
    }

    [DllImport("kernel32.dll", ExactSpelling = true)]
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    static extern bool GetFileInformationByHandle(SafeFileHandle handle, out FileInformation info);

    [DllImport("kernel32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    static extern SafeFileHandle CreateFileW(string name, uint access, FileShare share,
        IntPtr security, FileMode mode, uint flags, IntPtr template);

    [DllImport("kernel32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    static extern uint GetFinalPathNameByHandleW(SafeFileHandle handle, StringBuilder name, uint size, uint flags);

    // Recheck the *opened* object. A path inspected before open may have changed.
    static void CheckHandle(SafeFileHandle handle, string expected, bool directory = false)
    {
        if (handle.IsInvalid || !GetFileInformationByHandle(handle, out var info) ||
            (!directory && info.Links != 1) || info.Attributes.HasFlag(FileAttributes.ReparsePoint) ||
            info.Attributes.HasFlag(FileAttributes.Directory) != directory) throw Failure.Storage();

        var canonical = new StringBuilder(expected.Length + 8);
        var length = GetFinalPathNameByHandleW(handle, canonical, (uint)canonical.Capacity, 0);
        if (length == 0 || length >= canonical.Capacity ||
            !string.Equals(canonical.ToString(), @"\\?\" + expected, StringComparison.OrdinalIgnoreCase))
            throw Failure.Storage();
    }

    static bool Exists(string name, bool directory)
    {
        try
        {
            var attrs = File.GetAttributes(name);
            if (attrs.HasFlag(FileAttributes.ReparsePoint) || attrs.HasFlag(FileAttributes.Directory) != directory)
                throw Failure.Storage();
            return true;
        }
        catch (FileNotFoundException) { return false; }
        catch (DirectoryNotFoundException) { return false; }
    }

    static void CreatePrivate(string name)
    {
        using var identity = WindowsIdentity.GetCurrent();
        var rules = new DirectorySecurity();
        rules.SetAccessRuleProtection(true, false);
        rules.AddAccessRule(new(identity.User ?? throw Failure.Storage(), FileSystemRights.FullControl,
            InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None,
            AccessControlType.Allow));
        new DirectoryInfo(name).Create(rules);
    }

    internal static WindowsFiles? Acquire(string path, bool create, CancellationToken cancel)
    {
        var root = Path.GetPathRoot(path)!;
        if (root.Length != 3 || root[1] != ':' || path.AsSpan(3).Contains(':')) throw Failure.Storage();
        var part = root;
        foreach (var segment in path[root.Length..].Split(Path.DirectorySeparatorChar))
        {
            if (segment.Length == 0 || segment.EndsWith('.') || segment.EndsWith(' ')) throw Failure.Storage();
            part = Path.Combine(part, segment);
            if (Exists(part, true)) continue;
            if (!create) return null;
            if (part == path) CreatePrivate(part);
            else Directory.CreateDirectory(part);
            if (!Exists(part, true)) throw Failure.Storage();
        }

        // Deny renames of the private directory until the atomic replacement finishes.
        const uint OpenReparsePoint = 0x00200000, BackupSemantics = 0x02000000;
        var pinned = CreateFileW(@"\\?\" + path, 0, FileShare.ReadWrite, IntPtr.Zero,
            FileMode.Open, OpenReparsePoint | BackupSemantics, IntPtr.Zero);
        try
        {
            CheckHandle(pinned, path, directory: true);
            return Lock(path, pinned, cancel);
        }
        catch { pinned.Dispose(); throw; }
    }

    static WindowsFiles Lock(string path, SafeFileHandle pinned, CancellationToken cancel)
    {
        var gate = Path.Combine(path, "accounts.lock");
        var until = Environment.TickCount64 + 8000;
        while (true)
        {
            cancel.ThrowIfCancellationRequested();
            Exists(gate, false);
            FileStream handle;
            try { handle = File.Open(gate, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
            catch (IOException error) when ((error.HResult & 0xffff) == 32 && Environment.TickCount64 < until)
            {
                Thread.Sleep(40);
                continue;
            }
            try
            {
                CheckHandle(handle.SafeFileHandle, gate);
                return new(path, handle, pinned);
            }
            catch { handle.Dispose(); throw; }
        }
    }

    internal override byte[]? Read()
    {
        if (!Exists(path, false)) return null;
        using var input = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        CheckHandle(input.SafeFileHandle, path);
        return ReadContents(input);
    }

    internal override void Write(byte[] data)
    {
        var temp = Path.Combine(folder, ".orbit-" + Guid.NewGuid().ToString("N"));
        var output = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        try
        {
            using (output)
            {
                CheckHandle(output.SafeFileHandle, temp);
                output.Write(data);
                output.Flush(true);
            }
            Exists(path, false);
            File.Move(temp, path, true);
        }
        finally { File.Delete(temp); }
    }

    internal override void Delete()
    {
        if (Exists(path, false)) File.Delete(path);
    }

    public override void Dispose()
    {
        gate.Dispose();
        pinned.Dispose();
    }
}
